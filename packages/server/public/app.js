/* AgentBoard control-plane UI — plain JS, no modules, no framework */

// ── State ────────────────────────────────────────────────────────────────────
var state = {
  token: localStorage.getItem('ab_token') || '',
  projectKey: localStorage.getItem('ab_project') || '',
  projects: [],
  templates: [],
  integrations: {},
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
  setProjectSelectorMessage('enter valid token to load projects', true);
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
function setProjectSelectorMessage(message, disabled) {
  var sel = $('project-selector');
  if (!sel) return;
  sel.innerHTML = '';
  var opt = document.createElement('option');
  opt.value = '';
  opt.textContent = message;
  sel.appendChild(opt);
  sel.value = '';
  sel.disabled = disabled !== false;
}

async function init() {
  hideAuthNotice();
  if (!state.token) {
    setProjectSelectorMessage('enter token to load projects', true);
    return;
  }
  setProjectSelectorMessage('loading projects...', true);
  var res = await apiFetch('/v1/projects');
  if (!res) return;
  if (!res.ok) {
    setProjectSelectorMessage('failed to load projects', true);
    showError('runs-error', 'Failed to load projects: ' + res.status);
    return;
  }
  var data = await res.json();
  state.projects = Array.isArray(data) ? data : (data.projects || []);
  populateProjectSelector();
  switchTab(state.activeTab);
}

function projectOptionValue(project) {
  return project.slug || project.id || project.name;
}

function populateProjectSelector() {
  var sel = $('project-selector');
  sel.innerHTML = '';
  if (state.projects.length === 0) {
    setProjectSelectorMessage('no projects', true);
    return;
  }
  sel.disabled = false;
  state.projects.forEach(function(project) {
    var projectKey = projectOptionValue(project);
    var opt = document.createElement('option');
    opt.value = projectKey;
    opt.textContent = project.name || projectKey;
    if (projectKey === state.projectKey) opt.selected = true;
    sel.appendChild(opt);
  });
  // auto-pick if only one project or previously saved project is gone
  if (!state.projectKey || !state.projects.find(function(project) { return projectOptionValue(project) === state.projectKey; })) {
    state.projectKey = projectOptionValue(state.projects[0]);
    sel.value = state.projectKey;
    localStorage.setItem('ab_project', state.projectKey);
  }
}

function onProjectChange() {
  state.projectKey = $('project-selector').value;
  localStorage.setItem('ab_project', state.projectKey);
  switchTab(state.activeTab);
}

function selectedProject() {
  return state.projects.find(function(project) {
    return projectOptionValue(project) === state.projectKey;
  }) || null;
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
  if (name === 'setup') loadSetup();
  if (name === 'integrations') loadIntegrations();
  if (name === 'config') loadConfig();
  if (name === 'memory') loadMemory();
}

// ── Setup tab ────────────────────────────────────────────────────────────────
async function loadSetup() {
  hideError('setup-error');
  if (!state.token) return;
  if (state.templates.length === 0) {
    var res = await apiFetch('/v1/project-templates');
    if (!res) return;
    if (!res.ok) { showError('setup-error', 'Error ' + res.status); return; }
    var data = await res.json();
    state.templates = Array.isArray(data) ? data : [];
  }
  var sel = $('project-template-select');
  sel.innerHTML = '';
  state.templates.forEach(function(t) {
    var opt = document.createElement('option');
    opt.value = t.key;
    opt.textContent = t.name || t.key;
    sel.appendChild(opt);
  });
}

async function createProjectFromForm() {
  hideError('setup-error');
  var name = $('project-name-input').value.trim();
  if (!name) { showError('setup-error', 'name is required'); return; }

  var res = await apiFetch('/v1/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: name,
      templateKey: $('project-template-select').value || 'software-team'
    })
  });
  if (!res) return;
  if (!res.ok) { showError('setup-error', await errorText(res)); return; }
  var body = await res.json();
  state.projectKey = projectOptionValue(body.project);
  localStorage.setItem('ab_project', state.projectKey);
  await init();
  switchTab('integrations');
}

// ── Integrations tab ─────────────────────────────────────────────────────────
async function loadIntegrations() {
  hideError('integrations-error');
  var project = selectedProject();
  if (!project) {
    $('integrations-list').innerHTML = '<div class="empty-msg">Select a project.</div>';
    return;
  }
  var res = await apiFetch('/v1/projects/' + encodeURIComponent(project.id) + '/integrations');
  if (!res) return;
  if (!res.ok) { showError('integrations-error', 'Error ' + res.status); return; }
  var integrations = await res.json();
  integrations = Array.isArray(integrations) ? integrations : [];
  state.integrations[project.id] = integrations;
  renderIntegrations(integrations);
}

