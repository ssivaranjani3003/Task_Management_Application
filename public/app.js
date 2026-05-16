const API = '/api';
let token = localStorage.getItem('token');
let currentUser = localStorage.getItem('username');
let currentUserId = Number(localStorage.getItem('userId') || 0);
let tasks = [];
let activeFilter = 'all';
let activeTagFilter = null;
let searchQuery = '';
let sortMode = 'created';
let editingId = null;
let ws = null;
let pomodoroTaskId = null;
let pomodoroInterval = null;
let pomodoroSeconds = 25 * 60;
let pomodoroRunning = false;
let pomodoroSessions = Number(localStorage.getItem('pomo_sessions') || 0);

// ── DOM refs ──────────────────────────────────────────────────────────────────
const authScreen   = document.getElementById('auth-screen');
const appScreen    = document.getElementById('app-screen');
const authForm     = document.getElementById('auth-form');
const authUsername = document.getElementById('auth-username');
const authPassword = document.getElementById('auth-password');
const authSubmit   = document.getElementById('auth-submit');
const authError    = document.getElementById('auth-error');
const userLabel    = document.getElementById('user-label');
const wsIndicator  = document.getElementById('ws-indicator');
const taskForm     = document.getElementById('task-form');
const taskError    = document.getElementById('task-error');
const modalOverlay = document.getElementById('modal-overlay');
const editForm     = document.getElementById('edit-form');
const searchInput  = document.getElementById('search-input');
const sortSelect   = document.getElementById('sort-select');
const pomodoroOverlay = document.getElementById('pomodoro-overlay');

// ── Char counter ─────────────────────────────────────────────────────────────
const taskTitle = document.getElementById('task-title');
const titleCounter = document.getElementById('title-counter');
taskTitle.addEventListener('input', () => {
  const len = taskTitle.value.length;
  const max = 120;
  titleCounter.textContent = `${len}/${max}`;
  titleCounter.className = 'char-counter' + (len >= max ? ' danger' : len >= 100 ? ' warn' : '');
});

// ── Keyboard shortcuts ────────────────────────────────────────────────────────
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!modalOverlay.classList.contains('hidden')) closeModal();
    if (!pomodoroOverlay.classList.contains('hidden')) {
      pomodoroOverlay.classList.add('hidden'); stopPomodoro();
    }
  }
});

// ── Theme ─────────────────────────────────────────────────────────────────────
const themeToggle = document.getElementById('theme-toggle');
if (localStorage.getItem('theme') === 'light') document.body.classList.add('light');
themeToggle.textContent = document.body.classList.contains('light') ? '🌙' : '☀️';

themeToggle.addEventListener('click', () => {
  document.body.classList.toggle('light');
  const isLight = document.body.classList.contains('light');
  localStorage.setItem('theme', isLight ? 'light' : 'dark');
  themeToggle.textContent = isLight ? '🌙' : '☀️';
});

// ── Toast ─────────────────────────────────────────────────────────────────────
function toast(msg, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  document.getElementById('toast-container').appendChild(el);
  setTimeout(() => {
    el.style.animation = 'toastOut .3s ease forwards';
    setTimeout(() => el.remove(), 300);
  }, 2800);
}

// ── Confetti ──────────────────────────────────────────────────────────────────
function launchConfetti() {
  const canvas = document.getElementById('confetti-canvas');
  const ctx = canvas.getContext('2d');
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  const pieces = Array.from({ length: 100 }, () => ({
    x: Math.random() * canvas.width,
    y: Math.random() * -canvas.height,
    r: Math.random() * 7 + 3,
    d: Math.random() * 80 + 20,
    color: `hsl(${Math.random() * 360},80%,60%)`,
    tilt: Math.random() * 10 - 10,
    speed: Math.random() * 3 + 2,
  }));
  let frame, elapsed = 0;
  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    pieces.forEach(p => {
      ctx.beginPath(); ctx.fillStyle = p.color;
      ctx.ellipse(p.x, p.y, p.r, p.r / 2, p.tilt, 0, Math.PI * 2);
      ctx.fill();
      p.y += p.speed; p.x += Math.sin(elapsed / 20 + p.d) * 1.5; p.tilt += 0.1;
    });
    elapsed++;
    if (elapsed < 150) frame = requestAnimationFrame(draw);
    else ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
  cancelAnimationFrame(frame); draw();
}

// ── Auth tab toggle ───────────────────────────────────────────────────────────
let authMode = 'login';
document.querySelectorAll('.tab').forEach(btn => {
  btn.addEventListener('click', () => {
    authMode = btn.dataset.tab;
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t === btn));
    authSubmit.textContent = authMode === 'login' ? 'Sign In' : 'Sign Up';
    authError.textContent = '';
  });
});

