/* AgentBoard control-plane UI — plain JS, no modules, no framework */

// ── State ────────────────────────────────────────────────────────────────────
var state = {
  token: localStorage.getItem('ab_token') || '',
  boardName: localStorage.getItem('ab_board') || '',
  boards: [],
  activeTab: 'runs',
  runsTimer: null,
  eventsSource: null,
  lastEventId: 0,
  // tasks lease countdown intervals
  leaseTimers: [],
};

// ── DOM refs ─────────────────────────────────────────────────────────────────
var $ = function(id) { return document.getElementById(id); };

// ── Token helpers ─────────────────────────────────────────────────────────────
function saveToken() {
  var v = $('token-input').value.trim();
  state.token = v;
  localStorage.setItem('ab_token', v);
  $('token-input').classList.remove('error');
  hideAuthNotice();
  init();
}

function markUnauthed() {
  $('token-input').classList.add('error');
  $('auth-notice').style.display = 'block';
}

function hideAuthNotice() {
  $('auth-notice').style.display = 'none';
}

// ── Fetch wrapper ─────────────────────────────────────────────────────────────
async function apiFetch(path, opts) {
  opts = opts || {};
  var headers = Object.assign({ 'Authorization': 'Bearer ' + state.token }, opts.headers || {});
  var res = await fetch(path, Object.assign({}, opts, { headers: headers }));
  if (res.status === 401) { markUnauthed(); return null; }
  return res;
}

// ── Init ─────────────────────────────────────────────────────────────────────
async function init() {
  hideAuthNotice();
  var res = await apiFetch('/v1/boards');
  if (!res) return;
  if (!res.ok) { showError('runs-error', 'Failed to load boards: ' + res.status); return; }
  var data = await res.json();
  state.boards = Array.isArray(data) ? data : (data.boards || []);
  populateBoardSelector();
  switchTab(state.activeTab);
}

function populateBoardSelector() {
  var sel = $('board-selector');
  sel.innerHTML = '';
  if (state.boards.length === 0) {
    sel.innerHTML = '<option value="">— no boards —</option>';
    return;
  }
  state.boards.forEach(function(b) {
    var opt = document.createElement('option');
    opt.value = b.name;
    opt.textContent = b.name;
    if (b.name === state.boardName) opt.selected = true;
    sel.appendChild(opt);
  });
  // auto-pick if only one board or previously saved board is gone
  if (!state.boardName || !state.boards.find(function(b) { return b.name === state.boardName; })) {
    state.boardName = state.boards[0].name;
    sel.value = state.boardName;
    localStorage.setItem('ab_board', state.boardName);
  }
}

function onBoardChange() {
  state.boardName = $('board-selector').value;
  localStorage.setItem('ab_board', state.boardName);
  switchTab(state.activeTab);
}

// ── Tab routing ───────────────────────────────────────────────────────────────
function switchTab(name) {
  state.activeTab = name;
  document.querySelectorAll('.tab').forEach(function(t) {
    t.classList.toggle('active', t.dataset.tab === name);
  });
  document.querySelectorAll('.panel').forEach(function(p) {
    p.classList.toggle('active', p.id === name + '-panel');
  });
  stopRunsTimer();
  stopEventStream();
  clearLeaseTimers();

  if (name === 'runs')   loadRuns();
  if (name === 'tasks')  loadTasks();
  if (name === 'events') loadEvents();
  if (name === 'config') loadConfig();
}

// ── Runs tab ──────────────────────────────────────────────────────────────────
function stopRunsTimer() {
  if (state.runsTimer) { clearTimeout(state.runsTimer); state.runsTimer = null; }
}

async function loadRuns() {
  stopRunsTimer();
  // GET /v1/runs supports: status, workflow, task — no board filter in API spec
  var res = await apiFetch('/v1/runs');
  if (!res) return;
  if (!res.ok) { showError('runs-error', 'Error ' + res.status); return; }
  var data = await res.json();
  renderRuns(Array.isArray(data) ? data : (data.runs || []));
  state.runsTimer = setTimeout(loadRuns, 5000);
}