function renderIntegrations(integrations) {
  var container = $('integrations-list');
  container.innerHTML = '';
  if (integrations.length === 0) {
    container.innerHTML = '<div class="empty-msg">No integrations.</div>';
    return;
  }
  integrations.forEach(function(integration) {
    var summary = integrationSummary(integration);
    var row = document.createElement('div');
    row.className = 'integration-row';
    row.dataset.integrationId = integration.id;
    var supportsSync = integration.provider === 'jira' || integration.provider === 'confluence';
    var syncDisabled = supportsSync && (!integration.enabled || !integration.hasCredentials);
    row.innerHTML =
      '<div class="integration-head">' +
        '<span>' + esc(integration.provider) + '</span>' +
        '<span class="mono-dim">' + esc(integration.name) + '</span>' +
        '<span class="mono-dim">' + (integration.hasCredentials ? 'credentials stored' : 'no credentials') + '</span>' +
        (summary ? '<span class="mono-dim">' + esc(summary) + '</span>' : '') +
      '</div>' +
      '<div class="form-grid compact">' +
        '<label><span>name</span><input class="integration-edit-name" type="text" value="' + esc(integration.name) + '"></label>' +
        '<label><span>credentials json</span><textarea class="integration-edit-credentials" spellcheck="false" placeholder="leave empty to keep existing credentials"></textarea></label>' +
        '<label><span>enabled</span><select class="integration-edit-enabled"><option value="true">true</option><option value="false">false</option></select></label>' +
        '<label><span>config</span><textarea class="integration-edit-config" spellcheck="false">' + esc(JSON.stringify(integration.config || {}, null, 2)) + '</textarea></label>' +
      '</div>' +
      '<div class="integration-actions">' +
        '<button class="integration-save">Save</button>' +
        (supportsSync
          ? '<button class="integration-sync" title="Import and reconcile integration data"' + (syncDisabled ? ' disabled' : '') + '>Sync ' + esc(integration.provider) + '</button>'
          : '') +
        '<span class="integration-result mono-dim"></span>' +
      '</div>';
    row.querySelector('.integration-edit-enabled').value = integration.enabled ? 'true' : 'false';
    container.appendChild(row);
  });
}

function integrationSummary(integration) {
  var config = integration.config || {};
  if (integration.provider === 'jira') {
    return config.projectKey ? 'Jira ' + config.projectKey : '';
  }
  if (integration.provider === 'github_prs') {
    if (Array.isArray(config.repositories)) {
      return config.repositories.length + ' repos';
    }
    return config.repository || '';
  }
  if (integration.provider === 'confluence') {
    var spaces = Array.isArray(config.spaces) ? config.spaces : [];
    return spaces.map(function(space) {
      return typeof space === 'string' ? space : (space && space.key) || '';
    }).filter(Boolean).join(', ');
  }
  return '';
}

function updateIntegrationProviderFields() {
  var provider = $('integration-provider').value;
  $('jira-integration-fields').style.display = provider === 'jira' ? '' : 'none';
  $('github-integration-fields').style.display = provider === 'github_prs' ? '' : 'none';
  $('confluence-integration-fields').style.display = provider === 'confluence' ? '' : 'none';
  if (!$('integration-name').value.trim()) {
    $('integration-name').placeholder =
      provider === 'github_prs' ? 'github' :
      provider === 'confluence' ? 'confluence' :
      'jira';
  }
}

function csvValues(value) {
  return value.split(',').map(function(item) { return item.trim(); }).filter(Boolean);
}

