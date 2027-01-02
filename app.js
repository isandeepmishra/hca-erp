const ACCESS_PIN = '9530';
let pendingRole = null;
let activeStudentRoll = null;

const firebaseConfig = {
  apiKey: "AIzaSyDf-InYnK7TzlIB3z0m5zAvDss2tvunT2U",
  authDomain: "hca-erp.firebaseapp.com",
  projectId: "hca-erp",
  storageBucket: "hca-erp.firebasestorage.app",
  messagingSenderId: "540614167196",
  appId: "1:540614167196:web:407fc3e49b35968a3cbb59"
};

firebase.initializeApp(firebaseConfig);
const cloudDB = firebase.firestore();
// Purana document (sirf migration ke liye fallback)
const CLOUD_DOC_LEGACY = cloudDB.collection('hca_erp').doc('campus_data');
// Naye 4 alag documents (1MB limit khatam karne ke liye)
const DOC_STUDENTS = cloudDB.collection('hca_erp').doc('students');
const DOC_TEACHERS = cloudDB.collection('hca_erp').doc('teachers');
const DOC_NON_TEACHING = cloudDB.collection('hca_erp').doc('non_teaching');
const DOC_SETTINGS = cloudDB.collection('hca_erp').doc('settings');

const roleTitles = {
  principal: 'Principal Login',
  teacher: 'Teacher Login',
  staff: 'Office & Library Login',
  student: 'Student Login'
};

const db = {
  currentRole: null,
  students: [],
  teachers: [],
  nonTeaching: [],
  timetable: [
    { start: '09:00', end: '09:40', time: '09:00 - 09:40 AM', subject: 'Data Structures', teacher: 'Prof. Rajesh Verma', room: 'Lab 2' },
    { start: '09:40', end: '10:20', time: '09:40 - 10:20 AM', subject: 'Operating Systems', teacher: 'Dr. Sunita Sharma', room: '104' },
    { start: '10:20', end: '11:00', time: '10:20 - 11:00 AM', subject: 'Corporate Accounting', teacher: 'Dr. Anil Khanna', room: '201' },
    { start: '11:00', end: '11:40', time: '11:00 - 11:40 AM', subject: 'Computer Networks', teacher: 'Prof. Rajesh Verma', room: 'Lab 1' },
    { start: '11:40', end: '12:20', time: '11:40 - 12:20 PM', subject: 'Break / Library', teacher: 'Self Study', room: 'Library' },
    { start: '12:20', end: '13:00', time: '12:20 - 01:00 PM', subject: 'Web Designing', teacher: 'Dr. Monika Sharma', room: 'Lab 2' },
    { start: '13:00', end: '13:40', time: '01:00 - 01:40 PM', subject: 'Mathematics', teacher: 'Mr. Sanjay Khanna', room: '102' },
    { start: '13:40', end: '14:20', time: '01:40 - 02:20 PM', subject: 'English Communication', teacher: 'Dr. Sunita Sharma', room: '105' }
  ],
  notice: { title: '', text: '', url: '', updatedAt: '' },
  noticeHistory: [],
  collegeOff: { isOff: false, reason: '' },
  docRequests: []
};

const DB_KEY = 'hca_erp_permanent_data_v1';
const SESSION_KEY = 'hca_erp_session_v1';

// Active Tab, Filter & Edit State
window.staffFilter = window.staffFilter || { search: '', cls: '', term: '' };
window.principalFilter = window.principalFilter || { search: '', cls: '', term: '' };
window.staffActiveTab = window.staffActiveTab || 'students';
window.principalActiveTab = window.principalActiveTab || 'students';
window.publicFacultyTab = window.publicFacultyTab || 'teaching';
window.editingTeacherIdx = null;
window.editingNTIdx = null;

function switchStaffTab(tab) {
  window.staffActiveTab = tab;
  renderDashboard('staff');
}

function switchPrincipalTab(tab) {
  window.principalActiveTab = tab;
  renderDashboard('principal');
}

function switchPublicFacultyTab(tab) {
  window.publicFacultyTab = tab;
  openFacultyModal();
}

// Photo ko chhota (compress) karke save karne ka helper (Firebase 1MB limit bachane ke liye)
function compressImage(file, maxSize = 200, quality = 0.72) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let w = img.width;
        let h = img.height;
        if (w > h) {
          if (w > maxSize) { h = Math.round(h * maxSize / w); w = maxSize; }
        } else {
          if (h > maxSize) { w = Math.round(w * maxSize / h); h = maxSize; }
        }
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => resolve(e.target.result);
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
}

function getSortedTeachers() {
  return db.teachers
    .map((t, idx) => ({ t, idx }))
    .sort((a, b) => {
      const sa = (a.t.serial !== undefined && a.t.serial !== '' && !isNaN(a.t.serial)) ? Number(a.t.serial) : 99999;
      const sb = (b.t.serial !== undefined && b.t.serial !== '' && !isNaN(b.t.serial)) ? Number(b.t.serial) : 99999;
      return sa - sb;
    });
}

function getSortedNonTeaching() {
  return (db.nonTeaching || [])
    .map((t, idx) => ({ t, idx }))
    .sort((a, b) => (Number(a.t.serial) || 99999) - (Number(b.t.serial) || 99999));
}

function updateHomeNotice() {
  const txt = document.getElementById('homeNoticeText');
  if (!txt) return;
  if (db.collegeOff && db.collegeOff.isOff) {
    txt.textContent = `COLLEGE CLOSED TODAY: ${db.collegeOff.reason || 'Official Holiday'}`;
  } else if (new Date().getDay() === 0) {
    txt.textContent = 'College Closed Today — Sunday (Weekly Off)';
  } else if (db.notice && db.notice.text) {
    const prefix = db.notice.title ? `${db.notice.title}: ` : '';
    txt.textContent = `${prefix}${db.notice.text}` + (db.notice.updatedAt ? ` (${db.notice.updatedAt})` : '');
  } else {
    txt.textContent = 'Welcome to Hindu College, Amritsar Smart Campus ERP Portal • Students can log in using their Roll No. & 4-digit PIN.';
  }
}

function teacherAvatarHtml(t, sizeClass = 'w-14 h-14 text-lg') {
  if (t.photo) {
    return `<img src="${t.photo}" alt="${t.name}" class="${sizeClass} rounded-full object-cover border-2 border-amber-400 shrink-0 shadow-sm" />`;
  }
  const initials = (t.name || '?').replace(/^(Dr\.|Prof\.|Mr\.|Ms\.|Mrs\.)\s*/i, '').trim().charAt(0).toUpperCase() || '?';
  return `<div class="${sizeClass} rounded-full bg-blue-900 text-amber-300 flex items-center justify-center font-extrabold border-2 border-amber-400 shrink-0 shadow-sm">${initials}</div>`;
}

function openFacultyModal() {
  const tab = window.publicFacultyTab || 'teaching';
  const sortedTeachers = getSortedTeachers();
  const sortedNT = getSortedNonTeaching();
  const list = document.getElementById('publicFacultyList');

  const tabBar = `
    <div class="sm:col-span-2 flex flex-wrap gap-2 pb-3 mb-1 border-b">
      <button onclick="switchPublicFacultyTab('teaching')" class="px-3.5 py-2 rounded-xl text-xs font-bold transition ${
        tab === 'teaching'
          ? 'bg-blue-900 text-white shadow-sm'
          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
      }">👨‍🏫 Teaching Staff (${sortedTeachers.length})</button>
      <button onclick="switchPublicFacultyTab('nonteaching')" class="px-3.5 py-2 rounded-xl text-xs font-bold transition ${
        tab === 'nonteaching'
          ? 'bg-purple-700 text-white shadow-sm'
          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
      }">👥 Non-Teaching Staff (${sortedNT.length})</button>
    </div>`;

  let cardsHtml = '';

  if (tab === 'teaching') {
    cardsHtml = sortedTeachers.length
      ? sortedTeachers.map(({ t, idx }) => `
        <button onclick="openTeacherDetailModal(${idx})" class="text-left p-3.5 bg-slate-50 hover:bg-blue-50/70 border border-slate-200 hover:border-blue-300 rounded-xl flex items-start gap-3 transition cursor-pointer w-full">
          ${teacherAvatarHtml(t, 'w-14 h-14 text-lg')}
          <div class="min-w-0 flex-1">
            <p class="font-bold text-sm text-blue-950 truncate">${t.name}</p>
            ${t.designation ? `<p class="text-[11px] font-bold text-amber-700">${t.designation}</p>` : ''}
            <p class="text-xs text-slate-600 mt-0.5">${t.dept || ''}${t.qual ? ' • ' + t.qual : ''}${t.exp ? ' (' + t.exp + ')' : ''}</p>
            <p class="text-xs text-slate-700 mt-1 truncate"><strong>Subjects:</strong> ${t.subjects || 'N/A'}</p>
            <p class="text-[11px] text-blue-800 font-semibold mt-1.5">View Full Profile →</p>
          </div>
        </button>`).join('')
      : `<div class="sm:col-span-2 text-center py-8 text-sm text-slate-500">Abhi koi teacher add nahi hua hai. <strong>Office &amp; Library → + Add Teacher</strong> se teachers add karein.</div>`;
  } else {
    cardsHtml = sortedNT.length
      ? sortedNT.map(({ t, idx }) => `
        <button onclick="openNonTeachingDetailModal(${idx})" class="text-left p-3.5 bg-slate-50 hover:bg-purple-50/70 border border-slate-200 hover:border-purple-300 rounded-xl flex items-start gap-3 transition cursor-pointer w-full">
          ${teacherAvatarHtml(t, 'w-14 h-14 text-lg')}
          <div class="min-w-0 flex-1">
            <p class="font-bold text-sm text-blue-950 truncate">${t.name}</p>
            ${t.designation ? `<p class="text-[11px] font-bold text-purple-700">${t.designation}</p>` : ''}
            <p class="text-xs text-slate-600 mt-0.5">${t.dept || 'Office / Campus'}${t.qual ? ' • ' + t.qual : ''}</p>
            <p class="text-xs text-slate-700 mt-1 truncate"><strong>Phone:</strong> ${t.phone || 'N/A'}</p>
            <p class="text-[11px] text-purple-800 font-semibold mt-1.5">View Full Profile →</p>
          </div>
        </button>`).join('')
      : `<div class="sm:col-span-2 text-center py-8 text-sm text-slate-500">Abhi koi Non-Teaching staff add nahi hua hai. <strong>Office &amp; Library → + Add Non-Teaching</strong> se add karein.</div>`;
  }

  list.innerHTML = tabBar + cardsHtml;
  document.getElementById('facultyModal').classList.remove('hidden');
}

function closeFacultyModal() {
  document.getElementById('facultyModal').classList.add('hidden');
}

function openTeacherDetailModal(idx) {
  const t = db.teachers[idx];
  if (!t) return;
  document.getElementById('teacherDetailContent').innerHTML = `
    <div class="flex items-start justify-between gap-4 pb-4 border-b">
      <div class="flex items-center gap-4">
        ${teacherAvatarHtml(t, 'w-20 h-20 text-2xl')}
        <div>
          <h3 class="text-xl font-extrabold text-blue-950">${t.name}</h3>
          ${t.designation ? `<span class="inline-block mt-1 text-xs font-bold bg-amber-100 text-amber-800 px-2.5 py-0.5 rounded-full">${t.designation}</span>` : ''}
          ${t.dept ? `<p class="text-xs text-slate-500 mt-1">${t.dept}</p>` : ''}
        </div>
      </div>
      <button onclick="closeTeacherDetailModal()" class="text-slate-400 hover:text-slate-800 text-2xl leading-none font-bold">&times;</button>
    </div>

    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 my-4 text-xs">
      <div class="bg-slate-50 border rounded-xl p-3">
        <p class="text-[11px] text-slate-500 font-semibold uppercase">Qualification</p>
        <p class="font-bold text-slate-800 mt-0.5">${t.qual || 'N/A'}</p>
      </div>
      <div class="bg-slate-50 border rounded-xl p-3">
        <p class="text-[11px] text-slate-500 font-semibold uppercase">Experience</p>
        <p class="font-bold text-slate-800 mt-0.5">${t.exp || 'N/A'}</p>
      </div>
      <div class="bg-slate-50 border rounded-xl p-3 sm:col-span-2">
        <p class="text-[11px] text-slate-500 font-semibold uppercase">Subjects Taught</p>
        <p class="font-bold text-slate-800 mt-0.5">${t.subjects || 'N/A'}</p>
      </div>
    </div>

    ${t.meet ? `
      <div class="bg-blue-50/70 border-l-4 border-blue-900 rounded-r-xl p-4 mb-4">
        <p class="text-[11px] font-bold uppercase tracking-wider text-blue-900 mb-1.5">Additional Information / Details</p>
        <p class="text-sm text-slate-800 whitespace-pre-wrap break-words leading-relaxed">${t.meet}</p>
      </div>` : ''}

    <div class="flex justify-end pt-2 border-t">
      <button onclick="closeTeacherDetailModal()" class="bg-blue-900 hover:bg-blue-950 text-white text-xs font-bold px-5 py-2.5 rounded-xl">Close</button>
    </div>
  `;
  document.getElementById('teacherDetailModal').classList.remove('hidden');
}