function renderRuns(runs) {
  var tbody = $('runs-tbody');
  if (!tbody) return;
  // preserve expanded detail rows across refreshes
  var openIds = {};
  tbody.querySelectorAll('.run-detail.open').forEach(function(el) {
    openIds[el.dataset.run] = true;
  });
  tbody.innerHTML = '';
  if (runs.length === 0) {
    tbody.innerHTML = '<tr><td colspan="8" class="empty-msg">No runs.</td></tr>';
    return;
  }
  runs.forEach(function(r) {
    var row = document.createElement('tr');
    row.className = 'run-row';
    row.dataset.run = r.id;
    row.innerHTML =
      '<td class="mono-dim">' + shortId(r.id) + '</td>' +
      '<td>' + esc(r.task_key || r.task_id || '') + '</td>' +
      '<td class="truncate">' + esc(r.workflow) + '</td>' +
      '<td>' + chip(r.status) + '</td>' +
      '<td class="mono-dim truncate">' + esc(r.worker || '') + '</td>' +
      '<td class="mono-dim">' + fmtTime(r.started_at) + '</td>' +
      '<td class="mono-dim">' + fmtTime(r.finished_at) + '</td>' +
      '<td class="mono-dim truncate">' + (r.error ? '<span class="err-text">' + esc(r.error.slice(0, 60)) + '</span>' : '') + '</td>';
    tbody.appendChild(row);

    var detail = document.createElement('tr');
    detail.className = 'run-detail' + (openIds[r.id] ? ' open' : '');
    detail.dataset.run = r.id;
    detail.innerHTML = '<td colspan="8"><pre>' + esc(JSON.stringify({ output: r.output, error: r.error, workflow_config: r.workflow_config }, null, 2)) + '</pre></td>';
    tbody.appendChild(detail);
  });
}

// click delegate for run rows — toggle detail expand
document.addEventListener('click', function(e) {
  var row = e.target.closest('.run-row');
  if (!row) return;
  var id = row.dataset.run;
  var detail = document.querySelector('.run-detail[data-run="' + id + '"]');
  if (detail) detail.classList.toggle('open');
});

// ── Tasks / Queues tab ────────────────────────────────────────────────────────
function clearLeaseTimers() {
  state.leaseTimers.forEach(function(id) { clearInterval(id); });
  state.leaseTimers = [];
}

async function loadTasks() {
  if (!state.boardName) {
    $('board-columns').innerHTML = '<div class="empty-msg">Select a board.</div>';
    return;
  }
  // fetch board config (for state order) and tasks in parallel
  var results = await Promise.all([
    apiFetch('/v1/boards/' + encodeURIComponent(state.boardName)),
    apiFetch('/v1/tasks?board=' + encodeURIComponent(state.boardName)),
  ]);
  var boardRes = results[0];
  var tasksRes = results[1];
  if (!boardRes || !tasksRes) return;
  if (!boardRes.ok || !tasksRes.ok) {
    $('board-columns').innerHTML = '<div class="error-msg">Error loading tasks.</div>';
    return;
  }
  var board = await boardRes.json();
  var tasksData = await tasksRes.json();
  var tasks = Array.isArray(tasksData) ? tasksData : (tasksData.tasks || []);
  renderBoard(board, tasks);
}

