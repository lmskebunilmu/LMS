import { auth, db, dbSecondary } from "/LMS/firebase/firebase-config.js";
import { onAuthStateChanged, updateProfile, updateEmail } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { collection, getDocs, doc, getDoc, updateDoc, deleteDoc, query, where } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

import { loadLayout } from "/LMS/assets/js/components.js";
window.loadLayout = loadLayout;

let currentSchoolId = null;
let currentSchoolRef = null;
let currentSchoolName = "-";
let currentSchoolLogo = "/LMS/assets/images/default-logo.png";

let globalMasterData = [];
let globalClassesMap = {};
let globalExercisesMap = {}; // { [exId]: { id, title, subject, chapter } }
let currentStatusFilter = 'all';

// State navigasi modul: 'classes' -> 'subjects' -> 'chapters' -> 'students'
let exModuleNav = {
  level: 'classes',
  classId: null,
  subject: null,
  chapterKey: null
};

let globalSimMasterData = [];
let globalSimulationsMap = {};

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    window.location = "/LMS/login.html";
    return;
  }

  try {
    const userSnap = await getDoc(doc(db, "users", user.uid));
    if (!userSnap.exists()) {
      alert("User tidak ditemukan");
      window.location = "/LMS/login.html";
      return;
    }

    const userData = userSnap.data();
    if (userData.role !== "guru") {
      alert("Akses ditolak! Halaman ini khusus peran Guru.");
      window.location = "/LMS/login.html";
      return;
    }

    const teacherSnap = await getDoc(doc(db, "teachers", user.uid));
    if (teacherSnap.exists() && teacherSnap.data().status === "nonaktif") {
      document.querySelector(".main").innerHTML = `
        <div style="text-align:center; margin-top:100px;">
          <h1 style="color:red;">🚫 Akun Dinonaktifkan</h1>
          <p>Hubungi admin sekolah untuk mengaktifkan kembali akun Anda.</p>
          <button onclick="window.location='/LMS/login.html'" class="btn-edit" style="margin-top:15px;">Kembali ke Login</button>
        </div>
      `;
      return;
    }

    currentSchoolId = userData.schoolId || null;
    window.role = userData.role;

    if (window.loadLayout) {
      await window.loadLayout(window.role);
    }

    await loadProfileHeader(userData);
    await loadExerciseReports(user);
    await loadSimulationReports(user);
    await loadClassWithStudents(user);

  } catch (err) {
    console.error("Gagal melakukan inisialisasi dashboard guru:", err);
  }
});

async function loadProfileHeader(userData) {
  const name = userData.name || "Guru";
  const email = userData.email || "";
  const avatar = userData.avatarURL || "/LMS/assets/images/default-avatar.png";

  const nameEl = document.getElementById("headerNameHeader");
  if (nameEl) nameEl.innerText = name;

  const avatarEl = document.getElementById("headerAvatarHeader");
  if (avatarEl) avatarEl.src = avatar;

  if (currentSchoolId) {
    const schoolSnap = await getDoc(doc(db, "schools", currentSchoolId));
    if (schoolSnap.exists()) {
      const schoolData = schoolSnap.data();

      if (schoolData.status !== "aktif") {
        lockDashboard();
        return;
      }

      currentSchoolRef = schoolSnap.ref;
      currentSchoolName = schoolData.name || "-";
      currentSchoolLogo = schoolData.logoURL || "/LMS/assets/images/default-logo.png";
    }
  }

  const schoolNameEl = document.getElementById("headerSchoolName");
  if (schoolNameEl) schoolNameEl.innerText = currentSchoolName;

  const schoolLogoEl = document.getElementById("headerSchoolLogo");
  if (schoolLogoEl) schoolLogoEl.src = currentSchoolLogo;

  const nameCard = document.getElementById("headerNameCard");
  if (nameCard) nameCard.innerText = name;

  const emailCard = document.getElementById("headerEmailCard");
  if (emailCard) emailCard.innerText = email;

  const avatarCard = document.getElementById("headerAvatarCard");
  if (avatarCard) avatarCard.src = avatar;

  const schoolCard = document.getElementById("headerSchoolCard");
  if (schoolCard) schoolCard.innerText = currentSchoolName;

  const profileName = document.getElementById("profileName");
  if (profileName) profileName.value = name;

  const profileEmail = document.getElementById("profileEmail");
  if (profileEmail) profileEmail.value = email;
}

