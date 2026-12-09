
require("dotenv").config();

const express = require("express");
const cors = require("cors");

const supabase = require("./config/supabase");

const authRoutes = require("./routes/auth");
const employeeRoutes = require("./routes/employees");
const employeePortalRoutes = require("./routes/employee-portal");
const importRoutes = require("./routes/import");
const faceAttendanceRoutes = require("./routes/face-attendance");

const app = express();
const PORT = process.env.PORT || 3000;

// =============================================
// KONFIGURASI CORS
// =============================================

const allowedOrigins = [
  "http://localhost:5500",
  "http://127.0.0.1:5500",
  "http://localhost:5501",
  "http://127.0.0.1:5501",

  "https://botax-attendance-system.vercel.app",

  process.env.FRONTEND_URL,
  process.env.VERCEL_URL
    ? `https://${process.env.VERCEL_URL}`
    : null
].filter(Boolean);

app.use(cors({
  origin: function (origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }

    console.error("CORS blocked origin:", origin);
    return callback(new Error("Origin tidak diizinkan oleh CORS"));
  }
}));
app.use(express.json());

// =============================================
// HALAMAN UTAMA API
// =============================================

app.get("/", (req, res) => {
  res.json({
    success: true,
    message: "BOTAX Attendance API is running",
    version: "1.0.0"
  });
});

// =============================================
// TES KONEKSI DATABASE
// =============================================

app.get("/api/health", async (req, res) => {
  try {
    const { error } = await supabase
      .from("employees")
      .select("id")
      .limit(1);

    if (error) throw error;

    res.json({
      success: true,
      server: "online",
      database: "connected",
      message: "BOTAX API berhasil terhubung ke Supabase"
    });

  } catch (error) {
    console.error("DATABASE ERROR:", error.message);

    res.status(500).json({
      success: false,
      server: "online",
      database: "error",
      message: error.message
    });
  }
});

// =============================================
// API AUTENTIKASI
// =============================================

app.use("/api/auth", authRoutes);

// =============================================
// API MANAJEMEN KARYAWAN (ADMIN)
// =============================================

app.use("/api/employees", employeeRoutes);

// =============================================
// API PORTAL KARYAWAN
// =============================================

app.use("/api/employee", employeePortalRoutes);

// =============================================
// API IMPORT EXCEL
// =============================================

app.use("/api/import", importRoutes);

// =============================================
// API FACE RECOGNITION & ABSENSI
// =============================================

app.use("/api/face-attendance", faceAttendanceRoutes);

// =============================================
// JALANKAN SERVER
// =============================================

if (require.main === module) {
  app.listen(PORT, () => {
    console.log("-----------------------------------");
    console.log(" BOTAX ATTENDANCE API");
    console.log("-----------------------------------");
    console.log(` Server: http://localhost:${PORT}`);
    console.log(" Database: Supabase");
    console.log(" Auth API: /api/auth/login");
    console.log(" Employee API: /api/employees");
    console.log(" Employee Portal: /api/employee/me");
    console.log(" Import API: /api/import/employees");
    console.log(" Face Attendance API: /api/face-attendance");
    console.log("-----------------------------------");
  });
}

module.exports = app;