function renderBoard(board, tasks) {
  clearLeaseTimers();
  var container = $('board-columns');
  container.innerHTML = '';
  var config = board.config || {};
  var states = config.states || {};
  var stateNames = Object.keys(states);
  if (stateNames.length === 0) {
    container.innerHTML = '<div class="empty-msg">No states configured.</div>';
    return;
  }
  // group tasks by state
  var byState = {};
  tasks.forEach(function(t) {
    if (!byState[t.state]) byState[t.state] = [];
    byState[t.state].push(t);
  });
  stateNames.forEach(function(sname) {
    var col = document.createElement('div');
    col.className = 'board-col';
    var stateTasks = byState[sname] || [];
    col.innerHTML =
      '<div class="board-col-header">' +
        '<span>' + esc(sname) + '</span>' +
        '<span class="board-col-count">' + stateTasks.length + '</span>' +
      '</div>' +
      '<div class="board-col-tasks"></div>';
    container.appendChild(col);
    var colBody = col.querySelector('.board-col-tasks');
    if (stateTasks.length === 0) {
      var emp = document.createElement('div');
      emp.className = 'empty-msg';
      emp.style.fontSize = '10px';
      emp.style.padding = '6px 0';
      emp.textContent = 'empty';
      colBody.appendChild(emp);
      return;
    }
    stateTasks.forEach(function(t) {
      colBody.appendChild(makeTaskCard(t));
    });
  });
}

function makeTaskCard(t) {
  var card = document.createElement('div');
  card.className = 'task-card';

  var html =
    '<div class="task-card-key">' + esc(t.key) + '</div>' +
    '<div class="task-card-title">' + esc(t.title) + '</div>';

  if (t.claimed_by) {
    html += '<div class="task-card-claim">claimed: ' + esc(t.claimed_by) + '</div>';
    if (t.lease_expires_at) {
      // append card first, then add lease countdown element
      card.innerHTML = html;
      var leaseEl = document.createElement('div');
      leaseEl.className = 'task-card-lease';
      card.appendChild(leaseEl);
      function updateLease() {
        var diff = Math.floor((new Date(t.lease_expires_at) - Date.now()) / 1000);
        if (diff <= 0) { leaseEl.textContent = 'lease expired'; return; }
        leaseEl.textContent = 'lease: ' + Math.floor(diff / 60) + 'm' + (diff % 60) + 's';
      }
      updateLease();
      state.leaseTimers.push(setInterval(updateLease, 1000));
      return card;
    }
  }

  card.innerHTML = html;
  return card;
}

// ── Events tab ────────────────────────────────────────────────────────────────
function stopEventStream() {
  if (state.eventsSource) { state.eventsSource.close(); state.eventsSource = null; }
  setSseDot('disconnected');
}

function setSseDot(status) {
  var dot = $('sse-dot');
  if (!dot) return;
  dot.className = 'sse-dot' + (status === 'connected' ? ' connected' : status === 'error' ? ' error' : '');
  $('sse-status-text').textContent = status;
}

async function loadEvents() {
  var log = $('events-log');
  log.innerHTML = '';
  state.lastEventId = 0;

  // JSON backfill first: GET /v1/events?since=0
  // API params: since, task, type — no board filter
  var res = await apiFetch('/v1/events?since=0');
  if (!res) return;
  if (res.ok) {
    var data = await res.json();
    var events = Array.isArray(data) ? data : (data.events || []);
    events.forEach(function(ev) { appendEvent(ev); });
    if (events.length > 0) {
      state.lastEventId = events[events.length - 1].id;
    }
  }

  startEventStream();
}

function startEventStream() {
  stopEventStream();
  if (!state.token) return;
  // EventSource cannot send headers; token passed as query param
  // server accepts ?token= for this endpoint only (per docs/ui.md)
  var url = '/v1/events/stream?token=' + encodeURIComponent(state.token) +
    '&since=' + state.lastEventId;
  var es = new EventSource(url);
  state.eventsSource = es;

  es.onopen = function() { setSseDot('connected'); };
  es.onerror = function() { setSseDot('error'); };
  es.onmessage = function(e) {
    try {
      var ev = JSON.parse(e.data);
      if (ev && ev.id) {
        state.lastEventId = ev.id;
        appendEvent(ev);
      }
    } catch (_) {}
  };
}

