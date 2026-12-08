
const express = require("express");
const router = express.Router();

const supabase = require("../config/supabase");
const {
  authenticateToken,
  requireAdmin
} = require("../middleware/auth");

// Semua endpoint wajib memiliki sesi login valid
router.use(authenticateToken);

// =============================================
// KONFIGURASI ABSENSI BOTAX
// =============================================

const TIME_ZONE = "Asia/Jakarta";
const FACE_THRESHOLD = 0.45;
const FACE_AMBIGUITY_MARGIN = 0.03;

const LATE_LIMIT = "08:10:00";
const CLOCK_OUT_START = "17:00:00";

const FACE_DESCRIPTOR_LENGTH = 128;
const EMPLOYEE_PAGE_SIZE = 500;

// =============================================
// HELPER WAKTU WIB
// =============================================

function getJakartaDateTime() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  }).formatToParts(new Date());

  const values = {};

  for (const part of parts) {
    if (part.type !== "literal") {
      values[part.type] = part.value;
    }
  }

  return {
    date: `${values.year}-${values.month}-${values.day}`,
    time: `${values.hour}:${values.minute}:${values.second}`
  };
}

// =============================================
// VALIDASI DESCRIPTOR
// =============================================

function validateDescriptor(descriptor) {
  return (
    Array.isArray(descriptor) &&
    descriptor.length === FACE_DESCRIPTOR_LENGTH &&
    descriptor.every(
      value =>
        typeof value === "number" &&
        Number.isFinite(value)
    )
  );
}

// =============================================
// MENGHITUNG JARAK WAJAH
// =============================================

function calculateFaceDistance(registered, current) {
  if (
    !validateDescriptor(registered) ||
    !validateDescriptor(current)
  ) {
    throw new Error("Face descriptor tidak valid");
  }

  let sum = 0;

  for (let i = 0; i < FACE_DESCRIPTOR_LENGTH; i++) {
    const difference = registered[i] - current[i];
    sum += difference * difference;
  }

  return Math.sqrt(sum);
}

// =============================================
// MENGAMBIL WAJAH KARYAWAN TERDAFTAR
// =============================================

async function getRegisteredEmployees() {
  const employees = [];
  let offset = 0;

  while (true) {
    const { data, error } = await supabase
      .from("employees")
      .select(`
        id,
        employee_number,
        full_name,
        division,
        is_active,
        legacy_face_descriptor
      `)
      .eq("is_active", true)
      .not("legacy_face_descriptor", "is", null)
      .range(offset, offset + EMPLOYEE_PAGE_SIZE - 1);

    if (error) throw error;

    if (!data || data.length === 0) {
      break;
    }

    employees.push(...data);

    if (data.length < EMPLOYEE_PAGE_SIZE) {
      break;
    }

    offset += EMPLOYEE_PAGE_SIZE;
  }

  return employees;
}

// =============================================
// VERIFIKASI WAJAH
// =============================================

async function verifyEmployeeFace(descriptor) {
  if (!validateDescriptor(descriptor)) {
    return {
      success: false,
      status: 400,
      message: "Data wajah tidak valid"
    };
  }

  const employees = await getRegisteredEmployees();

  if (employees.length === 0) {
    return {
      success: false,
      status: 404,
      message: "Belum ada wajah karyawan yang terdaftar"
    };
  }

  const matches = [];

  for (const employee of employees) {
    if (!validateDescriptor(employee.legacy_face_descriptor)) {
      continue;
    }

    const distance = calculateFaceDistance(
      employee.legacy_face_descriptor,
      descriptor
    );

    matches.push({
      employee,
      distance
    });
  }

  if (matches.length === 0) {
    return {
      success: false,
      status: 404,
      message: "Belum ada data wajah valid yang terdaftar"
    };
  }

  matches.sort((a, b) => a.distance - b.distance);

  const bestMatch = matches[0];
  const secondMatch = matches[1];

  if (bestMatch.distance > FACE_THRESHOLD) {
    return {
      success: false,
      status: 401,
      message: "Wajah tidak dikenali"
    };
  }

  if (
    secondMatch &&
    secondMatch.distance <= FACE_THRESHOLD &&
    secondMatch.distance - bestMatch.distance < FACE_AMBIGUITY_MARGIN
  ) {
    return {
      success: false,
      status: 409,
      message: "Wajah terdeteksi ambigu. Silakan ulangi pemindaian."
    };
  }

  return {
    success: true,
    employee: bestMatch.employee,
    distance: bestMatch.distance
  };
}

