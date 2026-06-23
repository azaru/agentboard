/* AgentBoard control-plane UI — plain JS, no modules, no framework */

// ── State ────────────────────────────────────────────────────────────────────
var state = {
  token: localStorage.getItem('ab_token') || '',
  projectKey: localStorage.getItem('ab_project') || '',
  projects: [],
  templates: [],
  adapterProviders: [],
  integrations: {},
  activeTab: 'runs',
  runsTimer: null,
  eventsSource: null,
  lastEventId: 0,
  // tasks lease countdown intervals
  leaseTimers: [],
  onboarding: {
    step: 0,
    project: null,
    selectedProviders: {},
    discoveries: {},
    createdIntegrations: [],
  },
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
  if (state.projects.length === 0) {
    switchTab('setup');
    return;
  }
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

// ── Setup / onboarding tab ───────────────────────────────────────────────────
var ONBOARDING_STEPS = ['Project', 'Integrations', 'Connect', 'Review', 'Activate'];
var KNOWN_PROJECT_PROVIDERS = { jira: true, github_prs: true, confluence: true };

async function loadSetup() {
  hideError('setup-error');
  if (!state.token) return;
  await Promise.all([ensureProjectTemplates(), ensureAdapterProviders('setup-error')]);
  renderProjectTemplateOptions('project-template-select');
  renderOnboardingProviders();
  renderOnboardingConnectCards();
  renderOnboarding();
}

async function ensureProjectTemplates() {
  if (state.templates.length > 0) return;
  var res = await apiFetch('/v1/project-templates');
  if (!res) return;
  if (!res.ok) { showError('setup-error', 'Error ' + res.status); return; }
  var data = await res.json();
  state.templates = Array.isArray(data) ? data : [];
}

async function ensureAdapterProviders(errorId) {
  if (state.adapterProviders.length > 0) return;
  var res = await apiFetch('/v1/adapter-providers');
  if (!res) return;
  if (!res.ok) { showError(errorId || 'setup-error', 'Error ' + res.status); return; }
  var data = await res.json();
  state.adapterProviders = Array.isArray(data) ? data : [];
}

function renderProjectTemplateOptions(selectId) {
  var sel = $(selectId);
  if (!sel) return;
  sel.innerHTML = '';
  state.templates.forEach(function(t) {
    var opt = document.createElement('option');
    opt.value = t.key;
    opt.textContent = t.name || t.key;
    sel.appendChild(opt);
  });
  if (!sel.value && state.templates.some(function(t) { return t.key === 'software-team'; })) {
    sel.value = 'software-team';
  }
}

function projectIntegrationProviders() {
  var providers = state.adapterProviders
    .filter(function(provider) {
      return provider.supportsProjectIntegration && KNOWN_PROJECT_PROVIDERS[provider.provider];
    })
    .sort(function(a, b) {
      return providerSort(a.provider) - providerSort(b.provider);
    });
  if (providers.length > 0) return providers;
  return [
    { provider: 'jira', displayName: 'Jira', capabilities: ['discover', 'sync'] },
    { provider: 'github_prs', displayName: 'GitHub PRs', capabilities: ['discover'] },
    { provider: 'confluence', displayName: 'Confluence', capabilities: ['discover', 'sync'] },
  ];
}

function providerSort(provider) {
  return provider === 'jira' ? 1 : provider === 'github_prs' ? 2 : provider === 'confluence' ? 3 : 99;
}

function providerLabel(provider) {
  var found = state.adapterProviders.find(function(item) { return item.provider === provider; });
  return (found && found.displayName) ||
    (provider === 'github_prs' ? 'GitHub PRs' : provider === 'jira' ? 'Jira' : provider === 'confluence' ? 'Confluence' : provider);
}

function renderOnboarding() {
  document.querySelectorAll('.wizard-step-panel').forEach(function(panel) {
    panel.classList.toggle('active', Number(panel.dataset.step) === state.onboarding.step);
  });
  var steps = $('onboarding-steps');
  if (steps) {
    steps.innerHTML = ONBOARDING_STEPS.map(function(label, index) {
      return '<span class="wizard-step-dot' +
        (index === state.onboarding.step ? ' active' : '') +
        (index < state.onboarding.step ? ' done' : '') +
        '">' + esc(label) + '</span>';
    }).join('');
  }
  if (state.onboarding.step === 3) renderOnboardingReview();
  if (state.onboarding.step === 4) renderOnboardingActivation();
  updateOnboardingActions();
}

function updateOnboardingActions() {
  var back = $('onboarding-back');
  var next = $('onboarding-next');
  if (!back || !next) return;
  back.disabled = state.onboarding.step === 0 || state.onboarding.step === 4;
  next.disabled = false;
  next.textContent =
    state.onboarding.step === 2 ? 'Discover' :
    state.onboarding.step === 3 ? 'Activate' :
    state.onboarding.step === 4 ? 'Done' :
    'Next';
}

function renderOnboardingProviders() {
  var container = $('onboarding-provider-choices');
  if (!container) return;
  var providers = projectIntegrationProviders();
  container.innerHTML = providers.map(function(provider) {
    var checked = state.onboarding.selectedProviders[provider.provider] === true;
    return '<label class="provider-choice">' +
      '<input type="checkbox" value="' + esc(provider.provider) + '"' + (checked ? ' checked' : '') + '>' +
      '<span>' + esc(provider.displayName || provider.provider) + '</span>' +
      '<span class="mono-dim">' + esc((provider.capabilities || []).join(', ')) + '</span>' +
    '</label>';
  }).join('');
}

function selectedOnboardingProviders() {
  return Object.keys(state.onboarding.selectedProviders)
    .filter(function(provider) { return state.onboarding.selectedProviders[provider]; })
    .sort(function(a, b) { return providerSort(a) - providerSort(b); });
}

function renderOnboardingConnectCards() {
  var container = $('onboarding-connect-cards');
  if (!container) return;
  var providers = selectedOnboardingProviders();
  if (providers.length === 0) {
    container.innerHTML = '<div class="empty-msg">No integrations selected.</div>';
    return;
  }
  container.innerHTML = providers.map(function(provider) {
    return '<section class="wizard-provider-card" data-provider="' + esc(provider) + '">' +
      '<div class="section-title">' + esc(providerLabel(provider)) + '</div>' +
      onboardingProviderFields(provider) +
    '</section>';
  }).join('');
}

function onboardingProviderFields(provider) {
  if (provider === 'jira') {
    return '<div class="form-grid compact">' +
      fieldHtml('onboarding-jira-project', 'jira project key', 'text', 'AB') +
      fieldHtml('onboarding-jira-base-url', 'jira base url', 'url', 'https://yourorg.atlassian.net') +
      fieldHtml('onboarding-jira-email', 'jira email', 'email', 'agent@company.com') +
      fieldHtml('onboarding-jira-api-token', 'jira api token', 'password', '') +
      fieldHtml('onboarding-jira-webhook-secret', 'jira webhook secret', 'password', '') +
    '</div>';
  }
  if (provider === 'github_prs') {
    return '<div class="form-grid compact">' +
      fieldHtml('onboarding-github-token', 'github token', 'password', '') +
      fieldHtml('onboarding-github-webhook-secret', 'github webhook secret', 'password', '') +
      fieldHtml('onboarding-github-repo', 'repo full name', 'text', 'owner/repo') +
      fieldHtml('onboarding-github-title', 'repo title', 'text', 'Backend API') +
      fieldHtml('onboarding-github-url', 'repo url', 'url', 'https://github.com/owner/repo') +
      '<label><span>repo description</span><textarea id="onboarding-github-description" spellcheck="false"></textarea></label>' +
    '</div>';
  }
  if (provider === 'confluence') {
    return '<div class="form-grid compact">' +
      fieldHtml('onboarding-confluence-base-url', 'confluence base url', 'url', 'https://yourorg.atlassian.net') +
      fieldHtml('onboarding-confluence-email', 'confluence email', 'email', 'agent@company.com') +
      fieldHtml('onboarding-confluence-api-token', 'confluence api token', 'password', '') +
      fieldHtml('onboarding-confluence-spaces', 'space keys', 'text', 'ENG,PRODUCT') +
      fieldHtml('onboarding-confluence-labels', 'labels', 'text', 'agentboard') +
      '<label><span>adr sync</span><select id="onboarding-confluence-decision-sync"><option value="true">true</option><option value="false">false</option></select></label>' +
      fieldHtml('onboarding-confluence-decision-labels', 'adr labels', 'text', 'agentboard-adr') +
      fieldHtml('onboarding-confluence-parent-operating', 'parent operating model', 'text', '00 page id') +
      fieldHtml('onboarding-confluence-parent-business', 'parent business docs', 'text', '10 page id') +
      fieldHtml('onboarding-confluence-parent-runbooks', 'parent runbooks', 'text', '20 page id') +
      fieldHtml('onboarding-confluence-parent-engineering', 'parent engineering', 'text', '80 page id') +
      fieldHtml('onboarding-confluence-parent-decisions', 'parent decisions', 'text', '90 page id') +
    '</div>';
  }
  return '<div class="empty-msg">Provider form unavailable.</div>';
}

function fieldHtml(id, label, type, placeholder) {
  return '<label><span>' + esc(label) + '</span><input id="' + esc(id) + '" type="' + esc(type) + '"' +
    (type === 'password' ? ' autocomplete="off"' : '') +
    (placeholder ? ' placeholder="' + esc(placeholder) + '"' : '') +
    '></label>';
}

async function onboardingNext() {
  hideError('setup-error');
  if (state.onboarding.step === 0) {
    var name = $('project-name-input').value.trim();
    if (!name) { showError('setup-error', 'name is required'); return; }
    state.onboarding.step = 1;
  } else if (state.onboarding.step === 1) {
    renderOnboardingConnectCards();
    state.onboarding.step = 2;
  } else if (state.onboarding.step === 2) {
    var discovered = await discoverOnboardingIntegrations();
    if (!discovered) return;
    state.onboarding.step = 3;
  } else if (state.onboarding.step === 3) {
    await activateOnboarding();
    return;
  } else if (state.onboarding.step === 4) {
    switchTab(selectedOnboardingProviders().indexOf('confluence') !== -1 ? 'memory' : 'tasks');
    return;
  }
  renderOnboarding();
}

function onboardingBack() {
  hideError('setup-error');
  if (state.onboarding.step <= 0 || state.onboarding.step === 4) return;
  state.onboarding.step -= 1;
  renderOnboarding();
}

async function ensureOnboardingProject() {
  if (state.onboarding.project) return state.onboarding.project;
  var res = await apiFetch('/v1/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: $('project-name-input').value.trim(),
      templateKey: $('project-template-select').value || 'software-team'
    })
  });
  if (!res) return null;
  if (!res.ok) {
    showError('setup-error', await errorText(res));
    return null;
  }
  var body = await res.json();
  state.onboarding.project = body.project;
  state.projectKey = projectOptionValue(body.project);
  localStorage.setItem('ab_project', state.projectKey);
  return body.project;
}