async function addIntegrationFromForm() {
  hideError('integrations-error');
  var project = selectedProject();
  if (!project) { showError('integrations-error', 'Select a project.'); return; }
  var provider = $('integration-provider').value;
  var built = provider === 'github_prs'
    ? buildGithubIntegrationPayload()
    : provider === 'confluence'
      ? buildConfluenceIntegrationPayload()
      : buildJiraIntegrationPayload();
  if (!built) return;
  var payload = {
    provider: provider,
    name: $('integration-name').value.trim() || undefined,
    config: built.config,
    discover: true
  };
  if (built.credentials) payload.credentials = built.credentials;
  var res = await apiFetch('/v1/projects/' + encodeURIComponent(project.id) + '/integrations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  if (!res) return;
  if (!res.ok) { showError('integrations-error', await errorText(res)); return; }
  var integration = await res.json();
  await loadIntegrations();
  if (provider === 'jira' && integration && integration.hasCredentials) {
    var row = document.querySelector('.integration-row[data-integration-id="' + integration.id + '"]');
    if (row) await syncIntegration(row);
  }
}

function buildJiraIntegrationPayload() {
  var projectKey = $('integration-jira-project').value.trim();
  if (!projectKey) { showError('integrations-error', 'jira project key is required'); return null; }
  var credentials = compactObject({
    baseUrl: $('integration-jira-base-url').value.trim(),
    email: $('integration-jira-email').value.trim(),
    apiToken: $('integration-jira-api-token').value.trim(),
    webhookSecret: $('integration-jira-webhook-secret').value.trim()
  });
  return {
    config: { projectKey: projectKey, statusMap: {} },
    credentials: Object.keys(credentials).length ? credentials : undefined
  };
}

function buildGithubIntegrationPayload() {
  var repo = $('integration-github-repo').value.trim();
  if (!repo) { showError('integrations-error', 'github repo full name is required'); return null; }
  var credentials = compactObject({
    token: $('integration-github-token').value.trim(),
    webhookSecret: $('integration-github-webhook-secret').value.trim()
  });
  return {
    config: {
      repositories: [compactObject({
        repository: repo,
        title: $('integration-github-title').value.trim(),
        url: $('integration-github-url').value.trim(),
        description: $('integration-github-description').value.trim(),
        stateMap: {}
      })]
    },
    credentials: Object.keys(credentials).length ? credentials : undefined
  };
}

function buildConfluenceIntegrationPayload() {
  var spaces = csvValues($('integration-confluence-spaces').value.trim());
  if (spaces.length === 0) { showError('integrations-error', 'space keys are required'); return null; }
  var credentials = compactObject({
    baseUrl: $('integration-confluence-base-url').value.trim(),
    email: $('integration-confluence-email').value.trim(),
    apiToken: $('integration-confluence-api-token').value.trim()
  });
  var firstSpace = spaces[0];
  return {
    config: {
      spaces: spaces,
      labels: csvValues($('integration-confluence-labels').value.trim()),
      decisionSync: {
        enabled: $('integration-confluence-decision-sync').value === 'true',
        labels: csvValues($('integration-confluence-decision-labels').value.trim())
      },
      publish: compactObject({
        spaceKey: firstSpace,
        parents: compactObject({
          operatingModel: $('integration-confluence-parent-operating').value.trim(),
          businessDocs: $('integration-confluence-parent-business').value.trim(),
          runbooks: $('integration-confluence-parent-runbooks').value.trim(),
          engineering: $('integration-confluence-parent-engineering').value.trim(),
          decisions: $('integration-confluence-parent-decisions').value.trim()
        }),
        labels: ['agentboard'],
        artifacts: {
          'refined-spec.md': {
            titleTemplate: '{taskKey} refined spec',
            publishKeyTemplate: 'task:{taskKey}:refined-spec'
          },
          'tech-spec.md': {
            titleTemplate: '{taskKey} tech spec',
            publishKeyTemplate: 'task:{taskKey}:tech-spec'
          }
        }
      })
    },
    credentials: Object.keys(credentials).length ? credentials : undefined
  };
}

async function saveIntegration(row) {
  hideError('integrations-error');
  var project = selectedProject();
  if (!project) return;
  var configText = row.querySelector('.integration-edit-config').value;
  var config;
  try {
    config = JSON.parse(configText);
  } catch (e) {
    showError('integrations-error', 'invalid integration config JSON');
    return;
  }
  var credentialsText = row.querySelector('.integration-edit-credentials').value.trim();
  var credentials;
  if (credentialsText) {
    try {
      credentials = JSON.parse(credentialsText);
      if (credentials !== null && (typeof credentials !== 'object' || Array.isArray(credentials))) {
        showError('integrations-error', 'credentials must be a JSON object or null');
        return;
      }
    } catch (e) {
      showError('integrations-error', 'invalid credentials JSON');
      return;
    }
  }
  var body = {
    name: row.querySelector('.integration-edit-name').value.trim(),
    enabled: row.querySelector('.integration-edit-enabled').value === 'true',
    config: config
  };
  if (credentialsText) body.credentials = credentials;
  var res = await apiFetch(
    '/v1/projects/' + encodeURIComponent(project.id) + '/integrations/' + encodeURIComponent(row.dataset.integrationId),
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }
  );
  if (!res) return;
  if (!res.ok) { showError('integrations-error', await errorText(res)); return; }
  await loadIntegrations();
}