// =============================================
// ADMIN - KENALI WAJAH TANPA MENYIMPAN ABSENSI
// =============================================

router.post("/recognize", requireAdmin, async (req, res) => {
  try {
    const { descriptor } = req.body;

    const verification = await verifyEmployeeFace(descriptor);

    if (!verification.success) {
      return res.status(verification.status || 400).json({
        success: false,
        message: verification.message
      });
    }

    const employee = verification.employee;

    return res.json({
      success: true,
      message: "Wajah karyawan berhasil dikenali.",
      employee: {
        id: employee.id,
        employee_number: employee.employee_number,
        full_name: employee.full_name,
        division: employee.division
      },
      distance: verification.distance
    });

  } catch (error) {
    console.error("Gagal mengenali wajah:", error);

    return res.status(500).json({
      success: false,
      message: "Terjadi kesalahan saat mengenali wajah."
    });
  }
});

// =============================================
// HELPER MENGAMBIL TARGET KARYAWAN
// =============================================

async function getEmployeeById(employeeId) {
  const { data: employee, error } = await supabase
    .from("employees")
    .select(`
      id,
      employee_number,
      full_name,
      division,
      is_active,
      legacy_face_registered_at
    `)
    .eq("id", employeeId)
    .maybeSingle();

  if (error) throw error;

  return employee;
}

// =============================================
// POST /api/face-attendance/register
// REGISTRASI MANDIRI KARYAWAN
// =============================================

router.post("/register", async (req, res) => {
  try {
    if (req.user.role !== "employee") {
      return res.status(403).json({
        success: false,
        message: "Endpoint ini khusus registrasi mandiri karyawan."
      });
    }

    const employeeId = req.user.employee_id;
    const { descriptor } = req.body;

    if (!employeeId) {
      return res.status(403).json({
        success: false,
        message: "Akun belum terhubung dengan data karyawan."
      });
    }

    if (!validateDescriptor(descriptor)) {
      return res.status(400).json({
        success: false,
        message: "Face descriptor harus berisi 128 angka valid."
      });
    }

    const employee = await getEmployeeById(employeeId);

    if (!employee) {
      return res.status(404).json({
        success: false,
        message: "Data karyawan tidak ditemukan."
      });
    }

    if (!employee.is_active) {
      return res.status(403).json({
        success: false,
        message: "Karyawan nonaktif tidak dapat mendaftarkan wajah."
      });
    }

    const now = new Date().toISOString();

    const { error: updateError } = await supabase
      .from("employees")
      .update({
        legacy_face_descriptor: descriptor,
        legacy_face_registered_at: now,
        updated_at: now
      })
      .eq("id", employeeId)
      .eq("is_active", true);

    if (updateError) throw updateError;

    return res.json({
      success: true,
      message: "Registrasi Face ID berhasil.",
      employee: {
        id: employee.id,
        employee_number: employee.employee_number,
        full_name: employee.full_name
      },
      registeredAt: now
    });

  } catch (error) {
    console.error("SELF FACE REGISTRATION ERROR:", error.message);

    return res.status(500).json({
      success: false,
      message: "Gagal mendaftarkan Face ID."
    });
  }
});

// =============================================
// POST /api/face-attendance/register/:employeeId
// REGISTRASI WAJAH OLEH ADMIN
// =============================================