async function discoverOnboardingIntegrations() {
  var project = await ensureOnboardingProject();
  if (!project) return false;
  state.onboarding.discoveries = {};
  var providers = selectedOnboardingProviders();
  for (var i = 0; i < providers.length; i += 1) {
    var provider = providers[i];
    var built = buildOnboardingIntegrationPayload(provider);
    if (!built) return false;
    var res = await apiFetch('/v1/projects/' + encodeURIComponent(project.id) + '/integrations/discover', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: provider,
        config: built.config,
        credentials: built.credentials || null
      })
    });
    if (!res) return false;
    if (!res.ok) {
      state.onboarding.discoveries[provider] = {
        ok: false,
        provider: provider,
        error: await errorText(res),
        input: built,
      };
      continue;
    }
    var discovery = await res.json();
    state.onboarding.discoveries[provider] = {
      ok: true,
      provider: provider,
      name: built.name,
      config: discovery.config || built.config,
      warnings: discovery.warnings || [],
      credentials: built.credentials,
    };
  }
  return true;
}

function renderOnboardingReview() {
  var container = $('onboarding-review');
  if (!container) return;
  var providers = selectedOnboardingProviders();
  if (providers.length === 0) {
    container.innerHTML = '<div class="empty-msg">Project ready with no integrations.</div>';
    return;
  }
  container.innerHTML = providers.map(function(provider) {
    var discovery = state.onboarding.discoveries[provider];
    if (!discovery) {
      return '<section class="review-card"><div class="section-title">' + esc(providerLabel(provider)) +
        '</div><div class="error-msg">Discovery not run.</div></section>';
    }
    if (!discovery.ok) {
      return '<section class="review-card"><div class="section-title">' + esc(providerLabel(provider)) +
        '</div><div class="error-msg">' + esc(discovery.error) + '</div></section>';
    }
    return '<section class="review-card">' +
      '<div class="section-title">' + esc(providerLabel(provider)) + '</div>' +
      warningList(discovery.warnings || []) +
      '<pre>' + esc(JSON.stringify(discovery.config || {}, null, 2)) + '</pre>' +
    '</section>';
  }).join('');
}