// ==========================================
// LAPORAN & STATUS PENGERJAAN EXERCISE (MODUL)
// ==========================================
async function loadExerciseReports(user) {
  const wrapper = document.getElementById("reportContainerWrapper");
  try {
    if (!currentSchoolId) return;

    const qClasses = query(
      collection(db, "classes"),
      where("teacherIds", "array-contains", user.uid),
      where("schoolId", "==", currentSchoolId)
    );
    const snapClasses = await getDocs(qClasses);
    const teacherClassIds = [];
    globalClassesMap = {};

    snapClasses.forEach(cDoc => {
      const cData = cDoc.data();
      teacherClassIds.push(cDoc.id);
      globalClassesMap[cDoc.id] = cData.name || "Kelas";
    });

    if (teacherClassIds.length === 0) {
      if (wrapper) {
        wrapper.innerHTML = `<div style="text-align: center; color: #94a3b8; padding: 20px;">📭 Belum ada kelas yang diampu.</div>`;
      }
      return;
    }

    const qAssignedEx = query(
      collection(db, "exerciseGuru"),
      where("teacherId", "==", user.uid),
      where("isAssigned", "==", true)
    );
    const assignedExSnap = await getDocs(qAssignedEx);

    const assignedExerciseMapByClass = {};
    const uniqueExerciseIds = new Set();

    assignedExSnap.forEach(d => {
      const data = d.data();
      if (data.classId && data.exerciseId && teacherClassIds.includes(data.classId)) {
        uniqueExerciseIds.add(data.exerciseId);
        if (!assignedExerciseMapByClass[data.classId]) {
          assignedExerciseMapByClass[data.classId] = new Set();
        }
        assignedExerciseMapByClass[data.classId].add(data.exerciseId);
      }
    });

    globalExercisesMap = {};
    for (const exId of uniqueExerciseIds) {
      const exDoc = await getDoc(doc(db, "exercises", exId));
      if (exDoc.exists()) {
        const exData = exDoc.data();
        const subject = (exData.subject || exData.mapel || "Umum").trim();
        const chapter = (exData.chapter || exData.bab || "Bab Umum").trim();
        globalExercisesMap[exId] = {
          id: exId,
          title: exData.title || "Latihan",
          subject,
          chapter
        };
      }
    }

    const studentsSnap = await getDocs(query(collection(db, "students"), where("schoolId", "==", currentSchoolId)));
    const studentsList = [];
    studentsSnap.forEach(sDoc => {
      const sData = sDoc.data();
      if (teacherClassIds.includes(sData.classId)) {
        studentsList.push({
          uid: sDoc.id,
          name: sData.name || "Siswa",
          classId: sData.classId
        });
      }
    });

    const subSnap = await getDocs(query(collection(dbSecondary, "student_submissions"), where("schoolId", "==", currentSchoolId)));
    const submissionsMap = {};
    subSnap.forEach(subDoc => {
      const subData = subDoc.data();
      submissionsMap[`${subData.studentUid}_${subData.exerciseId}`] = {
        subId: subDoc.id,
        ...subData
      };
    });

    globalMasterData = [];
    studentsList.forEach(student => {
      const classAssignedSet = assignedExerciseMapByClass[student.classId];
      if (!classAssignedSet) return;

      classAssignedSet.forEach(exId => {
        const exMeta = globalExercisesMap[exId];
        if (!exMeta) return;

        const key = `${student.uid}_${exId}`;
        const submission = submissionsMap[key];

        globalMasterData.push({
          studentUid: student.uid,
          studentName: student.name,
          classId: student.classId,
          exerciseId: exId,
          exerciseTitle: exMeta.title,
          subject: exMeta.subject,
          chapter: exMeta.chapter,
          isSubmitted: !!submission,
          submissionId: submission ? submission.subId : null,
          score: submission ? submission.score : null,
          correctAnswers: submission ? submission.correctAnswers : null,
          totalQuestions: submission ? submission.totalQuestions : null,
          submittedAt: submission ? submission.submittedAt : null
        });
      });
    });

    renderExerciseModuleView();

  } catch (err) {
    console.error("Gagal memuat laporan pengerjaan:", err);
    if (wrapper) {
      wrapper.innerHTML = `<div style="text-align: center; color: red; padding: 20px;">Gagal memuat laporan.</div>`;
    }
  }
}

window.openModuleClass = (classId) => {
  exModuleNav = { level: 'subjects', classId, subject: null, chapterKey: null };
  renderExerciseModuleView();
};

window.openModuleSubject = (subject) => {
  exModuleNav = { ...exModuleNav, level: 'chapters', subject, chapterKey: null };
  renderExerciseModuleView();
};

window.openModuleChapter = (chapterKey) => {
  exModuleNav = { ...exModuleNav, level: 'students', chapterKey };
  renderExerciseModuleView();
};

window.goModuleLevel = (level) => {
  if (level === 'classes') {
    exModuleNav = { level: 'classes', classId: null, subject: null, chapterKey: null };
  } else if (level === 'subjects') {
    exModuleNav = { ...exModuleNav, level: 'subjects', subject: null, chapterKey: null };
  } else if (level === 'chapters') {
    exModuleNav = { ...exModuleNav, level: 'chapters', chapterKey: null };
  }
  renderExerciseModuleView();
};

window.switchStatusTab = (status, btnEl) => {
  currentStatusFilter = status;
  document.querySelectorAll('.tab-btn').forEach(btn => btn.classList.remove('active'));
  if (btnEl) btnEl.classList.add('active');
  renderExerciseModuleView();
};

