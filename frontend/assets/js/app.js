﻿
const API_URL = (
  window.location.hostname === "localhost" ||
  window.location.hostname === "127.0.0.1"
) && ["5500", "5501"].includes(window.location.port)
  ? "http://localhost:3000/api"
  : "/api";
const MODEL_PATH = "./models";


let accessToken = null;

// =============================================
// BOTAX - KOMUNIKASI ADMIN KE DISPLAY
// =============================================

const displayChannel = new BroadcastChannel("botax-attendance-display");

function syncDisplayAdminSession() {
  if (loginRole === "admin" && accessToken) {
    displayChannel.postMessage({
      type: "ADMIN_SESSION",
      token: accessToken
    });
  }
}

function clearDisplayAdminSession() {
  displayChannel.postMessage({
    type: "ADMIN_LOGOUT"
  });
}
displayChannel.addEventListener("message", (event) => {
  if (event.data?.type === "DISPLAY_REQUEST") {
    syncDisplayAdminSession();
  }
});

let employees = [];
let previewRows = [];
let selectedFile = null;

let loginRole = "admin";
let currentEmployee = null;
let employeeAttendance = [];

// Face Recognition
let faceModelsLoaded = false;
let faceModelsLoading = false;
let faceCameraStream = null;
let faceCameraActive = false;
// Face Recognition - Automatic Detection
let faceDetectionTimer = null;
let faceDetectionBusy = false;
let pendingFaceDescriptor = null;
let pendingFaceEmployee = null;
let faceRecognitionCooldown = false;

const $ = (id) => document.getElementById(id);

// =============================================
// HELPER
// =============================================

function showMessage(element, message, type = "") {
  if (!element) return;
  element.textContent = message;
  element.className = `message ${type}`;
}

function setText(id, value) {
  const element = $(id);
  if (element) element.textContent = value ?? "-";
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[character]);
}

async function apiRequest(path, options = {}) {
  const headers = { ...(options.headers || {}) };

  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers
  });

  const result = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(result.message || "Terjadi kesalahan pada server.");
  }

  return result;
}