function openNonTeachingDetailModal(idx) {
  const t = (db.nonTeaching || [])[idx];
  if (!t) return;
  document.getElementById('teacherDetailContent').innerHTML = `
    <div class="flex items-start justify-between gap-4 pb-4 border-b">
      <div class="flex items-center gap-4">
        ${teacherAvatarHtml(t, 'w-20 h-20 text-2xl')}
        <div>
          <h3 class="text-xl font-extrabold text-blue-950">${t.name}</h3>
          ${t.designation ? `<span class="inline-block mt-1 text-xs font-bold bg-purple-100 text-purple-800 px-2.5 py-0.5 rounded-full">${t.designation}</span>` : ''}
          ${t.dept ? `<p class="text-xs text-slate-500 mt-1">${t.dept}</p>` : ''}
        </div>
      </div>
      <button onclick="closeTeacherDetailModal()" class="text-slate-400 hover:text-slate-800 text-2xl leading-none font-bold">&times;</button>
    </div>

    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 my-4 text-xs">
      <div class="bg-slate-50 border rounded-xl p-3">
        <p class="text-[11px] text-slate-500 font-semibold uppercase">Qualification / Education</p>
        <p class="font-bold text-slate-800 mt-0.5">${t.qual || 'N/A'}</p>
      </div>
      <div class="bg-slate-50 border rounded-xl p-3">
        <p class="text-[11px] text-slate-500 font-semibold uppercase">Phone No.</p>
        <p class="font-bold text-slate-800 mt-0.5">${t.phone || 'N/A'}</p>
      </div>
    </div>

    ${t.bio ? `
      <div class="bg-purple-50/70 border-l-4 border-purple-700 rounded-r-xl p-4 mb-4">
        <p class="text-[11px] font-bold uppercase tracking-wider text-purple-900 mb-1.5">Additional Information / Bio</p>
        <p class="text-sm text-slate-800 whitespace-pre-wrap break-words leading-relaxed">${t.bio}</p>
      </div>` : ''}

    <div class="flex justify-end pt-2 border-t">
      <button onclick="closeTeacherDetailModal()" class="bg-blue-900 hover:bg-blue-950 text-white text-xs font-bold px-5 py-2.5 rounded-xl">Close</button>
    </div>
  `;
  document.getElementById('teacherDetailModal').classList.remove('hidden');
}

function closeTeacherDetailModal() {
  document.getElementById('teacherDetailModal').classList.add('hidden');
}

function generateRandomPin() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

function ensureStudentPins() {
  let changed = false;
  db.students.forEach(s => {
    if (!s.pin || String(s.pin).trim().length !== 4) {
      s.pin = generateRandomPin();
      changed = true;
    }
  });
  if (changed) saveDB();
}

function setCloudStatus(text) {
  const el = document.getElementById('cloudStatus');
  if (el) el.textContent = text;
}

function saveDB() {
  const localPayload = {
    students: db.students,
    teachers: db.teachers,
    nonTeaching: db.nonTeaching || [],
    timetable: db.timetable,
    notice: db.notice,
    noticeHistory: db.noticeHistory || [],
    collegeOff: db.collegeOff || { isOff: false, reason: '' },
    docRequests: db.docRequests || [],
    updatedAt: new Date().toISOString()
  };

  try {
    localStorage.setItem(DB_KEY, JSON.stringify(localPayload));
  } catch (e) {
    console.error('Local save error:', e);
  }
  updateHomeNotice();
  setCloudStatus('☁️ Saving...');

  Promise.all([
    DOC_STUDENTS.set({ students: db.students, updatedAt: localPayload.updatedAt }),
    DOC_TEACHERS.set({ teachers: db.teachers, updatedAt: localPayload.updatedAt }),
    DOC_NON_TEACHING.set({ nonTeaching: db.nonTeaching || [], updatedAt: localPayload.updatedAt }),
    DOC_SETTINGS.set({
      timetable: db.timetable,
      notice: db.notice,
      noticeHistory: db.noticeHistory || [],
      collegeOff: db.collegeOff || { isOff: false, reason: '' },
      docRequests: db.docRequests || [],
      updatedAt: localPayload.updatedAt
    })
  ])
    .then(() => setCloudStatus('☁️ Live Synced'))
    .catch((err) => {
      console.error('Cloud save error:', err);
      setCloudStatus('⚠️ Sync Failed');
      showToast('⚠️ Firebase save error: ' + (err.message || 'Check size/connection'));
    });
}

function loadLocalDB() {
  try {
    const saved = localStorage.getItem(DB_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed.students)) db.students = parsed.students;
      if (Array.isArray(parsed.teachers)) db.teachers = parsed.teachers;
      if (Array.isArray(parsed.nonTeaching)) db.nonTeaching = parsed.nonTeaching;
      if (Array.isArray(parsed.timetable) && parsed.timetable.length && parsed.timetable[0].start) db.timetable = parsed.timetable;
      if (parsed.notice) db.notice = parsed.notice;
      if (Array.isArray(parsed.noticeHistory)) db.noticeHistory = parsed.noticeHistory;
      if (parsed.collegeOff) db.collegeOff = parsed.collegeOff;
      if (Array.isArray(parsed.docRequests)) db.docRequests = parsed.docRequests;
    }
  } catch (e) {
    console.error('Local load error:', e);
  }
}

function restoreSession() {
  try {
    const saved = localStorage.getItem(SESSION_KEY);
    if (!saved) return;
    const session = JSON.parse(saved);
    if (session && session.role) {
      activeStudentRoll = session.studentRoll || null;
      document.getElementById('welcomeScreen').classList.add('hidden');
      document.getElementById('appShell').classList.remove('hidden');
      switchRoleDirect(session.role);
    }
  } catch (e) {
    console.error('Session restore error:', e);
  }
}

function syncLocalAndUI() {
  try {
    localStorage.setItem(DB_KEY, JSON.stringify({
      students: db.students,
      teachers: db.teachers,
      nonTeaching: db.nonTeaching || [],
      timetable: db.timetable,
      notice: db.notice,
      noticeHistory: db.noticeHistory || [],
      collegeOff: db.collegeOff || { isOff: false, reason: '' },
      docRequests: db.docRequests || []
    }));
  } catch (e) {}
  setCloudStatus('☁️ Live Synced');
  updateHomeNotice();
  ensureStudentPins();
  if (db.currentRole) renderDashboard(db.currentRole);
}

loadLocalDB();
updateHomeNotice();
restoreSession();

// Auto-migration check: agar naye documents nahi hain to purane campus_data se load karke split karein
DOC_TEACHERS.get().then((snap) => {
  if (!snap.exists) {
    CLOUD_DOC_LEGACY.get().then((oldDoc) => {
      if (oldDoc.exists) {
        const data = oldDoc.data();
        if (Array.isArray(data.students)) db.students = data.students;
        if (Array.isArray(data.teachers)) db.teachers = data.teachers;
        if (Array.isArray(data.timetable) && data.timetable.length && data.timetable[0].start) db.timetable = data.timetable;
        if (data.notice) db.notice = data.notice;
        if (Array.isArray(data.noticeHistory)) db.noticeHistory = data.noticeHistory;
        if (data.collegeOff) db.collegeOff = data.collegeOff;
        if (Array.isArray(data.docRequests)) db.docRequests = data.docRequests;
        saveDB();
        showToast('✅ Purana data safely naye cloud documents mein shift ho gaya!');
        syncLocalAndUI();
      }
    }).catch(() => {});
  }
}).catch(() => {});

// Real-time listeners for all 4 split documents
DOC_STUDENTS.onSnapshot((doc) => {
  if (doc.exists && Array.isArray(doc.data().students)) {
    db.students = doc.data().students;
    syncLocalAndUI();
  }
}, (err) => { console.error('Students sync error:', err); setCloudStatus('⚠️ Local Only'); });

DOC_TEACHERS.onSnapshot((doc) => {
  if (doc.exists && Array.isArray(doc.data().teachers)) {
    db.teachers = doc.data().teachers;
    syncLocalAndUI();
  }
}, (err) => { console.error('Teachers sync error:', err); setCloudStatus('⚠️ Local Only'); });

DOC_NON_TEACHING.onSnapshot((doc) => {
  if (doc.exists && Array.isArray(doc.data().nonTeaching)) {
    db.nonTeaching = doc.data().nonTeaching;
    syncLocalAndUI();
  }
}, (err) => { console.error('Non-Teaching sync error:', err); });

DOC_SETTINGS.onSnapshot((doc) => {
  if (doc.exists) {
    const d = doc.data();
    if (Array.isArray(d.timetable) && d.timetable.length && d.timetable[0].start) db.timetable = d.timetable;
    if (d.notice) db.notice = d.notice;
    if (Array.isArray(d.noticeHistory)) db.noticeHistory = d.noticeHistory;
    if (d.collegeOff) db.collegeOff = d.collegeOff;
    if (Array.isArray(d.docRequests)) db.docRequests = d.docRequests;
    syncLocalAndUI();
  }
}, (err) => { console.error('Settings sync error:', err); setCloudStatus('⚠️ Local Only'); });

function showToast(msg) {
  const t = document.getElementById('toast');
  t.innerHTML = msg;
  t.classList.remove('hidden');
  setTimeout(() => t.classList.add('hidden'), 4500);
}

function openLogin(role) {
  pendingRole = role;
  document.getElementById('pinModalTitle').textContent = roleTitles[role] || 'Enter Access PIN';
  document.getElementById('pinInput').value = '';
  document.getElementById('loginRollInput').value = '';
  document.getElementById('pinError').classList.add('hidden');

  const rollGroup = document.getElementById('rollNoGroup');
  if (role === 'student') {
    rollGroup.classList.remove('hidden');
    setTimeout(() => document.getElementById('loginRollInput').focus(), 100);
  } else {
    rollGroup.classList.add('hidden');
    setTimeout(() => document.getElementById('pinInput').focus(), 100);
  }

  document.getElementById('pinModal').classList.remove('hidden');
  if (db.currentRole) document.getElementById('roleSwitcher').value = db.currentRole;
}

function closePinModal() {
  document.getElementById('pinModal').classList.add('hidden');
  pendingRole = null;
}

function verifyPin() {
  const enteredPin = document.getElementById('pinInput').value.trim();
  const roleToOpen = pendingRole || 'principal';

  if (roleToOpen === 'student') {
    const enteredRoll = document.getElementById('loginRollInput').value.trim();
    const student = db.students.find(s => String(s.roll).trim() === enteredRoll && String(s.pin).trim() === enteredPin);
    if (!student) {
      const err = document.getElementById('pinError');
      err.textContent = '❌ Galat Roll No. ya PIN! Office se check karein.';
      err.classList.remove('hidden');
      document.getElementById('pinInput').value = '';
      return;
    }
    activeStudentRoll = student.roll;
  } else {
    if (enteredPin !== ACCESS_PIN) {
      const err = document.getElementById('pinError');
      err.textContent = '❌ Galat PIN! Dobara koshish karein.';
      err.classList.remove('hidden');
      document.getElementById('pinInput').value = '';
      document.getElementById('pinInput').focus();
      return;
    }
    activeStudentRoll = null;
  }

  closePinModal();
  document.getElementById('welcomeScreen').classList.add('hidden');
  document.getElementById('appShell').classList.remove('hidden');
  switchRoleDirect(roleToOpen);
}

function logout() {
  db.currentRole = null;
  activeStudentRoll = null;
  localStorage.removeItem(SESSION_KEY);
  document.getElementById('appShell').classList.add('hidden');
  document.getElementById('welcomeScreen').classList.remove('hidden');
  updateHomeNotice();
}

function setOneSignalRoleTag(role) {
  window.OneSignalDeferred = window.OneSignalDeferred || [];
  OneSignalDeferred.push(function(OneSignal) {
    if (!OneSignal || !OneSignal.User || !OneSignal.User.addTag) return;
    const tagValue = role === 'staff' ? 'non_teaching' : role;
    OneSignal.User.addTag('role', tagValue);
    if (role === 'student' && activeStudentRoll) {
      OneSignal.User.addTag('roll', String(activeStudentRoll).trim());
    }
  });
}

function switchRoleDirect(role) {
  db.currentRole = role;
  localStorage.setItem(SESSION_KEY, JSON.stringify({
    role: role,
    studentRoll: activeStudentRoll || null
  }));
  setOneSignalRoleTag(role);
  document.getElementById('roleSwitcher').value = role;
  document.getElementById('roleBadge').textContent = role.toUpperCase();
  renderDashboard(role);
}

function waLink(phone, msg) {
  return `https://wa.me/91${phone}?text=${encodeURIComponent(msg)}`;
}

// =========================================================
// FEE & LIBRARY BOOK DUE PUSH REMINDERS
// =========================================================
function sendFeeReminderPush(idx) {
  const s = db.students[idx];
  if (!s) return;
  const bal = (s.totalFee || 0) - (s.paidFee || 0);
  if (bal <= 0) return showToast(`ℹ️ ${s.name} ki koi fee pending nahi hai.`);

  fetch('/api/send-notice', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: '💰 Fee Due Reminder — Hindu College',
      message: `Dear ${s.name} (Roll: ${s.roll}), aapki ₹${bal.toLocaleString()} college fee pending hai. Kripya jald Office mein jama karwayein.`,
      url: 'https://hca-erp.vercel.app',
      targetRoll: s.roll
    })
  })
  .then(r => r.json())
  .then(res => {
    if (res && res.success) {
      showToast(`🔔 Fee reminder push notification <strong>${s.name}</strong> (Roll: ${s.roll}) ko bhej diya gaya!`);
    } else {
      showToast('⚠️ Push bhejne mein samasya aayi (Student ne app par login kiya ho).');
    }
  })
  .catch(() => showToast('⚠️ Network error while sending push.'));
}

function sendBookReminderPush(idx) {
  const s = db.students[idx];
  if (!s) return;
  const books = Array.isArray(s.books) ? s.books : [];
  if (!books.length) return showToast(`ℹ️ ${s.name} ke naam koi library book issue nahi hai.`);

  const titles = books.map(b => `${b.title} (Due: ${b.due})`).join(', ');
  fetch('/api/send-notice', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: '📚 Library Book Return Reminder',
      message: `Dear ${s.name} (Roll: ${s.roll}), kripya issued library book(s) return/renew karein: ${titles}.`,
      url: 'https://hca-erp.vercel.app',
      targetRoll: s.roll
    })
  })
  .then(r => r.json())
  .then(res => {
    if (res && res.success) {
      showToast(`📚 Library book reminder <strong>${s.name}</strong> (Roll: ${s.roll}) ko bhej diya gaya!`);
    } else {
      showToast('⚠️ Push bhejne mein samasya aayi.');
    }
  })
  .catch(() => showToast('⚠️ Network error while sending push.'));
}

function sendQuickStudentReminder(idx) {
  const s = db.students[idx];
  if (!s) return;
  const bal = (s.totalFee || 0) - (s.paidFee || 0);
  const hasBooks = Array.isArray(s.books) && s.books.length > 0;
  if (bal > 0) return sendFeeReminderPush(idx);
  if (hasBooks) return sendBookReminderPush(idx);
  showToast(`✅ ${s.name} ki na fee pending hai na koi library book due hai.`);
}