router.post("/register/:employeeId", requireAdmin, async (req, res) => {
  try {
    const employeeId = req.params.employeeId;
    const { descriptor } = req.body;

    if (!validateDescriptor(descriptor)) {
      return res.status(400).json({
        success: false,
        message: "Face descriptor harus berisi 128 angka valid."
      });
    }

    const employee = await getEmployeeById(employeeId);

    if (!employee) {
      return res.status(404).json({
        success: false,
        message: "Karyawan tidak ditemukan."
      });
    }

    if (!employee.is_active) {
      return res.status(403).json({
        success: false,
        message: "Karyawan nonaktif tidak dapat didaftarkan."
      });
    }

    const now = new Date().toISOString();

    const { error } = await supabase
      .from("employees")
      .update({
        legacy_face_descriptor: descriptor,
        legacy_face_registered_at: now,
        updated_at: now
      })
      .eq("id", employeeId)
      .eq("is_active", true);

    if (error) throw error;

    return res.json({
      success: true,
      message: "Registrasi wajah berhasil.",
      employee: {
        id: employee.id,
        employee_number: employee.employee_number,
        full_name: employee.full_name
      },
      registeredAt: now
    });

  } catch (error) {
    console.error("ADMIN FACE REGISTRATION ERROR:", error.message);

    return res.status(500).json({
      success: false,
      message: "Gagal mendaftarkan wajah karyawan."
    });
  }
});

// =============================================
// GET /api/face-attendance/status
// STATUS FACE ID KARYAWAN SENDIRI
// =============================================

router.get("/status", async (req, res) => {
  try {
    if (req.user.role !== "employee") {
      return res.status(403).json({
        success: false,
        message: "Endpoint ini khusus karyawan."
      });
    }

    const employeeId = req.user.employee_id;

    if (!employeeId) {
      return res.status(403).json({
        success: false,
        message: "Akun belum terhubung dengan data karyawan."
      });
    }

    const employee = await getEmployeeById(employeeId);

    if (!employee) {
      return res.status(404).json({
        success: false,
        message: "Data karyawan tidak ditemukan."
      });
    }

    return res.json({
      success: true,
      registered: Boolean(employee.legacy_face_registered_at),
      registeredAt: employee.legacy_face_registered_at
    });

  } catch (error) {
    console.error("SELF FACE STATUS ERROR:", error.message);

    return res.status(500).json({
      success: false,
      message: "Gagal memeriksa status Face ID."
    });
  }
});

// =============================================
// GET /api/face-attendance/status/:employeeId
// STATUS FACE ID OLEH ADMIN
// =============================================

router.get("/status/:employeeId", requireAdmin, async (req, res) => {
  try {
    const employee = await getEmployeeById(req.params.employeeId);

    if (!employee) {
      return res.status(404).json({
        success: false,
        message: "Karyawan tidak ditemukan."
      });
    }

    return res.json({
      success: true,
      registered: Boolean(employee.legacy_face_registered_at),
      registeredAt: employee.legacy_face_registered_at,
      employee: {
        id: employee.id,
        employee_number: employee.employee_number,
        full_name: employee.full_name
      }
    });

  } catch (error) {
    console.error("ADMIN FACE STATUS ERROR:", error.message);

    return res.status(500).json({
      success: false,
      message: "Gagal memeriksa status wajah."
    });
  }
});

// =============================================
// POST /api/face-attendance/clock-in
// ABSENSI MASUK - ADMIN ONLY
// =============================================