function formatDate(dateValue) {
  if (!dateValue) return "-";

  const parts = String(dateValue).slice(0, 10).split("-");

  if (parts.length !== 3) return dateValue;

  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function formatTime(timeValue) {
  if (!timeValue) return "-";
  return String(timeValue).slice(0, 5);
}

function getTodayDate() {
  const now = new Date();

  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(now);

  const values = {};

  parts.forEach((part) => {
    values[part.type] = part.value;
  });

  return `${values.year}-${values.month}-${values.day}`;
}

// =============================================
// PILIH PORTAL LOGIN
// =============================================

function setLoginRole(role) {
  loginRole = role;

  $("adminLoginTab")?.classList.toggle("active", role === "admin");
  $("employeeLoginTab")?.classList.toggle("active", role === "employee");

  const identityInput = $("email");

  if (role === "admin") {
    setText("loginAccessLabel", "ADMINISTRATOR ACCESS");
    setText("loginEyebrow", "ADMIN PORTAL");
    setText("loginHeading", "Selamat Datang Kembali");
    setText(
      "loginDescription",
      "Masuk untuk mengelola data dan aktivitas karyawan BOTAX."
    );
    setText("loginIdentityLabel", "Email Administrator");
    setText("loginIdentityIcon", "@");
    setText("loginButtonText", "Masuk Dashboard");
    setText(
      "loginFooterText",
      "Khusus administrator BOTAX Consulting Indonesia."
    );

    if (identityInput) {
      identityInput.type = "email";
      identityInput.placeholder = "nama@email.com";
      identityInput.autocomplete = "username";
    }
  } else {
    setText("loginAccessLabel", "EMPLOYEE ACCESS");
    setText("loginEyebrow", "EMPLOYEE PORTAL");
    setText("loginHeading", "Selamat Datang");
    setText(
      "loginDescription",
      "Masuk menggunakan ID karyawan dan password Anda."
    );
    setText("loginIdentityLabel", "ID Karyawan");
    setText("loginIdentityIcon", "ID");
    setText("loginButtonText", "Masuk Portal Karyawan");
    setText(
      "loginFooterText",
      "Gunakan ID karyawan yang telah diberikan oleh administrator."
    );

    if (identityInput) {
      identityInput.type = "text";
      identityInput.placeholder = "Contoh: BCI001";
      identityInput.autocomplete = "username";
    }
  }

  showMessage($("loginMessage"), "");
}

$("adminLoginTab")?.addEventListener("click", () => {
  setLoginRole("admin");
});

$("employeeLoginTab")?.addEventListener("click", () => {
  setLoginRole("employee");
});

// =============================================
// LOGIN ADMIN DAN KARYAWAN
// =============================================

$("loginForm")?.addEventListener("submit", async (event) => {
  event.preventDefault();

  const button = $("loginButton");
  const identity = $("email").value.trim();
  const password = $("password").value;

  button.disabled = true;
  setText("loginButtonText", "Memproses...");

  showMessage($("loginMessage"), "");

  try {
    const payload = loginRole === "admin"
      ? {
          role: "admin",
          email: identity,
          password
        }
      : {
          role: "employee",
          employeeNumber: identity,
          password
        };

    const result = await apiRequest("/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });

    if (!result.success || !result.session?.access_token) {
      throw new Error(result.message || "Login gagal.");
    }

    if (result.user?.role !== loginRole) {
      throw new Error(
        loginRole === "admin"
          ? "Akun ini bukan administrator."
          : "Akun ini bukan akun karyawan."
      );
    }

    accessToken = result.session.access_token;

// Kirim sesi admin ke halaman display
if (loginRole === "admin") {
  syncDisplayAdminSession();
}

$("loginPage")?.classList.add("hidden");

    if (loginRole === "admin") {
      $("adminPage")?.classList.remove("hidden");
      $("employeePage")?.classList.add("hidden");

      setText(
        "adminName",
        result.user.display_name || "Administrator"
      );

      await loadEmployees();
      showPage("dashboard");
    } else {
      $("adminPage")?.classList.add("hidden");
      $("employeePage")?.classList.remove("hidden");

      await loadEmployeePortal();
      showEmployeePage("overview");
    }

  } catch (error) {
    showMessage($("loginMessage"), error.message, "error");
  } finally {
    button.disabled = false;

    setText(
      "loginButtonText",
      loginRole === "admin"
        ? "Masuk Dashboard"
        : "Masuk Portal Karyawan"
    );
  }
});

// =============================================
// NAVIGASI ADMIN
// =============================================

function showPage(page) {
  const pages = [
    "dashboard",
    "employees",
    "import",
    "barcode",
    "face"
  ];

  pages.forEach((name) => {
    const section = $(`${name}Section`);

    if (section) {
      section.classList.toggle("hidden", name !== page);
    }
  });

  document.querySelectorAll(".nav-item").forEach((button) => {
    button.classList.toggle(
      "active",
      button.dataset.page === page
    );
  });

  const titles = {
    dashboard: "Dashboard",
    employees: "Data Karyawan",
    import: "Import Excel",
    barcode: "Absensi Barcode",
    face: "Face Recognition"
  };

  setText("pageTitle", titles[page] || "Dashboard");

  if (page === "face") {
    initializeFacePage();
  } else {
    stopFaceCamera();
  }
}

document.querySelectorAll("[data-page]").forEach((button) => {
  button.addEventListener("click", () => {
    showPage(button.dataset.page);
  });
});

document.querySelectorAll("[data-goto]").forEach((button) => {
  button.addEventListener("click", () => {
    showPage(button.dataset.goto);
  });
});

// =============================================
// DATA KARYAWAN ADMIN
// =============================================

async function loadEmployees() {
  try {
    const result = await apiRequest("/employees");

    employees = Array.isArray(result.employees)
      ? result.employees
      : [];

    renderEmployees();
    renderDashboard();
    populateFaceEmployeeSelect();

  } catch (error) {
    console.error("Gagal mengambil data karyawan:", error);

    if ($("employeeTable")) {
      $("employeeTable").innerHTML = `
        <tr>
          <td colspan="8">${escapeHTML(error.message)}</td>
        </tr>
      `;
    }
  }
}

function renderDashboard() {
  const active = employees.filter((employee) => employee.is_active);
  const inactive = employees.filter((employee) => !employee.is_active);

  setText("totalEmployees", employees.length);
  setText("activeEmployees", active.length);
  setText("inactiveEmployees", inactive.length);

  $("recentEmployees").innerHTML = employees.slice(0, 5).map((employee, index) => `
    <tr>
      <td>${index + 1}</td>
      <td>${escapeHTML(employee.employee_number)}</td>
      <td>${escapeHTML(employee.full_name)}</td>
      <td>${escapeHTML(employee.division || "-")}</td>
      <td>${escapeHTML(employee.barcode)}</td>
      <td>${statusHTML(employee.is_active)}</td>
    </tr>
  `).join("") || `
    <tr><td colspan="6">Belum ada data karyawan.</td></tr>
  `;
}

function renderEmployees(list = employees) {
  $("employeeTable").innerHTML = list.map((employee, index) => `
    <tr>
      <td>${index + 1}</td>
      <td>${escapeHTML(employee.employee_number)}</td>
      <td>${escapeHTML(employee.full_name)}</td>
      <td>${escapeHTML(employee.division || "-")}</td>
      <td>${escapeHTML(employee.position || "-")}</td>
      <td>${escapeHTML(employee.barcode)}</td>
      <td>${statusHTML(employee.is_active)}</td>
      <td>
        <div class="action-buttons">
          <button
            class="action-button edit-button"
            data-action="edit"
            data-id="${escapeHTML(employee.id)}"
          >
            Edit
          </button>

          <button
            class="action-button status-button ${employee.is_active ? "" : "activate"}"
            data-action="status"
            data-id="${escapeHTML(employee.id)}"
          >
            ${employee.is_active ? "Nonaktifkan" : "Aktifkan"}
          </button>
        </div>
      </td>
    </tr>
  `).join("") || `
    <tr><td colspan="8">Belum ada data karyawan.</td></tr>
  `;
}

function statusHTML(active) {
  return active
    ? '<span class="status-active">Aktif</span>'
    : '<span class="status-inactive">Nonaktif</span>';
}

// =============================================
// PENCARIAN KARYAWAN
// =============================================

$("employeeSearch")?.addEventListener("input", (event) => {
  const keyword = event.target.value.toLowerCase();

  const filtered = employees.filter((employee) =>
    String(employee.employee_number).toLowerCase().includes(keyword) ||
    String(employee.full_name).toLowerCase().includes(keyword)
  );

  renderEmployees(filtered);
});

// =============================================
// MODAL TAMBAH DAN EDIT KARYAWAN
// =============================================

function openEmployeeModal(employee = null) {
  $("employeeForm").reset();
  showMessage($("employeeFormMessage"), "");

  const isEdit = Boolean(employee);

  setText(
    "employeeModalTitle",
    isEdit ? "Edit Data Karyawan" : "Tambah Karyawan"
  );

  $("editEmployeeId").value = employee?.id || "";
  $("formEmployeeNumber").value = employee?.employee_number || "";
  $("formEmployeeNumber").disabled = isEdit;

  setText(
    "employeeNumberHint",
    isEdit
      ? "ID Karyawan tidak dapat diubah."
      : "ID digunakan sebagai identitas login karyawan."
  );

  $("formFullName").value = employee?.full_name || "";
  $("formDivision").value = employee?.division || "";
  $("formPosition").value = employee?.position || "";

  $("passwordField").classList.toggle("hidden", isEdit);
  $("formPassword").required = !isEdit;

  setText(
    "saveEmployeeButton",
    isEdit ? "Simpan Perubahan" : "Simpan Karyawan"
  );

  $("employeeModal").classList.remove("hidden");
}

function closeEmployeeModal() {
  $("employeeModal").classList.add("hidden");
  $("employeeForm").reset();
  $("formEmployeeNumber").disabled = false;
}

$("addEmployeeButton")?.addEventListener("click", () => {
  openEmployeeModal();
});

$("closeEmployeeModal")?.addEventListener("click", closeEmployeeModal);
$("cancelEmployeeButton")?.addEventListener("click", closeEmployeeModal);

$("employeeModal")?.addEventListener("click", (event) => {
  if (event.target === $("employeeModal")) {
    closeEmployeeModal();
  }
});

// =============================================
// SIMPAN KARYAWAN BARU / EDIT KARYAWAN
// =============================================

$("employeeForm")?.addEventListener("submit", async (event) => {
  event.preventDefault();

  const button = $("saveEmployeeButton");
  const employeeId = $("editEmployeeId").value;
  const isEdit = Boolean(employeeId);

  const payload = {
    fullName: $("formFullName").value.trim(),
    division: $("formDivision").value.trim(),
    position: $("formPosition").value.trim()
  };

  if (!isEdit) {
    payload.employeeNumber = $("formEmployeeNumber").value.trim();
    payload.password = $("formPassword").value;
  }

  if (!payload.fullName) {
    showMessage(
      $("employeeFormMessage"),
      "Nama lengkap wajib diisi.",
      "error"
    );
    return;
  }

  if (!isEdit && payload.password.length < 8) {
    showMessage(
      $("employeeFormMessage"),
      "Password minimal 8 karakter.",
      "error"
    );
    return;
  }

  button.disabled = true;
  button.textContent = "Menyimpan...";

  try {
    const result = await apiRequest(
      isEdit
        ? `/employees/${encodeURIComponent(employeeId)}`
        : "/employees",
      {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      }
    );

    showMessage(
      $("employeeMessage"),
      result.message || "Data berhasil disimpan.",
      "success"
    );

    closeEmployeeModal();
    $("employeeSearch").value = "";

    await loadEmployees();

  } catch (error) {
    showMessage($("employeeFormMessage"), error.message, "error");
  } finally {
    button.disabled = false;
    button.textContent = isEdit
      ? "Simpan Perubahan"
      : "Simpan Karyawan";
  }
});

// =============================================
// EDIT DAN AKTIF / NONAKTIFKAN KARYAWAN
// =============================================

$("employeeTable")?.addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-action]");

  if (!button) return;

  const employeeId = button.dataset.id;
  const action = button.dataset.action;

  const employee = employees.find((item) => item.id === employeeId);

  if (!employee) {
    alert("Data karyawan tidak ditemukan.");
    return;
  }

  if (action === "edit") {
    openEmployeeModal(employee);
    return;
  }

  if (action === "status") {
    const nextStatus = !employee.is_active;

    const confirmation = confirm(
      nextStatus
        ? `Aktifkan kembali akun ${employee.full_name}?`
        : `Nonaktifkan akun ${employee.full_name}?`
    );

    if (!confirmation) return;

    button.disabled = true;

    try {
      const result = await apiRequest(
        `/employees/${encodeURIComponent(employeeId)}/status`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isActive: nextStatus })
        }
      );

      showMessage($("employeeMessage"), result.message, "success");
      await loadEmployees();

    } catch (error) {
      alert(error.message);
    }
  }
});

// =============================================
// IMPORT EXCEL - PREVIEW
// =============================================