// ── API helper ────────────────────────────────────────────────────────────────
async function api(path, method = 'GET', body) {
  const res = await fetch(API + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

// ── Auth ──────────────────────────────────────────────────────────────────────
authForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  authError.textContent = '';
  try {
    const data = await api(`/auth/${authMode}`, 'POST', {
      username: authUsername.value.trim(),
      password: authPassword.value,
    });
    token = data.token;
    currentUser = data.username;
    // Decode userId from JWT payload
    try {
      const payload = JSON.parse(atob(token.split('.')[1]));
      currentUserId = payload.id;
      localStorage.setItem('userId', currentUserId);
    } catch {}
    localStorage.setItem('token', token);
    localStorage.setItem('username', currentUser);
    showApp();
  } catch (err) {
    authError.textContent = err.message;
  }
});

function logout() {
  token = null; currentUser = null; currentUserId = 0;
  localStorage.removeItem('token');
  localStorage.removeItem('username');
  localStorage.removeItem('userId');
  if (ws) ws.close();
  stopPomodoro();
  appScreen.classList.add('hidden');
  authScreen.classList.remove('hidden');
  authPassword.value = '';
}

document.getElementById('logout-btn').addEventListener('click', logout);

// ── Search & Sort ─────────────────────────────────────────────────────────────
searchInput.addEventListener('input', () => { searchQuery = searchInput.value.toLowerCase(); renderBoard(); });
sortSelect.addEventListener('change', () => { sortMode = sortSelect.value; renderBoard(); });

// ── WebSocket ─────────────────────────────────────────────────────────────────
function connectWS() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}`);

  ws.onopen = () => {
    wsIndicator.classList.add('connected');
    // Authenticate this WS connection so server scopes broadcasts
    ws.send(JSON.stringify({ type: 'auth', userId: currentUserId }));
  };
  ws.onclose = () => { wsIndicator.classList.remove('connected'); setTimeout(connectWS, 3000); };
  ws.onerror = () => ws.close();

  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.type === 'task:created') {
      if (!tasks.find(t => t.id === msg.task.id)) { tasks.unshift(msg.task); toast(`"${msg.task.title}" added`, 'info'); }
    } else if (msg.type === 'task:updated') {
      const old = tasks.find(t => t.id === msg.task.id);
      if (old && old.status !== 'done' && msg.task.status === 'done') { launchConfetti(); updateStreak(); }
      tasks = tasks.map(t => t.id === msg.task.id ? msg.task : t);
    } else if (msg.type === 'task:deleted') {
      tasks = tasks.filter(t => t.id !== msg.id);
      toast('Task deleted', 'error');
    }
    renderBoard();
  };
}

// ── App init ──────────────────────────────────────────────────────────────────
async function showApp() {
  authScreen.classList.add('hidden');
  appScreen.classList.remove('hidden');
  userLabel.textContent = `👤 ${currentUser}`;
  updateStreakDisplay();
  await loadTasks();
  connectWS();
}

async function loadTasks() {
  try {
    tasks = await api('/tasks');
    renderBoard();
  } catch {
    logout();
  }
}

// ── Streak ────────────────────────────────────────────────────────────────────
function updateStreak() {
  const today = new Date().toISOString().split('T')[0];
  const lastDate = localStorage.getItem('streak_date');
  let streak = Number(localStorage.getItem('streak') || 0);
  if (lastDate === today) return;
  const yesterday = new Date(Date.now() - 86400000).toISOString().split('T')[0];
  streak = lastDate === yesterday ? streak + 1 : 1;
  localStorage.setItem('streak', streak);
  localStorage.setItem('streak_date', today);
  updateStreakDisplay();
}

function updateStreakDisplay() {
  document.getElementById('streak-count').textContent = localStorage.getItem('streak') || 0;
}

// ── Stats ─────────────────────────────────────────────────────────────────────
function updateStats() {
  const total = tasks.length;
  const done = tasks.filter(t => t.status === 'done').length;
  const overdue = tasks.filter(t => {
    const today = new Date().toISOString().split('T')[0];
    return t.due_date && t.due_date < today && t.status !== 'done';
  }).length;
  const pct = total ? Math.round((done / total) * 100) : 0;
  // Productivity score: penalise overdue tasks
  const score = total ? Math.max(0, Math.round(((done - overdue * 0.5) / total) * 100)) : 0;

  document.getElementById('stat-all').querySelector('.stat-num').textContent = total;
  document.getElementById('stat-todo').textContent = tasks.filter(t => t.status === 'todo').length;
  document.getElementById('stat-inprogress').textContent = tasks.filter(t => t.status === 'in-progress').length;
  document.getElementById('stat-done').textContent = done;
  document.getElementById('stat-score').textContent = `${Math.max(0, score)}%`;
  document.getElementById('progress-bar').style.width = `${pct}%`;
  document.getElementById('progress-pct').textContent = `${pct}%`;
}

// ── Tag helpers ───────────────────────────────────────────────────────────────
const TAG_COLORS = [
  ['#7c6ff7','rgba(124,111,247,0.15)'],['#06d6a0','rgba(6,214,160,0.15)'],
  ['#f72585','rgba(247,37,133,0.15)'],['#f59e0b','rgba(245,158,11,0.15)'],
  ['#3b82f6','rgba(59,130,246,0.15)'],['#ec4899','rgba(236,72,153,0.15)'],
];
const tagColorMap = {};
function tagColor(tag) {
  if (!tagColorMap[tag]) {
    const idx = Object.keys(tagColorMap).length % TAG_COLORS.length;
    tagColorMap[tag] = TAG_COLORS[idx];
  }
  return tagColorMap[tag];
}
function parseTags(raw) {
  return (raw || '').split(',').map(t => t.trim().toLowerCase()).filter(Boolean);
}
function renderTagChip(tag) {
  const [color, bg] = tagColor(tag);
  return `<span class="tag-chip" style="background:${bg};color:${color};border:1px solid ${color}40" onclick="filterByTag('${esc(tag)}')">#${esc(tag)}</span>`;
}