// =========================================================
// COLLEGE OFF / HOLIDAY TOGGLE
// =========================================================
function setCollegeOff(isOff) {
  const reasonInput = document.getElementById('collegeOffReason');
  const reason = reasonInput ? reasonInput.value.trim() : '';
  db.collegeOff = {
    isOff: !!isOff,
    reason: isOff ? (reason || 'Official Holiday / College Off') : ''
  };
  saveDB();
  if (isOff) {
    showToast(`🔴 College Off set: <strong>${db.collegeOff.reason}</strong>`);
  } else {
    showToast('🟢 College status set to <strong>OPEN (Normal Timetable)</strong>');
  }
  renderDashboard('staff');
}

// =========================================================
// DMC / BONAFIDE REQUESTS
// =========================================================
function submitDocRequest(roll) {
  const s = db.students.find(x => String(x.roll).trim() === String(roll).trim());
  if (!s) return showToast('⚠️ Student record nahi mila.');
  const type = document.getElementById('docReqType').value;
  const note = document.getElementById('docReqNote').value.trim();

  if (!Array.isArray(db.docRequests)) db.docRequests = [];
  const req = {
    id: 'REQ_' + Date.now(),
    roll: s.roll,
    name: s.name,
    course: s.course || '',
    type,
    note,
    status: 'Pending',
    date: new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
  };
  db.docRequests.unshift(req);
  s.docStatus = `${type} (Pending)`;
  saveDB();

  fetch('/api/send-notice', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: '📄 New DMC / Bonafide Request',
      message: `${s.name} (Roll: ${s.roll}) ne ${type} ke liye apply kiya hai.`,
      url: 'https://hca-erp.vercel.app',
      targetRole: 'non_teaching'
    })
  }).catch(() => {});

  showToast(`✅ <strong>${type}</strong> ki request Office ko bhej di gayi hai (Push alert sent)!`);
  renderDashboard('student');
}

function updateDocRequestStatus(reqId, newStatus) {
  if (!Array.isArray(db.docRequests)) return;
  const req = db.docRequests.find(r => r.id === reqId);
  if (!req) return;
  req.status = newStatus;

  const s = db.students.find(x => String(x.roll).trim() === String(req.roll).trim());
  if (s) {
    s.docStatus = `${req.type} (${newStatus})`;
  }
  saveDB();

  const statusMsg = newStatus === 'Approved'
    ? `Aapka ${req.type} ready / approved hai. Kripya Office se collect karein.`
    : `Aapki ${req.type} request reject hui hai. Kripya Office mein sampark karein.`;

  fetch('/api/send-notice', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: `📄 ${req.type} — ${newStatus}`,
      message: statusMsg,
      url: 'https://hca-erp.vercel.app',
      targetRoll: req.roll
    })
  }).catch(() => {});

  showToast(`✅ ${req.name} ki <strong>${req.type}</strong> request <strong>${newStatus}</strong> mark ho gayi aur student ko alert chala gaya.`);
  renderDashboard(db.currentRole || 'staff');
}

// =========================================================
// NOTICE BANNER, PUBLISH & ARCHIVE
// =========================================================
function renderNoticeBanner() {
  if (!db.notice || !db.notice.text) return '';
  const bannerTitle = db.notice.title || 'Principal Notice';
  const linkBtn = db.notice.url
    ? `<a href="${db.notice.url}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-[11px] px-3 py-1 rounded-lg whitespace-nowrap transition">🔗 Open Link / PDF</a>`
    : '';
  return `
    <div class="mb-5 bg-amber-50 border-l-4 border-amber-500 text-amber-950 p-3.5 rounded-r-xl shadow-sm flex flex-wrap items-center justify-between gap-2">
      <div class="flex items-start gap-2.5 text-sm">
        <span class="text-lg leading-none">📢</span>
        <div>
          <strong class="text-xs uppercase tracking-wider text-amber-700 block">${bannerTitle}</strong>
          <span>${db.notice.text}</span>
        </div>
      </div>
      <div class="flex items-center gap-2 ml-auto">
        ${linkBtn}
        ${db.notice.updatedAt ? `<span class="text-[11px] text-amber-700/80 whitespace-nowrap">${db.notice.updatedAt}</span>` : ''}
      </div>
    </div>`;
}

function publishNotice() {
  const titleInput = document.getElementById('principalNoticeTitle');
  const customTitle = titleInput ? titleInput.value.trim() : '';
  const finalTitle = customTitle || '📢 Principal Notice — Hindu College';

  const txt = document.getElementById('principalNoticeInput').value.trim();
  if (!txt) return showToast('⚠️ Notice text likhein.');
  const urlInput = document.getElementById('principalNoticeUrl');
  const rawUrl = urlInput ? urlInput.value.trim() : '';
  const noticeUrl = rawUrl ? (rawUrl.startsWith('http://') || rawUrl.startsWith('https://') ? rawUrl : 'https://' + rawUrl) : '';

  const targetEl = document.getElementById('principalNoticeTarget');
  const targetRole = targetEl ? targetEl.value : 'all';
  const targetLabels = {
    all: 'All Users',
    student: 'Students Only',
    teacher: 'Teaching Staff',
    non_teaching: 'Non-Teaching Staff'
  };
  const targetLabel = targetLabels[targetRole] || 'All Users';

  const now = new Date();
  const updatedAt = now.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }) + ', ' + now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

  db.notice = {
    title: customTitle || 'Principal Notice',
    text: txt,
    url: noticeUrl,
    targetRole: targetRole,
    updatedAt: updatedAt
  };

  if (!Array.isArray(db.noticeHistory)) db.noticeHistory = [];
  db.noticeHistory.unshift({
    id: 'N_' + Date.now(),
    title: customTitle || 'Principal Notice',
    text: txt,
    url: noticeUrl,
    targetRole: targetRole,
    targetLabel: targetLabel,
    updatedAt: updatedAt
  });

  saveDB();

  fetch('/api/send-notice', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: finalTitle,
      message: txt,
      url: noticeUrl || 'https://hca-erp.vercel.app',
      targetRole: targetRole
    })
  })
  .then(r => r.json())
  .then(res => {
    if (res && res.success) {
      showToast(`📢 Notice publish ho gaya aur <strong>${targetLabel}</strong> ko push notification chala gaya!`);
    } else {
      showToast('📢 Notice app par live hai (Push check karein).');
    }
  })
  .catch(() => {
    showToast('📢 Notice app par live hai.');
  });

  renderDashboard('principal');
}

function clearNotice() {
  db.notice = { title: '', text: '', url: '', updatedAt: '' };
  saveDB();
  showToast('🗑️ Active notice banner hata diya gaya.');
  renderDashboard('principal');
}

function deleteNoticeHistory(id) {
  if (!Array.isArray(db.noticeHistory)) return;
  db.noticeHistory = db.noticeHistory.filter(n => n.id !== id);
  saveDB();
  showToast('🗑️ Notice archive se delete ho gaya.');
  renderDashboard('principal');
}

function buildNoticeHistoryHtml() {
  const list = db.noticeHistory || [];
  if (!list.length) return '';
  const roleBadges = {
    all: 'bg-blue-100 text-blue-900',
    student: 'bg-emerald-100 text-emerald-800',
    teacher: 'bg-amber-100 text-amber-800',
    non_teaching: 'bg-purple-100 text-purple-800'
  };
  const rows = list.map(n => `
    <div class="flex flex-wrap items-start justify-between gap-2 p-3 border-b last:border-b-0 hover:bg-slate-50">
      <div class="min-w-0 flex-1">
        <div class="flex flex-wrap items-center gap-2 mb-1">
          <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${roleBadges[n.targetRole] || 'bg-slate-100 text-slate-700'}">${n.targetLabel || 'All Users'}</span>
          <span class="text-[11px] text-slate-400">${n.updatedAt || ''}</span>
        </div>
        ${n.title ? `<p class="text-xs font-bold text-blue-950">${n.title}</p>` : ''}
        <p class="text-xs sm:text-sm text-slate-800 break-words">${n.text}</p>
      </div>
      <div class="flex items-center gap-2 shrink-0">
        ${n.url ? `<a href="${n.url}" target="_blank" rel="noopener noreferrer" class="bg-amber-100 hover:bg-amber-200 text-amber-900 font-bold text-[11px] px-2.5 py-1 rounded-lg">🔗 Link</a>` : ''}
        <button onclick="deleteNoticeHistory('${n.id}')" class="bg-red-50 hover:bg-red-100 text-red-600 font-bold text-[11px] px-2.5 py-1 rounded-lg">Delete</button>
      </div>
    </div>
  `).join('');

  return `
    <div class="bg-white rounded-2xl shadow-sm border overflow-hidden">
      <div class="p-3.5 bg-slate-50 border-b flex items-center justify-between">
        <h3 class="text-sm font-bold text-blue-950">🗂️ Notice History / Archive (${list.length})</h3>
        <span class="text-[11px] text-slate-500">Latest first</span>
      </div>
      <div class="max-h-96 overflow-y-auto">${rows}</div>
    </div>
  `;
}

function renderDashboard(role) {
  const c = document.getElementById('dashboardContent');
  const banner = renderNoticeBanner();
  if (role === 'principal') c.innerHTML = banner + renderPrincipal();
  else if (role === 'teacher') c.innerHTML = banner + renderTeacher();
  else if (role === 'staff') c.innerHTML = banner + renderStaff();
  else c.innerHTML = banner + renderStudent();
}

// =========================================================
// PRINCIPAL DASHBOARD (CLEAN TABBED INTERFACE)
// =========================================================
function renderPrincipal() {
  const f = window.principalFilter;
  const tab = window.principalActiveTab || 'students';
  const totalCollected = db.students.reduce((s, x) => s + (x.paidFee || 0), 0);
  const totalPending = db.students.reduce((s, x) => s + ((x.totalFee || 0) - (x.paidFee || 0)), 0);
  const pendingDocs = (db.docRequests || []).filter(r => r.status === 'Pending').length;
  const archiveCount = (db.noticeHistory || []).length;

  const classes = [...new Set(db.students.map(s => (s.course || '').trim()).filter(Boolean))].sort();
  const terms = [...new Set(
    db.students
      .filter(s => !f.cls || (s.course || '').trim() === f.cls)
      .map(s => (s.terms || '').trim())
      .filter(Boolean)
  )].sort();

  const classOpts = classes.map(c => `<option value="${c}" ${f.cls === c ? 'selected' : ''}>${c}</option>`).join('');
  const termOpts = terms.map(t => `<option value="${t}" ${f.term === t ? 'selected' : ''}>${t}</option>`).join('');

  const pTabBtn = (id, label, badge = '') => {
    const active = tab === id;
    return `<button onclick="switchPrincipalTab('${id}')" class="px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 whitespace-nowrap ${
      active
        ? 'bg-blue-900 text-white shadow-sm'
        : 'bg-white text-slate-700 border hover:bg-slate-50'
    }">${label}${badge}</button>`;
  };

  const pendingBadge = pendingDocs > 0
    ? `<span class="bg-orange-500 text-white text-[10px] font-extrabold px-1.5 py-0.5 rounded-full">${pendingDocs}</span>`
    : '';

  const studentsSection = `
    <div class="bg-white rounded-2xl shadow-sm border p-4 mb-4">
      <div class="grid grid-cols-1 md:grid-cols-4 gap-3 text-sm">
        <input type="text" value="${f.search}" oninput="applyPrincipalFilter('search', this.value)" placeholder="🔍 Search by Roll No. or Name..." class="border rounded-xl px-3 py-2 focus:ring-2 focus:ring-blue-900 focus:outline-none md:col-span-2" />
        <select onchange="applyPrincipalFilter('cls', this.value)" class="border rounded-xl px-3 py-2 bg-white focus:ring-2 focus:ring-blue-900 focus:outline-none">
          <option value="">All Classes</option>${classOpts}
        </select>
        <select onchange="applyPrincipalFilter('term', this.value)" class="border rounded-xl px-3 py-2 bg-white focus:ring-2 focus:ring-blue-900 focus:outline-none">
          <option value="">All Terms / Sem</option>${termOpts}
        </select>
      </div>
      <div class="flex flex-wrap items-center justify-between gap-2 mt-3 text-xs text-slate-500">
        <span id="principalResultCount"></span>
        <button onclick="resetPrincipalFilter()" class="text-blue-900 hover:underline font-semibold">Reset Filters</button>
      </div>
    </div>

    <div class="bg-white rounded-2xl shadow-sm border overflow-hidden">
      <div class="p-4 border-b font-bold text-blue-950">Student 360° Report (Click any student to open full card)</div>
      <div class="overflow-x-auto">
        <table class="w-full text-sm text-left">
          <thead class="bg-slate-50 text-xs uppercase text-slate-500">
            <tr>
              <th class="p-3">Student</th><th class="p-3">Lectures / Att.</th><th class="p-3">SGPA</th><th class="p-3">Fee Balance</th><th class="p-3">Library &amp; Docs</th><th class="p-3">Alert</th>
            </tr>
          </thead>
          <tbody id="principalTableBody">${buildPrincipalRowsHtml()}</tbody>
        </table>
      </div>
    </div>`;

  const noticeSection = `
    <div class="bg-white rounded-2xl shadow-sm border p-4">
      <div class="flex items-center justify-between gap-2 mb-3">
        <h3 class="text-sm font-bold text-blue-950">📢 Broadcast Notice (Visible on Home Screen &amp; All Dashboards)</h3>
        ${db.notice && db.notice.text ? `<button onclick="clearNotice()" class="text-xs text-red-600 hover:underline font-semibold">Clear Notice</button>` : ''}
      </div>
      <div class="flex flex-col gap-2.5">
        <input
          id="principalNoticeTitle"
          type="text"
          value="${(db.notice && db.notice.title) ? db.notice.title.replace(/"/g, '&quot;') : ''}"
          placeholder="Optional Notice Title (e.g. Exam Datesheet Out, Holiday Tomorrow, Urgent Meeting)"
          class="w-full border rounded-xl px-3 py-2 text-xs font-semibold bg-slate-50 focus:bg-white focus:ring-2 focus:ring-blue-900 focus:outline-none"
        />
        <div class="flex flex-col sm:flex-row gap-2">
          <input
            id="principalNoticeInput"
            type="text"
            value="${(db.notice && db.notice.text) ? db.notice.text.replace(/"/g, '&quot;') : ''}"
            placeholder="e.g. Tomorrow college will remain closed due to..."
            class="flex-1 border rounded-xl px-3 py-2 text-sm focus:ring-2 focus:ring-blue-900 focus:outline-none"
          />
          <select id="principalNoticeTarget" class="border rounded-xl px-3 py-2 text-xs font-semibold bg-white text-blue-950 focus:ring-2 focus:ring-blue-900 focus:outline-none">
            <option value="all">👥 All Users</option>
            <option value="student">🎓 Students Only</option>
            <option value="teacher">👨‍🏫 Teaching Staff</option>
            <option value="non_teaching">🏢 Non-Teaching Staff</option>
          </select>
          <button onclick="publishNotice()" class="bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs px-4 py-2.5 rounded-xl whitespace-nowrap">
            Publish Notice
          </button>
        </div>
        <input
          id="principalNoticeUrl"
          type="url"
          value="${(db.notice && db.notice.url) ? db.notice.url.replace(/"/g, '&quot;') : ''}"
          placeholder="Optional: PDF / Google Drive / Circular / Image link (e.g. https://...)"
          class="w-full border rounded-xl px-3 py-2 text-xs bg-slate-50 focus:bg-white focus:ring-2 focus:ring-blue-900 focus:outline-none"
        />
      </div>
    </div>`;

  const archiveSection = buildNoticeHistoryHtml() || `<div class="bg-white rounded-2xl border p-8 text-center text-sm text-slate-500">Abhi notice archive khaali hai.</div>`;
  const docsSection = buildDocRequestsPanelHtml() || `<div class="bg-white rounded-2xl border p-8 text-center text-sm text-slate-500">Abhi koi DMC / Bonafide request nahi hai.</div>`;

  let activeContent = '';
  if (tab === 'students') activeContent = studentsSection;
  else if (tab === 'notice') activeContent = noticeSection;
  else if (tab === 'archive') activeContent = archiveSection;
  else if (tab === 'docs') activeContent = docsSection;

  return `
    <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
      <h2 class="text-xl font-bold text-blue-950">Principal 360° Executive Dashboard</h2>
      <div class="flex gap-2">
        <button onclick="exportExcel()" class="bg-slate-700 hover:bg-slate-800 text-white text-xs font-bold px-3 py-2 rounded-xl">📤 Export Excel</button>
        <button onclick="switchRoleDirect('staff')" class="bg-blue-900 hover:bg-blue-950 text-white text-xs font-bold px-3 py-2 rounded-xl">+ Add / Manage Office</button>
      </div>
    </div>
    <div class="grid grid-cols-2 md:grid-cols-4 gap-4 mb-5">
      <div class="bg-white p-4 rounded-2xl shadow-sm border"><p class="text-xs text-slate-500">Active Students</p><p class="text-2xl font-extrabold text-blue-950">${db.students.length}</p></div>
      <div class="bg-white p-4 rounded-2xl shadow-sm border"><p class="text-xs text-slate-500">Fees Collected</p><p class="text-2xl font-extrabold text-green-700">₹${totalCollected.toLocaleString()}</p></div>
      <div class="bg-white p-4 rounded-2xl shadow-sm border"><p class="text-xs text-slate-500">Pending Fees</p><p class="text-2xl font-extrabold text-red-600">₹${totalPending.toLocaleString()}</p></div>
      <div class="bg-white p-4 rounded-2xl shadow-sm border"><p class="text-xs text-slate-500">Pending DMC / Bonafide</p><p class="text-2xl font-extrabold ${pendingDocs > 0 ? 'text-orange-600' : 'text-amber-600'}">${pendingDocs}</p></div>
    </div>

    <div class="flex flex-wrap items-center gap-2 mb-4 pb-2 border-b overflow-x-auto">
      ${pTabBtn('students', `🎓 Students (${db.students.length})`)}
      ${pTabBtn('notice', `📢 Broadcast Notice`)}
      ${pTabBtn('archive', `🗂️ Notice Archive (${archiveCount})`)}
      ${pTabBtn('docs', `📄 DMC Requests`, pendingBadge)}
    </div>

    <div class="fade-in">${activeContent}</div>`;
}