$("excelFile")?.addEventListener("change", async (event) => {
  selectedFile = event.target.files[0];
  previewRows = [];

  $("previewArea").classList.add("hidden");
  showMessage($("importMessage"), "");

  if (!selectedFile) return;

  if (!/\.(xlsx|xls)$/i.test(selectedFile.name)) {
    showMessage(
      $("importMessage"),
      "Pilih file Excel .xlsx atau .xls.",
      "error"
    );
    return;
  }

  if (selectedFile.size > 5 * 1024 * 1024) {
    showMessage(
      $("importMessage"),
      "Ukuran file maksimal 5 MB.",
      "error"
    );
    return;
  }

  try {
    const buffer = await selectedFile.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: "array" });

    const sheet =
      workbook.Sheets["Data Karyawan"] ||
      workbook.Sheets[workbook.SheetNames[0]];

    const rows = XLSX.utils.sheet_to_json(sheet, {
      defval: "",
      raw: false
    });

    const requiredHeaders = [
      "employee_number",
      "full_name",
      "division",
      "position",
      "password"
    ];

    if (!rows.length) {
      throw new Error("File Excel tidak memiliki data karyawan.");
    }

    const headers = Object.keys(rows[0]);
    const missing = requiredHeaders.filter(
      (header) => !headers.includes(header)
    );

    if (missing.length) {
      throw new Error(
        "Kolom Excel tidak sesuai. Kolom yang kurang: " +
        missing.join(", ")
      );
    }

    const seen = new Set();

    previewRows = rows
      .filter((row) => row.employee_number || row.full_name)
      .map((row, index) => {
        const employeeNumber = String(row.employee_number).trim();
        const fullName = String(row.full_name).trim();
        const password = String(row.password);

        if (!/^[a-zA-Z0-9._-]+$/.test(employeeNumber)) {
          throw new Error(
            `Format ID Karyawan tidak valid pada baris ${index + 2}.`
          );
        }

        if (!fullName) {
          throw new Error(`Nama karyawan kosong pada baris ${index + 2}.`);
        }

        if (password.length < 8 || password.length > 72) {
          throw new Error(
            `Password harus 8â€“72 karakter pada baris ${index + 2}.`
          );
        }

        const key = employeeNumber.toLowerCase();

        if (seen.has(key)) {
          throw new Error(
            `ID Karyawan ${employeeNumber} duplikat di Excel.`
          );
        }

        seen.add(key);

        return {
          employee_number: employeeNumber,
          full_name: fullName,
          division: String(row.division || "").trim(),
          position: String(row.position || "").trim(),
          password
        };
      });

    if (!previewRows.length) {
      throw new Error("Tidak ada baris karyawan yang dapat diimport.");
    }

    setText(
      "previewCount",
      `${previewRows.length} data siap diperiksa`
    );

    $("previewTable").innerHTML = previewRows.map((row, index) => `
      <tr>
        <td>${index + 1}</td>
        <td>${escapeHTML(row.employee_number)}</td>
        <td>${escapeHTML(row.full_name)}</td>
        <td>${escapeHTML(row.division || "-")}</td>
        <td>${escapeHTML(row.position || "-")}</td>
      </tr>
    `).join("");

    $("previewArea").classList.remove("hidden");

  } catch (error) {
    selectedFile = null;
    previewRows = [];

    showMessage($("importMessage"), error.message, "error");
  }
});

// =============================================
// UPLOAD EXCEL KE BACKEND
// =============================================

$("uploadButton")?.addEventListener("click", async () => {
  if (!selectedFile || !previewRows.length) {
    showMessage(
      $("importMessage"),
      "Pilih dan periksa file Excel terlebih dahulu.",
      "error"
    );
    return;
  }

  const button = $("uploadButton");
  button.disabled = true;
  button.textContent = "Mengupload...";

  try {
    const formData = new FormData();
    formData.append("file", selectedFile);

    const result = await apiRequest("/import/employees", {
      method: "POST",
      body: formData
    });

    showMessage(
      $("importMessage"),
      result.message || "Proses import selesai.",
      "success"
    );

    $("previewArea").classList.add("hidden");
    $("excelFile").value = "";

    selectedFile = null;
    previewRows = [];

    await loadEmployees();
    showPage("employees");

  } catch (error) {
    showMessage($("importMessage"), error.message, "error");
  } finally {
    button.disabled = false;
    button.textContent = "Upload ke Database";
  }
});

// =============================================
// EMPLOYEE PORTAL - AMBIL DATA PROFIL
// =============================================

async function loadEmployeePortal() {
  try {
    const result = await apiRequest("/employee/me");

    if (!result.success || !result.employee) {
      throw new Error(result.message || "Data karyawan tidak ditemukan.");
    }

    currentEmployee = result.employee;

    employeeAttendance = Array.isArray(result.attendance)
      ? result.attendance
      : [];

    renderEmployeeProfile();
    renderEmployeeAttendance();

  } catch (error) {
    console.error("Gagal memuat Employee Portal:", error);

    alert(error.message);
    logout();
  }
}

// =============================================
// EMPLOYEE PORTAL - PROFIL
// =============================================

function renderEmployeeProfileBase() {
  if (!currentEmployee) return;

  const employee = currentEmployee;

  const fullName = employee.full_name || "Karyawan";
  const employeeNumber = employee.employee_number || "-";
  const division = employee.division || "-";
  const position = employee.position || "-";

  setText("employeeSidebarName", fullName);
  setText("employeeSidebarNumber", employeeNumber);
  setText("employeeTopName", fullName);

  setText("employeeProfileNumber", employeeNumber);
  setText("employeeProfileName", fullName);
  setText("employeeProfileDivision", division);
  setText("employeeProfilePosition", position);

  setText("employeeWelcomeName", fullName);
  setText("employeeCardName", fullName);
  setText("employeeCardNumber", employeeNumber);
  setText("employeeCardDivision", division);
  setText("employeeCardPosition", position);

  const initials = fullName
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join("");

  setText("employeeAvatar", initials || "K");
  setText("employeeTopAvatar", initials || "K");
  setText("employeeCardAvatar", initials || "K");

  setText("employeeDivisionStat", division);

  renderEmployeeBarcode(employee.barcode);
}

function renderEmployeeBarcode(barcode) {
  const barcodeValue = String(barcode || "").trim();

  setText(
    "employeeBarcodeNumber",
    barcodeValue || "Barcode belum tersedia"
  );

  setText(
    "employeeCardBarcodeText",
    barcodeValue || "Barcode belum tersedia"
  );

  const barcodeIds = [
    "employeeBarcodePreview",
    "employeeBarcodeCard"
  ];

  barcodeIds.forEach((id) => {
    const element = $(id);
    if (!element) return;

    element.innerHTML = "";

    if (!barcodeValue) return;

    if (typeof JsBarcode === "undefined") {
      console.error("Library JsBarcode belum dimuat.");
      return;
    }

    try {
      JsBarcode(element, barcodeValue, {
        format: "CODE128",
        lineColor: "#102A43",
        background: "#FFFFFF",
        width: 2,
        height: 65,
        displayValue: false,
        margin: 5
      });
    } catch (error) {
      console.error("Gagal membuat barcode:", error);
    }
  });
}

// =============================================
// EMPLOYEE PORTAL - STATUS KEHADIRAN
// =============================================

function renderEmployeeAttendance() {
  const today = getTodayDate();

  const todayAttendance = employeeAttendance.find((item) => {
    return String(item.attendance_date).slice(0, 10) === today;
  });

  setText("employeeTotalAttendance", employeeAttendance.length);

  setText(
    "employeeTodayStatus",
    todayAttendance
      ? (todayAttendance.status || "Sudah Absen")
      : "Belum Absen"
  );

  const recentAttendance = employeeAttendance.slice(0, 5);

  $("employeeRecentAttendance").innerHTML =
    recentAttendance.map((item) => `
      <tr>
        <td>${formatDate(item.attendance_date)}</td>
        <td>${formatTime(item.clock_in)}</td>
        <td>${formatTime(item.clock_out)}</td>
        <td>${escapeHTML(item.status || "-")}</td>
      </tr>
    `).join("") || `
      <tr><td colspan="4">Belum ada riwayat kehadiran.</td></tr>
    `;

  $("employeeAttendanceTable").innerHTML =
    employeeAttendance.map((item, index) => `
      <tr>
        <td>${index + 1}</td>
        <td>${formatDate(item.attendance_date)}</td>
        <td>${formatTime(item.clock_in)}</td>
        <td>${escapeHTML(item.clock_in_method || "-")}</td>
        <td>${formatTime(item.clock_out)}</td>
        <td>${escapeHTML(item.clock_out_method || "-")}</td>
        <td>${escapeHTML(item.status || "-")}</td>
      </tr>
    `).join("") || `
      <tr><td colspan="7">Belum ada riwayat kehadiran.</td></tr>
    `;

  setText(
    "employeeHistoryCount",
    `${employeeAttendance.length} data kehadiran`
  );
}

// =============================================
// EMPLOYEE PORTAL - NAVIGASI
// =============================================

function showEmployeePageBase(page) {
  const pages = ["overview", "identity", "history"];

  pages.forEach((name) => {
    const section = $(`employee${capitalize(name)}Section`);

    if (section) {
      section.classList.toggle("hidden", name !== page);
    }
  });

  document.querySelectorAll("[data-employee-page]").forEach((button) => {
    button.classList.toggle(
      "active",
      button.dataset.employeePage === page
    );
  });

  const titles = {
    overview: "Ringkasan",
    identity: "Kartu Identitas",
    history: "Riwayat Kehadiran"
  };

  setText("employeePageTitle", titles[page] || "Employee Portal");
}

