
const supabase = require("../config/supabase");

// Memeriksa access token Supabase
async function authenticateToken(req, res, next) {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Token autentikasi tidak ditemukan"
      });
    }

    const token = authHeader.split(" ")[1];

    if (!token) {
      return res.status(401).json({
        success: false,
        message: "Token tidak valid"
      });
    }

    // Validasi token langsung ke Supabase Auth
    const { data: authData, error: authError } =
      await supabase.auth.getUser(token);

    if (authError || !authData.user) {
      return res.status(401).json({
        success: false,
        message: "Sesi login tidak valid atau sudah berakhir"
      });
    }

    // Ambil profil dan role dari database
    const { data: profile, error: profileError } =
      await supabase
        .from("user_profiles")
        .select("user_id, employee_id, role, display_name")
        .eq("user_id", authData.user.id)
        .maybeSingle();

    if (profileError) throw profileError;

    if (!profile) {
      return res.status(403).json({
        success: false,
        message: "Profil pengguna tidak ditemukan"
      });
    }

    req.user = {
      id: authData.user.id,
      email: authData.user.email,
      employee_id: profile.employee_id,
      role: profile.role,
      display_name: profile.display_name
    };

    next();

  } catch (error) {
    console.error("AUTHENTICATION ERROR:", error.message);

    return res.status(500).json({
      success: false,
      message: "Terjadi kesalahan saat memvalidasi akun"
    });
  }
}

// Memastikan pengguna adalah admin
function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== "admin") {
    return res.status(403).json({
      success: false,
      message: "Akses ditolak. Khusus administrator."
    });
  }

  next();
}

module.exports = {
  authenticateToken,
  requireAdmin
};
