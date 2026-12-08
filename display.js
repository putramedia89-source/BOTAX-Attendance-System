const API_URL = "http://localhost:3000/api";

const $ = id => document.getElementById(id);

// =====================================
// KOMUNIKASI DENGAN ADMIN BOTAX
// =====================================

const displayChannel = new BroadcastChannel(
  "botax-attendance-display"
);

let displayToken = null;
let displayPollTimer = null;
let displayHideTimer = null;
let latestEventKey = null;

function requestAdminSession() {
  displayChannel.postMessage({
    type: "DISPLAY_REQUEST"
  });
}

function stopDisplayListener() {
  if (displayPollTimer) {
    clearInterval(displayPollTimer);
    displayPollTimer = null;
  }
}

function startDisplayListener() {
  if (!displayToken) return;

  stopDisplayListener();

  setConnection("MENGHUBUNGKAN...", false);

  pollLatestAttendance();

  displayPollTimer = setInterval(
    pollLatestAttendance,
    2000
  );
}

displayChannel.addEventListener("message", event => {
  const message = event.data;

  if (message?.type === "ADMIN_SESSION" && message.token) {
    displayToken = message.token;
    startDisplayListener();
  }

  if (message?.type === "ADMIN_LOGOUT") {
    displayToken = null;
    latestEventKey = null;

    stopDisplayListener();

    setConnection("MENUNGGU LOGIN ADMIN", false);

    showWaiting(
      "Silakan login sebagai administrator melalui halaman absensi."
    );
  }
});