function capitalize(value) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

document.querySelectorAll("[data-employee-page]").forEach((button) => {
  button.addEventListener("click", () => {
    showEmployeePage(button.dataset.employeePage);
  });
});

document.querySelectorAll("[data-employee-goto]").forEach((button) => {
  button.addEventListener("click", () => {
    showEmployeePage(button.dataset.employeeGoto);
  });
});

// =============================================
// FACE RECOGNITION - INISIALISASI HALAMAN
// =============================================

async function initializeFacePage() {
  showMessage($("faceMessage"), "");

  populateFaceEmployeeSelect();

  try {
    await loadFaceModels();

    if (faceCameraActive) {
      updateFaceButtons();
      startAutomaticFaceDetection();
    }

  } catch (error) {
    console.error("Face model error:", error);

    setText("faceCameraStatus", "Model belum siap");

    showMessage(
      $("faceMessage"),
      error.message,
      "error"
    );
  }
}

// =============================================
// FACE RECOGNITION - MEMUAT MODEL
// =============================================

async function loadFaceModels() {
  if (faceModelsLoaded) return;

  if (faceModelsLoading) {
    while (faceModelsLoading) {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }

    if (faceModelsLoaded) return;
  }

  if (!window.faceapi) {
    throw new Error(
      "Library Face Recognition tidak berhasil dimuat. Periksa koneksi internet."
    );
  }

  faceModelsLoading = true;

  setText("faceCameraStatus", "Memuat model pengenalan wajah...");

  try {
    await Promise.all([
      faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_PATH),
      faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_PATH),
      faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_PATH)
    ]);

    faceModelsLoaded = true;

    setText("faceCameraStatus", "Model pengenalan wajah siap");

  } catch (error) {
    throw new Error(
      "Model Face Recognition tidak ditemukan. Pastikan folder frontend/models berisi file model yang diperlukan."
    );
  } finally {
    faceModelsLoading = false;
  }
}

// =============================================
// FACE RECOGNITION - DAFTAR KARYAWAN
// =============================================

function populateFaceEmployeeSelect() {
  const select = $("faceEmployeeSelect");
  if (!select) return;

  const previousValue = select.value;

  const activeEmployees = employees.filter(
    (employee) => employee.is_active
  );

  select.innerHTML = `
    <option value="">Pilih karyawan...</option>
    ${activeEmployees.map((employee) => `
      <option value="${escapeHTML(employee.id)}">
        ${escapeHTML(employee.employee_number)} - ${escapeHTML(employee.full_name)}
      </option>
    `).join("")}
  `;

  if (
    previousValue &&
    activeEmployees.some((employee) => employee.id === previousValue)
  ) {
    select.value = previousValue;
  }

  updateFaceButtons();
}

$("faceEmployeeSelect")?.addEventListener("change", async () => {
  await checkFaceRegistrationStatus();
  updateFaceButtons();
});

async function checkFaceRegistrationStatus() {
  const employeeId = $("faceEmployeeSelect")?.value;

  if (!employeeId) {
    setText(
      "faceRegistrationStatus",
      "Pilih karyawan terlebih dahulu."
    );
    return;
  }

  setText(
    "faceRegistrationStatus",
    "Memeriksa status registrasi..."
  );

  try {
    const result = await apiRequest(
      `/face-attendance/status/${encodeURIComponent(employeeId)}`
    );

    const registered = Boolean(
      result.registered ??
      result.isRegistered ??
      result.hasFace ??
      result.faceRegistered
    );

    setText(
      "faceRegistrationStatus",
      registered
        ? "Wajah karyawan sudah terdaftar."
        : "Wajah karyawan belum terdaftar."
    );

  } catch (error) {
    setText(
      "faceRegistrationStatus",
      `Tidak dapat memeriksa status: ${error.message}`
    );
  }
}

// =============================================
// FACE RECOGNITION - PILIH KAMERA
// =============================================

async function loadAvailableCameras() {
  const select = $("faceCameraSelect");
  if (!select) return;

  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error(
      "Browser tidak mendukung kamera. Gunakan localhost atau HTTPS."
    );
  }

  try {
    const devices = await navigator.mediaDevices.enumerateDevices();

    const cameras = devices.filter(
      (device) => device.kind === "videoinput"
    );

    const previousValue = select.value;

    select.innerHTML = `
      <option value="">Pilih kamera...</option>
      ${cameras.map((camera, index) => `
        <option value="${escapeHTML(camera.deviceId)}">
          ${escapeHTML(camera.label || `Kamera ${index + 1}`)}
        </option>
      `).join("")}
    `;

    if (
      previousValue &&
      cameras.some((camera) => camera.deviceId === previousValue)
    ) {
      select.value = previousValue;
    }

    if (!select.value && cameras.length) {
      select.selectedIndex = 1;
    }

    if (!cameras.length) {
      select.innerHTML = `
        <option value="">Kamera tidak ditemukan</option>
      `;
    }

  } catch (error) {
    console.error("Gagal membaca kamera:", error);
    throw new Error("Tidak dapat membaca daftar kamera.");
  }
}

// =============================================
// FACE RECOGNITION - AKTIFKAN KAMERA
// =============================================

async function startFaceCamera() {
  if (faceCameraActive) return;

  const button = $("startFaceCamera");
  button.disabled = true;
  button.textContent = "Mengaktifkan...";

  try {
    await loadFaceModels();

    let deviceId = $("faceCameraSelect")?.value;

    const constraints = {
      audio: false,
      video: deviceId
        ? {
            deviceId: { exact: deviceId },
            width: { ideal: 1280 },
            height: { ideal: 720 }
          }
        : {
            width: { ideal: 1280 },
            height: { ideal: 720 },
            facingMode: "user"
          }
    };

    faceCameraStream = await navigator.mediaDevices.getUserMedia(
      constraints
    );

    const video = $("faceVideo");

    video.srcObject = faceCameraStream;

    await video.play();

    faceCameraActive = true;

    $("faceCameraPlaceholder")?.classList.add("hidden");

    setText("faceCameraStatus", "Kamera aktif dan siap digunakan");

    await loadAvailableCameras();

    const activeTrack = faceCameraStream.getVideoTracks()[0];
    const activeDeviceId = activeTrack?.getSettings()?.deviceId;

    if (activeDeviceId && $("faceCameraSelect")) {
      $("faceCameraSelect").value = activeDeviceId;
    }

    updateFaceButtons();
clearPendingFace();
startAutomaticFaceDetection();
showMessage($("faceMessage"), "");

  } catch (error) {
    stopFaceCamera();

    let message = error.message;

    if (error.name === "NotAllowedError") {
      message = "Izin kamera ditolak. Izinkan akses kamera pada browser.";
    } else if (error.name === "NotFoundError") {
      message = "Kamera tidak ditemukan. Periksa koneksi webcam.";
    } else if (error.name === "NotReadableError") {
      message = "Kamera sedang digunakan aplikasi lain.";
    }

    showMessage($("faceMessage"), message, "error");

    setText("faceCameraStatus", "Kamera gagal diaktifkan");

  } finally {
    button.disabled = false;
    button.textContent = "Aktifkan Kamera";
  }
}

// =============================================
// FACE RECOGNITION - MATIKAN KAMERA
// =============================================


function stopFaceCamera() {
  // Hentikan deteksi otomatis
  if (faceDetectionTimer) {
    clearInterval(faceDetectionTimer);
    faceDetectionTimer = null;
  }

  // Hentikan kamera
  if (faceCameraStream) {
    faceCameraStream.getTracks().forEach((track) => {
      track.stop();
    });
  }

  faceRecognitionCooldown = false;

  // Hapus data wajah yang menunggu konfirmasi
  clearPendingFace();

  faceCameraStream = null;
  faceCameraActive = false;

  const video = $("faceVideo");

  if (video) {
    video.pause();
    video.srcObject = null;
  }

  const canvas = $("faceCanvas");

  if (canvas) {
    const context = canvas.getContext("2d");
    context?.clearRect(0, 0, canvas.width, canvas.height);
  }

  $("faceCameraPlaceholder")?.classList.remove("hidden");

  setText("faceCameraStatus", "Kamera belum diaktifkan");
  setText("faceDetectionStatus", "Kamera belum aktif. Aktifkan kamera untuk memulai deteksi otomatis.");

  updateFaceButtons();
}

