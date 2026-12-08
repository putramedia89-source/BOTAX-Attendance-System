
const express = require("express");
const router = express.Router();

const supabase = require("../config/supabase");
const { createAuthClient } = require("../config/supabase-auth");

// =============================================
// HELPER: EMAIL INTERNAL KARYAWAN
// =============================================

function employeeAuthEmail(employeeNumber) {
  const number = String(employeeNumber || "")
    .trim()
    .toLowerCase();

  if (!/^[a-z0-9._-]+$/.test(number)) {
    return null;
  }

  return `${number}@employees.botax.id`;
}

// =============================================
// LOGIN ADMIN DAN KARYAWAN
// =============================================

router.post("/login", async (req, res) => {
  try {
    const {
      role,
      email,
      employeeNumber,
      password
    } = req.body;

    // Validasi dasar
    if (!role || !password) {
      return res.status(400).json({
        success: false,
        message: "Role dan password wajib diisi"
      });
    }

    if (!["admin", "employee"].includes(role)) {
      return res.status(400).json({
        success: false,
        message: "Role login tidak valid"
      });
    }

    let loginEmail = null;

    // =========================================
    // LOGIN ADMIN
    // =========================================

    if (role === "admin") {
      if (!email) {
        return res.status(400).json({
          success: false,
          message: "Email admin wajib diisi"
        });
      }

      loginEmail = String(email)
        .trim()
        .toLowerCase();
    }

    // =========================================
    // LOGIN KARYAWAN
    // =========================================

    if (role === "employee") {
      if (!employeeNumber) {
        return res.status(400).json({
          success: false,
          message: "ID Karyawan wajib diisi"
        });
      }

      const employeeNumberClean = String(employeeNumber).trim();

      const { data: employee, error: employeeError } =
        await supabase
          .from("employees")
          .select(`
            id,
            employee_number,
            full_name,
            division,
            position,
            barcode,
            is_active
          `)
          .eq("employee_number", employeeNumberClean)
          .maybeSingle();

      if (employeeError) {
        throw employeeError;
      }

      if (!employee) {
        return res.status(401).json({
          success: false,
          message: "ID Karyawan tidak ditemukan"
        });
      }

      if (!employee.is_active) {
        return res.status(403).json({
          success: false,
          message: "Akun karyawan sedang tidak aktif"
        });
      }

      loginEmail = employeeAuthEmail(
        employee.employee_number
      );

      if (!loginEmail) {
        return res.status(400).json({
          success: false,
          message: "Format ID Karyawan tidak valid"
        });
      }
    }

    // =========================================
    // AUTENTIKASI SUPABASE
    // =========================================

    const authClient = createAuthClient();

    const {
      data: authData,
      error: authError
    } = await authClient.auth.signInWithPassword({
      email: loginEmail,
      password
    });

    if (authError || !authData.session) {
      return res.status(401).json({
        success: false,
        message: "Email/ID Karyawan atau password salah"
      });
    }

    const user = authData.user;

    // =========================================
    // CEK PROFIL DAN ROLE
    // =========================================

    const {
      data: profile,
      error: profileError
    } = await supabase
      .from("user_profiles")
      .select(`
        user_id,
        employee_id,
        role,
        display_name
      `)
      .eq("user_id", user.id)
      .maybeSingle();

    if (profileError) {
      throw profileError;
    }

    if (!profile) {
      return res.status(403).json({
        success: false,
        message: "Profil pengguna tidak ditemukan"
      });
    }

    if (profile.role !== role) {
      return res.status(403).json({
        success: false,
        message: "Akun tidak memiliki akses ke portal ini"
      });
    }

    // =========================================
    // AMBIL DATA KARYAWAN
    // =========================================

    let employeeData = null;

    if (role === "employee") {
      if (!profile.employee_id) {
        return res.status(403).json({
          success: false,
          message: "Akun belum terhubung dengan data karyawan"
        });
      }

      const {
        data: employee,
        error: employeeError
      } = await supabase
        .from("employees")
        .select(`
          id,
          employee_number,
          full_name,
          division,
          position,
          barcode
        `)
        .eq("id", profile.employee_id)
        .maybeSingle();

      if (employeeError) {
        throw employeeError;
      }

      if (!employee) {
        return res.status(403).json({
          success: false,
          message: "Data karyawan tidak ditemukan"
        });
      }

      employeeData = employee;
    }

    // =========================================
    // LOGIN BERHASIL
    // =========================================

    return res.json({
      success: true,
      message: "Login berhasil",

      session: {
        access_token: authData.session.access_token,
        refresh_token: authData.session.refresh_token,
        expires_at: authData.session.expires_at
      },

      user: {
        id: user.id,
        email: user.email,
        role: profile.role,
        display_name: profile.display_name
      },

      employee: employeeData
    });

  } catch (error) {
    console.error("LOGIN ERROR:", error);

    return res.status(500).json({
      success: false,
      message: "Terjadi kesalahan pada server"
    });
  }
});

module.exports = router;
