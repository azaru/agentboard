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
  dashboardLastEventId: 0,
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
  var del = $('project-delete');
  if (del) del.disabled = true;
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
  var del = $('project-delete');
  if (del) del.disabled = false;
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

function deleteSelectedProject() {
  var project = selectedProject();
  if (!project) return;
  if ($('project-delete-confirm')) return;
  var span = document.createElement('span');
  span.id = 'project-delete-confirm';
  span.className = 'project-delete-confirm';
  span.innerHTML = '¿Borrar «' + esc(project.name || projectOptionValue(project)) +
    '»? elimina tareas, runs, integraciones y memoria. ' +
    '<button id="project-delete-yes" class="danger">Confirmar</button> ' +
    '<button id="project-delete-no" class="secondary">Cancelar</button>';
  $('project-area').appendChild(span);
  $('project-delete-no').addEventListener('click', cancelDeleteProject);
  $('project-delete-yes').addEventListener('click', function() { confirmDeleteProject(project); });
}

function cancelDeleteProject() {
  var span = $('project-delete-confirm');
  if (span) span.remove();
}

async function confirmDeleteProject(project) {
  var yes = $('project-delete-yes');
  if (yes) { yes.disabled = true; yes.textContent = 'Borrando…'; }
  var res = await apiFetch('/v1/projects/' + encodeURIComponent(projectOptionValue(project)), { method: 'DELETE' });
  if (!res) { cancelDeleteProject(); return; }
  if (!res.ok) {
    var span = $('project-delete-confirm');
    if (span) {
      span.innerHTML = '<span class="error-inline">' + esc(await errorText(res)) + '</span> ' +
        '<button id="project-delete-no" class="secondary">Cerrar</button>';
      $('project-delete-no').addEventListener('click', cancelDeleteProject);
    }
    return;
  }
  cancelDeleteProject();
  if (projectOptionValue(project) === state.projectKey) {
    state.projectKey = '';
    localStorage.removeItem('ab_project');
  }
  await init();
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
  if (name === 'dashboard') loadDashboard(true);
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
    var locked = state.onboarding.step === 4;
    steps.innerHTML = ONBOARDING_STEPS.map(function(label, index) {
      var done = index < state.onboarding.step;
      return '<span class="wizard-step-dot' +
        (index === state.onboarding.step ? ' active' : '') +
        (done ? ' done' : '') +
        (done && !locked ? ' nav' : '') +
        '" data-step="' + index + '">' +
        '<span class="wizard-step-num">' + (index + 1) + '</span>' + esc(label) + '</span>';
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

// While discovery/activation are in flight both actions are locked and the
// primary button shows progress; updateOnboardingActions() restores them.
function setOnboardingBusy(label) {
  var back = $('onboarding-back');
  var next = $('onboarding-next');
  if (next) { next.disabled = true; next.textContent = label; }
  if (back) back.disabled = true;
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

// Renders incrementally: existing cards (and anything already typed into them,
// including catalog selections) are preserved. Only deselected providers are
// removed and newly selected ones added, so toggling one provider never wipes
// another provider's credentials.
function renderOnboardingConnectCards() {
  var container = $('onboarding-connect-cards');
  if (!container) return;
  var providers = selectedOnboardingProviders();
  var placeholder = container.querySelector('.empty-msg');
  if (placeholder) placeholder.remove();
  Array.prototype.slice.call(container.querySelectorAll('.wizard-provider-card')).forEach(function(card) {
    if (providers.indexOf(card.dataset.provider) === -1) card.remove();
  });
  if (providers.length === 0) {
    container.innerHTML = '<div class="empty-msg">No integrations selected — finish with a project only, or pick a provider in the previous step.</div>';
    return;
  }
  providers.forEach(function(provider) {
    if (container.querySelector('.wizard-provider-card[data-provider="' + provider + '"]')) return;
    var card = document.createElement('section');
    card.className = 'wizard-provider-card';
    card.dataset.provider = provider;
    card.innerHTML = '<div class="section-title">' + esc(providerLabel(provider)) + '</div>' +
      onboardingProviderFields(provider);
    var before = null;
    Array.prototype.slice.call(container.querySelectorAll('.wizard-provider-card')).forEach(function(existing) {
      if (!before && providerSort(existing.dataset.provider) > providerSort(provider)) before = existing;
    });
    container.insertBefore(card, before);
  });
}

function onboardingProviderFields(provider) {
  if (provider === 'jira') {
    return '<div class="form-grid compact">' +
      fieldHtml('onboarding-jira-base-url', 'jira base url', 'url', 'https://yourorg.atlassian.net') +
      fieldHtml('onboarding-jira-email', 'jira email', 'email', 'agent@company.com') +
      fieldHtml('onboarding-jira-api-token', 'jira api token', 'password', '') +
      fieldHtml('onboarding-jira-webhook-secret', 'jira webhook secret', 'password', '') +
      fieldHtml('onboarding-jira-project', 'jira project key', 'text', 'AB') +
    '</div>' +
    '<div class="catalog-panel">' +
      '<button type="button" class="secondary catalog-load" data-catalog="jira-projects" data-prefix="onboarding">Cargar proyectos</button>' +
      '<div id="onboarding-jira-catalog"></div>' +
      '<div id="onboarding-jira-status-catalog"></div>' +
      '<input id="onboarding-jira-status-map" type="hidden" value="">' +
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
    '</div>' +
    '<div class="catalog-panel">' +
      '<button type="button" class="secondary catalog-load" data-catalog="confluence-spaces" data-prefix="onboarding">Cargar espacios</button>' +
      '<button type="button" class="secondary catalog-load" data-catalog="confluence-pages" data-prefix="onboarding">Cargar páginas (parents)</button>' +
      '<div id="onboarding-confluence-catalog"></div>' +
      '<div id="onboarding-confluence-pages-catalog"></div>' +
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
    setOnboardingBusy('Discovering…');
    var discovered = await discoverOnboardingIntegrations();
    if (!discovered) { updateOnboardingActions(); return; }
    state.onboarding.step = 3;
  } else if (state.onboarding.step === 3) {
    setOnboardingBusy('Activating…');
    await activateOnboarding();
    updateOnboardingActions();
    return;
  } else if (state.onboarding.step === 4) {
    var goConfluence = selectedOnboardingProviders().indexOf('confluence') !== -1;
    resetOnboarding();
    switchTab(goConfluence ? 'memory' : 'tasks');
    return;
  }
  renderOnboarding();
}

function resetOnboarding() {
  state.onboarding = {
    step: 0,
    project: null,
    selectedProviders: {},
    discoveries: {},
    createdIntegrations: [],
  };
  if ($('project-name-input')) $('project-name-input').value = '';
  if ($('onboarding-connect-cards')) $('onboarding-connect-cards').innerHTML = '';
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

// ── Integration catalog (selectable discovery) ────────────────────────────────
// Shared by the onboarding wizard (prefix 'onboarding') and the manual
// integration form (prefix 'integration'). Selectors write into the existing
// text inputs so collectors stay unchanged; only the jira status map is new.
function catalogContext(prefix) {
  if (prefix === 'integration') {
    return {
      prefix: 'integration',
      errorId: 'integrations-error',
      getProject: function() { return Promise.resolve(selectedProject()); }
    };
  }
  return { prefix: 'onboarding', errorId: 'setup-error', getProject: ensureOnboardingProject };
}

function catalogCredentials(prefix, provider) {
  var p = prefix + '-' + provider;
  return compactObject({
    baseUrl: $(p + '-base-url').value.trim(),
    email: $(p + '-email').value.trim(),
    apiToken: $(p + '-api-token').value.trim()
  });
}

async function catalogFetch(ctx, provider, resource, params) {
  var project = await ctx.getProject();
  if (!project) { showError(ctx.errorId, 'selecciona o crea un proyecto primero'); return null; }
  var credentials = catalogCredentials(ctx.prefix, provider);
  var res = await apiFetch('/v1/projects/' + encodeURIComponent(project.id) + '/integrations/catalog', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      provider: provider,
      resource: resource,
      params: params || {},
      credentials: Object.keys(credentials).length ? credentials : null
    })
  });
  if (!res) return null;
  if (!res.ok) { showError(ctx.errorId, await errorText(res)); return null; }
  return await res.json();
}

function optionListHtml(options) {
  return options.map(function(opt) {
    return '<option value="' + esc(opt.value) + '">' + esc(opt.label) + '</option>';
  }).join('');
}

async function handleCatalogLoad(kind, prefix) {
  var ctx = catalogContext(prefix);
  hideError(ctx.errorId);
  if (kind === 'jira-projects') return loadJiraProjectsCatalog(ctx);
  if (kind === 'confluence-spaces') return loadConfluenceSpacesCatalog(ctx);
  if (kind === 'confluence-pages') return loadConfluencePagesCatalog(ctx);
}

async function loadJiraProjectsCatalog(ctx) {
  var data = await catalogFetch(ctx, 'jira', 'projects');
  if (!data) return;
  var container = $(ctx.prefix + '-jira-catalog');
  if (!data.options.length) { container.innerHTML = '<div class="empty-msg">No projects found.</div>'; return; }
  container.innerHTML = '<label><span>proyecto (catálogo)</span><select class="catalog-project-select">' +
    '<option value="">— elegir —</option>' + optionListHtml(data.options) + '</select></label>';
  container.querySelector('.catalog-project-select').addEventListener('change', function() {
    var key = this.value;
    $(ctx.prefix + '-jira-project').value = key;
    if (key) loadJiraStatusesCatalog(ctx, key);
  });
}

async function loadJiraStatusesCatalog(ctx, projectKey) {
  var project = await ctx.getProject();
  if (!project) return;
  var credentials = catalogCredentials(ctx.prefix, 'jira');
  var discoverRes = await apiFetch('/v1/projects/' + encodeURIComponent(project.id) + '/integrations/discover', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      provider: 'jira',
      config: { projectKey: projectKey, statusMap: {} },
      credentials: Object.keys(credentials).length ? credentials : null
    })
  });
  if (!discoverRes || !discoverRes.ok) {
    if (discoverRes) showError(ctx.errorId, await errorText(discoverRes));
    return;
  }
  var discovery = await discoverRes.json();
  var statuses = (discovery.config && discovery.config.availableStatuses) || [];
  var suggested = (discovery.config && discovery.config.statusMap) || {};
  var projectRes = await apiFetch('/v1/projects/' + encodeURIComponent(project.id));
  var states = [];
  if (projectRes && projectRes.ok) {
    var detail = await projectRes.json();
    states = Object.keys((detail.config && detail.config.states) || {});
  }
  renderJiraStatusCatalog(ctx, statuses, states, suggested);
}