router.post("/clock-in", requireAdmin, async (req, res) => {
  try {
    const { descriptor } = req.body;

    const verification = await verifyEmployeeFace(descriptor);

    if (!verification.success) {
      return res.status(verification.status).json({
        success: false,
        message: verification.message
      });
    }

    const employee = verification.employee;
    const now = getJakartaDateTime();

    const status = now.time <= LATE_LIMIT
      ? "Hadir"
      : "Terlambat";

    const { data: existing, error: checkError } = await supabase
      .from("work_attendance")
      .select("id, clock_in, clock_out")
      .eq("employee_id", employee.id)
      .eq("attendance_date", now.date)
      .maybeSingle();

    if (checkError) throw checkError;

    if (existing && existing.clock_in) {
      return res.status(409).json({
        success: false,
        message: "Karyawan sudah melakukan absensi masuk hari ini."
      });
    }

    let attendance;
    let saveError;

    if (existing) {
      const result = await supabase
        .from("work_attendance")
        .update({
          clock_in: now.time,
          clock_in_method: "Face Recognition",
          status,
          updated_at: new Date().toISOString()
        })
        .eq("id", existing.id)
        .is("clock_in", null)
        .select()
        .maybeSingle();

      attendance = result.data;
      saveError = result.error;

    } else {
      const timestamp = new Date().toISOString();

      const result = await supabase
        .from("work_attendance")
        .insert({
          employee_id: employee.id,
          employee_number: employee.employee_number,
          employee_name: employee.full_name,
          division: employee.division,
          attendance_date: now.date,
          clock_in: now.time,
          clock_in_method: "Face Recognition",
          status,
          created_at: timestamp,
          updated_at: timestamp
        })
        .select()
        .maybeSingle();

      attendance = result.data;
      saveError = result.error;
    }

    if (saveError) {
      if (saveError.code === "23505") {
        return res.status(409).json({
          success: false,
          message: "Absensi masuk sudah tercatat."
        });
      }

      throw saveError;
    }

    if (!attendance) {
      return res.status(409).json({
        success: false,
        message: "Absensi sudah diproses oleh transaksi lain."
      });
    }

    return res.json({
      success: true,
      message: "Absensi masuk berhasil.",
      employee: {
        id: employee.id,
        employee_number: employee.employee_number,
        full_name: employee.full_name,
        division: employee.division
      },
      attendance,
      faceDistance: verification.distance
    });

  } catch (error) {
    console.error("CLOCK IN ERROR:", error.message);

    return res.status(500).json({
      success: false,
      message: "Gagal mencatat absensi masuk."
    });
  }
});

// =============================================
// POST /api/face-attendance/clock-out
// ABSENSI PULANG - ADMIN ONLY
// =============================================

router.post("/clock-out", requireAdmin, async (req, res) => {
  try {
    const { descriptor } = req.body;

    const verification = await verifyEmployeeFace(descriptor);

    if (!verification.success) {
      return res.status(verification.status).json({
        success: false,
        message: verification.message
      });
    }

    const employee = verification.employee;
    const now = getJakartaDateTime();

    if (now.time < CLOCK_OUT_START) {
      return res.status(403).json({
        success: false,
        message: "Absensi pulang baru dapat dilakukan mulai pukul 17.00 WIB."
      });
    }

    const { data: existing, error: checkError } = await supabase
      .from("work_attendance")
      .select("id, clock_in, clock_out")
      .eq("employee_id", employee.id)
      .eq("attendance_date", now.date)
      .maybeSingle();

    if (checkError) throw checkError;

    if (!existing || !existing.clock_in) {
      return res.status(409).json({
        success: false,
        message: "Absensi masuk belum tercatat hari ini."
      });
    }

    if (existing.clock_out) {
      return res.status(409).json({
        success: false,
        message: "Absensi pulang sudah tercatat hari ini."
      });
    }

    const { data: attendance, error: updateError } = await supabase
      .from("work_attendance")
      .update({
        clock_out: now.time,
        clock_out_method: "Face Recognition",
        updated_at: new Date().toISOString()
      })
      .eq("id", existing.id)
      .is("clock_out", null)
      .select()
      .maybeSingle();

    if (updateError) throw updateError;

    if (!attendance) {
      return res.status(409).json({
        success: false,
        message: "Absensi pulang sudah diproses."
      });
    }

    return res.json({
      success: true,
      message: "Absensi pulang berhasil.",
      employee: {
        id: employee.id,
        employee_number: employee.employee_number,
        full_name: employee.full_name,
        division: employee.division
      },
      attendance,
      faceDistance: verification.distance
    });

  } catch (error) {
    console.error("CLOCK OUT ERROR:", error.message);

    return res.status(500).json({
      success: false,
      message: "Gagal mencatat absensi pulang."
    });
  }
});