$("startFaceCamera")?.addEventListener("click", startFaceCamera);

$("stopFaceCamera")?.addEventListener("click", stopFaceCamera);

$("faceCameraSelect")?.addEventListener("change", async () => {
  if (!faceCameraActive) return;

  stopFaceCamera();
  await startFaceCamera();
});

// =============================================
// FACE RECOGNITION - STATUS TOMBOL
// =============================================

function updateFaceButtons() {
  const cameraReady = faceCameraActive && faceModelsLoaded;
  const selectedEmployee = Boolean($("faceEmployeeSelect")?.value);

  if ($("registerFaceButton")) {
    $("registerFaceButton").disabled =
      !cameraReady || !selectedEmployee;
  }

  if ($("scanFaceButton")) {
    $("scanFaceButton").disabled = !cameraReady;
  }

  if ($("confirmFaceAttendanceButton")) {
  $("confirmFaceAttendanceButton").disabled =
    !cameraReady || !pendingFaceEmployee;
}

  if ($("startFaceCamera")) {
    $("startFaceCamera").disabled = faceCameraActive;
  }

  if ($("stopFaceCamera")) {
    $("stopFaceCamera").disabled = !faceCameraActive;
  }
}

// =============================================
// FACE RECOGNITION - AMBIL DESCRIPTOR
// =============================================

async function captureFaceDescriptor() {
  if (!faceCameraActive || !faceModelsLoaded) {
    throw new Error("Aktifkan kamera dan tunggu model siap.");
  }

  const video = $("faceVideo");

  if (
    !video ||
    video.readyState < 2 ||
    !video.videoWidth ||
    !video.videoHeight
  ) {
    throw new Error("Video kamera belum siap.");
  }

  const detection = await faceapi
    .detectSingleFace(
      video,
      new faceapi.TinyFaceDetectorOptions({
        inputSize: 416,
        scoreThreshold: 0.5
      })
    )
    .withFaceLandmarks()
    .withFaceDescriptor();

  if (!detection) {
    throw new Error(
      "Wajah tidak terdeteksi. Posisikan wajah di depan kamera."
    );
  }

  return Array.from(detection.descriptor);
}

// =============================================
// FACE RECOGNITION - REGISTRASI BEBERAPA SAMPEL
// =============================================

async function captureAverageDescriptor() {
  const samples = [];
  const totalSamples = 3;

  for (let index = 0; index < totalSamples; index++) {
    setText(
      "faceCameraStatus",
      `Mengambil sampel wajah ${index + 1} dari ${totalSamples}...`
    );

    const descriptor = await captureFaceDescriptor();

    samples.push(descriptor);

    if (index < totalSamples - 1) {
      await new Promise((resolve) => setTimeout(resolve, 700));
    }
  }

  const average = new Array(128).fill(0);

  samples.forEach((sample) => {
    sample.forEach((value, index) => {
      average[index] += value / totalSamples;
    });
  });

  return average;
}

// =============================================
// FACE RECOGNITION - DAFTARKAN WAJAH
// =============================================