function renderJiraStatusCatalog(ctx, statuses, states, suggested) {
  var container = $(ctx.prefix + '-jira-status-catalog');
  if (!statuses.length) { container.innerHTML = ''; updateJiraStatusMap(ctx); return; }
  container.innerHTML = '<div class="catalog-subtitle">jira status → workflow state</div>' +
    statuses.map(function(status) {
      var current = suggested[status] || '';
      var opts = '<option value="">(sin mapear)</option>' + states.map(function(st) {
        return '<option value="' + esc(st) + '"' + (st === current ? ' selected' : '') + '>' + esc(st) + '</option>';
      }).join('');
      return '<label><span>' + esc(status) + '</span><select class="jira-status-select" data-status="' +
        esc(status) + '">' + opts + '</select></label>';
    }).join('');
  Array.prototype.forEach.call(container.querySelectorAll('.jira-status-select'), function(sel) {
    sel.addEventListener('change', function() { updateJiraStatusMap(ctx); });
  });
  updateJiraStatusMap(ctx);
}

function updateJiraStatusMap(ctx) {
  var container = $(ctx.prefix + '-jira-status-catalog');
  var map = {};
  Array.prototype.forEach.call(container.querySelectorAll('.jira-status-select'), function(sel) {
    if (sel.value) map[sel.dataset.status] = sel.value;
  });
  $(ctx.prefix + '-jira-status-map').value = JSON.stringify(map);
}