function filterByTag(tag) {
  activeTagFilter = activeTagFilter === tag ? null : tag;
  renderBoard();
}

function renderTagFilterRow() {
  const allTags = [...new Set(tasks.flatMap(t => parseTags(t.tags)))];
  const row = document.getElementById('tag-filter-row');
  row.innerHTML = allTags.map(tag => {
    const [color, bg] = tagColor(tag);
    const active = activeTagFilter === tag;
    return `<span class="tag-chip-filter${active ? ' active' : ''}" style="${active ? '' : `background:${bg};color:${color};border-color:${color}40`}" onclick="filterByTag('${esc(tag)}')">#${esc(tag)}</span>`;
  }).join('');
}

// ── Sort ──────────────────────────────────────────────────────────────────────
const PRIORITY_ORDER = { high: 0, medium: 1, low: 2 };
function sortTasks(arr) {
  return [...arr].sort((a, b) => {
    if (sortMode === 'priority') return PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
    if (sortMode === 'due') {
      if (!a.due_date && !b.due_date) return 0;
      if (!a.due_date) return 1;
      if (!b.due_date) return -1;
      return a.due_date.localeCompare(b.due_date);
    }
    if (sortMode === 'title') return a.title.localeCompare(b.title);
    return 0; // created: already ordered by server
  });
}

// ── Render ────────────────────────────────────────────────────────────────────
function renderBoard() {
  updateStats();
  renderTagFilterRow();
  const today = new Date().toISOString().split('T')[0];

  let filtered = tasks;
  if (activeFilter === 'overdue') {
    filtered = tasks.filter(t => t.due_date && t.due_date < today && t.status !== 'done');
  } else if (activeFilter !== 'all') {
    filtered = tasks.filter(t => t.status === activeFilter);
  }
  if (activeTagFilter) filtered = filtered.filter(t => parseTags(t.tags).includes(activeTagFilter));
  if (searchQuery) filtered = filtered.filter(t =>
    t.title.toLowerCase().includes(searchQuery) ||
    (t.description || '').toLowerCase().includes(searchQuery) ||
    (t.tags || '').toLowerCase().includes(searchQuery)
  );

  filtered = sortTasks(filtered);

  ['todo', 'in-progress', 'done'].forEach(status => {
    const list = document.querySelector(`.task-list[data-status="${status}"]`);
    const items = filtered.filter(t => t.status === status);
    document.getElementById(`count-${status}`).textContent = tasks.filter(t => t.status === status).length;
    list.innerHTML = items.length
      ? items.map(taskCard).join('')
      : '<p style="color:var(--muted);font-size:.82rem;text-align:center;padding:16px 0">No tasks here</p>';
  });

  setupDragAndDrop();
}