window.renderExerciseModuleView = () => {
  const breadcrumbEl = document.getElementById("exModuleBreadcrumb");
  const controlsEl = document.getElementById("exModuleControls");
  const wrapper = document.getElementById("reportContainerWrapper");
  if (!wrapper) return;

  const classIds = Object.keys(globalClassesMap);
  if (classIds.length === 0) {
    if (breadcrumbEl) breadcrumbEl.innerHTML = "";
    if (controlsEl) controlsEl.style.display = "none";
    wrapper.innerHTML = `<div style="text-align: center; color: #94a3b8; padding: 20px;">Belum ada kelas yang diampu.</div>`;
    return;
  }

  // Render Breadcrumb & Tombol Kembali
  if (breadcrumbEl) {
    const parts = [];
    if (exModuleNav.level !== 'classes') {
      const prevLevel =
        exModuleNav.level === 'subjects' ? 'classes' :
        exModuleNav.level === 'chapters' ? 'subjects' : 'chapters';
      parts.push(`<button type="button" onclick="goModuleLevel('${prevLevel}')" style="padding:5px 11px; border-radius:8px; border:1px solid #cbd5e1; background:#fff; color:#1e293b; font-size:12px; font-weight:600; cursor:pointer;">⬅️ Kembali</button>`);
    }

    parts.push(`<span onclick="goModuleLevel('classes')" style="cursor:pointer; color:#4f46e5; font-weight:600;">🏫 Kelas</span>`);

    if (exModuleNav.classId) {
      const cName = globalClassesMap[exModuleNav.classId] || "Kelas";
      parts.push(`<span>/</span><span onclick="goModuleLevel('subjects')" style="cursor:pointer; color:#4f46e5; font-weight:600;">${cName}</span>`);
    }
    if (exModuleNav.subject) {
      parts.push(`<span>/</span><span onclick="goModuleLevel('chapters')" style="cursor:pointer; color:#4f46e5; font-weight:600;">📘 ${exModuleNav.subject}</span>`);
    }
    if (exModuleNav.chapterKey) {
      const [chName, exTitle] = decodeURIComponent(exModuleNav.chapterKey).split("::");
      parts.push(`<span>/</span><span style="color:#0f172a; font-weight:700;">📑 ${chName} — ${exTitle}</span>`);
    }

    breadcrumbEl.innerHTML = parts.join(" ");
  }

  if (controlsEl) {
    controlsEl.style.display = exModuleNav.level === 'students' ? 'block' : 'none';
  }

  // LEVEL 1: DAFTAR KELAS YANG DIAMPU
  if (exModuleNav.level === 'classes') {
    const sortedClassIds = [...classIds].sort((a, b) =>
      (globalClassesMap[a] || "").localeCompare(globalClassesMap[b] || "")
    );

    wrapper.innerHTML = `
      <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(230px, 1fr)); gap:12px;">
        ${sortedClassIds.map(cId => {
          const rows = globalMasterData.filter(r => r.classId === cId);
          const subjectsCount = new Set(rows.map(r => r.subject)).size;
          const doneCount = rows.filter(r => r.isSubmitted).length;
          return `
            <div onclick="openModuleClass('${cId}')" style="cursor:pointer; border:1px solid #e2e8f0; background:#f8fafc; border-radius:12px; padding:16px; transition:all 0.2s;">
              <div style="font-size:15px; font-weight:700; color:#0f172a; margin-bottom:6px;">🏫 ${globalClassesMap[cId]}</div>
              <div style="font-size:12px; color:#4f46e5; font-weight:600; margin-bottom:4px;">📘 ${subjectsCount} Mata Pelajaran</div>
              <div style="font-size:12px; color:#64748b;">✅ ${doneCount} / ${rows.length} pengerjaan selesai</div>
            </div>
          `;
        }).join("")}
      </div>
    `;
    return;
  }

  // LEVEL 2: DAFTAR MAPEL DALAM KELAS
  if (exModuleNav.level === 'subjects') {
    const classRows = globalMasterData.filter(r => r.classId === exModuleNav.classId);
    const subjects = [...new Set(classRows.map(r => r.subject))].sort((a, b) => a.localeCompare(b));

    if (subjects.length === 0) {
      wrapper.innerHTML = `<div style="text-align: center; color: #94a3b8; padding: 20px;">📭 Belum ada mata pelajaran / latihan yang ditugaskan di kelas ini.</div>`;
      return;
    }

    wrapper.innerHTML = `
      <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(230px, 1fr)); gap:12px;">
        ${subjects.map(subj => {
          const sRows = classRows.filter(r => r.subject === subj);
          const chaptersCount = new Set(sRows.map(r => `${r.chapter}::${r.exerciseTitle}`)).size;
          const doneCount = sRows.filter(r => r.isSubmitted).length;
          const safeSubj = encodeURIComponent(subj);
          return `
            <div onclick="openModuleSubject(decodeURIComponent('${safeSubj}'))" style="cursor:pointer; border:1px solid #e2e8f0; background:#f8fafc; border-radius:12px; padding:16px;">
              <div style="font-size:15px; font-weight:700; color:#0f172a; margin-bottom:6px;">📘 ${subj}</div>
              <div style="font-size:12px; color:#4f46e5; font-weight:600; margin-bottom:4px;">📑 ${chaptersCount} Bab / Latihan</div>
              <div style="font-size:12px; color:#64748b;">✅ ${doneCount} / ${sRows.length} pengerjaan selesai</div>
            </div>
          `;
        }).join("")}
      </div>
    `;
    return;
  }

  // LEVEL 3: DAFTAR BAB & LATIHAN DALAM MAPEL
  if (exModuleNav.level === 'chapters') {
    const subjRows = globalMasterData.filter(
      r => r.classId === exModuleNav.classId && r.subject === exModuleNav.subject
    );

    const chapterMap = new Map();
    subjRows.forEach(r => {
      const key = `${r.chapter}::${r.exerciseTitle}::${r.exerciseId}`;
      if (!chapterMap.has(key)) {
        chapterMap.set(key, {
          chapter: r.chapter,
          exerciseTitle: r.exerciseTitle,
          exerciseId: r.exerciseId,
          rows: []
        });
      }
      chapterMap.get(key).rows.push(r);
    });

    const chapters = [...chapterMap.values()].sort((a, b) => a.chapter.localeCompare(b.chapter));

    if (chapters.length === 0) {
      wrapper.innerHTML = `<div style="text-align: center; color: #94a3b8; padding: 20px;">📭 Belum ada bab latihan pada mata pelajaran ini.</div>`;
      return;
    }

    wrapper.innerHTML = `
      <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(250px, 1fr)); gap:12px;">
        ${chapters.map(ch => {
          const total = ch.rows.length;
          const done = ch.rows.filter(x => x.isSubmitted).length;
          const pending = total - done;
          const navKey = encodeURIComponent(`${ch.chapter}::${ch.exerciseTitle}`);
          return `
            <div onclick="openModuleChapter('${navKey}')" style="cursor:pointer; border:1px solid #e2e8f0; background:#f8fafc; border-radius:12px; padding:16px;">
              <div style="font-size:12px; color:#4f46e5; font-weight:700; margin-bottom:4px;">📑 ${ch.chapter}</div>
              <div style="font-size:14px; font-weight:700; color:#0f172a; margin-bottom:8px;">📖 ${ch.exerciseTitle}</div>
              <div style="display:flex; gap:10px; font-size:12px;">
                <span style="color:#059669; font-weight:600;">✅ Sudah: ${done}</span>
                <span style="color:#d97706; font-weight:600;">⏳ Belum: ${pending}</span>
              </div>
            </div>
          `;
        }).join("")}
      </div>
    `;
    return;
  }

  // LEVEL 4: DAFTAR SISWA + STATUS SUDAH / BELUM MENGERJAKAN
  if (exModuleNav.level === 'students') {
    const [targetChapter, targetTitle] = decodeURIComponent(exModuleNav.chapterKey || "").split("::");
    const searchEl = document.getElementById("searchStudent");
    const keyword = (searchEl ? searchEl.value : "").toLowerCase().trim();

    const filtered = globalMasterData.filter(item => {
      const matchClass = item.classId === exModuleNav.classId;
      const matchSubj = item.subject === exModuleNav.subject;
      const matchChap = item.chapter === targetChapter && item.exerciseTitle === targetTitle;
      const matchName = (item.studentName || "").toLowerCase().includes(keyword);

      let matchStatus = true;
      if (currentStatusFilter === 'sudah') matchStatus = item.isSubmitted;
      if (currentStatusFilter === 'belum') matchStatus = !item.isSubmitted;

      return matchClass && matchSubj && matchChap && matchName && matchStatus;
    });

    renderReportTable(filtered);
  }
};