function buildPrincipalRowsHtml() {
  const f = window.principalFilter;
  const q = (f.search || '').trim().toLowerCase();

  const filtered = db.students
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => {
      const matchClass = !f.cls || (s.course || '').trim() === f.cls;
      const matchTerm = !f.term || (s.terms || '').trim() === f.term;
      const matchSearch = !q ||
        String(s.roll || '').toLowerCase().includes(q) ||
        String(s.name || '').toLowerCase().includes(q);
      return matchClass && matchTerm && matchSearch;
    });

  setTimeout(() => {
    const el = document.getElementById('principalResultCount');
    if (el) el.innerHTML = `Showing <strong>${filtered.length}</strong> of <strong>${db.students.length}</strong> students`;
  }, 0);

  if (db.students.length === 0) {
    return `<tr><td colspan="6" class="p-8 text-center text-slate-500 text-sm">Abhi koi student data nahi hai. <strong>Office &amp; Library</strong> mein jakar <strong>+ Add Student</strong> ya <strong>📥 Import Excel</strong> se data add karein.</td></tr>`;
  }
  if (filtered.length === 0) {
    return `<tr><td colspan="6" class="p-8 text-center text-slate-500 text-sm">Is filter ya Roll No. se koi student nahi mila.</td></tr>`;
  }

  return filtered.map(({ s, i }) => {
    const pct = s.totalLectures ? Math.round((s.attended / s.totalLectures) * 100) : 0;
    const bal = (s.totalFee || 0) - (s.paidFee || 0);
    const avatar = s.photo ? `<img src="${s.photo}" class="w-9 h-9 rounded-full object-cover border">` : `<div class="w-9 h-9 rounded-full bg-blue-100 text-blue-900 flex items-center justify-center font-bold text-xs">${(s.name || '?')[0]}</div>`;
    return `<tr onclick="openStudentModal(${i})" class="border-b hover:bg-blue-50/70 cursor-pointer transition">
      <td class="p-3"><div class="flex items-center gap-2">${avatar}<div><div class="font-semibold text-blue-950">${s.roll} - ${s.name}</div><div class="text-xs text-slate-500">${s.course} • ${s.terms || ''} • PIN: <strong class="text-amber-700">${s.pin || '----'}</strong></div></div></div></td>
      <td class="p-3"><span class="px-2 py-1 rounded-full text-xs font-bold ${pct < 75 ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-700'}">${pct}% (${s.attended}/${s.totalLectures})</span></td>
      <td class="p-3 font-semibold">${s.sgpa}</td>
      <td class="p-3 font-bold ${bal > 0 ? 'text-red-600' : 'text-green-700'}">₹${bal.toLocaleString()}</td>
      <td class="p-3 text-xs">${s.books ? s.books.length : 0} Book(s) • ${s.docStatus}</td>
      <td class="p-3 whitespace-nowrap" onclick="event.stopPropagation()">
        <div class="flex items-center gap-1.5">
          <button onclick="sendQuickStudentReminder(${i})" title="Send Fee / Book Due Push Reminder" class="bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs px-2.5 py-1.5 rounded-lg">🔔 Push</button>
          <a target="_blank" href="${waLink(s.phone, `Dear ${s.name}, Hindu College Amritsar ERP Login — Roll No: ${s.roll}, PIN: ${s.pin || '----'}. Link: https://hca-erp.vercel.app`)}" class="bg-green-600 hover:bg-green-700 text-white text-xs px-2.5 py-1.5 rounded-lg inline-block">WhatsApp</a>
        </div>
      </td>
    </tr>`;
  }).join('');
}

function applyPrincipalFilter(key, val) {
  window.principalFilter[key] = val;
  if (key === 'cls') {
    window.principalFilter.term = '';
    renderDashboard('principal');
    return;
  }
  const tbody = document.getElementById('principalTableBody');
  if (tbody) tbody.innerHTML = buildPrincipalRowsHtml();
}

function resetPrincipalFilter() {
  window.principalFilter = { search: '', cls: '', term: '' };
  renderDashboard('principal');
}

function openStudentModal(idx) {
  const s = db.students[idx];
  if (!s) return;
  const pct = s.totalLectures ? Math.round((s.attended / s.totalLectures) * 100) : 0;
  const bal = (s.totalFee || 0) - (s.paidFee || 0);
  const hasBooks = Array.isArray(s.books) && s.books.length > 0;
  const fullAddress = [s.address1, s.address2, s.address3].filter(Boolean).join(', ') || 'N/A';
  const avatar = s.photo
    ? `<img src="${s.photo}" class="w-16 h-16 rounded-full object-cover border-2 border-amber-400 shadow">`
    : `<div class="w-16 h-16 rounded-full bg-blue-900 text-amber-300 flex items-center justify-center font-extrabold text-2xl border-2 border-amber-400 shadow">${(s.name || '?')[0]}</div>`;
  const booksHtml = hasBooks
    ? s.books.map(b => `<li class="flex justify-between text-xs bg-slate-50 px-3 py-1.5 rounded-lg border"><span><strong>${b.title}</strong></span><span class="text-slate-500">Due: ${b.due}${b.fine ? ` • <span class="text-red-600 font-bold">Fine ₹${b.fine}</span>` : ''}</span></li>`).join('')
    : `<p class="text-xs text-slate-500">No library books currently issued.</p>`;
  const remarksHtml = s.remarks && s.remarks.length
    ? s.remarks.map(r => `<li class="text-xs text-slate-700">• ${r}</li>`).join('')
    : `<p class="text-xs text-slate-500">No remarks recorded.</p>`;

  document.getElementById('studentDetailContent').innerHTML = `
    <div class="flex items-start justify-between gap-4 pb-4 border-b">
      <div class="flex items-center gap-4">
        ${avatar}
        <div>
          <div class="flex flex-wrap gap-1.5">
            <span class="text-xs font-bold uppercase px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">ROLLNO: ${s.roll}</span>
            <span class="text-xs font-bold uppercase px-2 py-0.5 rounded-full bg-blue-100 text-blue-900">PIN: ${s.pin || '----'}</span>
          </div>
          <h3 class="text-xl font-extrabold text-blue-950 mt-1">${s.name}</h3>
          <p class="text-xs text-slate-500">${s.course || 'N/A'} • ${s.terms || 'N/A'}</p>
        </div>
      </div>
      <button onclick="closeStudentModal()" class="text-slate-400 hover:text-slate-800 text-2xl leading-none font-bold">&times;</button>
    </div>

    <div class="grid grid-cols-2 md:grid-cols-4 gap-3 my-4 text-center">
      <div class="bg-slate-50 border rounded-xl p-2.5"><p class="text-[11px] text-slate-500">Attendance</p><p class="font-extrabold ${pct<75?'text-red-600':'text-green-700'}">${pct}% (${s.attended}/${s.totalLectures})</p></div>
      <div class="bg-slate-50 border rounded-xl p-2.5"><p class="text-[11px] text-slate-500">SGPA</p><p class="font-extrabold text-blue-950">${s.sgpa}</p></div>
      <div class="bg-slate-50 border rounded-xl p-2.5"><p class="text-[11px] text-slate-500">Fee Balance</p><p class="font-extrabold ${bal>0?'text-red-600':'text-green-700'}">₹${bal.toLocaleString()}</p></div>
      <div class="bg-slate-50 border rounded-xl p-2.5"><p class="text-[11px] text-slate-500">Books Issued</p><p class="font-extrabold text-amber-600">${hasBooks ? s.books.length : 0}</p></div>
    </div>

    <div class="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs bg-blue-50/40 border border-blue-100 rounded-xl p-4 mb-4">
      <p><strong>Father Name:</strong> ${s.father || 'N/A'}</p>
      <p><strong>Mother Name:</strong> ${s.mother || 'N/A'}</p>
      <p><strong>Sex:</strong> ${s.sex || 'N/A'}</p>
      <p><strong>Category:</strong> ${s.category || 'N/A'}</p>
      <div>
        <p class="text-[11px] font-semibold text-slate-500 mb-1">Student Phone No.</p>
        ${s.phone
          ? `<a href="tel:${String(s.phone).replace(/[^0-9+]/g, '')}" class="inline-flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-3 py-1.5 rounded-full shadow-sm transition">
               📞 ${s.phone} <span class="text-[10px] opacity-90 font-medium">• Call</span>
             </a>`
          : `<span class="text-slate-400 font-semibold">N/A</span>`}
      </div>
      <div>
        <p class="text-[11px] font-semibold text-slate-500 mb-1">Parent Phone No.</p>
        ${s.parentPhone
          ? `<a href="tel:${String(s.parentPhone).replace(/[^0-9+]/g, '')}" class="inline-flex items-center gap-1.5 bg-blue-900 hover:bg-blue-950 text-amber-300 font-bold text-xs px-3 py-1.5 rounded-full shadow-sm transition">
               📞 ${s.parentPhone} <span class="text-[10px] text-white opacity-90 font-medium">• Call</span>
             </a>`
          : `<span class="text-slate-400 font-semibold">N/A</span>`}
      </div>
      <p class="md:col-span-2"><strong>Address:</strong> ${fullAddress}</p>
      <p><strong>Total Fee:</strong> ₹${(s.totalFee || 0).toLocaleString()} | <strong>Paid:</strong> ₹${(s.paidFee || 0).toLocaleString()}</p>
      <p><strong>Document Status:</strong> ${s.docStatus || 'N/A'}</p>
    </div>

    <div class="space-y-3 mb-5">
      <div><h4 class="text-xs font-bold uppercase text-blue-950 mb-1.5">Library Books</h4><ul class="space-y-1.5">${booksHtml}</ul></div>
      <div><h4 class="text-xs font-bold uppercase text-blue-950 mb-1.5">Remarks</h4><ul class="space-y-1">${remarksHtml}</ul></div>
    </div>

    <div class="flex flex-wrap justify-between items-center gap-2 pt-3 border-t">
      <div class="flex flex-wrap gap-2">
        ${bal > 0 ? `<button onclick="clearFee(${idx}); openStudentModal(${idx});" class="bg-blue-900 hover:bg-blue-950 text-white text-xs font-bold px-3 py-2 rounded-xl">Mark Fee Paid</button>` : ''}
        ${bal > 0 ? `<button onclick="sendFeeReminderPush(${idx})" class="bg-red-600 hover:bg-red-700 text-white text-xs font-bold px-3 py-2 rounded-xl">🔔 Fee Due Push</button>` : ''}
        <button onclick="issueBook(${idx}); openStudentModal(${idx});" class="bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold px-3 py-2 rounded-xl">+ Issue Book</button>
        ${hasBooks ? `<button onclick="sendBookReminderPush(${idx})" class="bg-purple-700 hover:bg-purple-800 text-white text-xs font-bold px-3 py-2 rounded-xl">📚 Book Return Push</button>` : ''}
      </div>
      <div class="flex flex-wrap gap-2">
        ${s.phone ? `<a target="_blank" href="${waLink(s.phone, `Dear ${s.name}, Hindu College Amritsar ERP Login — Roll No: ${s.roll}, PIN: ${s.pin || '----'}. Link: https://hca-erp.vercel.app`)}" class="bg-green-600 hover:bg-green-700 text-white text-xs font-bold px-4 py-2 rounded-xl">WhatsApp Student</a>` : ''}
        ${s.parentPhone ? `<a target="_blank" href="${waLink(s.parentPhone, `Respected Parent, update for ${s.name} (Roll ${s.roll}): Attendance ${pct}%, Pending Fee Rs.${bal}. - Hindu College, Amritsar`)}" class="bg-blue-900 hover:bg-blue-950 text-white text-xs font-bold px-4 py-2 rounded-xl">WhatsApp Parent</a>` : ''}
        <button onclick="closeStudentModal()" class="bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-bold px-4 py-2 rounded-xl">Close</button>
      </div>
    </div>
  `;
  document.getElementById('studentDetailModal').classList.remove('hidden');
}

function closeStudentModal() {
  document.getElementById('studentDetailModal').classList.add('hidden');
}

// =========================================================
// TEACHER DASHBOARD
// =========================================================
function renderTeacher() {
  const list = db.students.length
    ? db.students.map((s, i) => `
      <div class="flex items-center justify-between p-3 border-b">
        <div><p class="font-semibold text-sm">${s.roll} - ${s.name}</p><p class="text-xs text-slate-500">Lectures: ${s.attended}/${s.totalLectures}</p></div>
        <button onclick="markPresent(${i})" class="bg-blue-900 hover:bg-blue-950 text-white text-xs px-3 py-1.5 rounded-lg">+1 Present</button>
      </div>`).join('')
    : `<p class="text-xs text-slate-500 p-3">Abhi koi student nahi hai. Pehle <strong>Office &amp; Library</strong> se students add ya Excel import karein.</p>`;

  const firstTeacher = db.teachers[0];
  const profileBox = firstTeacher
    ? `<div class="space-y-2 text-sm">
        <input id="tName" value="${firstTeacher.name || ''}" class="w-full border rounded-lg px-3 py-2" placeholder="Full Name" />
        <input id="tDesig" value="${firstTeacher.designation || ''}" class="w-full border rounded-lg px-3 py-2" placeholder="Designation (e.g. Principal, Asst. Professor)" />
        <input id="tQual" value="${firstTeacher.qual || ''}" class="w-full border rounded-lg px-3 py-2" placeholder="Qualification" />
        <input id="tSub" value="${firstTeacher.subjects || ''}" class="w-full border rounded-lg px-3 py-2" placeholder="Subjects" />
        <textarea id="tMeet" maxlength="2000" rows="3" class="w-full border rounded-lg px-3 py-2" placeholder="Additional details (up to 2000 characters)">${firstTeacher.meet || ''}</textarea>
        <button onclick="saveTeacherProfile()" class="w-full bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold py-2 rounded-lg">Save Profile</button>
      </div>`
    : `<p class="text-xs text-slate-500">Abhi koi teacher add nahi hua hai. <strong>Office &amp; Library → + Add Teacher</strong> se pehle teachers add karein.</p>`;

  return `
    <h2 class="text-xl font-bold text-blue-950 mb-4">Teacher Panel — Attendance &amp; Know Your Teachers Profile</h2>
    <div class="grid md:grid-cols-2 gap-6">
      <div class="bg-white rounded-2xl shadow-sm border p-4"><h3 class="font-bold text-blue-950 mb-3">Quick Attendance Marking</h3>${list}</div>
      <div class="bg-white rounded-2xl shadow-sm border p-4">
        <h3 class="font-bold text-blue-950 mb-3">Update My Profile (Visible to Students)</h3>
        ${profileBox}
      </div>
    </div>`;
}

function markPresent(idx) {
  db.students[idx].totalLectures += 1;
  db.students[idx].attended += 1;
  saveDB();
  showToast(`✅ Attendance marked present for <strong>${db.students[idx].name}</strong>`);
  renderDashboard('teacher');
}

function saveTeacherProfile() {
  if (!db.teachers.length) return;
  db.teachers[0].name = document.getElementById('tName').value;
  db.teachers[0].designation = document.getElementById('tDesig').value;
  db.teachers[0].qual = document.getElementById('tQual').value;
  db.teachers[0].subjects = document.getElementById('tSub').value;
  db.teachers[0].meet = document.getElementById('tMeet').value;
  saveDB();
  showToast('✅ Teacher profile updated &amp; synced to cloud!');
  renderDashboard('teacher');
}

// =========================================================
// TIMETABLE MANAGER
// =========================================================
function formatTime12(hhmm) {
  if (!hhmm || !hhmm.includes(':')) return '';
  let [h, m] = hhmm.split(':').map(Number);
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} ${ampm}`;
}

function addTimetablePeriod() {
  if (!Array.isArray(db.timetable)) db.timetable = [];
  db.timetable.push({
    start: '14:20',
    end: '15:00',
    time: '02:20 PM - 03:00 PM',
    subject: 'New Subject',
    teacher: 'Faculty',
    room: '101'
  });
  saveDB();
  showToast('➕ Naya period add ho gaya! Edit karke Save karein.');
  renderDashboard('staff');
}

function deleteTimetablePeriod(idx) {
  if (!Array.isArray(db.timetable)) return;
  db.timetable.splice(idx, 1);
  saveDB();
  showToast('🗑️ Period delete ho gaya.');
  renderDashboard('staff');
}

function updateTimetableField(idx, field, val) {
  if (!db.timetable || !db.timetable[idx]) return;
  db.timetable[idx][field] = val;
  if (field === 'start' || field === 'end') {
    const s = db.timetable[idx].start;
    const e = db.timetable[idx].end;
    db.timetable[idx].time = `${formatTime12(s)} - ${formatTime12(e)}`;
  }
}

function saveTimetableChanges() {
  saveDB();
  showToast('✅ Timetable save & live sync ho gaya! Student View mein turant dikhega.');
  renderDashboard('staff');
}

function buildTimetableManagerHtml() {
  const list = Array.isArray(db.timetable) ? db.timetable : [];
  const rows = list.length
    ? list.map((t, i) => `
      <div class="grid grid-cols-1 md:grid-cols-12 gap-2 p-2.5 border-b last:border-b-0 items-center bg-white hover:bg-slate-50">
        <input type="time" value="${t.start || ''}" onchange="updateTimetableField(${i}, 'start', this.value)" class="md:col-span-2 border rounded-lg px-2 py-1.5 text-xs font-semibold" />
        <input type="time" value="${t.end || ''}" onchange="updateTimetableField(${i}, 'end', this.value)" class="md:col-span-2 border rounded-lg px-2 py-1.5 text-xs font-semibold" />
        <input type="text" value="${(t.subject || '').replace(/"/g, '&quot;')}" oninput="updateTimetableField(${i}, 'subject', this.value)" placeholder="Subject" class="md:col-span-3 border rounded-lg px-2.5 py-1.5 text-xs font-semibold" />
        <input type="text" value="${(t.teacher || '').replace(/"/g, '&quot;')}" oninput="updateTimetableField(${i}, 'teacher', this.value)" placeholder="Teacher" class="md:col-span-2 border rounded-lg px-2.5 py-1.5 text-xs" />
        <input type="text" value="${(t.room || '').replace(/"/g, '&quot;')}" oninput="updateTimetableField(${i}, 'room', this.value)" placeholder="Room" class="md:col-span-2 border rounded-lg px-2.5 py-1.5 text-xs" />
        <button onclick="deleteTimetablePeriod(${i})" class="md:col-span-1 bg-red-50 hover:bg-red-100 text-red-600 font-bold text-xs px-2 py-1.5 rounded-lg">Delete</button>
      </div>
    `).join('')
    : `<p class="p-4 text-xs text-slate-500 text-center">Abhi koi period nahi hai. <strong>+ Add Period</strong> se add karein.</p>`;

  return `
    <div class="bg-white rounded-2xl shadow-sm border overflow-hidden">
      <div class="p-4 bg-slate-50 border-b flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 class="font-bold text-blue-950 text-sm">🗓️ Timetable Manager (Edit / Add Periods)</h3>
          <p class="text-[11px] text-slate-500">Yahan se time, subject, teacher aur room badlein • Student View mein live update hoga</p>
        </div>
        <div class="flex gap-2">
          <button onclick="addTimetablePeriod()" class="bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs px-3 py-1.5 rounded-lg">+ Add Period</button>
          <button onclick="saveTimetableChanges()" class="bg-blue-900 hover:bg-blue-950 text-white font-bold text-xs px-3 py-1.5 rounded-lg">💾 Save Timetable</button>
        </div>
      </div>
      <div class="max-h-96 overflow-y-auto">${rows}</div>
    </div>`;
}

// =========================================================
// TEACHERS & NON-TEACHING STAFF (EDIT + PIN DELETE)
// =========================================================
function buildStaffTeachersHtml() {
  const sorted = getSortedTeachers();
  if (!sorted.length) {
    return `<tr><td colspan="6" class="p-6 text-center text-slate-500 text-sm">
      Abhi koi teacher add nahi hua hai. Upar <strong>+ Add Teacher</strong> button se teachers add karein.
    </td></tr>`;
  }
  return sorted.map(({ t, idx }) => `
    <tr onclick="openTeacherDetailModal(${idx})" class="border-b hover:bg-amber-50/40 cursor-pointer transition">
      <td class="p-3 font-bold text-blue-950 whitespace-nowrap">${t.serial || '-'}</td>
      <td class="p-3">${teacherAvatarHtml(t, 'w-10 h-10 text-sm')}</td>
      <td class="p-3">
        <div class="font-semibold text-slate-800 whitespace-nowrap">${t.name}</div>
        ${t.designation ? `<div class="text-[11px] text-amber-700 font-semibold">${t.designation}</div>` : ''}
      </td>
      <td class="p-3 text-slate-600 text-xs">${t.dept || 'N/A'}${t.qual ? ' • ' + t.qual : ''}</td>
      <td class="p-3 text-slate-600 text-xs">${t.subjects || 'N/A'}</td>
      <td class="p-3 whitespace-nowrap" onclick="event.stopPropagation()">
        <div class="flex items-center gap-1.5">
          <button onclick="editTeacher(${idx})" class="bg-blue-900 hover:bg-blue-950 text-white text-xs font-semibold px-2.5 py-1.5 rounded-lg">Edit</button>
          <button onclick="deleteTeacher(${idx})" class="bg-red-600 hover:bg-red-700 text-white text-xs font-semibold px-2.5 py-1.5 rounded-lg">Delete</button>
        </div>
      </td>
    </tr>`).join('');
}

function editTeacher(idx) {
  const t = db.teachers[idx];
  if (!t) return;
  window.editingTeacherIdx = idx;
  const box = document.getElementById('teacherFormBox');
  if (box) box.classList.remove('hidden');
  document.getElementById('ntSerial').value = t.serial || '';
  document.getElementById('ntName').value = t.name || '';
  document.getElementById('ntDesignation').value = t.designation || '';
  document.getElementById('ntDept').value = t.dept || '';
  document.getElementById('ntQual').value = t.qual || '';
  document.getElementById('ntExp').value = t.exp || '';
  document.getElementById('ntSub').value = t.subjects || '';
  document.getElementById('ntMeet').value = t.meet || '';
  const cnt = document.getElementById('ntMeetCount');
  if (cnt) cnt.textContent = (t.meet || '').length + ' / 2000';
  box.scrollIntoView({ behavior: 'smooth', block: 'center' });
  showToast(`✏️ Editing <strong>${t.name}</strong> — badlav karke <strong>Save Teacher</strong> dabayein.`);
}

function deleteTeacher(idx) {
  const t = db.teachers[idx];
  if (!t) return;
  const pin = prompt(`"${t.name}" ko delete karne ke liye 4-digit Security PIN daalein:`);
  if (pin === null) return;
  if (pin.trim() !== ACCESS_PIN) {
    return showToast('❌ Galat PIN! Teacher delete nahi hua.');
  }
  if (!confirm(`Confirm: Kya aap "${t.name}" ko faculty list se delete karna chahte hain?`)) return;
  db.teachers.splice(idx, 1);
  saveDB();
  showToast(`🗑️ Teacher <strong>${t.name}</strong> delete ho gaye.`);
  renderDashboard('staff');
}

function buildStaffNonTeachingHtml() {
  const sorted = getSortedNonTeaching();
  if (!sorted.length) {
    return `<tr><td colspan="6" class="p-6 text-center text-slate-500 text-sm">
      Abhi koi Non-Teaching staff add nahi hua hai. Upar <strong>+ Add Non-Teaching</strong> button se add karein.
    </td></tr>`;
  }
  return sorted.map(({ t, idx }) => `
    <tr onclick="openNonTeachingDetailModal(${idx})" class="border-b hover:bg-purple-50/40 cursor-pointer transition">
      <td class="p-3 font-bold text-blue-950 whitespace-nowrap">${t.serial || '-'}</td>
      <td class="p-3">${teacherAvatarHtml(t, 'w-10 h-10 text-sm')}</td>
      <td class="p-3">
        <div class="font-semibold text-slate-800 whitespace-nowrap">${t.name}</div>
        ${t.designation ? `<div class="text-[11px] text-purple-700 font-semibold">${t.designation}</div>` : ''}
      </td>
      <td class="p-3 text-slate-600 text-xs">${t.dept || 'Office / Campus'}${t.qual ? ' • ' + t.qual : ''}</td>
      <td class="p-3 text-slate-600 text-xs">${t.phone || 'N/A'}</td>
      <td class="p-3 whitespace-nowrap" onclick="event.stopPropagation()">
        <div class="flex items-center gap-1.5">
          <button onclick="editNonTeaching(${idx})" class="bg-blue-900 hover:bg-blue-950 text-white text-xs font-semibold px-2.5 py-1.5 rounded-lg">Edit</button>
          <button onclick="deleteNonTeaching(${idx})" class="bg-red-600 hover:bg-red-700 text-white text-xs font-semibold px-2.5 py-1.5 rounded-lg">Delete</button>
        </div>
      </td>
    </tr>`).join('');
}

function addNonTeaching() {
  const name = document.getElementById('ntsName').value.trim();
  const serial = document.getElementById('ntsSerial').value.trim();
  if (!name) return showToast('⚠️ Staff Name zaroori hai.');
  if (!Array.isArray(db.nonTeaching)) db.nonTeaching = [];

  const saveRecord = (photoData) => {
    const existing = window.editingNTIdx !== null ? db.nonTeaching[window.editingNTIdx] : null;
    const record = {
      serial: serial ? Number(serial) : (existing ? existing.serial : db.nonTeaching.length + 1),
      name,
      designation: document.getElementById('ntsDesignation').value.trim(),
      dept: document.getElementById('ntsDept').value.trim(),
      qual: document.getElementById('ntsQual').value.trim(),
      phone: document.getElementById('ntsPhone').value.trim(),
      bio: document.getElementById('ntsBio').value.trim(),
      photo: photoData || (existing ? existing.photo : '')
    };
    if (window.editingNTIdx !== null) {
      db.nonTeaching[window.editingNTIdx] = record;
      window.editingNTIdx = null;
      showToast(`✅ Staff <strong>${name}</strong> update ho gaye!`);
    } else {
      db.nonTeaching.push(record);
      showToast(`✅ Staff <strong>${name}</strong> cloud par save ho gaye!`);
    }
    saveDB();
    renderDashboard('staff');
  };

  const fileInput = document.getElementById('ntsPhoto');
  if (fileInput && fileInput.files && fileInput.files[0]) {
    compressImage(fileInput.files[0], 200, 0.72).then(saveRecord);
  } else {
    saveRecord('');
  }
}

function editNonTeaching(idx) {
  const t = (db.nonTeaching || [])[idx];
  if (!t) return;
  window.editingNTIdx = idx;
  const box = document.getElementById('nonTeachingFormBox');
  if (box) box.classList.remove('hidden');
  document.getElementById('ntsSerial').value = t.serial || '';
  document.getElementById('ntsName').value = t.name || '';
  document.getElementById('ntsDesignation').value = t.designation || '';
  document.getElementById('ntsDept').value = t.dept || '';
  document.getElementById('ntsQual').value = t.qual || '';
  document.getElementById('ntsPhone').value = t.phone || '';
  document.getElementById('ntsBio').value = t.bio || '';
  const cnt = document.getElementById('ntsBioCount');
  if (cnt) cnt.textContent = (t.bio || '').length + ' / 2000';
  box.scrollIntoView({ behavior: 'smooth', block: 'center' });
  showToast(`✏️ Editing <strong>${t.name}</strong> — badlav karke <strong>Save Non-Teaching Staff</strong> dabayein.`);
}

function deleteNonTeaching(idx) {
  const t = (db.nonTeaching || [])[idx];
  if (!t) return;
  const pin = prompt(`"${t.name}" ko delete karne ke liye 4-digit Security PIN daalein:`);
  if (pin === null) return;
  if (pin.trim() !== ACCESS_PIN) {
    return showToast('❌ Galat PIN! Staff delete nahi hua.');
  }
  if (!confirm(`Confirm: Kya aap "${t.name}" ko Non-Teaching list se delete karna chahte hain?`)) return;
  db.nonTeaching.splice(idx, 1);
  saveDB();
  showToast(`🗑️ Staff <strong>${t.name}</strong> delete ho gaye.`);
  renderDashboard('staff');
}

function buildDocRequestsPanelHtml() {
  const reqs = db.docRequests || [];
  const pending = reqs.filter(r => r.status === 'Pending');
  if (!reqs.length) return '';

  const rows = reqs.map(r => {
    const badge = r.status === 'Approved'
      ? 'bg-emerald-100 text-emerald-800'
      : r.status === 'Rejected'
        ? 'bg-red-100 text-red-700'
        : 'bg-amber-100 text-amber-800';
    return `
      <tr class="border-b last:border-b-0 hover:bg-orange-50/40">
        <td class="p-3 whitespace-nowrap">
          <div class="font-bold text-blue-950">${r.name}</div>
          <div class="text-[11px] text-slate-500">Roll: ${r.roll} • ${r.course}</div>
        </td>
        <td class="p-3">
          <div class="font-semibold text-slate-800">${r.type}</div>
          ${r.note ? `<div class="text-[11px] text-slate-500">${r.note}</div>` : ''}
        </td>
        <td class="p-3 text-xs text-slate-500 whitespace-nowrap">${r.date || ''}</td>
        <td class="p-3 whitespace-nowrap"><span class="px-2 py-0.5 rounded-full text-[11px] font-bold ${badge}">${r.status}</span></td>
        <td class="p-3 whitespace-nowrap">
          ${r.status === 'Pending'
            ? `<div class="flex gap-1.5">
                 <button onclick="updateDocRequestStatus('${r.id}', 'Approved')" class="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-2.5 py-1 rounded-lg">Approve</button>
                 <button onclick="updateDocRequestStatus('${r.id}', 'Rejected')" class="bg-red-600 hover:bg-red-700 text-white text-xs font-bold px-2.5 py-1 rounded-lg">Reject</button>
               </div>`
            : `<span class="text-[11px] text-slate-400 font-semibold">Processed</span>`}
        </td>
      </tr>`;
  }).join('');

  return `
    <div class="bg-white rounded-2xl shadow-sm border-2 ${pending.length > 0 ? 'border-orange-400' : 'border-slate-200'} overflow-hidden">
      <div class="p-4 ${pending.length > 0 ? 'bg-orange-50' : 'bg-slate-50'} border-b flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <span class="text-lg">📄</span>
          <span class="font-bold text-blue-950 text-sm">DMC / Bonafide Certificate Requests</span>
          ${pending.length > 0 ? `<span class="bg-orange-500 text-white text-[11px] font-extrabold px-2 py-0.5 rounded-full animate-pulse">${pending.length} Pending</span>` : ''}
        </div>
        <span class="text-[11px] text-slate-500">Approve ya Reject karein</span>
      </div>
      <div class="overflow-x-auto">
        <table class="w-full text-sm text-left">
          <thead class="bg-slate-50 text-xs uppercase text-slate-500">
            <tr>
              <th class="p-3">Student</th>
              <th class="p-3">Document / Note</th>
              <th class="p-3">Date</th>
              <th class="p-3">Status</th>
              <th class="p-3">Clerk Action</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </div>`;
}

// =========================================================
// OFFICE & LIBRARY DASHBOARD (CLEAN TABBED INTERFACE)
// =========================================================
function renderStaff() {
  const f = window.staffFilter;
  const tab = window.staffActiveTab || 'students';
  const isOff = db.collegeOff && db.collegeOff.isOff;
  const offReason = (db.collegeOff && db.collegeOff.reason) ? db.collegeOff.reason : '';
  const pendingDocs = (db.docRequests || []).filter(r => r.status === 'Pending').length;

  const classes = [...new Set(db.students.map(s => (s.course || '').trim()).filter(Boolean))].sort();
  const terms = [...new Set(
    db.students
      .filter(s => !f.cls || (s.course || '').trim() === f.cls)
      .map(s => (s.terms || '').trim())
      .filter(Boolean)
  )].sort();

  const classOpts = classes.map(c => `<option value="${c}" ${f.cls === c ? 'selected' : ''}>${c}</option>`).join('');
  const termOpts = terms.map(t => `<option value="${t}" ${f.term === t ? 'selected' : ''}>${t}</option>`).join('');

  const tabBtn = (id, label, badge = '') => {
    const active = tab === id;
    return `<button onclick="switchStaffTab('${id}')" class="px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 whitespace-nowrap ${
      active
        ? 'bg-blue-900 text-white shadow-sm'
        : 'bg-white text-slate-700 border hover:bg-slate-50'
    }">${label}${badge}</button>`;
  };

  const pendingBadge = pendingDocs > 0
    ? `<span class="bg-orange-500 text-white text-[10px] font-extrabold px-1.5 py-0.5 rounded-full">${pendingDocs}</span>`
    : '';

  const statusSection = `
    <div class="bg-white rounded-2xl shadow-sm border-2 ${isOff ? 'border-red-400 bg-red-50/40' : 'border-emerald-200'} p-4">
      <div class="flex flex-wrap items-center justify-between gap-2 mb-2.5">
        <div class="flex items-center gap-2">
          <span class="text-lg">${isOff ? '🔴' : '🟢'}</span>
          <h3 class="text-sm font-bold text-blue-950">College Status / Holiday Control</h3>
          <span class="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full ${isOff ? 'bg-red-100 text-red-700' : 'bg-emerald-100 text-emerald-700'}">
            ${isOff ? 'COLLEGE OFF TODAY' : 'OPEN (SUNDAY AUTO-OFF)'}
          </span>
        </div>
        <span class="text-[11px] text-slate-500">Real-time sync with Student Timetable</span>
      </div>
      <div class="flex flex-col sm:flex-row gap-2">
        <input
          id="collegeOffReason"
          type="text"
          value="${offReason.replace(/"/g, '&quot;')}"
          placeholder="Holiday reason (e.g. Diwali, Rainy Day, Official Holiday)"
          class="flex-1 border rounded-xl px-3 py-2 text-sm bg-white focus:ring-2 focus:ring-blue-900 focus:outline-none"
        />
        <button onclick="setCollegeOff(true)" class="bg-red-600 hover:bg-red-700 text-white font-bold text-xs px-4 py-2.5 rounded-xl whitespace-nowrap">
          Mark College Off
        </button>
        ${isOff ? `<button onclick="setCollegeOff(false)" class="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-4 py-2.5 rounded-xl whitespace-nowrap">Mark College Open</button>` : ''}
      </div>
    </div>`;

  const studentsSection = `
    <div class="bg-white rounded-2xl shadow-sm border p-4 mb-4">
      <div class="grid grid-cols-1 md:grid-cols-4 gap-3 text-sm">
        <input id="staffSearchInput" type="text" value="${f.search}" oninput="applyStaffFilter('search', this.value)" placeholder="🔍 Search by Roll No. or Name..." class="border rounded-xl px-3 py-2 focus:ring-2 focus:ring-blue-900 focus:outline-none md:col-span-2" />
        <select id="staffClassSelect" onchange="applyStaffFilter('cls', this.value)" class="border rounded-xl px-3 py-2 bg-white focus:ring-2 focus:ring-blue-900 focus:outline-none">
          <option value="">All Classes</option>${classOpts}
        </select>
        <select id="staffTermSelect" onchange="applyStaffFilter('term', this.value)" class="border rounded-xl px-3 py-2 bg-white focus:ring-2 focus:ring-blue-900 focus:outline-none">
          <option value="">All Terms / Sem</option>${termOpts}
        </select>
      </div>
      <div class="flex flex-wrap items-center justify-between gap-2 mt-3 text-xs text-slate-500">
        <span id="staffResultCount"></span>
        <button onclick="resetStaffFilter()" class="text-blue-900 hover:underline font-semibold">Reset Filters</button>
      </div>
    </div>

    <div class="bg-white rounded-2xl shadow-sm border overflow-hidden">
      <div class="p-4 border-b font-bold text-blue-950 text-sm">
        Students List (Click any student to open full card)
      </div>
      <div class="overflow-x-auto">
        <table class="w-full text-sm text-left">
          <thead class="bg-slate-50 text-xs uppercase text-slate-500">
            <tr>
              <th class="p-3">Roll No.</th>
              <th class="p-3">Student Name</th>
              <th class="p-3">Father Name</th>
              <th class="p-3">Mother Name</th>
              <th class="p-3">Class / Term</th>
              <th class="p-3">Alert / WhatsApp</th>
            </tr>
          </thead>
          <tbody id="staffCardsGrid">${buildStaffCardsHtml()}</tbody>
        </table>
      </div>
    </div>`;

  const teachersSection = `
    <div class="bg-white rounded-2xl shadow-sm border overflow-hidden">
      <div class="p-4 border-b flex items-center justify-between">
        <span class="font-bold text-blue-950 text-sm">👨‍🏫 Teachers / Faculty List (${db.teachers.length})</span>
        <span class="text-[11px] text-slate-500">Sorted by Serial No. • Click row for full card</span>
      </div>
      <div class="overflow-x-auto">
        <table class="w-full text-sm text-left">
          <thead class="bg-slate-50 text-xs uppercase text-slate-500">
            <tr>
              <th class="p-3">Sr. No.</th>
              <th class="p-3">Photo</th>
              <th class="p-3">Teacher Name</th>
              <th class="p-3">Department / Qual.</th>
              <th class="p-3">Subjects</th>
              <th class="p-3">Action</th>
            </tr>
          </thead>
          <tbody>${buildStaffTeachersHtml()}</tbody>
        </table>
      </div>
    </div>`;

  const nonTeachingSection = `
    <div class="bg-white rounded-2xl shadow-sm border overflow-hidden">
      <div class="p-4 border-b flex items-center justify-between">
        <span class="font-bold text-blue-950 text-sm">👥 Non-Teaching Staff List (${(db.nonTeaching || []).length})</span>
        <span class="text-[11px] text-slate-500">Sorted by Serial No. • Click row for full card</span>
      </div>
      <div class="overflow-x-auto">
        <table class="w-full text-sm text-left">
          <thead class="bg-slate-50 text-xs uppercase text-slate-500">
            <tr>
              <th class="p-3">Sr. No.</th>
              <th class="p-3">Photo</th>
              <th class="p-3">Name</th>
              <th class="p-3">Section / Qual.</th>
              <th class="p-3">Phone</th>
              <th class="p-3">Action</th>
            </tr>
          </thead>
          <tbody>${buildStaffNonTeachingHtml()}</tbody>
        </table>
      </div>
    </div>`;

  let activeContent = '';
  if (tab === 'students') activeContent = studentsSection;
  else if (tab === 'docs') activeContent = buildDocRequestsPanelHtml() || `<div class="bg-white rounded-2xl border p-8 text-center text-sm text-slate-500">Abhi koi DMC / Bonafide request nahi hai.</div>`;
  else if (tab === 'teachers') activeContent = teachersSection;
  else if (tab === 'nonteaching') activeContent = nonTeachingSection;
  else if (tab === 'timetable') activeContent = buildTimetableManagerHtml();
  else if (tab === 'status') activeContent = statusSection;

  return `
    <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
      <h2 class="text-xl font-bold text-blue-950">Clerical Office &amp; Library Desk</h2>
      <div class="flex flex-wrap gap-2">
        <button onclick="toggleForm('studentFormBox')" class="bg-blue-900 hover:bg-blue-950 text-white text-xs font-bold px-3 py-2 rounded-xl">+ Add Student</button>
        <button onclick="window.editingTeacherIdx=null; toggleForm('teacherFormBox')" class="bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold px-3 py-2 rounded-xl">+ Add Teacher</button>
        <button onclick="window.editingNTIdx=null; toggleForm('nonTeachingFormBox')" class="bg-purple-700 hover:bg-purple-800 text-white text-xs font-bold px-3 py-2 rounded-xl">+ Add Non-Teaching</button>
        <button onclick="document.getElementById('excelImportInput').click()" class="bg-green-700 hover:bg-green-800 text-white text-xs font-bold px-3 py-2 rounded-xl">📥 Import Excel</button>
        <input id="excelImportInput" type="file" accept=".xlsx,.xls,.csv" class="hidden" onchange="importExcel(event)" />
        <button onclick="exportExcel()" class="bg-slate-700 hover:bg-slate-800 text-white text-xs font-bold px-3 py-2 rounded-xl">📤 Export Excel</button>
      </div>
    </div>

    <div id="studentFormBox" class="hidden bg-white rounded-2xl shadow-sm border p-4 mb-4">
      <h3 class="font-bold text-blue-950 mb-3">Add New Student Record</h3>
      <div class="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
        <input id="sRoll" placeholder="ROLLNO" class="border rounded-lg px-3 py-2" />
        <input id="sName" placeholder="STUDENT NAME" class="border rounded-lg px-3 py-2" />
        <input id="sFather" placeholder="FATHER NAME" class="border rounded-lg px-3 py-2" />
        <input id="sMother" placeholder="MOTHER NAME" class="border rounded-lg px-3 py-2" />
        <select id="sSex" class="border rounded-lg px-3 py-2 bg-white">
          <option value="">Select SEX</option><option value="Male">Male</option><option value="Female">Female</option><option value="Other">Other</option>
        </select>
        <input id="sCategory" placeholder="CATEGORY (e.g. General, SC, OBC)" class="border rounded-lg px-3 py-2" />
        <input id="sAddress1" placeholder="ADDRESS1" class="border rounded-lg px-3 py-2" />
        <input id="sAddress2" placeholder="ADDRESS2" class="border rounded-lg px-3 py-2" />
        <input id="sAddress3" placeholder="ADDRESS3 (City/State)" class="border rounded-lg px-3 py-2" />
        <input id="sPhone" placeholder="PHONE NO." class="border rounded-lg px-3 py-2" />
        <input id="sParentPhone" placeholder="PARENT PH NO." class="border rounded-lg px-3 py-2" />
        <input id="sClass" placeholder="CLASS (e.g. BCA Sem 3)" class="border rounded-lg px-3 py-2" />
        <input id="sTerms" placeholder="Terms (e.g. 2026-27)" class="border rounded-lg px-3 py-2" />
        <input id="sPhoto" type="file" accept="image/*" class="border rounded-lg px-2 py-1.5 text-xs md:col-span-2" />
      </div>
      <button onclick="addStudent()" class="mt-3 bg-blue-900 hover:bg-blue-950 text-white font-bold text-xs px-4 py-2 rounded-lg">Save Student</button>
    </div>

    <div id="teacherFormBox" class="hidden bg-white rounded-2xl shadow-sm border p-4 mb-4">
      <h3 class="font-bold text-blue-950 mb-3">Add / Edit Teacher</h3>
      <div class="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
        <input id="ntSerial" type="number" min="1" placeholder="Serial No. (e.g. 1, 2, 3)" class="border rounded-lg px-3 py-2" />
        <input id="ntName" placeholder="Teacher Name" class="border rounded-lg px-3 py-2" />
        <input id="ntDesignation" placeholder="Designation (e.g. Principal, Asst. Prof.)" class="border rounded-lg px-3 py-2" />
        <input id="ntDept" placeholder="Department" class="border rounded-lg px-3 py-2" />
        <input id="ntQual" placeholder="Qualification" class="border rounded-lg px-3 py-2" />
        <input id="ntExp" placeholder="Experience (e.g. 5 Years)" class="border rounded-lg px-3 py-2" />
        <input id="ntSub" placeholder="Subjects Taught" class="border rounded-lg px-3 py-2 md:col-span-3" />
        <div class="md:col-span-3">
          <textarea
            id="ntMeet"
            maxlength="2000"
            rows="4"
            oninput="document.getElementById('ntMeetCount').textContent = this.value.length + ' / 2000'"
            placeholder="Additional details / bio..."
            class="w-full border rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-900 focus:outline-none"
          ></textarea>
          <p id="ntMeetCount" class="text-[11px] text-slate-400 text-right mt-0.5">0 / 2000</p>
        </div>
        <div class="md:col-span-3 flex flex-wrap items-center gap-2 bg-slate-50 border rounded-lg px-3 py-2">
          <label for="ntPhoto" class="text-xs font-semibold text-slate-700">Teacher Photo (Optional):</label>
          <input id="ntPhoto" type="file" accept="image/*" class="text-xs" />
        </div>
      </div>
      <button onclick="addTeacher()" class="mt-3 bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs px-4 py-2 rounded-lg">Save Teacher</button>
    </div>

    <div id="nonTeachingFormBox" class="hidden bg-white rounded-2xl shadow-sm border p-4 mb-4">
      <h3 class="font-bold text-blue-950 mb-3">Add / Edit Non-Teaching Staff</h3>
      <div class="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
        <input id="ntsSerial" type="number" min="1" placeholder="Serial No. (e.g. 1, 2, 3)" class="border rounded-lg px-3 py-2" />
        <input id="ntsName" placeholder="Staff Name" class="border rounded-lg px-3 py-2" />
        <input id="ntsDesignation" placeholder="Designation (e.g. Clerk, Peon, Librarian)" class="border rounded-lg px-3 py-2" />
        <input id="ntsDept" placeholder="Section / Office" class="border rounded-lg px-3 py-2" />
        <input id="ntsQual" placeholder="Qualification / Education" class="border rounded-lg px-3 py-2" />
        <input id="ntsPhone" placeholder="Phone No." class="border rounded-lg px-3 py-2" />
        <div class="md:col-span-3">
          <textarea
            id="ntsBio"
            maxlength="2000"
            rows="4"
            oninput="document.getElementById('ntsBioCount').textContent = this.value.length + ' / 2000'"
            placeholder="Additional details / bio..."
            class="w-full border rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-purple-700 focus:outline-none"
          ></textarea>
          <p id="ntsBioCount" class="text-[11px] text-slate-400 text-right mt-0.5">0 / 2000</p>
        </div>
        <div class="md:col-span-3 flex flex-wrap items-center gap-2 bg-slate-50 border rounded-lg px-3 py-2">
          <label for="ntsPhoto" class="text-xs font-semibold text-slate-700">Staff Photo (Optional):</label>
          <input id="ntsPhoto" type="file" accept="image/*" class="text-xs" />
        </div>
      </div>
      <button onclick="addNonTeaching()" class="mt-3 bg-purple-700 hover:bg-purple-800 text-white font-bold text-xs px-4 py-2 rounded-lg">Save Non-Teaching Staff</button>
    </div>

    <div class="flex flex-wrap items-center gap-2 mb-4 pb-2 border-b overflow-x-auto">
      ${tabBtn('students', `🎓 Students (${db.students.length})`)}
      ${tabBtn('docs', `📄 DMC Requests`, pendingBadge)}
      ${tabBtn('teachers', `👨‍🏫 Teachers (${db.teachers.length})`)}
      ${tabBtn('nonteaching', `👥 Non-Teaching (${(db.nonTeaching || []).length})`)}
      ${tabBtn('timetable', `🗓️ Timetable`)}
      ${tabBtn('status', `${isOff ? '🔴' : '🟢'} Holiday / Status`)}
    </div>

    <div class="fade-in">${activeContent}</div>`;
}

function buildStaffCardsHtml() {
  const f = window.staffFilter;
  const q = (f.search || '').trim().toLowerCase();

  const filtered = db.students
    .map((s, originalIndex) => ({ s, i: originalIndex }))
    .filter(({ s }) => {
      const matchClass = !f.cls || (s.course || '').trim() === f.cls;
      const matchTerm = !f.term || (s.terms || '').trim() === f.term;
      const matchSearch = !q ||
        String(s.roll || '').toLowerCase().includes(q) ||
        String(s.name || '').toLowerCase().includes(q);
      return matchClass && matchTerm && matchSearch;
    });

  setTimeout(() => {
    const el = document.getElementById('staffResultCount');
    if (el) el.innerHTML = `Showing <strong>${filtered.length}</strong> of <strong>${db.students.length}</strong> students`;
  }, 0);

  if (db.students.length === 0) {
    return `<tr><td colspan="6" class="p-8 text-center text-slate-500 text-sm">
      Abhi koi student record nahi hai. Upar <strong>+ Add Student</strong> ya <strong>📥 Import Excel</strong> button se data add karein.
    </td></tr>`;
  }
  if (filtered.length === 0) {
    return `<tr><td colspan="6" class="p-8 text-center text-slate-500 text-sm">
      Is filter ya Roll No. se koi student nahi mila.
    </td></tr>`;
  }

  return filtered.map(({ s, i }) => {
    const hasPendingDoc = (db.docRequests || []).some(r => String(r.roll).trim() === String(s.roll).trim() && r.status === 'Pending');
    const docBadge = hasPendingDoc
      ? `<span class="ml-1.5 inline-block bg-orange-500 text-white text-[10px] font-bold px-2 py-0.5 rounded-full">Doc Req!</span>`
      : '';
    return `
    <tr onclick="openStudentModal(${i})" class="border-b hover:bg-blue-50/70 cursor-pointer transition">
      <td class="p-3 font-bold text-blue-950 whitespace-nowrap">${s.roll}</td>
      <td class="p-3 font-semibold text-slate-800 whitespace-nowrap">${s.name}${docBadge}</td>
      <td class="p-3 text-slate-600 whitespace-nowrap">${s.father || 'N/A'}</td>
      <td class="p-3 text-slate-600 whitespace-nowrap">${s.mother || 'N/A'}</td>
      <td class="p-3 text-xs text-slate-700 whitespace-nowrap"><strong>${s.course || 'N/A'}</strong> • ${s.terms || ''}</td>
      <td class="p-3 whitespace-nowrap" onclick="event.stopPropagation()">
        <div class="flex items-center gap-1.5">
          <button onclick="sendQuickStudentReminder(${i})" title="Send Fee / Book Due Push Reminder" class="bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs px-2.5 py-1.5 rounded-lg">
            🔔 Push
          </button>
          <a target="_blank" href="${waLink(s.phone, `Dear ${s.name}, Hindu College Amritsar ERP Login — Roll No: ${s.roll}, PIN: ${s.pin || '----'}. Link: https://hca-erp.vercel.app`)}" class="bg-green-600 hover:bg-green-700 text-white text-xs font-semibold px-3 py-1.5 rounded-lg inline-block">
            WhatsApp
          </a>
        </div>
      </td>
    </tr>`;
  }).join('');
}

function applyStaffFilter(key, val) {
  window.staffFilter[key] = val;
  if (key === 'cls') {
    window.staffFilter.term = '';
    renderDashboard('staff');
    return;
  }
  const grid = document.getElementById('staffCardsGrid');
  if (grid) grid.innerHTML = buildStaffCardsHtml();
}

function resetStaffFilter() {
  window.staffFilter = { search: '', cls: '', term: '' };
  renderDashboard('staff');
}

function toggleForm(id) {
  document.getElementById(id).classList.toggle('hidden');
}

function addStudent() {
  const roll = document.getElementById('sRoll').value.trim();
  const name = document.getElementById('sName').value.trim();
  if (!roll || !name) return showToast('⚠️ ROLLNO aur STUDENT NAME zaroori hain.');

  if (db.students.some(s => String(s.roll).trim() === roll)) {
    return showToast(`⚠️ Roll No. <strong>${roll}</strong> pehle se exist karta hai.`);
  }

  const fileInput = document.getElementById('sPhoto');
  const saveRecord = (photoData) => {
    const pin = generateRandomPin();
    db.students.unshift({
      roll,
      name,
      pin,
      father: document.getElementById('sFather').value.trim(),
      mother: document.getElementById('sMother').value.trim(),
      sex: document.getElementById('sSex').value.trim(),
      category: document.getElementById('sCategory').value.trim(),
      address1: document.getElementById('sAddress1').value.trim(),
      address2: document.getElementById('sAddress2').value.trim(),
      address3: document.getElementById('sAddress3').value.trim(),
      phone: document.getElementById('sPhone').value.trim(),
      parentPhone: document.getElementById('sParentPhone').value.trim(),
      course: document.getElementById('sClass').value.trim() || 'General',
      terms: document.getElementById('sTerms').value.trim(),
      photo: photoData || '',
      totalLectures: 0,
      attended: 0,
      totalFee: 24000,
      paidFee: 0,
      sgpa: '-',
      books: [],
      docStatus: 'No Pending Request',
      remarks: []
    });
    saveDB();
    showToast(`✅ Student <strong>${name}</strong> saved! Login PIN: <strong>${pin}</strong>`);
    renderDashboard('staff');
  };

  if (fileInput.files && fileInput.files[0]) {
    compressImage(fileInput.files[0], 200, 0.72).then(saveRecord);
  } else {
    saveRecord('');
  }
}

function addTeacher() {
  const name = document.getElementById('ntName').value.trim();
  const serial = document.getElementById('ntSerial').value.trim();
  if (!name) return showToast('⚠️ Teacher Name zaroori hai.');

  const saveTeacherRecord = (photoData) => {
    const existing = window.editingTeacherIdx !== null ? db.teachers[window.editingTeacherIdx] : null;
    const record = {
      serial: serial ? Number(serial) : (existing ? existing.serial : db.teachers.length + 1),
      name,
      designation: document.getElementById('ntDesignation').value.trim(),
      dept: document.getElementById('ntDept').value.trim(),
      qual: document.getElementById('ntQual').value.trim(),
      exp: document.getElementById('ntExp').value.trim(),
      subjects: document.getElementById('ntSub').value.trim(),
      meet: document.getElementById('ntMeet').value.trim(),
      photo: photoData || (existing ? existing.photo : '')
    };
    if (window.editingTeacherIdx !== null) {
      db.teachers[window.editingTeacherIdx] = record;
      window.editingTeacherIdx = null;
      showToast(`✅ Teacher <strong>${name}</strong> update ho gaye!`);
    } else {
      db.teachers.push(record);
      showToast(`✅ Teacher <strong>${name}</strong> cloud par save ho gaye!`);
    }
    saveDB();
    renderDashboard('staff');
  };

  const fileInput = document.getElementById('ntPhoto');
  if (fileInput && fileInput.files && fileInput.files[0]) {
    compressImage(fileInput.files[0], 200, 0.72).then(saveTeacherRecord);
  } else {
    saveTeacherRecord('');
  }
}

function importExcel(event) {
  const file = event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function(e) {
    const data = new Uint8Array(e.target.result);
    const workbook = XLSX.read(data, { type: 'array' });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];

    const rawRows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
    if (!rawRows.length) return showToast('⚠️ Excel file khaali hai.');

    const clean = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    let headerIdx = rawRows.findIndex(row =>
      row.some(cell => ['rollno', 'roll', 'studentname', 'name'].includes(clean(cell)))
    );
    if (headerIdx === -1) headerIdx = 0;

    const headers = rawRows[headerIdx].map(clean);
    const getVal = (row, keys) => {
      for (const k of keys) {
        const idx = headers.indexOf(k);
        if (idx !== -1 && row[idx] !== undefined && String(row[idx]).trim() !== '') {
          return String(row[idx]).trim();
        }
      }
      return '';
    };

    let added = 0;
    let skipped = 0;
    for (let i = headerIdx + 1; i < rawRows.length; i++) {
      const row = rawRows[i];
      const roll = getVal(row, ['rollno', 'roll', 'rollnumber', 'univrollno']);
      const name = getVal(row, ['studentname', 'name', 'studentsname']);
      if (roll && name) {
        if (db.students.some(s => String(s.roll).trim() === roll)) {
          skipped++;
          continue;
        }
        db.students.push({
          roll,
          name,
          pin: generateRandomPin(),
          father: getVal(row, ['fathername', 'father', 'fname']),
          mother: getVal(row, ['mothername', 'mother', 'mname']),
          sex: getVal(row, ['sex', 'gender']),
          category: getVal(row, ['category', 'cat']),
          address1: getVal(row, ['address1', 'address', 'add1']),
          address2: getVal(row, ['address2', 'add2']),
          address3: getVal(row, ['address3', 'add3', 'city']),
          phone: getVal(row, ['phoneno', 'phone', 'mobileno', 'mobile', 'contact']),
          parentPhone: getVal(row, ['parentphno', 'parentphone', 'parentmobile', 'fphone']),
          course: getVal(row, ['class', 'course', 'classname']) || 'General',
          terms: getVal(row, ['terms', 'term', 'session']),
          photo: '',
          totalLectures: 0,
          attended: 0,
          totalFee: 24000,
          paidFee: 0,
          sgpa: '-',
          books: [],
          docStatus: 'No Pending Request',
          remarks: []
        });
        added++;
      }
    }

    if (added === 0 && skipped === 0) {
      showToast(`⚠️ 0 students imported. Detected headers: <strong>${rawRows[headerIdx].slice(0, 5).join(', ')}</strong>`);
    } else {
      saveDB();
      showToast(`✅ <strong>${added} new students</strong> added (${skipped} duplicates skipped).`);
    }
    renderDashboard('staff');
    event.target.value = '';
  };
  reader.readAsArrayBuffer(file);
}

function exportExcel() {
  const exportData = db.students.map(s => ({
    'ROLLNO': s.roll,
    'STUDENT NAME': s.name,
    'Login PIN': s.pin || '',
    'FATHER NAME': s.father || '',
    'MOTHER NAME': s.mother || '',
    'SEX': s.sex || '',
    'CATEGORY': s.category || '',
    'ADDRESS1': s.address1 || '',
    'ADDRESS2': s.address2 || '',
    'ADDRESS3': s.address3 || '',
    'PHONE NO.': s.phone || '',
    'PARENT PH NO.': s.parentPhone || '',
    'CLASS': s.course || '',
    'Terms': s.terms || ''
  }));

  const ws = XLSX.utils.json_to_sheet(exportData);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Students');
  XLSX.writeFile(wb, 'HCA_Students_Data.xlsx');
  showToast('📤 Excel file download ho gayi: <strong>HCA_Students_Data.xlsx</strong>');
}

function clearFee(i) {
  db.students[i].paidFee = db.students[i].totalFee;
  saveDB();
  showToast(`✅ Fees cleared for <strong>${db.students[i].name}</strong>`);
  if (db.currentRole) renderDashboard(db.currentRole);
}

function issueBook(i) {
  if (!Array.isArray(db.students[i].books)) db.students[i].books = [];
  db.students[i].books.push({ title: 'Data Structures & Alg.', due: '2027-01-20', fine: 0 });
  saveDB();
  showToast(`📚 Book issued to <strong>${db.students[i].name}</strong>`);
  if (db.currentRole) renderDashboard(db.currentRole);
}

// =========================================================
// STUDENT DASHBOARD
// =========================================================
function buildTodayTimetableHtml() {
  const now = new Date();
  const isSunday = now.getDay() === 0;
  const isCollegeOff = db.collegeOff && db.collegeOff.isOff;

  if (isCollegeOff) {
    return `
      <div class="p-8 text-center bg-red-50/70">
        <div class="text-4xl mb-2">🏫</div>
        <p class="text-base font-extrabold text-red-700">College Off Today</p>
        <p class="text-xs font-semibold text-red-600 mt-1">${db.collegeOff.reason || 'Official Holiday'}</p>
        <p class="text-[11px] text-slate-500 mt-2">Aaj koi class nahi lagegi.</p>
      </div>`;
  }

  if (isSunday) {
    return `
      <div class="p-8 text-center bg-amber-50/70">
        <div class="text-4xl mb-2">🎉</div>
        <p class="text-base font-extrabold text-amber-800">College Closed — Sunday</p>
        <p class="text-xs text-amber-700 mt-1">Weekly Off • No classes today.</p>
      </div>`;
  }

  const nowMins = now.getHours() * 60 + now.getMinutes();
  const toMins = (hhmm) => {
    if (!hhmm) return -1;
    const [h, m] = hhmm.split(':').map(Number);
    return h * 60 + m;
  };

  return db.timetable.map(t => {
    const sMin = toMins(t.start);
    const eMin = toMins(t.end);
    let status = 'Upcoming';
    let badgeCls = 'bg-slate-100 text-slate-600';

    if (sMin !== -1 && eMin !== -1) {
      if (nowMins >= sMin && nowMins < eMin) {
        status = 'Live Now';
        badgeCls = 'bg-green-100 text-green-700 animate-pulse';
      } else if (nowMins >= eMin) {
        status = 'Completed';
        badgeCls = 'bg-red-50 text-red-500';
      }
    }

    return `<div class="p-3 border-b flex justify-between items-center">
      <div>
        <p class="font-bold text-sm text-blue-950">${t.subject}</p>
        <p class="text-xs text-slate-500">${t.time} • ${t.teacher} • Room ${t.room}</p>
      </div>
      <span class="text-[11px] font-bold px-2 py-0.5 rounded-full ${badgeCls}">${status}</span>
    </div>`;
  }).join('');
}

function renderStudent() {
  const s = activeStudentRoll
    ? db.students.find(x => String(x.roll).trim() === String(activeStudentRoll).trim())
    : db.students[0];

  const tt = buildTodayTimetableHtml();
  const sortedTeachers = getSortedTeachers();
  const dir = sortedTeachers.length
    ? sortedTeachers.map(({ t, idx }) => `
      <button onclick="openTeacherDetailModal(${idx})" class="w-full text-left p-3 bg-slate-50 hover:bg-blue-50/70 border hover:border-blue-300 rounded-xl flex items-start gap-3 transition cursor-pointer">
        ${teacherAvatarHtml(t, 'w-12 h-12 text-base')}
        <div class="min-w-0 flex-1">
          <p class="font-bold text-sm text-blue-950 truncate">${t.name}</p>
          ${t.designation ? `<p class="text-[11px] font-bold text-amber-700">${t.designation}</p>` : ''}
          <p class="text-xs text-slate-600">${t.dept || ''}${t.qual ? ' • ' + t.qual : ''}${t.exp ? ' (' + t.exp + ')' : ''}</p>
          <p class="text-xs text-slate-700 mt-1 truncate"><strong>Subjects:</strong> ${t.subjects || 'N/A'}</p>
        </div>
      </button>`).join('')
    : `<p class="text-xs text-slate-500">Abhi koi teacher add nahi hua hai.</p>`;

  if (!s) {
    return `
      <h2 class="text-xl font-bold text-blue-950 mb-4">Student Dashboard</h2>
      <div class="bg-white rounded-2xl border p-6 text-center text-sm text-slate-500 mb-6">
        Abhi koi student data add nahi hua hai. Pehle <strong>Office &amp; Library</strong> se students add ya Excel import karein.
      </div>
      <div class="grid md:grid-cols-2 gap-6">
        <div class="bg-white rounded-2xl border overflow-hidden"><div class="p-4 border-b font-bold text-blue-950">Today's Timetable</div>${tt}</div>
        <div class="bg-white rounded-2xl border p-4"><h3 class="font-bold text-blue-950 mb-3">Know Your Teachers</h3><div class="space-y-3">${dir}</div></div>
      </div>`;
  }

  const myReqs = (db.docRequests || []).filter(r => String(r.roll).trim() === String(s.roll).trim());
  const myReqsHtml = myReqs.length
    ? `<div class="mt-3 space-y-2">
        ${myReqs.map(r => {
          const badge = r.status === 'Approved'
            ? 'bg-emerald-100 text-emerald-800'
            : r.status === 'Rejected'
              ? 'bg-red-100 text-red-700'
              : 'bg-amber-100 text-amber-800';
          return `<div class="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border rounded-xl px-3 py-2 text-xs">
            <div>
              <strong class="text-blue-950">${r.type}</strong>
              ${r.note ? `<span class="text-slate-500"> • ${r.note}</span>` : ''}
              <div class="text-[10px] text-slate-400">${r.date || ''}</div>
            </div>
            <span class="px-2.5 py-0.5 rounded-full font-bold ${badge}">${r.status === 'Approved' ? 'Approved (Ready)' : r.status}</span>
          </div>`;
        }).join('')}
      </div>`
    : `<p class="text-xs text-slate-400 mt-2">Abhi koi certificate request nahi bheji hai.</p>`;

  const pct = s.totalLectures ? Math.round((s.attended / s.totalLectures) * 100) : 0;
  const bal = (s.totalFee || 0) - (s.paidFee || 0);
  return `
    <h2 class="text-xl font-bold text-blue-950 mb-4">Student Dashboard — ${s.name} (Roll: ${s.roll})</h2>
    <div class="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
      <div class="bg-white p-4 rounded-2xl border"><p class="text-xs text-slate-500">Attendance</p><p class="text-2xl font-extrabold text-green-700">${pct}%</p></div>
      <div class="bg-white p-4 rounded-2xl border"><p class="text-xs text-slate-500">Pending Fees</p><p class="text-2xl font-extrabold text-red-600">₹${bal.toLocaleString()}</p></div>
      <div class="bg-white p-4 rounded-2xl border"><p class="text-xs text-slate-500">SGPA</p><p class="text-2xl font-extrabold text-blue-950">${s.sgpa}</p></div>
      <div class="bg-white p-4 rounded-2xl border"><p class="text-xs text-slate-500">Library Books</p><p class="text-2xl font-extrabold text-amber-600">${s.books ? s.books.length : 0}</p></div>
    </div>

    <div class="bg-white rounded-2xl shadow-sm border p-4 mb-6">
      <h3 class="font-bold text-blue-950 text-sm mb-3">📄 Request DMC / Bonafide Certificate</h3>
      <div class="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-sm">
        <select id="docReqType" class="border rounded-xl px-3 py-2 bg-white focus:ring-2 focus:ring-blue-900 focus:outline-none">
          <option value="DMC (Detailed Marks Card)">DMC (Detailed Marks Card)</option>
          <option value="Bonafide Certificate">Bonafide Certificate</option>
          <option value="Character Certificate">Character Certificate</option>
        </select>
        <input id="docReqNote" type="text" placeholder="Optional note (e.g. Sem / purpose)" class="border rounded-xl px-3 py-2 focus:ring-2 focus:ring-blue-900 focus:outline-none" />
        <button onclick="submitDocRequest('${s.roll}')" class="bg-blue-900 hover:bg-blue-950 text-white font-bold text-xs px-4 py-2.5 rounded-xl transition">
          Send Request to Office
        </button>
      </div>
      ${myReqsHtml}
    </div>

    <div class="grid md:grid-cols-2 gap-6">
      <div class="bg-white rounded-2xl border overflow-hidden"><div class="p-4 border-b font-bold text-blue-950">Today's Timetable</div>${tt}</div>
      <div class="bg-white rounded-2xl border p-4"><h3 class="font-bold text-blue-950 mb-3">Know Your Teachers</h3><div class="space-y-3">${dir}</div></div>
    </div>`;
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