function taskCard(t) {
  const today = new Date().toISOString().split('T')[0];
  const overdue = t.due_date && t.due_date < today && t.status !== 'done';
  const dueToday = t.due_date === today && t.status !== 'done';
  const daysLeft = t.due_date ? Math.ceil((new Date(t.due_date) - new Date(today)) / 86400000) : null;
  const dueTip = daysLeft !== null && t.status !== 'done'
    ? (daysLeft < 0 ? `${Math.abs(daysLeft)}d overdue` : daysLeft === 0 ? 'Due today!' : `${daysLeft}d left`)
    : '';
  const tags = parseTags(t.tags);
  const isDone = t.status === 'done';

  return `
    <div class="task-card priority-${t.priority}" data-id="${t.id}" draggable="true">
      <div style="display:flex;align-items:flex-start;gap:8px;">
        <input type="checkbox" class="task-check" ${isDone ? 'checked' : ''} onchange="quickComplete(${t.id}, this.checked)" title="Mark complete" />
        <div style="flex:1;min-width:0;">
          <h4 class="${isDone ? 'done-title' : ''}">${esc(t.title)}</h4>
          ${t.description ? `<p>${esc(t.description)}</p>` : ''}
          ${tags.length ? `<div class="task-tags">${tags.map(renderTagChip).join('')}</div>` : ''}
          <div class="task-meta">
            <span class="badge badge-${t.priority}">${t.priority}</span>
            ${t.due_date ? `<span class="due-date ${overdue ? 'overdue' : dueToday ? 'due-today' : ''}" title="${dueTip}">📅 ${t.due_date}${dueTip ? ` · ${dueTip}` : ''}</span>` : ''}
          </div>
          <div class="task-actions">
            <button class="btn-edit" onclick="openEdit(${t.id})">✏ Edit</button>
            <button class="btn-pomo" onclick="openPomodoro(${t.id})" title="Focus timer">🍅</button>
            <button class="btn-delete" onclick="deleteTask(${t.id})">🗑</button>
          </div>
        </div>
      </div>
    </div>`;
}

async function quickComplete(id, checked) {
  const newStatus = checked ? 'done' : 'todo';
  try {
    await api(`/tasks/${id}`, 'PUT', { status: newStatus });
  } catch (err) { toast(err.message, 'error'); }
}

function esc(str) {
  return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// ── Drag & Drop ───────────────────────────────────────────────────────────────
let dragId = null;
function setupDragAndDrop() {
  document.querySelectorAll('.task-card').forEach(card => {
    card.addEventListener('dragstart', () => { dragId = Number(card.dataset.id); card.classList.add('dragging'); });
    card.addEventListener('dragend', () => card.classList.remove('dragging'));
  });
  document.querySelectorAll('.column').forEach(col => {
    col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('drag-over'); });
    col.addEventListener('dragleave', () => col.classList.remove('drag-over'));
    col.addEventListener('drop', async (e) => {
      e.preventDefault(); col.classList.remove('drag-over');
      const newStatus = col.dataset.status;
      const task = tasks.find(t => t.id === dragId);
      if (!task || task.status === newStatus) return;
      try {
        await api(`/tasks/${dragId}`, 'PUT', { status: newStatus });
        toast(`Moved to ${newStatus.replace('-', ' ')}`, 'success');
      } catch (err) { toast(err.message, 'error'); }
    });
  });
}

// ── Filter ────────────────────────────────────────────────────────────────────
document.querySelectorAll('.filter-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    activeFilter = btn.dataset.filter;
    document.querySelectorAll('.filter-btn').forEach(b => b.classList.toggle('active', b === btn));
    renderBoard();
  });
});

// ── Create Task ───────────────────────────────────────────────────────────────
taskForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  taskError.textContent = '';
  try {
    await api('/tasks', 'POST', {
      title: document.getElementById('task-title').value.trim(),
      description: document.getElementById('task-desc').value.trim(),
      priority: document.getElementById('task-priority').value,
      due_date: document.getElementById('task-due').value || null,
      tags: document.getElementById('task-tags').value.trim(),
    });
    taskForm.reset();
    toast('Task created! 🎉', 'success');
  } catch (err) { taskError.textContent = err.message; }
});

// ── Edit Modal ────────────────────────────────────────────────────────────────
function openEdit(id) {
  const t = tasks.find(t => t.id === id);
  if (!t) return;
  editingId = id;
  document.getElementById('edit-title').value = t.title;
  document.getElementById('edit-desc').value = t.description || '';
  document.getElementById('edit-status').value = t.status;
  document.getElementById('edit-priority').value = t.priority;
  document.getElementById('edit-due').value = t.due_date || '';
  document.getElementById('edit-tags').value = t.tags || '';
  modalOverlay.classList.remove('hidden');
}

function closeModal() { modalOverlay.classList.add('hidden'); }
document.getElementById('modal-cancel').addEventListener('click', closeModal);
document.getElementById('modal-cancel-2').addEventListener('click', closeModal);
modalOverlay.addEventListener('click', (e) => { if (e.target === modalOverlay) closeModal(); });

editForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const newStatus = document.getElementById('edit-status').value;
  const old = tasks.find(t => t.id === editingId);
  try {
    await api(`/tasks/${editingId}`, 'PUT', {
      title: document.getElementById('edit-title').value.trim(),
      description: document.getElementById('edit-desc').value.trim(),
      status: newStatus,
      priority: document.getElementById('edit-priority').value,
      due_date: document.getElementById('edit-due').value || null,
      tags: document.getElementById('edit-tags').value.trim(),
    });
    closeModal();
    toast('Task updated!', 'success');
  } catch (err) { toast(err.message, 'error'); }
});

// ── Delete ────────────────────────────────────────────────────────────────────
async function deleteTask(id) {
  if (!confirm('Delete this task?')) return;
  try {
    await api(`/tasks/${id}`, 'DELETE');
  } catch (err) { toast(err.message, 'error'); }
}

// ── Pomodoro Timer ────────────────────────────────────────────────────────────
function openPomodoro(id) {
  const t = tasks.find(t => t.id === id);
  if (!t) return;
  pomodoroTaskId = id;
  stopPomodoro();
  pomodoroSeconds = 25 * 60;
  pomodoroRunning = false;
  document.getElementById('pomodoro-task-name').textContent = `"${t.title}"`;
  document.getElementById('pomo-sessions').textContent = pomodoroSessions;
  document.getElementById('pomo-start').textContent = '▶ Start';
  updatePomodoroDisplay();
  pomodoroOverlay.classList.remove('hidden');
}

document.getElementById('pomodoro-close').addEventListener('click', () => {
  pomodoroOverlay.classList.add('hidden');
  stopPomodoro();
});
pomodoroOverlay.addEventListener('click', (e) => {
  if (e.target === pomodoroOverlay) { pomodoroOverlay.classList.add('hidden'); stopPomodoro(); }
});

document.getElementById('pomo-start').addEventListener('click', () => {
  if (pomodoroRunning) {
    stopPomodoro();
    document.getElementById('pomo-start').textContent = '▶ Start';
  } else {
    pomodoroRunning = true;
    document.getElementById('pomo-start').textContent = '⏸ Pause';
    pomodoroInterval = setInterval(() => {
      pomodoroSeconds--;
      updatePomodoroDisplay();
      if (pomodoroSeconds <= 0) {
        stopPomodoro();
        pomodoroSessions++;
        localStorage.setItem('pomo_sessions', pomodoroSessions);
        document.getElementById('pomo-sessions').textContent = pomodoroSessions;
        document.getElementById('pomo-start').textContent = '▶ Start';
        toast('🍅 Pomodoro complete! Take a break.', 'success');
        pomodoroSeconds = 25 * 60;
        updatePomodoroDisplay();
      }
    }, 1000);
  }
});

document.getElementById('pomo-reset').addEventListener('click', () => {
  stopPomodoro();
  pomodoroSeconds = 25 * 60;
  document.getElementById('pomo-start').textContent = '▶ Start';
  updatePomodoroDisplay();
});

function stopPomodoro() {
  clearInterval(pomodoroInterval);
  pomodoroRunning = false;
}

function updatePomodoroDisplay() {
  const m = String(Math.floor(pomodoroSeconds / 60)).padStart(2, '0');
  const s = String(pomodoroSeconds % 60).padStart(2, '0');
  document.getElementById('pomodoro-time').textContent = `${m}:${s}`;
  const total = 25 * 60;
  const circumference = 2 * Math.PI * 54; // r=54
  const offset = circumference * (pomodoroSeconds / total);
  const ring = document.getElementById('ring-progress');
  if (ring) ring.style.strokeDashoffset = circumference - offset;
}

// ── Clear Done ────────────────────────────────────────────────────────────────
document.getElementById('clear-done-btn').addEventListener('click', async () => {
  const doneTasks = tasks.filter(t => t.status === 'done');
  if (!doneTasks.length) { toast('No completed tasks to clear', 'info'); return; }
  if (!confirm(`Delete ${doneTasks.length} completed task(s)?`)) return;
  try {
    await Promise.all(doneTasks.map(t => api(`/tasks/${t.id}`, 'DELETE')));
    toast(`Cleared ${doneTasks.length} completed task(s)`, 'success');
  } catch (err) { toast(err.message, 'error'); }
});

// ── Boot ──────────────────────────────────────────────────────────────────────
if (token) {
  try {
    const payload = JSON.parse(atob(token.split('.')[1]));
    currentUserId = payload.id;
  } catch {}
  showApp();
}
