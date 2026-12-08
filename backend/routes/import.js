
const express = require("express");
const multer = require("multer");
const XLSX = require("xlsx");

const router = express.Router();
const supabase = require("../config/supabase");

const {
  authenticateToken,
  requireAdmin
} = require("../middleware/auth");

// Upload Excel ke memory, maksimal 5 MB
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024
  },
  fileFilter: (req, file, cb) => {
    const allowed = /\.(xlsx|xls)$/i.test(file.originalname);

    if (!allowed) {
      return cb(new Error("File harus berformat .xlsx atau .xls"));
    }

    cb(null, true);
  }
});

// Semua endpoint hanya untuk admin
router.use(authenticateToken, requireAdmin);

// POST /api/import/employees
router.post("/employees", upload.single("file"), async (req, res) => {
  const createdEmployees = [];
  const createdAuthUsers = [];

  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: "Silakan pilih file Excel"
      });
    }

    // Baca file Excel
    const workbook = XLSX.read(req.file.buffer, {
      type: "buffer"
    });

    const sheetName = workbook.SheetNames[0];

    if (!sheetName) {
      return res.status(400).json({
        success: false,
        message: "Sheet Excel tidak ditemukan"
      });
    }

    const rows = XLSX.utils.sheet_to_json(
      workbook.Sheets[sheetName],
      { defval: "" }
    );

    if (!rows.length) {
      return res.status(400).json({
        success: false,
        message: "File Excel tidak memiliki data"
      });
    }

    // Validasi seluruh baris sebelum penyimpanan
    const employees = [];
    const errors = [];
    const seenNumbers = new Set();

    rows.forEach((row, index) => {
      const employeeNumber = String(
        row.employee_number || ""
      ).trim();

      const fullName = String(
        row.full_name || ""
      ).trim();

      const division = String(
        row.division || ""
      ).trim();

      const position = String(
        row.position || ""
      ).trim();

      const password = String(
        row.password || ""
      );

      const rowNumber = index + 2;

      if (!employeeNumber || !fullName || !password) {
        errors.push({
          baris: rowNumber,
          message: "ID Karyawan, Nama Lengkap, dan Password wajib diisi"
        });
        return;
      }

      if (!/^[a-z0-9._-]+$/i.test(employeeNumber)) {
        errors.push({
          baris: rowNumber,
          message: "Format ID Karyawan tidak valid"
        });
        return;
      }

      if (password.length < 8) {
        errors.push({
          baris: rowNumber,
          message: "Password minimal 8 karakter"
        });
        return;
      }

      if (password.length > 72) {
        errors.push({
          baris: rowNumber,
          message: "Password maksimal 72 karakter"
        });
        return;
      }

      const normalizedNumber = employeeNumber.toLowerCase();

      if (seenNumbers.has(normalizedNumber)) {
        errors.push({
          baris: rowNumber,
          message: "ID Karyawan duplikat dalam file Excel"
        });
        return;
      }

      seenNumbers.add(normalizedNumber);

      employees.push({
        employeeNumber,
        fullName,
        division,
        position,
        password
      });
    });

    if (errors.length) {
      return res.status(400).json({
        success: false,
        message: "Periksa kembali data Excel",
        errors
      });
    }

    // Periksa ID yang sudah terdaftar
    const employeeNumbers = employees.map(
      item => item.employeeNumber
    );

    const { data: existing, error: existingError } =
      await supabase
        .from("employees")
        .select("employee_number");

    if (existingError) throw existingError;

    const existingNumbers = new Set(
      existing.map(item => item.employee_number.toLowerCase())
    );

    const duplicates = employeeNumbers.filter(
      number => existingNumbers.has(number.toLowerCase())
    );

    if (duplicates.length) {
      return res.status(409).json({
        success: false,
        message: "Ada ID Karyawan yang sudah terdaftar",
        duplicates
      });
    }

    // Proses pembuatan karyawan dan akun
    const results = [];

    for (const item of employees) {
      const loginEmail =
        `${item.employeeNumber.toLowerCase()}@employees.botax.id`;

      // Buat data karyawan
      const { data: employee, error: employeeError } =
        await supabase
          .from("employees")
          .insert({
            employee_number: item.employeeNumber,
            full_name: item.fullName,
            division: item.division || null,
            position: item.position || null,
            is_active: true
          })
          .select(`
            id,
            employee_number,
            full_name,
            division,
            position,
            barcode,
            is_active
          `)
          .single();

      if (employeeError) throw employeeError;

      createdEmployees.push(employee.id);

      // Buat akun login
      const { data: authData, error: authError } =
        await supabase.auth.admin.createUser({
          email: loginEmail,
          password: item.password,
          email_confirm: true,
          user_metadata: {
            employee_number: item.employeeNumber,
            full_name: item.fullName
          }
        });

      if (authError) throw authError;

      createdAuthUsers.push(authData.user.id);

      // Hubungkan akun dengan karyawan
      const { error: profileError } =
        await supabase
          .from("user_profiles")
          .insert({
            user_id: authData.user.id,
            employee_id: employee.id,
            role: "employee",
            display_name: item.fullName
          });

      if (profileError) throw profileError;

      results.push({
        employee_number: employee.employee_number,
        full_name: employee.full_name,
        division: employee.division,
        position: employee.position,
        barcode: employee.barcode,
        login_email: loginEmail
      });
    }

    return res.status(201).json({
      success: true,
      message: "Import karyawan berhasil",
      total: results.length,
      employees: results
    });

  } catch (error) {
    console.error("IMPORT EMPLOYEES ERROR:", error.message);

    // Batalkan seluruh proses jika terjadi kegagalan
    for (const userId of createdAuthUsers.reverse()) {
      const { error: profileDeleteError } =
        await supabase
          .from("user_profiles")
          .delete()
          .eq("user_id", userId);

      if (profileDeleteError) {
        console.error("PROFILE ROLLBACK ERROR:", profileDeleteError.message);
      }

      const { error: authDeleteError } =
        await supabase.auth.admin.deleteUser(userId);

      if (authDeleteError) {
        console.error("AUTH ROLLBACK ERROR:", authDeleteError.message);
      }
    }

    for (const employeeId of createdEmployees.reverse()) {
      const { error: employeeDeleteError } =
        await supabase
          .from("employees")
          .delete()
          .eq("id", employeeId);

      if (employeeDeleteError) {
        console.error("EMPLOYEE ROLLBACK ERROR:", employeeDeleteError.message);
      }
    }

    return res.status(500).json({
      success: false,
      message: "Import gagal. Sistem telah mencoba membatalkan data dalam batch."
    });
  }
});

// Penanganan kesalahan upload
router.use((error, req, res, next) => {
  return res.status(400).json({
    success: false,
    message: error.message || "File gagal diunggah"
  });
});

module.exports = router;