async function loadConfluenceSpacesCatalog(ctx) {
  var data = await catalogFetch(ctx, 'confluence', 'spaces');
  if (!data) return;
  var container = $(ctx.prefix + '-confluence-catalog');
  if (!data.options.length) { container.innerHTML = '<div class="empty-msg">No spaces found.</div>'; return; }
  container.innerHTML = '<div class="catalog-subtitle">espacios</div>' + data.options.map(function(opt) {
    return '<label class="catalog-check"><input type="checkbox" class="confluence-space-check" value="' +
      esc(opt.value) + '"> ' + esc(opt.label) + '</label>';
  }).join('');
  Array.prototype.forEach.call(container.querySelectorAll('.confluence-space-check'), function(cb) {
    cb.addEventListener('change', function() { applyConfluenceSpaceSelection(ctx); });
  });
}

function applyConfluenceSpaceSelection(ctx) {
  var container = $(ctx.prefix + '-confluence-catalog');
  var selected = [];
  Array.prototype.forEach.call(container.querySelectorAll('.confluence-space-check:checked'), function(cb) {
    selected.push(cb.value);
  });
  $(ctx.prefix + '-confluence-spaces').value = selected.join(',');
}

async function loadConfluencePagesCatalog(ctx) {
  var spaces = csvValues($(ctx.prefix + '-confluence-spaces').value.trim());
  if (!spaces.length) { showError(ctx.errorId, 'carga o escribe al menos un space key primero'); return; }
  var data = await catalogFetch(ctx, 'confluence', 'pages', { spaceKey: spaces[0] });
  if (!data) return;
  renderConfluenceParentSelectors(ctx, data.options);
}