// =============================================
// BARCODE ATTENDANCE - ADMIN ONLY
// =============================================

async function findEmployeeByBarcode(barcode) {
  const { data, error } = await supabase
    .from("employees")
    .select("id, employee_number, full_name, division, barcode, is_active")
    .eq("barcode", barcode)
    .eq("is_active", true)
    .limit(2);

  if (error) throw error;

  if (!data || data.length === 0) {
    return { employee: null, duplicate: false };
  }

  if (data.length > 1) {
    return { employee: null, duplicate: true };
  }

  return { employee: data[0], duplicate: false };
}

// ABSENSI MASUK BARCODE
router.post("/barcode/clock-in", requireAdmin, async (req, res) => {
  try {
    const barcode = String(req.body.barcode || "").trim();

    if (!barcode || barcode.length > 100) {
      return res.status(400).json({
        success: false,
        message: "Barcode tidak valid."
      });
    }

    const result = await findEmployeeByBarcode(barcode);

    if (result.duplicate) {
      return res.status(409).json({
        success: false,
        message: "Barcode terdaftar lebih dari satu kali. Periksa data karyawan."
      });
    }

    if (!result.employee) {
      return res.status(404).json({
        success: false,
        message: "Barcode tidak ditemukan atau karyawan tidak aktif."
      });
    }

    const employee = result.employee;
    const now = getJakartaDateTime();

    const status = now.time <= LATE_LIMIT
      ? "Hadir"
      : "Terlambat";

    const { data: existing, error: checkError } = await supabase
      .from("work_attendance")
      .select("id, clock_in, clock_out")
      .eq("employee_id", employee.id)
      .eq("attendance_date", now.date)
      .maybeSingle();

    if (checkError) throw checkError;

    if (existing && existing.clock_in) {
      return res.status(409).json({
        success: false,
        message: "Karyawan sudah melakukan absensi masuk hari ini."
      });
    }

    let attendance;
    let saveError;

    if (existing) {
      const result = await supabase
        .from("work_attendance")
        .update({
          clock_in: now.time,
          clock_in_method: "Barcode",
          status,
          updated_at: new Date().toISOString()
        })
        .eq("id", existing.id)
        .is("clock_in", null)
        .select()
        .maybeSingle();

      attendance = result.data;
      saveError = result.error;
    } else {
      const timestamp = new Date().toISOString();

      const result = await supabase
        .from("work_attendance")
        .insert({
          employee_id: employee.id,
          employee_number: employee.employee_number,
          employee_name: employee.full_name,
          division: employee.division,
          attendance_date: now.date,
          clock_in: now.time,
          clock_in_method: "Barcode",
          status,
          created_at: timestamp,
          updated_at: timestamp
        })
        .select()
        .maybeSingle();

      attendance = result.data;
      saveError = result.error;
    }

    if (saveError) {
      if (saveError.code === "23505") {
        return res.status(409).json({
          success: false,
          message: "Absensi masuk sudah tercatat."
        });
      }

      throw saveError;
    }

    if (!attendance) {
      return res.status(409).json({
        success: false,
        message: "Absensi masuk sudah diproses."
      });
    }

    return res.json({
      success: true,
      message: "Absensi masuk berhasil melalui Barcode.",
      employee: {
        id: employee.id,
        employee_number: employee.employee_number,
        full_name: employee.full_name,
        division: employee.division
      },
      attendance
    });

  } catch (error) {
    console.error("BARCODE CLOCK IN ERROR:", error.message);

    return res.status(500).json({
      success: false,
      message: "Gagal mencatat absensi masuk Barcode."
    });
  }
});