function warningList(warnings) {
  if (!warnings || warnings.length === 0) return '<div class="ok-msg">ready</div>';
  return '<ul class="warning-list">' + warnings.map(function(warning) {
    return '<li>' + esc(warning) + '</li>';
  }).join('') + '</ul>';
}

async function activateOnboarding() {
  var project = await ensureOnboardingProject();
  if (!project) return;
  var providers = selectedOnboardingProviders();
  var successfulDiscoveries = providers.filter(function(provider) {
    var discovery = state.onboarding.discoveries[provider];
    return discovery && discovery.ok;
  });
  if (providers.length > 0 && successfulDiscoveries.length === 0) {
    showError('setup-error', 'no integrations passed discovery');
    return;
  }
  var created = [];
  for (var i = 0; i < providers.length; i += 1) {
    var provider = providers[i];
    var discovery = state.onboarding.discoveries[provider];
    if (discovery && !discovery.ok) continue;
    if (!discovery && provider) continue;
    var payload = {
      provider: provider,
      name: discovery.name || provider,
      config: discovery.config || {},
      enabled: true
    };
    if (discovery.credentials) payload.credentials = discovery.credentials;
    var createRes = await apiFetch('/v1/projects/' + encodeURIComponent(project.id) + '/integrations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!createRes) return;
    if (!createRes.ok) { showError('setup-error', await errorText(createRes)); return; }
    var integration = await createRes.json();
    var result = { integration: integration, sync: null };
    if ((provider === 'jira' || provider === 'confluence') && integration.hasCredentials) {
      var syncRes = await apiFetch(
        '/v1/projects/' + encodeURIComponent(project.id) +
          '/integrations/' + encodeURIComponent(integration.id) + '/sync',
        { method: 'POST' }
      );
      if (syncRes && syncRes.ok) result.sync = await syncRes.json();
      if (syncRes && !syncRes.ok) result.syncError = await errorText(syncRes);
    }
    created.push(result);
  }
  state.onboarding.createdIntegrations = created;
  state.onboarding.step = 4;
  renderOnboarding();
  await init();
  switchTab(providers.indexOf('confluence') !== -1 ? 'memory' : 'tasks');
}

function renderOnboardingActivation() {
  var container = $('onboarding-activation');
  if (!container) return;
  var created = state.onboarding.createdIntegrations || [];
  if (created.length === 0) {
    container.innerHTML = '<div class="ok-msg">Project is ready.</div>';
    return;
  }
  container.innerHTML = created.map(function(item) {
    var integration = item.integration || {};
    var sync = item.sync;
    var syncText = item.syncError
      ? 'sync failed: ' + item.syncError
      : sync
        ? 'sync complete'
        : 'created';
    return '<div class="activation-row">' +
      '<span>' + esc(providerLabel(integration.provider || '')) + '</span>' +
      '<span class="mono-dim">' + esc(integration.name || '') + '</span>' +
      '<span class="mono-dim">' + esc(syncText) + '</span>' +
    '</div>';
  }).join('');
}

// ── Integrations tab ─────────────────────────────────────────────────────────
async function loadIntegrations() {
  hideError('integrations-error');
  await ensureAdapterProviders('integrations-error');
  renderIntegrationProviderOptions();
  updateIntegrationProviderFields();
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
        '<label><span>enabled</span><select class="integration-edit-enabled"><option value="true">true</option><option value="false">false</option></select></label>' +
      '</div>' +
      '<div class="integration-advanced">' +
        '<div class="form-grid compact">' +
        '<label><span>credentials json</span><textarea class="integration-edit-credentials" spellcheck="false" placeholder="leave empty to keep existing credentials"></textarea></label>' +
        '<label><span>config</span><textarea class="integration-edit-config" spellcheck="false">' + esc(JSON.stringify(integration.config || {}, null, 2)) + '</textarea></label>' +
        '</div>' +
      '</div>' +
      '<div class="integration-actions">' +
        '<button class="integration-save">Save</button>' +
        '<button class="integration-advanced-toggle" type="button">Advanced edit</button>' +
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

function renderIntegrationProviderOptions() {
  var sel = $('integration-provider');
  if (!sel) return;
  var current = sel.value || 'jira';
  var providers = projectIntegrationProviders();
  sel.innerHTML = providers.map(function(provider) {
    return '<option value="' + esc(provider.provider) + '">' + esc(provider.provider) + '</option>';
  }).join('');
  sel.value = providers.some(function(provider) { return provider.provider === current; }) ? current : (providers[0] && providers[0].provider) || 'jira';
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
  return buildJiraPayload('integration', 'integrations-error');
}

function buildGithubIntegrationPayload() {
  return buildGithubPayload('integration', 'integrations-error');
}

function buildConfluenceIntegrationPayload() {
  return buildConfluencePayload('integration', 'integrations-error');
}

function buildOnboardingIntegrationPayload(provider) {
  var payload = provider === 'github_prs'
    ? buildGithubPayload('onboarding', 'setup-error')
    : provider === 'confluence'
      ? buildConfluencePayload('onboarding', 'setup-error')
      : buildJiraPayload('onboarding', 'setup-error');
  if (payload) payload.name = provider;
  return payload;
}

function buildJiraPayload(prefix, errorId) {
  var projectKey = $(prefix + '-jira-project').value.trim();
  if (!projectKey) { showError(errorId, 'jira project key is required'); return null; }
  var credentials = compactObject({
    baseUrl: $(prefix + '-jira-base-url').value.trim(),
    email: $(prefix + '-jira-email').value.trim(),
    apiToken: $(prefix + '-jira-api-token').value.trim(),
    webhookSecret: $(prefix + '-jira-webhook-secret').value.trim()
  });
  return {
    config: { projectKey: projectKey, statusMap: {} },
    credentials: Object.keys(credentials).length ? credentials : undefined
  };
}

function buildGithubPayload(prefix, errorId) {
  var repo = $(prefix + '-github-repo').value.trim();
  if (!repo) { showError(errorId, 'github repo full name is required'); return null; }
  var credentials = compactObject({
    token: $(prefix + '-github-token').value.trim(),
    webhookSecret: $(prefix + '-github-webhook-secret').value.trim()
  });
  return {
    config: {
      repositories: [compactObject({
        repository: repo,
        title: $(prefix + '-github-title').value.trim(),
        url: $(prefix + '-github-url').value.trim(),
        description: $(prefix + '-github-description').value.trim(),
        stateMap: {}
      })]
    },
    credentials: Object.keys(credentials).length ? credentials : undefined
  };
}

function buildConfluencePayload(prefix, errorId) {
  var spaces = csvValues($(prefix + '-confluence-spaces').value.trim());
  if (spaces.length === 0) { showError(errorId, 'space keys are required'); return null; }
  var credentials = compactObject({
    baseUrl: $(prefix + '-confluence-base-url').value.trim(),
    email: $(prefix + '-confluence-email').value.trim(),
    apiToken: $(prefix + '-confluence-api-token').value.trim()
  });
  var firstSpace = spaces[0];
  return {
    config: {
      spaces: spaces,
      labels: csvValues($(prefix + '-confluence-labels').value.trim()),
      decisionSync: {
        enabled: $(prefix + '-confluence-decision-sync').value === 'true',
        labels: csvValues($(prefix + '-confluence-decision-labels').value.trim())
      },
      publish: compactObject({
        spaceKey: firstSpace,
        parents: compactObject({
          operatingModel: $(prefix + '-confluence-parent-operating').value.trim(),
          businessDocs: $(prefix + '-confluence-parent-business').value.trim(),
          runbooks: $(prefix + '-confluence-parent-runbooks').value.trim(),
          engineering: $(prefix + '-confluence-parent-engineering').value.trim(),
          decisions: $(prefix + '-confluence-parent-decisions').value.trim()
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
  $('onboarding-back').addEventListener('click', onboardingBack);
  $('onboarding-next').addEventListener('click', onboardingNext);
  $('onboarding-provider-choices').addEventListener('change', function(e) {
    if (e.target && e.target.matches && e.target.matches('input[type="checkbox"]')) {
      state.onboarding.selectedProviders[e.target.value] = e.target.checked;
      renderOnboardingConnectCards();
    }
  });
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
    if (e.target.classList.contains('integration-advanced-toggle')) {
      var advanced = row.querySelector('.integration-advanced');
      if (advanced) advanced.classList.toggle('open');
    }
  });

  document.querySelectorAll('.tab').forEach(function(t) {
    t.addEventListener('click', function() { switchTab(t.dataset.tab); });
  });

  if (state.token) init();
  else $('token-input').focus();
  updateIntegrationProviderFields();
});