function renderConfluenceParentSelectors(ctx, options) {
  var container = $(ctx.prefix + '-confluence-pages-catalog');
  if (!options.length) { container.innerHTML = '<div class="empty-msg">No pages found in space.</div>'; return; }
  var parents = [
    ['operating', 'parent operating model'],
    ['business', 'parent business docs'],
    ['runbooks', 'parent runbooks'],
    ['engineering', 'parent engineering'],
    ['decisions', 'parent decisions']
  ];
  container.innerHTML = '<div class="catalog-subtitle">publish parents (página por categoría)</div>' +
    parents.map(function(pair) {
      return '<label><span>' + esc(pair[1]) + '</span><select class="confluence-parent-select" data-target="' +
        ctx.prefix + '-confluence-parent-' + pair[0] + '"><option value="">— elegir —</option>' +
        optionListHtml(options) + '</select></label>';
    }).join('');
  Array.prototype.forEach.call(container.querySelectorAll('.confluence-parent-select'), function(sel) {
    sel.addEventListener('change', function() {
      var target = $(this.dataset.target);
      if (target) target.value = this.value;
    });
  });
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
  // Refresh the header project list, then land on the activation summary.
  // init() returns to the Setup tab (the active tab during onboarding), so the
  // user sees the result and navigates onward via the "Done" button.
  await init();
  state.onboarding.step = 4;
  renderOnboarding();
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
    config: { projectKey: projectKey, statusMap: readJiraStatusMap(prefix) },
    credentials: Object.keys(credentials).length ? credentials : undefined
  };
}