// ABSENSI PULANG BARCODE
router.post("/barcode/clock-out", requireAdmin, async (req, res) => {
  try {
    const barcode = String(req.body.barcode || "").trim();

    if (!barcode || barcode.length > 100) {
      return res.status(400).json({
        success: false,
        message: "Barcode tidak valid."
      });
    }

    const result = await findEmployeeByBarcode(barcode);

    if (result.duplicate) {
      return res.status(409).json({
        success: false,
        message: "Barcode terdaftar lebih dari satu kali. Periksa data karyawan."
      });
    }

    if (!result.employee) {
      return res.status(404).json({
        success: false,
        message: "Barcode tidak ditemukan atau karyawan tidak aktif."
      });
    }

    const employee = result.employee;
    const now = getJakartaDateTime();

    if (now.time < CLOCK_OUT_START) {
      return res.status(403).json({
        success: false,
        message: "Absensi pulang baru dapat dilakukan mulai pukul 17.00 WIB."
      });
    }

    const { data: existing, error: checkError } = await supabase
      .from("work_attendance")
      .select("id, clock_in, clock_out")
      .eq("employee_id", employee.id)
      .eq("attendance_date", now.date)
      .maybeSingle();

    if (checkError) throw checkError;

    if (!existing || !existing.clock_in) {
      return res.status(409).json({
        success: false,
        message: "Absensi masuk belum tercatat hari ini."
      });
    }

    if (existing.clock_out) {
      return res.status(409).json({
        success: false,
        message: "Absensi pulang sudah tercatat hari ini."
      });
    }

    const { data: attendance, error: updateError } = await supabase
      .from("work_attendance")
      .update({
        clock_out: now.time,
        clock_out_method: "Barcode",
        updated_at: new Date().toISOString()
      })
      .eq("id", existing.id)
      .is("clock_out", null)
      .select()
      .maybeSingle();

    if (updateError) throw updateError;

    if (!attendance) {
      return res.status(409).json({
        success: false,
        message: "Absensi pulang sudah diproses."
      });
    }

    return res.json({
      success: true,
      message: "Absensi pulang berhasil melalui Barcode.",
      employee: {
        id: employee.id,
        employee_number: employee.employee_number,
        full_name: employee.full_name,
        division: employee.division
      },
      attendance
    });

  } catch (error) {
    console.error("BARCODE CLOCK OUT ERROR:", error.message);

    return res.status(500).json({
      success: false,
      message: "Gagal mencatat absensi pulang Barcode."
    });
  }
});

// =============================================
// DISPLAY MONITOR - DATA ABSENSI TERBARU
// ADMIN ONLY - READ ONLY
// =============================================

router.get("/display/latest", requireAdmin, async (req, res) => {
  try {
    const now = getJakartaDateTime();

    const { data, error } = await supabase
      .from("work_attendance")
      .select(`
        id,
        employee_number,
        employee_name,
        division,
        attendance_date,
        clock_in,
        clock_out,
        clock_in_method,
        clock_out_method,
        status,
        updated_at
      `)
      .eq("attendance_date", now.date)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) throw error;

    if (!data) {
      return res.json({
        success: true,
        attendance: null
      });
    }

    const isClockOut = Boolean(data.clock_out);

    return res.json({
      success: true,
      attendance: {
        id: data.id,
        employeeNumber: data.employee_number,
        employeeName: data.employee_name,
        division: data.division,
        date: data.attendance_date,
        type: isClockOut ? "clock-out" : "clock-in",
        time: isClockOut ? data.clock_out : data.clock_in,
        method: isClockOut
          ? data.clock_out_method
          : data.clock_in_method,
        status: data.status,
        updatedAt: data.updated_at
      }
    });

  } catch (error) {
    console.error("DISPLAY LATEST ERROR:", error.message);

    return res.status(500).json({
      success: false,
      message: "Gagal mengambil data display absensi."
    });
  }
});

module.exports = router;