$("registerFaceButton")?.addEventListener("click", async () => {
  const employeeId = $("faceEmployeeSelect")?.value;

  if (!employeeId) {
    showMessage(
      $("faceMessage"),
      "Pilih karyawan terlebih dahulu.",
      "error"
    );
    return;
  }

  if (!faceCameraActive) {
    showMessage(
      $("faceMessage"),
      "Aktifkan kamera terlebih dahulu.",
      "error"
    );
    return;
  }

  const employee = employees.find(
    (item) => item.id === employeeId
  );

  if (!employee) {
    showMessage(
      $("faceMessage"),
      "Data karyawan tidak ditemukan.",
      "error"
    );
    return;
  }

  const button = $("registerFaceButton");

  button.disabled = true;
  button.textContent = "Mengambil Sampel...";

  try {
    showMessage(
      $("faceMessage"),
      "Pastikan wajah karyawan terlihat jelas dan menghadap kamera."
    );

    const descriptor = await captureAverageDescriptor();

    button.textContent = "Menyimpan Wajah...";

    const result = await apiRequest(
      `/face-attendance/register/${encodeURIComponent(employeeId)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ descriptor })
      }
    );

    setText(
      "faceRegistrationStatus",
      "Wajah karyawan berhasil didaftarkan."
    );

    renderFaceResult(
      employee,
      "Registrasi wajah berhasil",
      "success"
    );

    showMessage(
      $("faceMessage"),
      result.message || `Registrasi wajah ${employee.full_name} berhasil.`,
      "success"
    );

    setText("faceCameraStatus", "Kamera aktif dan siap digunakan");

  } catch (error) {
    showMessage($("faceMessage"), error.message, "error");
    setText("faceCameraStatus", "Kamera aktif");
  } finally {
    button.textContent = "Daftarkan Wajah";
    updateFaceButtons();
  }
});


 // =============================================
 // FACE RECOGNITION - DETEKSI OTOMATIS & ABSENSI
 // =============================================

function clearPendingFace() {
  pendingFaceDescriptor = null;
  pendingFaceEmployee = null;

  const pendingInfo = $("facePendingInfo");

  if (pendingInfo) {
    pendingInfo.textContent = "Wajah karyawan belum dikenali.";
    pendingInfo.classList.add("hidden");
  }

  if ($("confirmFaceAttendanceButton")) {
    $("confirmFaceAttendanceButton").disabled = true;
  }
}

function startAutomaticFaceDetection() {
  if (faceDetectionTimer) {
    clearInterval(faceDetectionTimer);
  }

  setText("faceDetectionStatus", "Mencari wajah secara otomatis...");

  detectFaceAutomatically(false);

  faceDetectionTimer = setInterval(() => {
    detectFaceAutomatically(false);
  }, 1800);
}

async function detectFaceAutomatically(showErrors = false) {
  if (
    !faceCameraActive ||
    !faceModelsLoaded ||
    faceDetectionBusy ||
    faceRecognitionCooldown ||
    pendingFaceEmployee
  ) {
    return;
  }

  faceDetectionBusy = true;

  try {
    const descriptor = await captureFaceDescriptor();

    const result = await apiRequest("/face-attendance/recognize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ descriptor })
    });
    // Abaikan hasil jika kamera sudah dimatikan
if (!faceCameraActive) {
  return;
}

    if (!result.success || !result.employee) {
      throw new Error("Wajah belum berhasil dikenali.");
    }

    pendingFaceDescriptor = descriptor;
    pendingFaceEmployee = result.employee;

    const pendingInfo = $("facePendingInfo");

    if (pendingInfo) {
      pendingInfo.textContent =
        `Karyawan terdeteksi: ${result.employee.full_name} ` +
        `(${result.employee.employee_number}). Silakan konfirmasi absensi.`;

      pendingInfo.classList.remove("hidden");
    }

    renderFaceResult(
      result.employee,
      "Wajah Berhasil Dikenali",
      "success"
    );

    setText(
      "faceDetectionStatus",
      "Wajah dikenali. Menunggu konfirmasi Administrator."
    );

    setText("faceCameraStatus", "Wajah karyawan terdeteksi");

    showMessage(
      $("faceMessage"),
      "Identitas karyawan berhasil dikenali. Periksa data sebelum mengonfirmasi.",
      "success"
    );

    if ($("confirmFaceAttendanceButton")) {
      $("confirmFaceAttendanceButton").disabled = false;
    }

  } catch (error) {
    clearPendingFace();

    setText(
      "faceDetectionStatus",
      "Mencari wajah secara otomatis..."
    );

    if (showErrors) {
      renderFaceError(error.message);

      showMessage(
        $("faceMessage"),
        error.message,
        "error"
      );
    }

  } finally {
    faceDetectionBusy = false;
  }
}

// Tombol deteksi manual (opsional)
$("scanFaceButton")?.addEventListener("click", async () => {
  if (!faceCameraActive) {
    showMessage(
      $("faceMessage"),
      "Aktifkan kamera terlebih dahulu.",
      "error"
    );
    return;
  }

  const button = $("scanFaceButton");

  button.disabled = true;
  button.textContent = "Mengenali Wajah...";

  await detectFaceAutomatically(true);

  button.textContent = "Deteksi Wajah Sekarang";
  updateFaceButtons();
});

// Konfirmasi absensi oleh Administrator
$("confirmFaceAttendanceButton")?.addEventListener(
  "click",
  async () => {
    if (!pendingFaceEmployee || !faceCameraActive) {
      showMessage(
        $("faceMessage"),
        "Belum ada wajah karyawan yang dikenali.",
        "error"
      );
      return;
    }

    const button = $("confirmFaceAttendanceButton");
    const mode = $("faceAttendanceMode")?.value;
    const expectedEmployeeId = pendingFaceEmployee.id;

    button.disabled = true;
    button.textContent = "Memproses Absensi...";

    try {
      showMessage(
        $("faceMessage"),
        "Memverifikasi ulang wajah sebelum menyimpan absensi..."
      );

      // Ambil descriptor terbaru dari kamera
      const descriptor = await captureFaceDescriptor();

      // Verifikasi ulang identitas di server
      const verification = await apiRequest(
        "/face-attendance/recognize",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ descriptor })
        }
      );

      if (
        !verification.success ||
        !verification.employee ||
        verification.employee.id !== expectedEmployeeId
      ) {
        throw new Error(
          "Wajah yang berada di depan kamera berbeda dari karyawan yang akan dikonfirmasi. Silakan deteksi ulang."
        );
      }

      // Simpan absensi hanya setelah konfirmasi admin
      const endpoint = mode === "clock-out"
        ? "/face-attendance/clock-out"
        : "/face-attendance/clock-in";

      const result = await apiRequest(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ descriptor })
      });

      if (!result.employee) {
        throw new Error(
          "Server tidak mengembalikan identitas karyawan."
        );
      }

      const attendanceType = mode === "clock-out"
        ? "Absensi pulang berhasil"
        : "Absensi masuk berhasil";

      renderFaceResult(
        result.employee,
        attendanceType,
        "success",
        result.attendance || {}
      );

      showMessage(
        $("faceMessage"),
        result.message || attendanceType,
        "success"
      );

      clearPendingFace();

      setText(
        "faceDetectionStatus",
        "Absensi berhasil. Kamera siap mendeteksi karyawan berikutnya."
      );

      setText(
        "faceCameraStatus",
        "Kamera aktif dan siap digunakan"
      );

      // Beri jeda agar karyawan yang sama tidak langsung diproses lagi
      faceRecognitionCooldown = true;

      setTimeout(() => {
        faceRecognitionCooldown = false;
      }, 2500);

    } catch (error) {
      clearPendingFace();

      renderFaceError(error.message);

      showMessage(
        $("faceMessage"),
        error.message,
        "error"
      );

      setText(
        "faceDetectionStatus",
        "Mencari wajah secara otomatis..."
      );

    } finally {
      button.textContent = "Konfirmasi Absensi";
      updateFaceButtons();
    }
  }
);

// =============================================
// FACE RECOGNITION - TAMPILKAN HASIL
// =============================================

// =============================================
// FACE RECOGNITION - TAMPILKAN HASIL
// =============================================

function renderFaceResult(
  employee,
  title,
  type = "success",
  attendance = {}
) {
  const container = $("faceResultContent");
  if (!container) return;

  const fullName = employee.full_name || employee.name || "-";
  const employeeNumber = employee.employee_number || "-";
  const division = employee.division || "-";

  const clockIn = attendance.clock_in || "-";
  const clockOut = attendance.clock_out || "-";
  const status = attendance.status || "-";

  container.innerHTML = `
    <div class="face-result-card">

      <div class="face-result-status ${type}">
        ${escapeHTML(title)}
      </div>

      <div class="face-result-details">

        <div>
          <small>NAMA KARYAWAN</small>
          <strong>${escapeHTML(fullName)}</strong>
        </div>

        <div>
          <small>ID KARYAWAN</small>
          <strong>${escapeHTML(employeeNumber)}</strong>
        </div>

        <div>
          <small>DIVISI</small>
          <strong>${escapeHTML(division)}</strong>
        </div>

        <div>
          <small>JAM MASUK</small>
          <strong>${escapeHTML(formatTime(clockIn))}</strong>
        </div>

        <div>
          <small>JAM PULANG</small>
          <strong>${escapeHTML(formatTime(clockOut))}</strong>
        </div>

        <div>
          <small>STATUS KEHADIRAN</small>
          <strong>${escapeHTML(status)}</strong>
        </div>

      </div>
    </div>
  `;
}

function renderFaceError(message) {
  const container = $("faceResultContent");
  if (!container) return;

  container.innerHTML = `
    <div class="face-result-empty">
      <span>!</span>
      <strong>Proses Tidak Berhasil</strong>
      <small>${escapeHTML(message)}</small>
    </div>
  `;
}

// =============================================
// LOGOUT
// =============================================

function logout() {
  stopFaceCamera();
  stopEmployeeFaceCamera();

  // Hanya logout admin yang boleh menghapus sesi Display admin.
  if (loginRole === "admin") {
    clearDisplayAdminSession();
  }

  accessToken = null;
  employees = [];
  previewRows = [];
  selectedFile = null;

  currentEmployee = null;
  employeeAttendance = [];

  $("adminPage")?.classList.add("hidden");
  $("employeePage")?.classList.add("hidden");
  $("loginPage")?.classList.remove("hidden");

  $("loginForm")?.reset();

  if ($("excelFile")) {
    $("excelFile").value = "";
  }

  showMessage($("loginMessage"), "");

  setLoginRole("admin");
}
// =============================================
// INISIALISASI
// =============================================

setLoginRole("admin");

// =============================================
// EMPLOYEE PORTAL - FOTO PROFIL & FACE ID
// =============================================

let selectedEmployeePhotoFile = null;
let employeeFaceCameraStream = null;
let employeeFaceCameraActive = false;

// Simpan fungsi lama agar fitur sebelumnya tetap berjalan.
const originalRenderEmployeeProfile = renderEmployeeProfileBase;
const originalShowEmployeePage = showEmployeePageBase;

// =============================================
// FOTO PROFIL - TAMPILKAN FOTO
// =============================================

function renderEmployeeProfile() {
  originalRenderEmployeeProfile();

  if (!currentEmployee) return;

  const photo = $("employeeProfilePhoto");
  const placeholder = $("employeeProfilePhotoPlaceholder");

  const photoUrl = currentEmployee.profile_photo_url;

  if (photo) {
    if (photoUrl) {
      photo.src = photoUrl;
      photo.classList.remove("hidden");

      photo.onerror = () => {
        photo.classList.add("hidden");
        placeholder?.classList.remove("hidden");
      };

      placeholder?.classList.add("hidden");
    } else {
      photo.removeAttribute("src");
      photo.classList.add("hidden");
      placeholder?.classList.remove("hidden");
    }
  }

  setText(
    "employeePhotoName",
    currentEmployee.full_name || "Karyawan"
  );

  setText(
    "employeePhotoNumber",
    currentEmployee.employee_number || "-"
  );

  if ($("deleteEmployeePhoto")) {
    $("deleteEmployeePhoto").disabled = !photoUrl;
  }
}

// =============================================
// FOTO PROFIL - PILIH FILE
// =============================================

$("chooseEmployeePhoto")?.addEventListener("click", () => {
  $("employeeProfilePhotoInput")?.click();
});

$("employeeProfilePhotoInput")?.addEventListener("change", (event) => {
  const file = event.target.files?.[0];

  selectedEmployeePhotoFile = null;

  if (!file) return;

  const allowedTypes = [
    "image/jpeg",
    "image/png",
    "image/webp"
  ];

  if (!allowedTypes.includes(file.type)) {
    showMessage(
      $("employeePhotoMessage"),
      "Format foto harus JPG, PNG, atau WEBP.",
      "error"
    );

    event.target.value = "";
    return;
  }

  if (file.size > 5 * 1024 * 1024) {
    showMessage(
      $("employeePhotoMessage"),
      "Ukuran foto maksimal 5 MB.",
      "error"
    );

    event.target.value = "";
    return;
  }

  selectedEmployeePhotoFile = file;

  const preview = $("employeeProfilePhoto");
  const placeholder = $("employeeProfilePhotoPlaceholder");

  if (preview) {
    const objectUrl = URL.createObjectURL(file);

    preview.onload = () => URL.revokeObjectURL(objectUrl);
    preview.src = objectUrl;
    preview.classList.remove("hidden");

    placeholder?.classList.add("hidden");
  }

  showMessage(
    $("employeePhotoMessage"),
    "Foto berhasil dipilih. Klik Simpan Foto untuk mengunggah.",
    "success"
  );
});

// =============================================
// FOTO PROFIL - UPLOAD
// =============================================

$("uploadEmployeePhoto")?.addEventListener("click", async () => {
  if (!selectedEmployeePhotoFile) {
    showMessage(
      $("employeePhotoMessage"),
      "Pilih foto terlebih dahulu.",
      "error"
    );
    return;
  }

  const button = $("uploadEmployeePhoto");

  button.disabled = true;
  button.textContent = "Mengunggah...";

  try {
    const formData = new FormData();

    formData.append("photo", selectedEmployeePhotoFile);

    const result = await apiRequest("/employee/profile-photo", {
      method: "POST",
      body: formData
    });

    if (result.employee) {
      currentEmployee = {
        ...currentEmployee,
        ...result.employee
      };
    }

    if (result.profile_photo_url) {
      currentEmployee.profile_photo_url = result.profile_photo_url;
    }

    if (result.photo_url) {
      currentEmployee.profile_photo_url = result.photo_url;
    }

    selectedEmployeePhotoFile = null;

    if ($("employeeProfilePhotoInput")) {
      $("employeeProfilePhotoInput").value = "";
    }

    // Ambil ulang data profil agar URL foto terbaru digunakan.
    const refreshed = await apiRequest("/employee/me");

    if (refreshed.employee) {
      currentEmployee = refreshed.employee;
    }

    renderEmployeeProfile();

    showMessage(
      $("employeePhotoMessage"),
      result.message || "Foto profil berhasil disimpan.",
      "success"
    );

  } catch (error) {
    showMessage(
      $("employeePhotoMessage"),
      error.message,
      "error"
    );
  } finally {
    button.disabled = false;
    button.textContent = "Simpan Foto";
  }
});

// =============================================
// FOTO PROFIL - HAPUS
// =============================================

$("deleteEmployeePhoto")?.addEventListener("click", async () => {
  if (!currentEmployee?.profile_photo_url) return;

  const confirmation = confirm(
    "Apakah kamu yakin ingin menghapus foto profil?"
  );

  if (!confirmation) return;

  const button = $("deleteEmployeePhoto");

  button.disabled = true;
  button.textContent = "Menghapus...";

  try {
    const result = await apiRequest("/employee/profile-photo", {
      method: "DELETE"
    });

    currentEmployee.profile_photo_url = null;
    currentEmployee.profile_photo_path = null;

    selectedEmployeePhotoFile = null;

    if ($("employeeProfilePhotoInput")) {
      $("employeeProfilePhotoInput").value = "";
    }

    renderEmployeeProfile();

    showMessage(
      $("employeePhotoMessage"),
      result.message || "Foto profil berhasil dihapus.",
      "success"
    );

  } catch (error) {
    showMessage(
      $("employeePhotoMessage"),
      error.message,
      "error"
    );
  } finally {
    button.textContent = "Hapus Foto";
    button.disabled = !currentEmployee?.profile_photo_url;
  }
});

// =============================================
// NAVIGASI EMPLOYEE PORTAL - HALAMAN BARU
// =============================================

function showEmployeePage(page) {
  const validPages = [
    "overview",
    "identity",
    "history",
    "profile",
    "face"
  ];

  if (!validPages.includes(page)) {
    page = "overview";
  }

  originalShowEmployeePage(page);

  const newPages = ["profile", "face"];

  newPages.forEach((name) => {
    const section = $(`employee${capitalize(name)}Section`);

    if (section) {
      section.classList.toggle("hidden", name !== page);
    }
  });

  const titles = {
    overview: "Ringkasan",
    identity: "Kartu Identitas",
    history: "Riwayat Kehadiran",
    profile: "Profil Saya",
    face: "Registrasi Face ID"
  };

  setText("employeePageTitle", titles[page] || "Employee Portal");

  if (page === "face") {
    loadEmployeeFaceStatus();
    loadEmployeeFaceCameras();
  } else {
    stopEmployeeFaceCamera();
  }

  if (page === "profile") {
    renderEmployeeProfile();
    showMessage($("employeePhotoMessage"), "");
  }
}

// =============================================
// EMPLOYEE FACE ID - STATUS REGISTRASI
// =============================================

async function loadEmployeeFaceStatus() {
  const statusElement = $("employeeFaceStatus");

  if (statusElement) {
    statusElement.textContent = "Memeriksa status Face ID...";
  }

  try {
    const result = await apiRequest("/face-attendance/status");

    const registered = Boolean(
      result.registered ??
      result.isRegistered ??
      result.hasFace ??
      result.faceRegistered
    );

    if (statusElement) {
      statusElement.textContent = registered
        ? "Face ID kamu sudah terdaftar."
        : "Face ID kamu belum terdaftar.";
    }

    if (registered) {
      showMessage(
        $("employeeFaceMessage"),
        "Face ID sudah terdaftar. Kamu tidak perlu mendaftarkannya lagi kecuali ingin memperbarui data wajah.",
        "success"
      );
    } else {
      showMessage(
        $("employeeFaceMessage"),
        "Silakan aktifkan kamera untuk mendaftarkan Face ID.",
        ""
      );
    }

  } catch (error) {
    if (statusElement) {
      statusElement.textContent = "Status Face ID belum dapat diperiksa.";
    }

    showMessage(
      $("employeeFaceMessage"),
      error.message,
      "error"
    );
  }
}

// =============================================
// EMPLOYEE FACE ID - DAFTAR KAMERA
// =============================================

async function loadEmployeeFaceCameras() {
  const select = $("employeeFaceCameraSelect");

  if (!select) return;

  if (!navigator.mediaDevices?.getUserMedia) {
    showMessage(
      $("employeeFaceMessage"),
      "Browser tidak mendukung kamera. Gunakan localhost atau HTTPS.",
      "error"
    );
    return;
  }

  try {
    const devices = await navigator.mediaDevices.enumerateDevices();

    const cameras = devices.filter(
      (device) => device.kind === "videoinput"
    );

    const previousValue = select.value;

    select.innerHTML = `
      <option value="">Pilih kamera...</option>
      ${cameras.map((camera, index) => `
        <option value="${escapeHTML(camera.deviceId)}">
          ${escapeHTML(camera.label || `Kamera ${index + 1}`)}
        </option>
      `).join("")}
    `;

    if (
      previousValue &&
      cameras.some((camera) => camera.deviceId === previousValue)
    ) {
      select.value = previousValue;
    }

    if (!select.value && cameras.length) {
      select.selectedIndex = 1;
    }

    if (!cameras.length) {
      select.innerHTML = `
        <option value="">Kamera tidak ditemukan</option>
      `;
    }

  } catch (error) {
    console.error("Gagal membaca kamera karyawan:", error);
  }
}

// =============================================
// EMPLOYEE FACE ID - AKTIFKAN KAMERA
// =============================================

async function startEmployeeFaceCamera() {
  if (employeeFaceCameraActive) return;

  const button = $("startEmployeeFaceCamera");

  if (button) {
    button.disabled = true;
    button.textContent = "Mengaktifkan...";
  }

  try {
    await loadFaceModels();

    const deviceId = $("employeeFaceCameraSelect")?.value;

    const constraints = {
      audio: false,
      video: deviceId
        ? {
            deviceId: { exact: deviceId },
            width: { ideal: 1280 },
            height: { ideal: 720 }
          }
        : {
            width: { ideal: 1280 },
            height: { ideal: 720 },
            facingMode: "user"
          }
    };

    employeeFaceCameraStream =
      await navigator.mediaDevices.getUserMedia(constraints);

    const video = $("employeeFaceVideo");

    if (!video) {
      throw new Error("Elemen video registrasi Face ID tidak ditemukan.");
    }

    video.srcObject = employeeFaceCameraStream;

    await video.play();

    employeeFaceCameraActive = true;

    $("employeeFacePlaceholder")?.classList.add("hidden");

    await loadEmployeeFaceCameras();

    const track = employeeFaceCameraStream.getVideoTracks()[0];
    const activeDeviceId = track?.getSettings()?.deviceId;

    if (activeDeviceId && $("employeeFaceCameraSelect")) {
      $("employeeFaceCameraSelect").value = activeDeviceId;
    }

    setText("employeeFaceStatus", "Kamera aktif. Posisikan wajah di tengah kamera.");

    showMessage(
      $("employeeFaceMessage"),
      "Kamera berhasil diaktifkan. Pastikan wajah terlihat jelas dan pencahayaan cukup.",
      "success"
    );

  } catch (error) {
    stopEmployeeFaceCamera();

    let message = error.message;

    if (error.name === "NotAllowedError") {
      message = "Izin kamera ditolak. Izinkan akses kamera pada browser.";
    } else if (error.name === "NotFoundError") {
      message = "Kamera tidak ditemukan. Periksa koneksi webcam.";
    } else if (error.name === "NotReadableError") {
      message = "Kamera sedang digunakan aplikasi lain.";
    }

    showMessage(
      $("employeeFaceMessage"),
      message,
      "error"
    );

  } finally {
    if (button) {
      button.disabled = employeeFaceCameraActive;
      button.textContent = "Aktifkan Kamera";
    }

    if ($("stopEmployeeFaceCamera")) {
      $("stopEmployeeFaceCamera").disabled = !employeeFaceCameraActive;
    }

    updateEmployeeFaceButton();
  }
}

// =============================================
// EMPLOYEE FACE ID - MATIKAN KAMERA
// =============================================

function stopEmployeeFaceCamera() {
  if (employeeFaceCameraStream) {
    employeeFaceCameraStream.getTracks().forEach((track) => {
      track.stop();
    });
  }

  employeeFaceCameraStream = null;
  employeeFaceCameraActive = false;

  const video = $("employeeFaceVideo");

  if (video) {
    video.pause();
    video.srcObject = null;
  }

  $("employeeFacePlaceholder")?.classList.remove("hidden");

  if ($("startEmployeeFaceCamera")) {
    $("startEmployeeFaceCamera").disabled = false;
  }

  if ($("stopEmployeeFaceCamera")) {
    $("stopEmployeeFaceCamera").disabled = true;
  }

  updateEmployeeFaceButton();
}

$("startEmployeeFaceCamera")?.addEventListener(
  "click",
  startEmployeeFaceCamera
);

$("stopEmployeeFaceCamera")?.addEventListener(
  "click",
  stopEmployeeFaceCamera
);

$("employeeFaceCameraSelect")?.addEventListener("change", async () => {
  if (!employeeFaceCameraActive) return;

  stopEmployeeFaceCamera();
  await startEmployeeFaceCamera();
});

// =============================================
// EMPLOYEE FACE ID - STATUS TOMBOL
// =============================================

function updateEmployeeFaceButton() {
  const button = $("registerEmployeeFaceButton");

  if (!button) return;

  button.disabled =
    !employeeFaceCameraActive ||
    !faceModelsLoaded;
}

// =============================================
// EMPLOYEE FACE ID - AMBIL DESCRIPTOR
// =============================================

async function captureEmployeeFaceDescriptor() {
  if (!employeeFaceCameraActive || !faceModelsLoaded) {
    throw new Error("Aktifkan kamera terlebih dahulu.");
  }

  const video = $("employeeFaceVideo");

  if (
    !video ||
    video.readyState < 2 ||
    !video.videoWidth ||
    !video.videoHeight
  ) {
    throw new Error("Video kamera belum siap.");
  }

  const detection = await faceapi
    .detectSingleFace(
      video,
      new faceapi.TinyFaceDetectorOptions({
        inputSize: 416,
        scoreThreshold: 0.5
      })
    )
    .withFaceLandmarks()
    .withFaceDescriptor();

  if (!detection) {
    throw new Error(
      "Wajah tidak terdeteksi. Posisikan wajah di depan kamera."
    );
  }

  return Array.from(detection.descriptor);
}

// =============================================
// EMPLOYEE FACE ID - RATA-RATA 3 SAMPEL
// =============================================

async function captureEmployeeAverageDescriptor() {
  const samples = [];
  const totalSamples = 3;

  for (let index = 0; index < totalSamples; index++) {
    setText(
      "employeeFaceStatus",
      `Mengambil sampel wajah ${index + 1} dari ${totalSamples}...`
    );

    const descriptor = await captureEmployeeFaceDescriptor();

    samples.push(descriptor);

    if (index < totalSamples - 1) {
      await new Promise((resolve) => setTimeout(resolve, 700));
    }
  }

  const average = new Array(128).fill(0);

  samples.forEach((sample) => {
    sample.forEach((value, index) => {
      average[index] += value / totalSamples;
    });
  });

  return average;
}

// =============================================
// EMPLOYEE FACE ID - SIMPAN REGISTRASI SENDIRI
// =============================================

$("registerEmployeeFaceButton")?.addEventListener(
  "click",
  async () => {
    if (!employeeFaceCameraActive) {
      showMessage(
        $("employeeFaceMessage"),
        "Aktifkan kamera terlebih dahulu.",
        "error"
      );
      return;
    }

    const button = $("registerEmployeeFaceButton");

    button.disabled = true;
    button.textContent = "Mengambil Sampel...";

    try {
      showMessage(
        $("employeeFaceMessage"),
        "Pastikan wajah terlihat jelas. Sistem akan mengambil 3 sampel wajah."
      );

      const descriptor = await captureEmployeeAverageDescriptor();

      if (!Array.isArray(descriptor) || descriptor.length !== 128) {
        throw new Error("Data wajah tidak valid.");
      }

      button.textContent = "Menyimpan Face ID...";

      // Tidak mengirim employeeId.
      // Backend mengambil identitas dari token akun karyawan.
      const result = await apiRequest("/face-attendance/register", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ descriptor })
      });

      setText(
        "employeeFaceStatus",
        "Face ID berhasil didaftarkan."
      );

      showMessage(
        $("employeeFaceMessage"),
        result.message || "Registrasi Face ID berhasil disimpan.",
        "success"
      );

    } catch (error) {
      showMessage(
        $("employeeFaceMessage"),
        error.message,
        "error"
      );

      setText(
        "employeeFaceStatus",
        "Registrasi Face ID belum berhasil."
      );

    } finally {
      button.textContent = "Daftarkan Face ID";
      updateEmployeeFaceButton();
    }
  }
);

// =============================================
// LOGOUT - MATIKAN KAMERA KARYAWAN
// =============================================

$("employeeLogoutButton")?.addEventListener(
  "click",
  stopEmployeeFaceCamera
);

$("logoutButton")?.addEventListener(
  "click",
  stopEmployeeFaceCamera
);

// ==================================
// KODE JAVASCRIPT LAMA BOTAX
// ==================================

// ...kode login, dashboard, navigasi,
// absensi, dan fungsi lainnya...


// =============================================
// BOTAX MOBILE MENU TOGGLE
// =============================================

(function initEmployeeMobileMenu() {
    function setupEmployeeMobileMenu() {
        const employeePage = document.getElementById("employeePage");
        const toggleButton = document.getElementById("employeeMobileToggle");

        if (!employeePage || !toggleButton) return;

        // Mencegah event listener terpasang berulang
        if (toggleButton.dataset.bound === "true") return;
        toggleButton.dataset.bound = "true";

        function closeEmployeeMenu() {
            employeePage.classList.remove("employee-menu-open");
            toggleButton.setAttribute("aria-expanded", "false");
            toggleButton.setAttribute("aria-label", "Buka menu");
        }

        toggleButton.addEventListener("click", function (event) {
            event.stopPropagation();

            const isOpen = employeePage.classList.toggle("employee-menu-open");

            toggleButton.setAttribute("aria-expanded", String(isOpen));
            toggleButton.setAttribute(
                "aria-label",
                isOpen ? "Tutup menu" : "Buka menu"
            );
        });

        document.addEventListener("click", function (event) {
            if (
                employeePage.classList.contains("employee-menu-open") &&
                !event.target.closest(".employee-sidebar")
            ) {
                closeEmployeeMenu();
            }
        });

        employeePage.querySelectorAll(".employee-nav-item").forEach(function (item) {
            item.addEventListener("click", closeEmployeeMenu);
        });

        document.addEventListener("keydown", function (event) {
            if (event.key === "Escape") {
                closeEmployeeMenu();
            }
        });
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", setupEmployeeMobileMenu, {
            once: true
        });
    } else {
        setupEmployeeMobileMenu();
    }
})();