function readJiraStatusMap(prefix) {
  var field = $(prefix + '-jira-status-map');
  if (!field || !field.value) return {};
  try {
    var parsed = JSON.parse(field.value);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (e) {
    return {};
  }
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
          },
          'technical-scope.json': {
            titleTemplate: '{taskKey} technical scope',
            publishKeyTemplate: 'task:{taskKey}:technical-scope'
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

// ── Dashboard tab ────────────────────────────────────────────────────────────
async function loadDashboard(withStream) {
  hideError('dashboard-error');
  var project = selectedProject();
  if (!project) {
    setDashboardEmpty('Select a project.');
    return;
  }
  var res = await apiFetch('/v1/projects/' + encodeURIComponent(project.id) + '/dashboard?windowDays=30');
  if (!res) return;
  if (!res.ok) { showError('dashboard-error', await errorText(res)); return; }
  var dashboard = await res.json();
  renderDashboard(dashboard);
  if (withStream) startDashboardStream(project.id);
}

function setDashboardEmpty(message) {
  $('dashboard-summary').innerHTML = '<div class="empty-msg">' + esc(message) + '</div>';
  ['dashboard-task-states', 'dashboard-clarifications', 'dashboard-usage-agents', 'dashboard-runs', 'dashboard-verify', 'dashboard-outbox', 'dashboard-sync']
    .forEach(function(id) {
      var el = $(id);
      if (el) el.innerHTML = '<tr><td class="empty-msg">' + esc(message) + '</td></tr>';
    });
}

function renderDashboard(dashboard) {
  var metrics = dashboard.metrics || {};
  var usage = metrics.usage || {};
  $('dashboard-generated').textContent = dashboard.generatedAt ? 'generated ' + fmtTime(dashboard.generatedAt) : '';
  $('dashboard-summary').innerHTML = [
    metricTile('Runs', metrics.runsTotal),
    metricTile('Run → PR', fmtRate(metrics.runToPrRate)),
    metricTile('Verify pass', fmtRate(metrics.verifyPassRate)),
    metricTile('Reopens', metrics.reopens),
    metricTile('WOH open', metrics.waitingOnHumanAge ? metrics.waitingOnHumanAge.openCount : 0),
    metricTile('WOH p95', metrics.waitingOnHumanAge && metrics.waitingOnHumanAge.p95Seconds !== null ? fmtDuration(metrics.waitingOnHumanAge.p95Seconds) : '—'),
    metricTile('Usage runs', usage.runsReported || 0),
    metricTile('Tokens', usage.tokens && usage.tokens.total !== null ? usage.tokens.total : '—'),
    metricTile('Cost', fmtCost(usage.cost)),
    metricTile('Latency avg', usage.latencyMs && usage.latencyMs.average !== null ? Math.round(usage.latencyMs.average) + 'ms' : '—'),
  ].join('');
  renderDashboardTaskStates(dashboard.taskStateCounts || []);
  renderDashboardClarifications(dashboard.openClarifications || []);
  renderDashboardUsageAgents((usage && usage.byAgentProfile) || []);
  renderDashboardRuns(dashboard.recentRuns || []);
  renderDashboardVerify(dashboard.verifyFailures || []);
  renderDashboardOutbox(dashboard.outboxIssues || []);
  renderDashboardSync(dashboard.syncIssues || []);
}

function metricTile(label, value) {
  return '<div class="metric-tile"><div class="metric-label">' + esc(label) + '</div>' +
    '<div class="metric-value">' + esc(value === null || value === undefined ? '—' : String(value)) + '</div></div>';
}

function fmtRate(value) {
  return value === null || value === undefined ? '—' : Math.round(value * 100) + '%';
}

function fmtCost(cost) {
  if (!cost) return '—';
  if (cost.mixedCurrency) return 'mixed';
  if (cost.amount === null || cost.amount === undefined || !cost.currency) return '—';
  return cost.amount.toFixed ? cost.amount.toFixed(2) + ' ' + cost.currency : String(cost.amount) + ' ' + cost.currency;
}

function fmtDuration(seconds) {
  if (seconds === null || seconds === undefined) return '—';
  var value = Number(seconds);
  if (!Number.isFinite(value)) return '—';
  if (value < 60) return Math.round(value) + 's';
  if (value < 3600) return Math.round(value / 60) + 'm';
  if (value < 86400) return Math.round(value / 3600) + 'h';
  return Math.round(value / 86400) + 'd';
}

function renderDashboardTaskStates(rows) {
  var tbody = $('dashboard-task-states');
  if (!rows.length) { tbody.innerHTML = '<tr><td class="empty-msg">No tasks.</td></tr>'; return; }
  tbody.innerHTML = rows.map(function(row) {
    return '<tr><td>' + esc(row.state) + '</td><td class="mono-dim">' + esc(row.count) + '</td></tr>';
  }).join('');
}

function renderDashboardClarifications(rows) {
  var tbody = $('dashboard-clarifications');
  if (!rows.length) { tbody.innerHTML = '<tr><td colspan="5" class="empty-msg">No open clarifications.</td></tr>'; return; }
  tbody.innerHTML = rows.map(function(row) {
    return '<tr>' +
      '<td class="mono-dim">' + esc(row.taskKey) + '</td>' +
      '<td class="truncate">' + esc(row.expectedOwner || row.requiredRole || row.audience || 'human') + '</td>' +
      '<td class="mono-dim">' + esc(fmtDuration(row.ageSeconds)) + '</td>' +
      '<td>' + chip(row.status || 'open') + '</td>' +
      '<td class="truncate">' + esc(row.question || '') + '</td>' +
    '</tr>';
  }).join('');
}

function renderDashboardUsageAgents(rows) {
  var tbody = $('dashboard-usage-agents');
  if (!rows.length) { tbody.innerHTML = '<tr><td colspan="5" class="empty-msg">No usage reported.</td></tr>'; return; }
  tbody.innerHTML = rows.map(function(row) {
    return '<tr>' +
      '<td class="truncate">' + esc(row.agentProfile) + '</td>' +
      '<td class="mono-dim">' + esc(row.runsReported) + '</td>' +
      '<td class="mono-dim">' + esc(row.tokens && row.tokens.total !== null ? row.tokens.total : '—') + '</td>' +
      '<td class="mono-dim">' + esc(fmtCost(row.cost)) + '</td>' +
      '<td class="mono-dim">' + esc(row.latencyMs && row.latencyMs.average !== null ? Math.round(row.latencyMs.average) + 'ms' : '—') + '</td>' +
    '</tr>';
  }).join('');
}

function renderDashboardRuns(rows) {
  var tbody = $('dashboard-runs');
  if (!rows.length) { tbody.innerHTML = '<tr><td colspan="6" class="empty-msg">No runs.</td></tr>'; return; }
  tbody.innerHTML = rows.map(function(row) {
    return '<tr>' +
      '<td class="mono-dim">' + shortId(row.id) + '</td>' +
      '<td>' + esc(row.taskKey) + '</td>' +
      '<td class="truncate">' + esc(row.workflow) + '</td>' +
      '<td>' + chip(row.status) + '</td>' +
      '<td class="truncate">' + esc(row.agentProfile || '') + '</td>' +
      '<td class="truncate">' + (row.error ? '<span class="err-text">' + esc(row.error) + '</span>' : '') + '</td>' +
    '</tr>';
  }).join('');
}

function renderDashboardVerify(rows) {
  var tbody = $('dashboard-verify');
  if (!rows.length) { tbody.innerHTML = '<tr><td colspan="4" class="empty-msg">No verify failures.</td></tr>'; return; }
  tbody.innerHTML = rows.map(function(row) {
    return '<tr>' +
      '<td class="mono-dim">' + esc(fmtTime(row.occurredAt)) + '</td>' +
      '<td class="mono-dim">' + esc(shortId(row.runId || '')) + '</td>' +
      '<td class="truncate">' + esc(row.actor || '') + '</td>' +
      '<td class="truncate">' + esc(JSON.stringify(row.payload || {})) + '</td>' +
    '</tr>';
  }).join('');
}

function renderDashboardOutbox(rows) {
  var tbody = $('dashboard-outbox');
  if (!rows.length) { tbody.innerHTML = '<tr><td colspan="4" class="empty-msg">No dead-letters.</td></tr>'; return; }
  tbody.innerHTML = rows.map(function(row) {
    return '<tr>' +
      '<td class="mono-dim">' + esc(row.kind) + '</td>' +
      '<td class="mono-dim">' + esc(row.provider || '') + '</td>' +
      '<td class="mono-dim">' + esc(row.attempts) + '</td>' +
      '<td class="truncate"><span class="err-text">' + esc(row.lastError || '') + '</span></td>' +
    '</tr>';
  }).join('');
}

function renderDashboardSync(rows) {
  var tbody = $('dashboard-sync');
  if (!rows.length) { tbody.innerHTML = '<tr><td colspan="4" class="empty-msg">No sync issues.</td></tr>'; return; }
  tbody.innerHTML = rows.map(function(row) {
    return '<tr>' +
      '<td class="mono-dim">' + esc(row.sourceType) + '</td>' +
      '<td>' + chip(row.severity) + '</td>' +
      '<td class="truncate">' + esc(row.message || '') + '</td>' +
      '<td class="mono-dim">' + esc(fmtTime(row.lastSeenAt)) + '</td>' +
    '</tr>';
  }).join('');
}

function startDashboardStream(projectId) {
  stopEventStream();
  setDashboardSseDot('connected');
  var url = '/v1/events/stream?project=' + encodeURIComponent(projectId) +
    '&token=' + encodeURIComponent(state.token);
  if (state.dashboardLastEventId) url += '&since=' + encodeURIComponent(state.dashboardLastEventId);
  var es = new EventSource(url);
  state.eventsSource = es;
  es.onopen = function() { setDashboardSseDot('connected'); };
  es.onmessage = function(ev) {
    state.dashboardLastEventId = ev.lastEventId || state.dashboardLastEventId;
    if (state.activeTab === 'dashboard') loadDashboard(false);
  };
  es.onerror = function() {
    setDashboardSseDot('error');
  };
}

if (typeof window !== 'undefined') {
  window.__agentboardTestHooks = Object.assign(window.__agentboardTestHooks || {}, {
    state: state,
    loadDashboard: loadDashboard,
    loadEvents: loadEvents,
    startDashboardStream: startDashboardStream,
  });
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
  var clarifications = await loadTaskClarifications(project.id, tasks);
  var technicalScopes = await loadTaskTechnicalScopes(project.id, tasks);
  var integrations = state.integrations[project.id] || [];
  if (integrationsRes && integrationsRes.ok) {
    var integrationsData = await integrationsRes.json();
    integrations = Array.isArray(integrationsData) ? integrationsData : [];
    state.integrations[project.id] = integrations;
  }
  renderProjectTasks(projectDetail, tasks, integrations, clarifications, technicalScopes);
}

async function loadTaskClarifications(projectId, tasks) {
  var entries = await Promise.all(tasks.map(async function(task) {
    var res = await apiFetch(
      '/v1/projects/' + encodeURIComponent(projectId) +
      '/tasks/' + encodeURIComponent(task.key) +
      '/clarification',
    );
    if (!res || !res.ok) return [task.key, null];
    var projection = await res.json();
    return [task.key, projection.openThread || null];
  }));
  var byTask = {};
  entries.forEach(function(entry) {
    if (entry[1]) byTask[entry[0]] = entry[1];
  });
  return byTask;
}

async function loadTaskTechnicalScopes(projectId, tasks) {
  var entries = await Promise.all(tasks.map(async function(task) {
    var res = await apiFetch(
      '/v1/projects/' + encodeURIComponent(projectId) +
      '/tasks/' + encodeURIComponent(task.key) +
      '/context',
    );
    if (!res || !res.ok) return [task.key, null];
    var payload = await res.json();
    var docs = Array.isArray(payload.docs) ? payload.docs : [];
    var doc = docs.find(function(item) { return item && item.name === 'technical-scope.json'; });
    if (!doc || typeof doc.content !== 'string') return [task.key, null];
    try {
      return [task.key, JSON.parse(doc.content)];
    } catch (e) {
      return [task.key, null];
    }
  }));
  var byTask = {};
  entries.forEach(function(entry) {
    if (entry[1]) byTask[entry[0]] = entry[1];
  });
  return byTask;
}

function renderProjectTasks(project, tasks, integrations, clarifications, technicalScopes) {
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
      colBody.appendChild(makeTaskCard(
        t,
        clarifications && clarifications[t.key],
        technicalScopes && technicalScopes[t.key],
      ));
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

function makeTaskCard(t, clarification, technicalScope) {
  var card = document.createElement('div');
  card.className = 'task-card';
  var leaseExpiresAt = t.claimedBy && t.leaseExpiresAt ? t.leaseExpiresAt : null;

  var html =
    '<div class="task-card-key">' + esc(t.key) + '</div>' +
    '<div class="task-card-title">' + esc(t.title) + '</div>';

  if (t.claimedBy) {
    html += '<div class="task-card-claim">claimed: ' + esc(t.claimedBy) + '</div>';
  }

  if (clarification && clarification.question) {
    html += '<div class="task-card-clarification">' +
      '<span class="task-card-clarification-label">clarification</span>' +
      '<span class="task-card-clarification-question">' + esc(clarification.question) + '</span>' +
    '</div>';
  }

  if (technicalScope) {
    html += renderTaskTechnicalScope(technicalScope);
  }

  card.innerHTML = html;
  if (leaseExpiresAt) {
    var leaseEl = document.createElement('div');
    leaseEl.className = 'task-card-lease';
    card.appendChild(leaseEl);
    function updateLease() {
      var diff = Math.floor((new Date(leaseExpiresAt) - Date.now()) / 1000);
      if (diff <= 0) { leaseEl.textContent = 'lease expired'; return; }
      leaseEl.textContent = 'lease: ' + Math.floor(diff / 60) + 'm' + (diff % 60) + 's';
    }
    updateLease();
    state.leaseTimers.push(setInterval(updateLease, 1000));
  }
  return card;
}

function renderTaskTechnicalScope(scope) {
  var repos = Array.isArray(scope.affectedRepos)
    ? scope.affectedRepos.map(function(item) { return item && item.repo; }).filter(Boolean)
    : [];
  var components = Array.isArray(scope.components)
    ? scope.components.map(function(item) {
      return item && (item.pathGlob || item.path_glob || item.path);
    }).filter(Boolean)
    : [];
  if (repos.length === 0 && components.length === 0) return '';
  return '<div class="task-card-scope">' +
    '<span class="task-card-scope-label">scope</span>' +
    (repos.length ? '<span class="task-card-scope-line">repos: ' + esc(repos.join(', ')) + '</span>' : '') +
    (components.length ? '<span class="task-card-scope-line">' + esc(components.slice(0, 2).join(', ')) + '</span>' : '') +
  '</div>';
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
    apiFetch(base + '/outbox-issues'),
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
  renderMemoryOutbox(await results[4].json());
}

function setMemoryEmpty(message) {
  $('memory-docs-tbody').innerHTML = '<tr><td colspan="4" class="empty-msg">' + esc(message) + '</td></tr>';
  $('memory-decisions-tbody').innerHTML = '<tr><td colspan="5" class="empty-msg">' + esc(message) + '</td></tr>';
  $('memory-evidence-tbody').innerHTML = '<tr><td colspan="4" class="empty-msg">' + esc(message) + '</td></tr>';
  $('memory-issues-tbody').innerHTML = '<tr><td colspan="5" class="empty-msg">' + esc(message) + '</td></tr>';
  $('memory-outbox-tbody').innerHTML = '<tr><td colspan="6" class="empty-msg">' + esc(message) + '</td></tr>';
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

function renderMemoryOutbox(issues) {
  var rows = Array.isArray(issues) ? issues : [];
  var tbody = $('memory-outbox-tbody');
  if (rows.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="empty-msg">No outbox dead-letters.</td></tr>';
    return;
  }
  tbody.innerHTML = rows.map(function(issue) {
    return '<tr>' +
      '<td class="mono-dim">' + esc(issue.kind) + '</td>' +
      '<td class="mono-dim">' + esc(issue.provider || '') + '</td>' +
      '<td class="mono-dim">' + esc(issue.attempts) + '</td>' +
      '<td class="truncate">' + esc(issue.lastError || '') + '</td>' +
      '<td class="mono-dim">' + esc(fmtTime(issue.updatedAt)) + '</td>' +
      '<td><button class="outbox-retry" data-job="' + esc(issue.id) + '" data-kind="' + esc(issue.kind) + '">Retry</button></td>' +
    '</tr>';
  }).join('');
}

async function retryOutboxIssue(jobId, kind, button) {
  var project = selectedProject();
  if (!project) return;
  if (button) { button.disabled = true; button.textContent = 'Retrying...'; }
  var res = await apiFetch(
    '/v1/projects/' + encodeURIComponent(project.id) + '/outbox-issues/' + encodeURIComponent(jobId) + '/retry',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: kind }),
    }
  );
  if (!res) return;
  if (!res.ok) {
    if (button) { button.disabled = false; button.textContent = 'Retry'; }
    showError('memory-error', await errorText(res));
    return;
  }
  await loadMemory();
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
  var catalogBtn = e.target.closest('.catalog-load');
  if (catalogBtn) {
    handleCatalogLoad(catalogBtn.dataset.catalog, catalogBtn.dataset.prefix || 'onboarding');
    return;
  }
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
  var retryBtn = e.target.closest('.outbox-retry');
  if (retryBtn) {
    retryOutboxIssue(retryBtn.dataset.job, retryBtn.dataset.kind, retryBtn);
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
  setDashboardSseDot('disconnected');
}

function setSseDot(status) {
  var dot = $('sse-dot');
  if (!dot) return;
  dot.className = 'sse-dot' + (status === 'connected' ? ' connected' : status === 'error' ? ' error' : '');
  $('sse-status-text').textContent = status;
}

function setDashboardSseDot(status) {
  var dot = $('dashboard-sse-dot');
  if (!dot) return;
  dot.className = 'sse-dot' + (status === 'connected' ? ' connected' : status === 'error' ? ' error' : '');
}

async function loadEvents() {
  var log = $('events-log');
  log.innerHTML = '';
  state.lastEventId = 0;
  var project = selectedProject();
  if (!project) {
    log.innerHTML = '<div class="empty-msg">Select a project to view events.</div>';
    setSseDot('disconnected');
    return;
  }
  var projectId = project.id || projectOptionValue(project);

  // JSON backfill first; event log is project-scoped.
  var res = await apiFetch('/v1/events?since=0&project=' + encodeURIComponent(projectId));
  if (!res) return;
  if (res.ok) {
    var data = await res.json();
    var events = Array.isArray(data) ? data : (data.events || []);
    events.forEach(function(ev) { appendEvent(ev); });
    if (events.length > 0) {
      state.lastEventId = events[events.length - 1].id;
    }
  }

  startEventStream(projectId);
}

function startEventStream(projectId) {
  stopEventStream();
  if (!state.token || !projectId) return;
  // EventSource cannot send headers; token passed as query param
  // server accepts ?token= for this endpoint only
  var url = '/v1/events/stream?project=' + encodeURIComponent(projectId) +
    '&token=' + encodeURIComponent(state.token) +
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
    return (body.error && (body.error.message || body.error.code)) || body.message || ('Error ' + res.status);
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
  $('project-delete').addEventListener('click', deleteSelectedProject);
  $('onboarding-back').addEventListener('click', onboardingBack);
  $('onboarding-next').addEventListener('click', onboardingNext);
  $('onboarding-steps').addEventListener('click', function(e) {
    var dot = e.target.closest('.wizard-step-dot');
    if (!dot) return;
    var index = Number(dot.dataset.step);
    var next = $('onboarding-next');
    // Only completed steps are navigable: never after activation (step 4) and
    // never while discovery/activation is running (Next is disabled then).
    if (isNaN(index) || state.onboarding.step === 4 || index >= state.onboarding.step) return;
    if (next && next.disabled) return;
    hideError('setup-error');
    state.onboarding.step = index;
    renderOnboarding();
  });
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