function renderReportTable(dataList) {
  const wrapper = document.getElementById("reportContainerWrapper");
  if (!wrapper) return;

  if (dataList.length === 0) {
    wrapper.innerHTML = `<div style="text-align: center; color: #94a3b8; padding: 20px;">📭 Tidak ada siswa yang sesuai dengan filter.</div>`;
    return;
  }

  dataList.sort((a, b) => a.studentName.localeCompare(b.studentName));
  const isMobile = window.innerWidth <= 768;

  if (isMobile) {
    let mobileHtml = "";
    dataList.forEach((item, index) => {
      const className = globalClassesMap[item.classId] || "-";
      const exerciseTitle = item.exerciseTitle || "Latihan";

      let statusBadge = `<span style="background: #f59e0b; color: white; padding: 3px 8px; border-radius: 6px; font-weight: bold; font-size: 11px;">⏳ Belum Mengerjakan</span>`;
      let scoreText = "-";
      let timeText = "-";
      let actionBtn = `<span style="color: #94a3b8; font-size: 12px;">Menunggu siswa</span>`;

      if (item.isSubmitted) {
        let scoreColor = "#059669";
        if (item.score < 60) scoreColor = "#dc2626";
        else if (item.score < 75) scoreColor = "#d97706";

        statusBadge = `<span style="background: #10b981; color: white; padding: 3px 8px; border-radius: 6px; font-weight: bold; font-size: 11px;">✅ Selesai</span>`;
        scoreText = `<span style="background: ${scoreColor}; color: white; padding: 2px 8px; border-radius: 4px; font-weight: bold; font-size: 12px;">Skor: ${item.score}</span> (${item.correctAnswers}/${item.totalQuestions})`;

        if (item.submittedAt) {
          const dateObj = item.submittedAt.toDate ? item.submittedAt.toDate() : new Date(item.submittedAt);
          timeText = dateObj.toLocaleDateString("id-ID", { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
        }

        actionBtn = `<button onclick="deleteSubmission('${item.submissionId}')" style="background: #fee2e2; color: #dc2626; border: none; padding: 6px 12px; border-radius: 8px; font-size: 12px; font-weight: 600; cursor: pointer;">🗑️ Hapus</button>`;
      }

      mobileHtml += `
        <div class="mobile-report-card">
          <div class="mobile-report-header">
            <div>
              <span style="font-size: 11px; color: #64748b;">#${index + 1} • ${className}</span>
              <div style="font-weight: 700; color: #1e293b; font-size: 14px; margin-top: 2px;">👤 ${item.studentName}</div>
            </div>
            <div>${statusBadge}</div>
          </div>
          <div class="mobile-report-body">
            <div>📖 Latihan: <b style="color: #4f46e5;">${exerciseTitle}</b></div>
            <div>📊 Hasil: ${scoreText}</div>
            <div style="font-size: 12px; color: #64748b;">🕒 Kumpul: ${timeText}</div>
          </div>
          <div class="mobile-report-footer"><span style="font-size: 12px; color: #64748b;">Aksi</span>${actionBtn}</div>
        </div>
      `;
    });
    wrapper.innerHTML = mobileHtml;
    return;
  }

  let desktopHtml = `
    <table class="report-table">
      <thead>
        <tr>
          <th>No</th>
          <th>Nama Siswa</th>
          <th>Kelas</th>
          <th>Judul Latihan</th>
          <th>Status</th>
          <th>Skor (Benar/Total)</th>
          <th>Waktu Kumpul</th>
          <th>Aksi</th>
        </tr>
      </thead>
      <tbody id="reportTableBody">
  `;

  dataList.forEach((item, index) => {
    const className = globalClassesMap[item.classId] || "-";
    const exerciseTitle = item.exerciseTitle || "Latihan";

    let statusBadge = `<span style="background: #f59e0b; color: white; padding: 2px 8px; border-radius: 4px; font-weight: bold; font-size: 11px;">⏳ Belum</span>`;
    let scoreText = "-";
    let timeText = "-";
    let actionBtn = `<span style="color: #94a3b8; font-size: 12px;">-</span>`;

    if (item.isSubmitted) {
      let scoreColor = "#059669";
      if (item.score < 60) scoreColor = "#dc2626";
      else if (item.score < 75) scoreColor = "#d97706";

      statusBadge = `<span style="background: #10b981; color: white; padding: 2px 8px; border-radius: 4px; font-weight: bold; font-size: 11px;">✅ Selesai</span>`;
      scoreText = `<span style="background: ${scoreColor}; color: white; padding: 2px 8px; border-radius: 4px; font-weight: bold; font-size: 12px;">${item.score}</span> (${item.correctAnswers}/${item.totalQuestions})`;

      if (item.submittedAt) {
        const dateObj = item.submittedAt.toDate ? item.submittedAt.toDate() : new Date(item.submittedAt);
        timeText = dateObj.toLocaleDateString("id-ID", { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
      }

      actionBtn = `<button onclick="deleteSubmission('${item.submissionId}')" style="background: #ef4444; color: white; border: none; padding: 5px 10px; border-radius: 4px; font-size: 11px; cursor: pointer;">🗑️ Hapus</button>`;
    }

    desktopHtml += `
      <tr>
        <td>${index + 1}</td>
        <td><b>👤 ${item.studentName}</b></td>
        <td>${className}</td>
        <td><span style="color: #4f46e5; font-weight: 500;">📖 ${exerciseTitle}</span></td>
        <td>${statusBadge}</td>
        <td>${scoreText}</td>
        <td style="font-size: 12px; color: #64748b;">${timeText}</td>
        <td>${actionBtn}</td>
      </tr>
    `;
  });

  desktopHtml += `</tbody></table>`;
  wrapper.innerHTML = desktopHtml;
}

window.deleteSubmission = async (subId) => {
  if (!confirm("Apakah Anda yakin ingin menghapus riwayat pengerjaan ini? Siswa dapat mengerjakan ulang latihan ini jika dihapus.")) {
    return;
  }

  try {
    await deleteDoc(doc(dbSecondary, "student_submissions", subId));
    showToast("Riwayat pengerjaan berhasil dihapus");

    const user = auth.currentUser;
    if (user) {
      await loadExerciseReports(user);
      renderExerciseModuleView();
    }
  } catch (err) {
    console.error("Gagal menghapus submission:", err);
    showToast("Gagal menghapus riwayat", "error");
  }
};

// ==========================
// LOAD SIMULATION REPORTS
// ==========================
async function loadSimulationReports(user) {
  try {
    if (!currentSchoolId) return;

    const qSimGuru = query(
      collection(db, "simulationGuru"),
      where("teacherId", "==", user.uid),
      where("isAssigned", "==", true)
    );
    const simGuruSnap = await getDocs(qSimGuru);

    const assignedSimIds = new Set();
    simGuruSnap.forEach(d => {
      const data = d.data();
      if (data.simulationId) assignedSimIds.add(data.simulationId);
    });

    const filterSimSelect = document.getElementById("filterSimulation");
    if (filterSimSelect) filterSimSelect.innerHTML = `<option value="">-- Semua Simulasi Ujian --</option>`;

    if (assignedSimIds.size === 0) {
      document.getElementById("simReportTableBody").innerHTML = `<tr><td colspan="8" style="text-align: center; color: #94a3b8;">📭 Belum ada simulasi ujian yang Anda tugaskan.</td></tr>`;
      return;
    }

    globalSimulationsMap = {};
    for (const simId of assignedSimIds) {
      const simDoc = await getDoc(doc(db, "simulations", simId));
      if (simDoc.exists()) {
        const simTitle = simDoc.data().title || "Simulasi Ujian";
        globalSimulationsMap[simId] = simTitle;
        if (filterSimSelect) {
          filterSimSelect.innerHTML += `<option value="${simId}">${simTitle}</option>`;
        }
      }
    }

    const subSimSnap = await getDocs(collection(dbSecondary, "student_simulation_submissions"));
    globalSimMasterData = [];

    subSimSnap.forEach(docSnap => {
      const sub = docSnap.data();
      if (assignedSimIds.has(sub.simulationId)) {
        globalSimMasterData.push({
          submissionId: docSnap.id,
          studentUid: sub.studentUid,
          studentName: sub.studentName || "Siswa",
          studentSchool: sub.studentSchool || "-",
          simulationId: sub.simulationId,
          simulationTitle: sub.simulationTitle || "Simulasi Ujian",
          score: sub.score || 0,
          isPassed: sub.isPassed || false,
          submittedAt: sub.submittedAt || null
        });
      }
    });

    filterSimulationReports();

  } catch (err) {
    console.error("Gagal memuat laporan simulasi:", err);
    document.getElementById("simReportTableBody").innerHTML = `<tr><td colspan="8" style="text-align: center; color: red;">Gagal memuat rekap simulasi.</td></tr>`;
  }
}

window.filterSimulationReports = () => {
  const simEl = document.getElementById("filterSimulation");
  const searchEl = document.getElementById("searchSimulationStudent");
  if (!simEl || !searchEl) return;

  const selectedSim = simEl.value;
  const keyword = searchEl.value.toLowerCase().trim();

  const filtered = globalSimMasterData.filter(item => {
    const matchSim = selectedSim ? item.simulationId === selectedSim : true;
    const matchName = (item.studentName || "").toLowerCase().includes(keyword);
    return matchSim && matchName;
  });

  renderSimulationReportTable(filtered);
};

function renderSimulationReportTable(dataList) {
  const tbody = document.getElementById("simReportTableBody");
  if (!tbody) return;

  if (dataList.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" style="text-align: center; color: #94a3b8; padding: 20px;">📭 Belum ada siswa yang menyelesaikan simulasi ini.</td></tr>`;
    return;
  }

  dataList.sort((a, b) => (b.submittedAt?.toMillis?.() || 0) - (a.submittedAt?.toMillis?.() || 0));

  let html = "";
  dataList.forEach((item, index) => {
    let scoreColor = item.score >= 75 ? "#059669" : "#dc2626";
    let statusBadge = item.isPassed
      ? `<span style="background: #10b981; color: white; padding: 2px 8px; border-radius: 4px; font-weight: bold; font-size: 11px;">LULUS</span>`
      : `<span style="background: #ef4444; color: white; padding: 2px 8px; border-radius: 4px; font-weight: bold; font-size: 11px;">TIDAK LULUS</span>`;

    let timeText = "-";
    if (item.submittedAt) {
      const dateObj = item.submittedAt.toDate ? item.submittedAt.toDate() : new Date(item.submittedAt);
      timeText = dateObj.toLocaleDateString("id-ID", { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    }

    html += `
      <tr>
        <td>${index + 1}</td>
        <td><b>👤 ${item.studentName}</b></td>
        <td>${item.studentSchool}</td>
        <td><span style="color: #2563eb; font-weight: 500;">🎯 ${item.simulationTitle}</span></td>
        <td><span style="background: ${scoreColor}; color: white; padding: 2px 8px; border-radius: 4px; font-weight: bold; font-size: 12px;">${item.score}</span></td>
        <td>${statusBadge}</td>
        <td style="font-size: 12px; color: #64748b;">${timeText}</td>
        <td>
          <button onclick="deleteSimulationSubmission('${item.submissionId}')" style="background: #ef4444; color: white; border: none; padding: 5px 10px; border-radius: 4px; font-size: 11px; cursor: pointer;">🗑️ Hapus</button>
        </td>
      </tr>
    `;
  });

  tbody.innerHTML = html;
}

window.deleteSimulationSubmission = async (subId) => {
  if (!confirm("Apakah Anda yakin ingin menghapus hasil simulasi ini? Siswa dapat mengulang ujian jika riwayat dihapus.")) {
    return;
  }

  try {
    await deleteDoc(doc(dbSecondary, "student_simulation_submissions", subId));
    showToast("Hasil simulasi berhasil dihapus");
    const user = auth.currentUser;
    if (user) await loadSimulationReports(user);
  } catch (err) {
    console.error("Gagal menghapus hasil simulasi:", err);
    showToast("Gagal menghapus rekap simulasi", "error");
  }
};

// ==========================
// DAFTAR KELAS & SISWA
// ==========================
async function loadClassWithStudents(user) {
  try {
    if (!currentSchoolId) return;

    const container = document.getElementById("classListContainer");
    if (!container) return;
    container.innerHTML = "⏳ Memuat data kelas dan daftar siswa...";

    const qClasses = query(
      collection(db, "classes"),
      where("teacherIds", "array-contains", user.uid),
      where("schoolId", "==", currentSchoolId)
    );

    const snapClasses = await getDocs(qClasses);

    if (snapClasses.empty) {
      container.innerHTML = "<p>📭 Anda belum diplot mengampu kelas mana pun oleh admin.</p>";
      return;
    }

    container.innerHTML = "";

    for (const classDoc of snapClasses.docs) {
      const classData = classDoc.data();
      const classId = classDoc.id;

      const isWaliKelas = classData.homeroomTeacherId === user.uid;
      const waliKelasBadge = isWaliKelas
        ? `<span style="background-color: #10b981; color: white; padding: 2px 8px; border-radius: 4px; font-size: 11px; font-weight: bold; margin-left: 8px;">👑 Wali Kelas</span>`
        : "";

      const classTeachersMapping = classData.teachers || {};
      const mySubjects = classTeachersMapping[user.uid] || [];
      const subjectsText = mySubjects.length > 0 ? mySubjects.join(", ") : "- Tidak ada mapel terpilih";

      const qStudents = query(collection(db, "students"), where("classId", "==", classId));
      const snapStudents = await getDocs(qStudents);

      const cleanStudents = [];
      snapStudents.forEach(sDoc => {
        cleanStudents.push(sDoc.data());
      });

      cleanStudents.sort((a, b) => (a.name || "").localeCompare(b.name || ""));

      const div = document.createElement("div");
      div.className = "class-box";
      div.style.marginBottom = "15px";

      div.innerHTML = `
        <button class="class-toggle" style="width:100%; text-align:left; display:flex; justify-content:space-between; align-items:center; padding:12px; cursor:pointer; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px;">
          <span>📋 <b>${classData.name}</b> ${waliKelasBadge}</span>
          <span style="font-size:12px; color:#4f46e5; font-weight:600;">📖 ${mySubjects.length} Mapel</span>
        </button>

        <div class="class-detail" style="display:none; padding:15px; border:1px solid #e2e8f0; border-top:none; border-radius:0 0 8px 8px; background:#fff;">
          <div style="margin-bottom:10px; font-size:13px; color:#475569; line-height:1.6;">
            <div>• Jabatan Anda: <b>${isWaliKelas ? "Wali Kelas" : "Guru Pengampu"}</b></div>
            <div>• Mengajar Mapel: <span style="color:#4f46e5; font-weight:600;">${subjectsText}</span></div>
            <div>• Total Siswa Terdaftar: <b>${cleanStudents.length} Murid</b></div>
          </div>

          <div class="export-buttons" style="margin-bottom:15px;">
            <button class="btn-export btn-csv" style="padding: 6px 12px; background:#10b981; color:white; border:none; border-radius:6px; cursor:pointer; font-size:12px;">Export CSV</button>
            <button class="btn-export btn-pdf" style="padding: 6px 12px; background:#ef4444; color:white; border:none; border-radius:6px; cursor:pointer; margin-left:5px; font-size:12px;">Download PDF</button>
          </div>

          <strong style="font-size:13px; display:block; margin-bottom:5px; color:#1e293b;">Daftar Murid Kelas:</strong>
          <ul style="list-style:none; padding:0; margin:0; max-height:200px; overflow-y:auto;">
            ${
              cleanStudents.length > 0
                ? cleanStudents.map((s, index) => `<li style="padding:6px 0; border-bottom:1px dashed #f1f5f9; font-size:13px;">${index + 1}. 👤 ${s.name} (${s.email || "-"})</li>`).join("")
                : "<li style='color:#94a3b8; font-size:13px;'>📭 Belum ada siswa terdaftar di kelas ini</li>"
            }
          </ul>
        </div>
      `;

      div.querySelector(".class-toggle").onclick = () => {
        const detail = div.querySelector(".class-detail");
        detail.style.display = detail.style.display === "none" ? "block" : "none";
      };

      div.querySelector(".btn-csv").onclick = () => exportCSV(cleanStudents, classData.name);
      div.querySelector(".btn-pdf").onclick = () => exportPDF(cleanStudents, classData.name);

      container.appendChild(div);
    }

  } catch (err) {
    console.error("Gagal merelasikan data siswa dan kelas guru:", err);
    const container = document.getElementById("classListContainer");
    if (container) container.innerHTML = "<p style='color:red;'>❌ Gagal memuat detail data siswa</p>";
  }
}

window.exportCSV = (students, className) => {
  let csv = "Nama,Email\n";
  students.forEach(s => {
    csv += `"${s.name}","${s.email || "-"}"\n`;
  });

  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `Data_Siswa_Kelas_${className.replace(/\s+/g, '_')}.csv`;
  a.click();
  window.URL.revokeObjectURL(url);
};

window.exportPDF = async (students, className) => {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();

  const getBase64FromURL = async (url) => {
    try {
      const res = await fetch(url);
      const blob = await res.blob();
      return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result);
        reader.readAsDataURL(blob);
      });
    } catch {
      return null;
    }
  };

  let logoBase64 = await getBase64FromURL(currentSchoolLogo);
  if (logoBase64) {
    doc.addImage(logoBase64, "PNG", 14, 10, 18, 18);
  }

  doc.setFontSize(14);
  doc.text(currentSchoolName, 36, 15);
  doc.setFontSize(10);
  doc.text("Laporan Anggota Akademik Siswa", 36, 22);

  doc.setFontSize(12);
  doc.text(`Kelas: ${className}`, 14, 38);
  const today = new Date().toLocaleDateString("id-ID", { year: 'numeric', month: 'long', day: 'numeric' });
  doc.text(`Tanggal Cetak: ${today}`, 14, 44);

  const tableData = students.map((s, i) => [i + 1, s.name || "-", s.email || "-"]);

  doc.autoTable({
    startY: 50,
    head: [["No", "Nama Siswa", "Email"]],
    body: tableData,
    styles: { fontSize: 10, cellPadding: 3 },
    headStyles: { fillColor: [79, 70, 229], textColor: 255 },
    alternateRowStyles: { fillColor: [248, 250, 252] },
  });

  doc.text(`Total terdata: ${students.length} Siswa`, 14, doc.lastAutoTable.finalY + 10);
  doc.save(`Laporan_Siswa_Kelas_${className.replace(/\s+/g, '_')}.pdf`);
};

// ==========================
// MODAL PROFILE & HELPERS
// ==========================
window.openProfileModal = () => document.getElementById("profileModal").classList.add("active");
window.closeProfileModal = () => document.getElementById("profileModal").classList.remove("active");

window.saveProfile = async () => {
  const user = auth.currentUser;
  if (!user) return;

  const name = document.getElementById("profileName").value.trim();
  const email = document.getElementById("profileEmail").value.trim();
  const file = document.getElementById("profileAvatarFile").files[0];

  if (!name || !email) {
    showToast("Isi semua data profil wajib!", "error");
    return;
  }

  try {
    const userSnap = await getDoc(doc(db, "users", user.uid));
    const userData = userSnap.data();
    let avatarURL = userData?.avatarURL ?? "/LMS/assets/images/default-avatar.png";

    if (file) {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("upload_preset", "avatar_upload");

      const res = await fetch(`https://api.cloudinary.com/v1_1/djlvnubgn/image/upload`, {
        method: "POST",
        body: formData
      });
      const data = await res.json();

      if (data && data.secure_url) {
        avatarURL = data.secure_url;
      } else {
        throw new Error("Respon Cloudinary tidak valid");
      }
    }

    await updateProfile(user, { displayName: name, photoURL: avatarURL });
    if (email !== user.email) {
      await updateEmail(user, email);
    }

    await updateDoc(doc(db, "users", user.uid), { name, email, avatarURL });
    showToast("Profil guru berhasil diperbarui");
    closeProfileModal();

    const updatedUserSnap = await getDoc(doc(db, "users", user.uid));
    await loadProfileHeader(updatedUserSnap.data());

  } catch (err) {
    console.error(err);
    showToast("Gagal memperbarui data profil", "error");
  }
};

function lockDashboard() {
  const main = document.querySelector(".main");
  if (!main) return;
  main.innerHTML = `
    <div style="display:flex; justify-content:center; align-items:center; height:80vh; flex-direction:column; text-align:center;">
      <h1 style="color:red;">🚫 Akses Ditolak</h1>
      <p>Sekolah kamu sedang dalam status <b>nonaktif</b></p>
      <button onclick="window.location='/LMS/login.html'" class="btn-edit" style="margin-top:15px;">Kembali</button>
    </div>
  `;
}

function showToast(message, type = "success") {
  const toast = document.getElementById("toast");
  const msg = document.getElementById("toastMessage");
  if (toast && msg) {
    msg.innerText = message;
    toast.className = "toast active";
    if (type === "error") toast.classList.add("error");
    setTimeout(() => toast.classList.remove("active"), 3000);
  }
}