async function pollLatestAttendance() {
  if (!displayToken) return;

  try {
    const response = await fetch(
      `${API_URL}/face-attendance/display/latest`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${displayToken}`
        }
      }
    );

    if (response.status === 401 || response.status === 403) {
      displayToken = null;
      stopDisplayListener();

      setConnection("SESI ADMIN TIDAK VALID", false);
      showWaiting("Silakan login kembali sebagai administrator.");

      return;
    }

    if (!response.ok) {
      throw new Error("Gagal mengambil data absensi.");
    }

    const result = await response.json();

    if (!result.success) {
      throw new Error(result.message || "Data display tidak tersedia.");
    }

    setConnection("LIVE SYSTEM CONNECTED", true);

    const attendance = result.attendance;

    if (!attendance) {
      if (!latestEventKey) {
        showWaiting("Silakan lakukan verifikasi Face ID atau scan barcode.");
      }
      return;
    }

    const eventKey = `${attendance.id}_${attendance.updatedAt}`;

    if (eventKey === latestEventKey) return;

    latestEventKey = eventKey;

    showAttendance({
      status: attendance.type === "clock-out"
        ? "ABSEN PULANG"
        : "ABSEN MASUK",
      name: attendance.employeeName,
      employeeId: attendance.employeeNumber,
      division: attendance.division,
      method: attendance.method,
      time: attendance.time,
      date: attendance.date
    });

    if (displayHideTimer) {
      clearTimeout(displayHideTimer);
    }

    displayHideTimer = setTimeout(() => {
      showWaiting("Silakan lakukan verifikasi Face ID atau scan barcode.");
    }, 8000);

  } catch (error) {
    console.error("BOTAX DISPLAY:", error);
    setConnection("KONEKSI TERGANGGU", false);
  }
}


// =====================================
// STATUS KONEKSI
// =====================================

function setConnection(message, connected = false) {
  $("connectionStatus").textContent = message;

  const pulse = document.querySelector(".pulse");

  if (pulse) {
    pulse.style.background = connected
      ? "#39d98a"
      : "#f0ad4e";
  }
}

// =====================================
// TAMPILAN MENUNGGU ABSENSI
// =====================================

function showWaiting(message) {
  $("waitingState").classList.remove("hidden");
  $("successState").classList.add("hidden");

  if (message) {
    $("waitingState").querySelector("p").textContent = message;
  }
}

// =====================================
// FORMAT TANGGAL
// =====================================

function formatDisplayDate(dateValue) {
  if (!dateValue) return "-";

  const date = new Date(dateValue + "T00:00:00");

  if (Number.isNaN(date.getTime())) {
    return dateValue;
  }

  return date.toLocaleDateString("id-ID", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric"
  });
}

// =====================================
// MENAMPILKAN DATA ABSENSI
// =====================================

function showAttendance(data) {
  if (!data) {
    showWaiting(
      "Silakan lakukan verifikasi Face ID atau scan barcode."
    );
    return;
  }

  $("waitingState").classList.add("hidden");
  $("successState").classList.remove("hidden");

  const isMasuk = data.status === "ABSEN MASUK";

  $("attendanceLabel").textContent =
    data.status || "ABSENSI BERHASIL";

  $("successIcon").textContent = "✓";

  $("employeeName").textContent =
    data.name || "-";

  $("employeeNumber").textContent =
    data.employeeId || "-";

  $("employeeDivision").textContent =
    data.division || "-";

  $("attendanceMethod").textContent =
    data.method || "-";

  $("attendanceTime").textContent =
    data.time || "--:--";

  $("attendanceDate").textContent =
    formatDisplayDate(data.date);

  $("successMessage").textContent = isMasuk
    ? "ABSENSI MASUK BERHASIL TERCATAT"
    : "ABSENSI PULANG BERHASIL TERCATAT";

  $("attendanceLabel").style.color =
    isMasuk ? "#16a05a" : "#1769d2";

  $("successIcon").style.background =
    isMasuk ? "#e3f8ed" : "#eaf3ff";

  $("successIcon").style.color =
    isMasuk ? "#16a05a" : "#1769d2";

  $("successMessage").style.background =
    isMasuk ? "#e3f8ed" : "#eaf3ff";

  $("successMessage").style.color =
    isMasuk ? "#13834b" : "#1769d2";
}



// =====================================
// KAMERA DISPLAY
// =====================================

let displayCameraStream = null;

const displayVideo = $("displayCamera");
const cameraPlaceholder = $("cameraPlaceholder");
const cameraStatus = $("cameraStatus");
const cameraMessage = $("cameraMessage");
const startCameraButton = $("startDisplayCamera");

function setCameraStatus(message, active = false) {
  cameraStatus.textContent = message;

  const indicator = document.querySelector(".camera-pulse");

  if (indicator) {
    indicator.classList.toggle("active", active);
  }
}

function showCameraError(message) {
  cameraPlaceholder.classList.remove("hidden");

  cameraMessage.textContent = message;

  setCameraStatus("KAMERA TIDAK AKTIF", false);
}

async function startDisplayCamera() {
  // Cegah membuka kamera berkali-kali
  if (displayCameraStream) {
    return;
  }

  if (
    !navigator.mediaDevices ||
    !navigator.mediaDevices.getUserMedia
  ) {
    showCameraError(
      "Browser tidak mendukung akses kamera. Buka halaman melalui HTTPS atau localhost."
    );

    return;
  }

  try {
    setCameraStatus("MENGAKTIFKAN KAMERA...", false);

    cameraMessage.textContent =
      "Sedang menghubungkan ke kamera perangkat...";

    startCameraButton.disabled = true;
    startCameraButton.textContent = "MENGHUBUNGKAN...";

    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: "user",
        width: {
          ideal: 1280
        },
        height: {
          ideal: 720
        }
      },
      audio: false
    });

    displayCameraStream = stream;

    displayVideo.srcObject = stream;

    await displayVideo.play();

    cameraPlaceholder.classList.add("hidden");

    setCameraStatus("KAMERA AKTIF", true);

    console.log("BOTAX DISPLAY: Kamera berhasil aktif.");

  } catch (error) {
    console.error("BOTAX DISPLAY CAMERA:", error);

    displayCameraStream = null;

    let message =
      "Kamera gagal diaktifkan. Periksa kamera dan izin browser.";

    if (error.name === "NotAllowedError") {
      message =
        "Izin kamera ditolak. Izinkan akses kamera melalui pengaturan browser, kemudian tekan tombol NYALAKAN KAMERA.";
    } else if (error.name === "NotFoundError") {
      message =
        "Kamera tidak ditemukan. Pastikan webcam terhubung ke komputer.";
    } else if (error.name === "NotReadableError") {
      message =
        "Kamera sedang digunakan aplikasi atau halaman lain. Tutup aplikasi kamera lain lalu coba kembali.";
    } else if (
      error.name === "SecurityError" ||
      error.name === "TypeError"
    ) {
      message =
        "Akses kamera memerlukan HTTPS atau localhost. Jangan membuka halaman menggunakan file://.";
    }

    showCameraError(message);

  } finally {
    startCameraButton.disabled = false;
    startCameraButton.textContent = "NYALAKAN KAMERA";
  }
}

// =====================================
// MATIKAN KAMERA
// =====================================

function stopDisplayCamera() {
  if (displayCameraStream) {
    displayCameraStream.getTracks().forEach(track => {
      track.stop();
    });

    displayCameraStream = null;
  }

  displayVideo.srcObject = null;

  setCameraStatus("KAMERA DIMATIKAN", false);

  cameraPlaceholder.classList.remove("hidden");

  cameraMessage.textContent =
    "Kamera telah dimatikan.";
}

// =====================================
// TOMBOL KAMERA
// =====================================

startCameraButton.addEventListener("click", () => {
  startDisplayCamera();
});

// =====================================
// JAM DIGITAL
// =====================================

function updateCameraClock() {
  $("cameraClock").textContent =
    new Date().toLocaleTimeString("id-ID", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    });
}

updateCameraClock();

setInterval(updateCameraClock, 1000);

// =====================================
// TANGGAL DISPLAY
// =====================================

$("displayDate").textContent =
  new Date().toLocaleDateString("id-ID", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric"
  });

// =====================================
// OTOMATIS AKTIFKAN KAMERA
// =====================================

startDisplayCamera();


// =====================================
// AUTENTIKASI DISPLAY BOTAX
// =====================================

setConnection("MENUNGGU LOGIN ADMIN", false);

showWaiting(
  "Menunggu sesi administrator dari halaman absensi BOTAX..."
);

// Meminta token dari tab admin yang sudah login
requestAdminSession();

// =====================================
// BERSIHKAN KAMERA SAAT HALAMAN DITUTUP
// =====================================


window.addEventListener("beforeunload", () => {
  stopDisplayCamera();
  stopDisplayListener();

  if (displayHideTimer) {
    clearTimeout(displayHideTimer);
  }

  displayChannel.close();
});