function appendEvent(ev) {
  var log = $('events-log');
  if (!log) return;
  var line = document.createElement('div');
  line.className = 'event-line';
  line.innerHTML =
    '<span class="event-id">' + esc(String(ev.id)) + '</span>' +
    '<span class="event-time">' + fmtTimeShort(ev.occurred_at) + '</span>' +
    '<span class="event-type">' + esc(ev.type) + '</span>' +
    '<span class="event-actor">' + esc(ev.actor || '') + '</span>' +
    '<span class="event-payload">' + esc(JSON.stringify(ev.payload || {})) + '</span>';
  log.appendChild(line);
  // auto-scroll to latest
  log.scrollTop = log.scrollHeight;
}

// ── Config tab ────────────────────────────────────────────────────────────────
async function loadConfig() {
  if (!state.boardName) {
    $('config-yaml').textContent = 'Select a board.';
    $('state-list').innerHTML = '';
    return;
  }
  var res = await apiFetch('/v1/boards/' + encodeURIComponent(state.boardName));
  if (!res) return;
  if (!res.ok) { $('config-yaml').textContent = 'Error ' + res.status; return; }
  var board = await res.json();
  $('config-yaml').textContent = board.config_yaml || '(no YAML stored)';
  renderStateList(board.config || {});
}

function renderStateList(config) {
  var container = $('state-list');
  container.innerHTML = '';
  var states = config.states || {};
  var names = Object.keys(states);
  if (names.length === 0) {
    container.innerHTML = '<div class="empty-msg">No states.</div>';
    return;
  }
  names.forEach(function(sname) {
    var s = states[sname] || {};
    var row = document.createElement('div');
    row.className = 'state-row';

    var parts = [];
    var oe = s.on_enter || {};
    if (oe.run_workflow) parts.push('workflow: <span>' + esc(oe.run_workflow) + '</span>');
    if (oe.mode)        parts.push('mode: <span>' + esc(oe.mode) + '</span>' + (oe.workers ? ' [' + oe.workers.map(esc).join(', ') + ']' : ''));
    var exit = s.exit || {};
    if (exit.to)        parts.push('→ <span>' + esc(exit.to) + '</span>');
    if (exit.requires)  parts.push('requires: <span>' + esc(typeof exit.requires === 'string' ? exit.requires : JSON.stringify(exit.requires)) + '</span>');
    var trans = s.transitions || [];
    if (trans.length)   parts.push('transitions: <span>' + trans.map(esc).join(', ') + '</span>');

    var badge = '';
    if (sname === config.initial_state) badge = ' <span class="badge-initial">INITIAL</span>';
    if (sname === config.done_state)    badge = ' <span class="badge-done">DONE</span>';

    row.innerHTML =
      '<div class="state-id">' + esc(sname) + badge + '</div>' +
      '<div class="state-meta">' + (parts.join('  ·  ') || '<em>open state</em>') + '</div>';
    container.appendChild(row);
  });
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function esc(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function shortId(id) {
  return id ? id.slice(0, 8) : '';
}

function chip(status) {
  return '<span class="chip chip-' + esc(status || 'pending') + '">' + esc(status || 'unknown') + '</span>';
}

function fmtTime(ts) {
  if (!ts) return '';
  var d = new Date(ts);
  return d.toLocaleDateString() + ' ' + d.toLocaleTimeString();
}

function fmtTimeShort(ts) {
  if (!ts) return '';
  var d = new Date(ts);
  return String(d.getHours()).padStart(2, '0') + ':' +
         String(d.getMinutes()).padStart(2, '0') + ':' +
         String(d.getSeconds()).padStart(2, '0');
}

function showError(id, msg) {
  var el = $(id);
  if (el) { el.className = 'error-msg'; el.textContent = msg; el.style.display = ''; }
}

// ── Bootstrap ─────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', function() {
  $('token-input').value = state.token;

  $('token-save').addEventListener('click', saveToken);
  $('token-input').addEventListener('keydown', function(e) { if (e.key === 'Enter') saveToken(); });
  $('board-selector').addEventListener('change', onBoardChange);

  document.querySelectorAll('.tab').forEach(function(t) {
    t.addEventListener('click', function() { switchTab(t.dataset.tab); });
  });

  if (state.token) {
    init();
  } else {
    $('token-input').focus();
  }
});