async function syncIntegration(row) {
  hideError('integrations-error');
  var project = selectedProject();
  if (!project) return;
  var button = row.querySelector('.integration-sync');
  var resultEl = row.querySelector('.integration-result');
  if (button) {
    button.disabled = true;
    button.textContent = 'Syncing...';
  }
  if (resultEl) resultEl.textContent = '';

  var res = await apiFetch(
    '/v1/projects/' + encodeURIComponent(project.id) +
      '/integrations/' + encodeURIComponent(row.dataset.integrationId) +
      '/sync',
    { method: 'POST' }
  );

  if (button) {
    button.disabled = false;
    button.textContent = 'Sync ' + (row.querySelector('.integration-head span')?.textContent || 'integration');
  }
  if (!res) return;
  if (!res.ok) {
    showError('integrations-error', await errorText(res));
    return;
  }

  var body = await res.json();
  if (resultEl) {
    if (body.provider === 'confluence') {
      resultEl.textContent = 'scanned ' + body.scanned +
        ' · upserted ' + body.upserted +
        (body.deleted ? ' · deleted ' + body.deleted : '') +
        (body.skipped ? ' · skipped ' + body.skipped : '');
    } else {
      resultEl.textContent = 'scanned ' + body.scanned +
        ' · created ' + body.created +
        ' · moved ' + body.moved +
        (body.restored ? ' · restored ' + body.restored : '') +
        (body.deleted ? ' · deleted ' + body.deleted : '') +
        ' · unchanged ' + body.unchanged +
        (body.skipped ? ' · skipped ' + body.skipped : '');
    }
  }
  if (state.activeTab === 'tasks') loadTasks();
}

// ── Runs tab ──────────────────────────────────────────────────────────────────
function stopRunsTimer() {
  if (state.runsTimer) { clearTimeout(state.runsTimer); state.runsTimer = null; }
}

async function loadRuns() {
  stopRunsTimer();
  // GET /v1/runs supports status, workflow, task, and project filters.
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
      '<td>' + esc((r.task && r.task.key) || r.taskId || '') + '</td>' +
      '<td class="truncate">' + esc(r.workflow) + '</td>' +
      '<td>' + chip(r.status) + '</td>' +
      '<td class="mono-dim truncate">' + esc(r.worker || '') + '</td>' +
      '<td class="mono-dim">' + fmtTime(r.startedAt) + '</td>' +
      '<td class="mono-dim">' + fmtTime(r.finishedAt) + '</td>' +
      '<td class="mono-dim truncate">' + (r.error ? '<span class="err-text">' + esc(r.error.slice(0, 60)) + '</span>' : '') + '</td>';
    tbody.appendChild(row);

    var detail = document.createElement('tr');
    detail.className = 'run-detail' + (openIds[r.id] ? ' open' : '');
    detail.dataset.run = r.id;
    detail.innerHTML = '<td colspan="8"><pre>' + esc(JSON.stringify({ output: r.output, error: r.error, workflowConfig: r.workflowConfig }, null, 2)) + '</pre></td>';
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
  var project = selectedProject();
  if (!project) {
    $('workflow-columns').innerHTML = '<div class="empty-msg">Select a project.</div>';
    return;
  }
  // Fetch project config (for state order), project tasks, and integrations in parallel.
  var results = await Promise.all([
    apiFetch('/v1/projects/' + encodeURIComponent(project.id)),
    apiFetch('/v1/projects/' + encodeURIComponent(project.id) + '/tasks'),
    apiFetch('/v1/projects/' + encodeURIComponent(project.id) + '/integrations'),
  ]);
  var projectRes = results[0];
  var tasksRes = results[1];
  var integrationsRes = results[2];
  if (!projectRes || !tasksRes) return;
  if (!projectRes.ok || !tasksRes.ok) {
    $('workflow-columns').innerHTML = '<div class="error-msg">Error loading tasks.</div>';
    return;
  }
  var projectDetail = await projectRes.json();
  var tasksData = await tasksRes.json();
  var tasks = Array.isArray(tasksData) ? tasksData : (tasksData.tasks || []);
  var integrations = state.integrations[project.id] || [];
  if (integrationsRes && integrationsRes.ok) {
    var integrationsData = await integrationsRes.json();
    integrations = Array.isArray(integrationsData) ? integrationsData : [];
    state.integrations[project.id] = integrations;
  }
  renderProjectTasks(projectDetail, tasks, integrations);
}

