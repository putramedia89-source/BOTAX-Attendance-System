
const express = require("express");
const router = express.Router();

const supabase = require("../config/supabase");
const { authenticateToken, requireAdmin } =
  require("../middleware/auth");

const EMPLOYEE_EMAIL_DOMAIN = "@employees.botax.id";

// Membuat email internal untuk login karyawan
function employeeAuthEmail(employeeNumber) {
  const number = String(employeeNumber || "").trim().toLowerCase();

  if (!/^[a-z0-9._-]+$/.test(number)) {
    return null;
  }

  return `${number}${EMPLOYEE_EMAIL_DOMAIN}`;
}

// Semua endpoint wajib login sebagai admin
router.use(authenticateToken, requireAdmin);

// GET /api/employees
// Mengambil seluruh data karyawan
router.get("/", async (req, res) => {
  try {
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
        created_at
      `)
      .order("created_at", { ascending: false });

    if (error) throw error;

    return res.json({
      success: true,
      total: data.length,
      employees: data
    });

  } catch (error) {
    console.error("GET EMPLOYEES ERROR:", error.message);

    return res.status(500).json({
      success: false,
      message: "Gagal mengambil data karyawan"
    });
  }
});

// POST /api/employees
// Menambahkan karyawan dan akun login otomatis
router.post("/", async (req, res) => {
  let createdEmployeeId = null;
  let createdAuthUserId = null;

  try {
    const {
      employeeNumber,
      fullName,
      division,
      position,
      password
    } = req.body;

    const number = String(employeeNumber || "").trim();
    const name = String(fullName || "").trim();

    if (!number || !name || !password) {
      return res.status(400).json({
        success: false,
        message: "ID karyawan, nama lengkap, dan password wajib diisi"
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        success: false,
        message: "Password minimal 8 karakter"
      });
    }

    const loginEmail = employeeAuthEmail(number);

    if (!loginEmail) {
      return res.status(400).json({
        success: false,
        message: "Format ID karyawan tidak valid"
      });
    }

    // Periksa ID karyawan
    const { data: existingEmployee, error: checkError } =
      await supabase
        .from("employees")
        .select("id")
        .eq("employee_number", number)
        .maybeSingle();

    if (checkError) throw checkError;

    if (existingEmployee) {
      return res.status(409).json({
        success: false,
        message: "ID karyawan sudah terdaftar"
      });
    }

    // Simpan data karyawan
    const { data: employee, error: employeeError } =
      await supabase
        .from("employees")
        .insert({
          employee_number: number,
          full_name: name,
          division: division || null,
          position: position || null,
          is_active: true
        })
        .select(`
          id,
          employee_number,
          full_name,
          division,
          position,
          barcode,
          is_active,
          created_at
        `)
        .single();

    if (employeeError) throw employeeError;

    createdEmployeeId = employee.id;

    // Buat akun login Supabase Auth
    const { data: authData, error: authError } =
      await supabase.auth.admin.createUser({
        email: loginEmail,
        password,
        email_confirm: true,
        user_metadata: {
          employee_number: number,
          full_name: name
        }
      });

    if (authError) throw authError;

    createdAuthUserId = authData.user.id;

    // Hubungkan akun dengan data karyawan
    const { error: profileError } =
      await supabase
        .from("user_profiles")
        .insert({
          user_id: createdAuthUserId,
          employee_id: createdEmployeeId,
          role: "employee",
          display_name: name
        });

    if (profileError) throw profileError;

    return res.status(201).json({
      success: true,
      message: "Karyawan dan akun login berhasil dibuat",
      employee: {
        id: employee.id,
        employee_number: employee.employee_number,
        full_name: employee.full_name,
        division: employee.division,
        position: employee.position,
        barcode: employee.barcode,
        is_active: employee.is_active
      },
      login: {
        email: loginEmail
      }
    });

  } catch (error) {
    console.error("CREATE EMPLOYEE ERROR:", error.message);

    // Hapus akun Auth jika proses gagal
    if (createdAuthUserId) {
      const { error: deleteAuthError } =
        await supabase.auth.admin.deleteUser(createdAuthUserId);

      if (deleteAuthError) {
        console.error("ROLLBACK AUTH ERROR:", deleteAuthError.message);
      }
    }

    // Hapus data karyawan jika proses gagal
    if (createdEmployeeId) {
      const { error: deleteEmployeeError } =
        await supabase
          .from("employees")
          .delete()
          .eq("id", createdEmployeeId);

      if (deleteEmployeeError) {
        console.error("ROLLBACK EMPLOYEE ERROR:", deleteEmployeeError.message);
      }
    }

    return res.status(500).json({
      success: false,
      message: "Gagal membuat karyawan atau akun login"
    });
  }
});

// =============================================
// PATCH /api/employees/:id
// EDIT DATA KARYAWAN
// =============================================
router.patch("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { fullName, division, position } = req.body;

    if (!fullName || !String(fullName).trim()) {
      return res.status(400).json({
        success: false,
        message: "Nama lengkap wajib diisi"
      });
    }

    const { data: employee, error: checkError } = await supabase
      .from("employees")
      .select("id")
      .eq("id", id)
      .maybeSingle();

    if (checkError) throw checkError;

    if (!employee) {
      return res.status(404).json({
        success: false,
        message: "Karyawan tidak ditemukan"
      });
    }

    const { data: updated, error } = await supabase
      .from("employees")
      .update({
        full_name: String(fullName).trim(),
        division: division ? String(division).trim() : null,
        position: position ? String(position).trim() : null,
        updated_at: new Date().toISOString()
      })
      .eq("id", id)
      .select()
      .single();

    if (error) throw error;

    // Perbarui nama tampilan akun karyawan
    const { data: profile } = await supabase
      .from("user_profiles")
      .select("user_id")
      .eq("employee_id", id)
      .maybeSingle();

    if (profile) {
      const { error: profileError } = await supabase
        .from("user_profiles")
        .update({ display_name: updated.full_name })
        .eq("user_id", profile.user_id);

      if (profileError) {
        console.error("UPDATE PROFILE ERROR:", profileError.message);
      }
    }

    return res.json({
      success: true,
      message: "Data karyawan berhasil diperbarui",
      employee: updated
    });

  } catch (error) {
    console.error("UPDATE EMPLOYEE ERROR:", error.message);

    return res.status(500).json({
      success: false,
      message: "Gagal memperbarui data karyawan"
    });
  }
});

// =============================================
// PATCH /api/employees/:id/status
// AKTIFKAN / NONAKTIFKAN KARYAWAN
// =============================================
router.patch("/:id/status", async (req, res) => {
  try {
    const { id } = req.params;
    const { isActive } = req.body;

    if (typeof isActive !== "boolean") {
      return res.status(400).json({
        success: false,
        message: "Status karyawan tidak valid"
      });
    }

    const { data: employee, error } = await supabase
      .from("employees")
      .update({
        is_active: isActive,
        updated_at: new Date().toISOString()
      })
      .eq("id", id)
      .select("id, employee_number, full_name, is_active")
      .maybeSingle();

    if (error) throw error;

    if (!employee) {
      return res.status(404).json({
        success: false,
        message: "Karyawan tidak ditemukan"
      });
    }

    return res.json({
      success: true,
      message: isActive
        ? "Karyawan berhasil diaktifkan"
        : "Karyawan berhasil dinonaktifkan",
      employee
    });

  } catch (error) {
    console.error("UPDATE STATUS ERROR:", error.message);

    return res.status(500).json({
      success: false,
      message: "Gagal mengubah status karyawan"
    });
  }
});

module.exports = router;
