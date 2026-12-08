
const express = require("express");
const router = express.Router();
const multer = require("multer");

const supabase = require("../config/supabase");
const { authenticateToken } = require("../middleware/auth");

// =============================================
// KONFIGURASI
// =============================================

const STORAGE_BUCKET = "employee-profiles";
const MAX_FILE_SIZE = 5 * 1024 * 1024;

const ALLOWED_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp"
];

// =============================================
// KONFIGURASI UPLOAD FOTO
// =============================================

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE
  },
  fileFilter: (req, file, callback) => {
    if (!ALLOWED_MIME_TYPES.includes(file.mimetype)) {
      return callback(
        new Error("Format foto harus JPG, PNG, atau WEBP.")
      );
    }

    callback(null, true);
  }
});

// =============================================
// AUTHENTICATION
// =============================================

router.use(authenticateToken);

function requireEmployee(req, res, next) {
  if (!req.user || req.user.role !== "employee") {
    return res.status(403).json({
      success: false,
      message: "Akses khusus karyawan."
    });
  }

  if (!req.user.employee_id) {
    return res.status(403).json({
      success: false,
      message: "Akun belum terhubung dengan data karyawan."
    });
  }

  next();
}

router.use(requireEmployee);

// =============================================
// HELPER MENGAMBIL DATA KARYAWAN
// =============================================

async function getOwnEmployee(employeeId) {
  const { data, error } = await supabase
    .from("employees")
    .select(`
      id,
      employee_number,
      full_name,
      division,
      position,
      barcode,
      is_active,
      created_at,
      profile_photo_path
    `)
    .eq("id", employeeId)
    .maybeSingle();

  if (error) throw error;

  return data;
}

// =============================================
// HELPER MEMBUAT SIGNED URL FOTO
// =============================================

async function getProfilePhotoUrl(path) {
  if (!path) return null;

  const { data, error } = await supabase
    .storage
    .from(STORAGE_BUCKET)
    .createSignedUrl(path, 3600);

  if (error) throw error;

  return data?.signedUrl || null;
}

// =============================================
// GET /api/employee/me
// PROFIL DAN RIWAYAT ABSENSI
// =============================================

router.get("/me", async (req, res) => {
  try {
    const employeeId = req.user.employee_id;

    const employee = await getOwnEmployee(employeeId);

    if (!employee) {
      return res.status(404).json({
        success: false,
        message: "Data karyawan tidak ditemukan."
      });
    }

    if (!employee.is_active) {
      return res.status(403).json({
        success: false,
        message: "Akun karyawan sedang dinonaktifkan."
      });
    }

    const { data: attendance, error: attendanceError } =
      await supabase
        .from("work_attendance")
        .select(`
          id,
          attendance_date,
          clock_in,
          clock_out,
          status,
          clock_in_method,
          clock_out_method
        `)
        .eq("employee_id", employeeId)
        .order("attendance_date", { ascending: false })
        .limit(100);

    if (attendanceError) throw attendanceError;

    const profilePhotoUrl = await getProfilePhotoUrl(
      employee.profile_photo_path
    );

    return res.json({
      success: true,
      employee: {
        id: employee.id,
        employee_number: employee.employee_number,
        full_name: employee.full_name,
        division: employee.division,
        position: employee.position,
        barcode: employee.barcode,
        is_active: employee.is_active,
        created_at: employee.created_at,
        profile_photo_url: profilePhotoUrl
      },
      attendance: attendance || [],
      total_attendance: attendance?.length || 0
    });

  } catch (error) {
    console.error("EMPLOYEE PORTAL ERROR:", error.message);

    return res.status(500).json({
      success: false,
      message: "Gagal mengambil data portal karyawan."
    });
  }
});

// =============================================
// POST /api/employee/profile-photo
// UPLOAD / GANTI FOTO PROFIL SENDIRI
// =============================================