function renderProjectTasks(project, tasks, integrations) {
  clearLeaseTimers();
  var container = $('workflow-columns');
  container.innerHTML = '';
  var config = project.config || {};
  var states = config.states || {};
  var stateNames = orderedStateNames(config, integrations || []);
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
    col.className = 'workflow-col';
    var stateTasks = byState[sname] || [];
    col.innerHTML =
      '<div class="workflow-col-header">' +
        '<span>' + esc(sname) + '</span>' +
        '<span class="workflow-col-count">' + stateTasks.length + '</span>' +
      '</div>' +
      '<div class="workflow-col-tasks"></div>';
    container.appendChild(col);
    var colBody = col.querySelector('.workflow-col-tasks');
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

function orderedStateNames(config, integrations) {
  var states = config.states || {};
  var configured = Object.keys(states);
  var seen = {};
  var ordered = [];
  var workflowOrder = workflowStateOrder(config);
  var jira = integrations.find(function(integration) {
    return integration.provider === 'jira' && integration.enabled && integration.config;
  });
  if (jira) {
    var cfg = jira.config || {};
    var statusMap = cfg.statusMap || {};
    var statusOrder = Array.isArray(cfg.statusOrder) && cfg.statusOrder.length
      ? cfg.statusOrder
      : (Array.isArray(cfg.availableStatuses) ? cfg.availableStatuses : []);
    statusOrder.forEach(function(statusName) {
      var stateName = statusMap[statusName];
      if (stateName && states[stateName] && !seen[stateName]) {
        seen[stateName] = true;
        ordered.push(stateName);
      }
    });
  }
  workflowOrder.forEach(function(stateName) {
    if (!seen[stateName]) {
      seen[stateName] = true;
      var insertAt = ordered.length;
      for (var i = workflowOrder.indexOf(stateName) - 1; i >= 0; i -= 1) {
        var previous = workflowOrder[i];
        var previousIndex = ordered.indexOf(previous);
        if (previousIndex !== -1) {
          insertAt = previousIndex + 1;
          break;
        }
      }
      ordered.splice(insertAt, 0, stateName);
    }
  });
  configured.forEach(function(stateName) {
    if (!seen[stateName]) {
      seen[stateName] = true;
      ordered.push(stateName);
    }
  });
  return ordered;
}

function workflowStateOrder(config) {
  var states = config.states || {};
  var order = [];
  var seen = {};
  function visit(stateName) {
    if (!stateName || seen[stateName] || !states[stateName]) return;
    seen[stateName] = true;
    order.push(stateName);
    var state = states[stateName] || {};
    if (state.exit && state.exit.to) visit(state.exit.to);
    (state.transitions || []).forEach(visit);
  }
  visit(config.initialState);
  Object.keys(states).forEach(visit);
  return order;
}

function makeTaskCard(t) {
  var card = document.createElement('div');
  card.className = 'task-card';

  var html =
    '<div class="task-card-key">' + esc(t.key) + '</div>' +
    '<div class="task-card-title">' + esc(t.title) + '</div>';

  if (t.claimedBy) {
    html += '<div class="task-card-claim">claimed: ' + esc(t.claimedBy) + '</div>';
    if (t.leaseExpiresAt) {
      // append card first, then add lease countdown element
      card.innerHTML = html;
      var leaseEl = document.createElement('div');
      leaseEl.className = 'task-card-lease';
      card.appendChild(leaseEl);
      function updateLease() {
        var diff = Math.floor((new Date(t.leaseExpiresAt) - Date.now()) / 1000);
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

// ── Memory tab ────────────────────────────────────────────────────────────────
async function loadMemory() {
  hideError('memory-error');
  var project = selectedProject();
  if (!project) {
    setMemoryEmpty('Select a project.');
    return;
  }
  var base = '/v1/projects/' + encodeURIComponent(project.id);
  var docsQuery = $('memory-doc-search').value.trim();
  var results = await Promise.all([
    apiFetch(base + '/documentation?limit=20' + (docsQuery ? '&query=' + encodeURIComponent(docsQuery) : '')),
    apiFetch(base + '/design-decisions?limit=50'),
    apiFetch(base + '/run-evidence?limit=20'),
    apiFetch(base + '/memory/sync-issues'),
  ]);
  if (results.some(function(res) { return !res; })) return;
  if (results.some(function(res) { return !res.ok; })) {
    showError('memory-error', 'Error loading memory data.');
    return;
  }
  renderMemoryDocs(await results[0].json());
  renderMemoryDecisions(await results[1].json());
  renderMemoryEvidence(await results[2].json());
  renderMemoryIssues(await results[3].json());
}

function setMemoryEmpty(message) {
  $('memory-docs-tbody').innerHTML = '<tr><td colspan="4" class="empty-msg">' + esc(message) + '</td></tr>';
  $('memory-decisions-tbody').innerHTML = '<tr><td colspan="5" class="empty-msg">' + esc(message) + '</td></tr>';
  $('memory-evidence-tbody').innerHTML = '<tr><td colspan="4" class="empty-msg">' + esc(message) + '</td></tr>';
  $('memory-issues-tbody').innerHTML = '<tr><td colspan="5" class="empty-msg">' + esc(message) + '</td></tr>';
  $('memory-doc-detail').textContent = message;
  $('memory-decision-detail').textContent = message;
  $('memory-evidence-detail').textContent = message;
}

function renderMemoryDocs(docs) {
  var rows = Array.isArray(docs) ? docs : [];
  var tbody = $('memory-docs-tbody');
  if (rows.length === 0) {
    tbody.innerHTML = '<tr><td colspan="4" class="empty-msg">No synced docs.</td></tr>';
    return;
  }
  tbody.innerHTML = rows.map(function(doc) {
    return '<tr class="memory-doc-row" data-doc="' + esc(doc.id) + '">' +
      '<td class="truncate">' + esc(doc.title) + '</td>' +
      '<td class="mono-dim">' + esc(doc.spaceKey || '') + '</td>' +
      '<td class="mono-dim">' + esc((doc.score || 0).toFixed ? doc.score.toFixed(2) : doc.score || 0) + '</td>' +
      '<td class="truncate">' + memoryLink(doc.url, 'open') + '</td>' +
    '</tr>';
  }).join('');
}

function renderMemoryDecisions(decisions) {
  var rows = Array.isArray(decisions) ? decisions : [];
  var tbody = $('memory-decisions-tbody');
  if (rows.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" class="empty-msg">No synced decisions.</td></tr>';
    return;
  }
  tbody.innerHTML = rows.map(function(decision) {
    return '<tr class="memory-decision-row" data-key="' + esc(decision.key) + '">' +
      '<td class="mono-dim">' + esc(decision.key) + '</td>' +
      '<td>' + chip(decision.status) + '</td>' +
      '<td class="mono-dim">' + esc(decision.decisionType || '') + '</td>' +
      '<td class="truncate">' + esc((decision.areaKeys || []).join(', ')) + '</td>' +
      '<td class="truncate">' + memoryLink(decision.sourceUrl || (decision.sourceLinks || [])[0], 'source') + '</td>' +
    '</tr>';
  }).join('');
}

function renderMemoryEvidence(snapshots) {
  var rows = Array.isArray(snapshots) ? snapshots : [];
  var tbody = $('memory-evidence-tbody');
  if (rows.length === 0) {
    tbody.innerHTML = '<tr><td colspan="4" class="empty-msg">No run evidence snapshots.</td></tr>';
    $('memory-evidence-detail').textContent = 'No run evidence snapshots.';
    return;
  }
  tbody.innerHTML = rows.map(function(snapshot) {
    return '<tr class="memory-evidence-row" data-run="' + esc(snapshot.runId) + '">' +
      '<td class="mono-dim">' + esc(shortId(snapshot.runId)) + '</td>' +
      '<td class="truncate">' + esc((snapshot.sourceKeys || []).join(', ')) + '</td>' +
      '<td class="mono-dim">' + esc(snapshot.evidenceCount || 0) + '</td>' +
      '<td class="mono-dim">' + esc(fmtTime(snapshot.createdAt)) + '</td>' +
    '</tr>';
  }).join('');
}

function renderMemoryIssues(issues) {
  var rows = Array.isArray(issues) ? issues : [];
  var tbody = $('memory-issues-tbody');
  if (rows.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" class="empty-msg">No current sync issues.</td></tr>';
    return;
  }
  tbody.innerHTML = rows.map(function(issue) {
    return '<tr>' +
      '<td class="mono-dim">' + esc(issue.sourceType) + '</td>' +
      '<td>' + chip(issue.severity) + '</td>' +
      '<td class="mono-dim">' + esc(shortId(issue.externalId)) + '</td>' +
      '<td class="truncate">' + esc(issue.message) + '</td>' +
      '<td class="mono-dim">' + esc(fmtTime(issue.lastSeenAt)) + '</td>' +
    '</tr>';
  }).join('');
}

function memoryLink(url, label) {
  if (!url) return '';
  return '<a href="' + esc(url) + '" target="_blank" rel="noreferrer">' + esc(label) + '</a>';
}

async function loadMemoryDocDetail(docId) {
  var project = selectedProject();
  if (!project) return;
  var res = await apiFetch(
    '/v1/projects/' + encodeURIComponent(project.id) + '/documentation/' + encodeURIComponent(docId)
  );
  if (!res) return;
  if (!res.ok) {
    $('memory-doc-detail').textContent = 'Error ' + res.status;
    return;
  }
  var doc = await res.json();
  $('memory-doc-detail').textContent = JSON.stringify({
    title: doc.title,
    url: doc.url,
    labels: doc.labels,
    spaceKey: doc.spaceKey,
    versionNumber: doc.versionNumber,
    sourceUpdatedAt: doc.sourceUpdatedAt,
    metadata: doc.metadata,
    bodyMarkdown: doc.bodyMarkdown,
  }, null, 2);
}

async function loadMemoryDecisionDetail(key) {
  var project = selectedProject();
  if (!project) return;
  var res = await apiFetch(
    '/v1/projects/' + encodeURIComponent(project.id) + '/design-decisions/' + encodeURIComponent(key)
  );
  if (!res) return;
  if (!res.ok) {
    $('memory-decision-detail').textContent = 'Error ' + res.status;
    return;
  }
  var decision = await res.json();
  $('memory-decision-detail').textContent = JSON.stringify({
    key: decision.key,
    title: decision.title,
    status: decision.status,
    decisionType: decision.decisionType,
    areaKeys: decision.areaKeys,
    sourceUrl: decision.sourceUrl,
    sourceVersionNumber: decision.sourceVersionNumber,
    sourceUpdatedAt: decision.sourceUpdatedAt,
    lastSyncedAt: decision.lastSyncedAt,
    context: decision.context,
    decision: decision.decision,
    consequences: decision.consequences,
    constraints: decision.constraints,
  }, null, 2);
}

async function loadMemoryEvidenceDetail(runId) {
  var project = selectedProject();
  if (!project) return;
  var res = await apiFetch(
    '/v1/projects/' + encodeURIComponent(project.id) + '/run-evidence/' + encodeURIComponent(runId)
  );
  if (!res) return;
  if (!res.ok) {
    $('memory-evidence-detail').textContent = 'Error ' + res.status;
    return;
  }
  var snapshot = await res.json();
  var grouped = {};
  (snapshot.evidence || []).forEach(function(item) {
    var key = item.sourceKey || 'unknown';
    if (!grouped[key]) grouped[key] = [];
    grouped[key].push({
      kind: item.kind,
      title: item.title,
      url: item.url,
      score: item.score,
      metadata: item.metadata,
      content: item.content,
    });
  });
  $('memory-evidence-detail').textContent = JSON.stringify({
    runId: snapshot.runId,
    createdAt: snapshot.createdAt,
    sourceKeys: snapshot.sourceKeys,
    grouped: grouped,
  }, null, 2);
}

document.addEventListener('click', function(e) {
  var docRow = e.target.closest('.memory-doc-row');
  if (docRow) {
    loadMemoryDocDetail(docRow.dataset.doc);
    return;
  }
  var decisionRow = e.target.closest('.memory-decision-row');
  if (decisionRow) {
    loadMemoryDecisionDetail(decisionRow.dataset.key);
    return;
  }
  var row = e.target.closest('.memory-evidence-row');
  if (!row) return;
  loadMemoryEvidenceDetail(row.dataset.run);
});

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
  // API params: since, task, type — no project filter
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
  // server accepts ?token= for this endpoint only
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
    '<span class="event-time">' + fmtTimeShort(ev.occurredAt) + '</span>' +
    '<span class="event-type">' + esc(ev.type) + '</span>' +
    '<span class="event-actor">' + esc(ev.actor || '') + '</span>' +
    '<span class="event-payload">' + esc(JSON.stringify(ev.payload || {})) + '</span>';
  log.appendChild(line);
  // auto-scroll to latest
  log.scrollTop = log.scrollHeight;
}

// ── Config tab ────────────────────────────────────────────────────────────────
async function loadConfig() {
  var project = selectedProject();
  if (!project) {
    $('config-yaml').textContent = 'Select a project.';
    $('state-list').innerHTML = '';
    return;
  }
  var res = await apiFetch('/v1/projects/' + encodeURIComponent(project.id));
  if (!res) return;
  if (!res.ok) { $('config-yaml').textContent = 'Error ' + res.status; return; }
  var projectDetail = await res.json();
  $('config-yaml').textContent = projectDetail.configYaml || '(no import source stored)';
  renderStateList(projectDetail.config || {});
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
    var oe = s.onEnter || {};
    if (oe.runWorkflow) parts.push('workflow: <span>' + esc(oe.runWorkflow) + '</span>');
    if (oe.mode)        parts.push('mode: <span>' + esc(oe.mode) + '</span>' + (oe.workers ? ' [' + oe.workers.map(esc).join(', ') + ']' : ''));
    var exit = s.exit || {};
    if (exit.to)        parts.push('→ <span>' + esc(exit.to) + '</span>');
    if (exit.requires)  parts.push('requires: <span>' + esc(typeof exit.requires === 'string' ? exit.requires : JSON.stringify(exit.requires)) + '</span>');
    var trans = s.transitions || [];
    if (trans.length)   parts.push('transitions: <span>' + trans.map(esc).join(', ') + '</span>');

    var badge = '';
    if (sname === config.initialState) badge = ' <span class="badge-initial">INITIAL</span>';
    if (sname === config.doneState)    badge = ' <span class="badge-done">DONE</span>';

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

function hideError(id) {
  var el = $(id);
  if (el) { el.textContent = ''; el.style.display = 'none'; }
}

function parseJsonField(id, errorId) {
  try {
    return JSON.parse($(id).value || '{}');
  } catch (e) {
    showError(errorId, 'invalid JSON in ' + id);
    return null;
  }
}

function parseOptionalCredentialsField(id, errorId) {
  var text = $(id).value.trim();
  if (!text) return undefined;
  try {
    var parsed = JSON.parse(text);
    if (parsed !== null && (typeof parsed !== 'object' || Array.isArray(parsed))) {
      showError(errorId, 'credentials must be a JSON object or null');
      return false;
    }
    return parsed;
  } catch (e) {
    showError(errorId, 'invalid credentials JSON in ' + id);
    return false;
  }
}

function compactObject(input) {
  var out = {};
  Object.keys(input).forEach(function(key) {
    if (input[key]) out[key] = input[key];
  });
  return out;
}

async function errorText(res) {
  try {
    var body = await res.json();
    return (body.error && (body.error.message || body.error.code)) || ('Error ' + res.status);
  } catch (e) {
    return 'Error ' + res.status;
  }
}

// ── Bootstrap ─────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', function() {
  $('token-input').value = state.token;
  setProjectSelectorMessage(state.token ? 'loading projects...' : 'enter token to load projects', true);

  $('token-save').addEventListener('click', saveToken);
  $('token-input').addEventListener('keydown', function(e) { if (e.key === 'Enter') saveToken(); });
  $('project-selector').addEventListener('change', onProjectChange);
  $('project-create').addEventListener('click', createProjectFromForm);
  $('integration-add').addEventListener('click', addIntegrationFromForm);
  $('integration-provider').addEventListener('change', updateIntegrationProviderFields);
  $('memory-doc-search-button').addEventListener('click', loadMemory);
  $('memory-doc-search').addEventListener('keydown', function(e) {
    if (e.key === 'Enter') loadMemory();
  });
  $('integrations-list').addEventListener('click', function(e) {
    var row = e.target.closest('.integration-row');
    if (!row) return;
    if (e.target.classList.contains('integration-save')) saveIntegration(row);
    if (e.target.classList.contains('integration-sync')) syncIntegration(row);
  });

  document.querySelectorAll('.tab').forEach(function(t) {
    t.addEventListener('click', function() { switchTab(t.dataset.tab); });
  });

  if (state.token) init();
  else $('token-input').focus();
  updateIntegrationProviderFields();
});