router.post(
  "/profile-photo",
  (req, res, next) => {
    upload.single("photo")(req, res, error => {
      if (error) {
        return res.status(400).json({
          success: false,
          message: error.message || "Gagal memproses foto."
        });
      }

      next();
    });
  },
  async (req, res) => {
    let uploadedPath = null;

    try {
      const employeeId = req.user.employee_id;

      if (!req.file) {
        return res.status(400).json({
          success: false,
          message: "Silakan pilih foto profil terlebih dahulu."
        });
      }

      const employee = await getOwnEmployee(employeeId);

      if (!employee) {
        return res.status(404).json({
          success: false,
          message: "Data karyawan tidak ditemukan."
        });
      }

      if (!employee.is_active) {
        return res.status(403).json({
          success: false,
          message: "Akun karyawan sedang dinonaktifkan."
        });
      }

      const extensionByMime = {
        "image/jpeg": "jpg",
        "image/png": "png",
        "image/webp": "webp"
      };

      const extension = extensionByMime[req.file.mimetype];

      if (!extension) {
        return res.status(400).json({
          success: false,
          message: "Format foto tidak didukung."
        });
      }

      const fileName = `profile-${Date.now()}.${extension}`;

      uploadedPath = `${employeeId}/${fileName}`;

      // Upload foto ke Supabase Storage
      const { error: uploadError } = await supabase
        .storage
        .from(STORAGE_BUCKET)
        .upload(uploadedPath, req.file.buffer, {
          contentType: req.file.mimetype,
          upsert: false
        });

      if (uploadError) throw uploadError;

      // Simpan lokasi foto ke database
      const { error: updateError } = await supabase
        .from("employees")
        .update({
          profile_photo_path: uploadedPath,
          updated_at: new Date().toISOString()
        })
        .eq("id", employeeId)
        .eq("is_active", true);

      if (updateError) throw updateError;

      // Hapus foto lama jika ada
      if (
        employee.profile_photo_path &&
        employee.profile_photo_path !== uploadedPath
      ) {
        const { error: deleteError } = await supabase
          .storage
          .from(STORAGE_BUCKET)
          .remove([employee.profile_photo_path]);

        if (deleteError) {
          console.error(
            "OLD PROFILE PHOTO DELETE ERROR:",
            deleteError.message
          );
        }
      }

      const profilePhotoUrl = await getProfilePhotoUrl(uploadedPath);

      return res.json({
        success: true,
        message: "Foto profil berhasil diperbarui.",
        profile_photo_url: profilePhotoUrl
      });

    } catch (error) {
      console.error("PROFILE PHOTO UPLOAD ERROR:", error.message);

      // Bersihkan file baru jika penyimpanan database gagal
      if (uploadedPath) {
        await supabase
          .storage
          .from(STORAGE_BUCKET)
          .remove([uploadedPath]);
      }

      return res.status(500).json({
        success: false,
        message: "Gagal mengunggah foto profil."
      });
    }
  }
);

// =============================================
// DELETE /api/employee/profile-photo
// HAPUS FOTO PROFIL SENDIRI
// =============================================

router.delete("/profile-photo", async (req, res) => {
  try {
    const employeeId = req.user.employee_id;

    const employee = await getOwnEmployee(employeeId);

    if (!employee) {
      return res.status(404).json({
        success: false,
        message: "Data karyawan tidak ditemukan."
      });
    }

    if (!employee.is_active) {
      return res.status(403).json({
        success: false,
        message: "Akun karyawan sedang dinonaktifkan."
      });
    }

    if (!employee.profile_photo_path) {
      return res.status(404).json({
        success: false,
        message: "Foto profil belum tersedia."
      });
    }

    const oldPath = employee.profile_photo_path;

    const { error: updateError } = await supabase
      .from("employees")
      .update({
        profile_photo_path: null,
        updated_at: new Date().toISOString()
      })
      .eq("id", employeeId);

    if (updateError) throw updateError;

    const { error: deleteError } = await supabase
      .storage
      .from(STORAGE_BUCKET)
      .remove([oldPath]);

    if (deleteError) {
      console.error("PROFILE PHOTO DELETE ERROR:", deleteError.message);
    }

    return res.json({
      success: true,
      message: "Foto profil berhasil dihapus."
    });

  } catch (error) {
    console.error("PROFILE PHOTO DELETE ERROR:", error.message);

    return res.status(500).json({
      success: false,
      message: "Gagal menghapus foto profil."
    });
  }
});

module.exports = router;
