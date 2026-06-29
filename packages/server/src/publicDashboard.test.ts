import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

describe('public dashboard UI', () => {
  it('refreshes the dashboard from the project-scoped SSE stream only while the dashboard tab is active', async () => {
    const harness = loadPublicAppHarness();
    const hooks = harness.context.__agentboardTestHooks;
    hooks.state.token = 'token-1';
    hooks.state.projects = [{ id: 'project-1', slug: 'api-project', name: 'API Project' }];
    hooks.state.projectKey = 'api-project';
    hooks.state.activeTab = 'dashboard';

    await hooks.loadDashboard(true);

    expect(harness.fetch).toHaveBeenCalledWith(
      '/v1/projects/project-1/dashboard?windowDays=30',
      { headers: { Authorization: 'Bearer token-1' } },
    );
    expect(harness.eventSources).toHaveLength(1);
    expect(harness.eventSources[0]?.url).toBe('/v1/events/stream?project=project-1&token=token-1');

    await harness.eventSources[0]!.onmessage({ lastEventId: '42' });

    expect(harness.fetch).toHaveBeenCalledTimes(2);
    expect(hooks.state.dashboardLastEventId).toBe('42');
    expect(harness.eventSources).toHaveLength(1);

    hooks.state.activeTab = 'runs';
    await harness.eventSources[0]!.onmessage({ lastEventId: '43' });

    expect(hooks.state.dashboardLastEventId).toBe('43');
    expect(harness.fetch).toHaveBeenCalledTimes(2);
  });

  it('does not open the events stream without a selected project', async () => {
    const harness = loadPublicAppHarness();
    const hooks = harness.context.__agentboardTestHooks;
    hooks.state.token = 'token-1';
    hooks.state.projects = [];
    hooks.state.projectKey = '';

    await hooks.loadEvents();

    expect(harness.fetch).not.toHaveBeenCalled();
    expect(harness.eventSources).toHaveLength(0);
    expect(harness.elements.get('events-log')?.innerHTML).toContain('Select a project');
  });

  it('loads and streams events for the selected project only', async () => {
    const harness = loadPublicAppHarness();
    const hooks = harness.context.__agentboardTestHooks;
    hooks.state.token = 'token-1';
    hooks.state.projects = [{ id: 'project-1', slug: 'api-project', name: 'API Project' }];
    hooks.state.projectKey = 'api-project';
    harness.fetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => [{ id: '7', type: 'task.created', projectId: 'project-1' }],
    } as never);

    await hooks.loadEvents();

    expect(harness.fetch).toHaveBeenCalledWith(
      '/v1/events?since=0&project=project-1',
      { headers: { Authorization: 'Bearer token-1' } },
    );
    expect(harness.eventSources).toHaveLength(1);
    expect(harness.eventSources[0]?.url).toBe('/v1/events/stream?project=project-1&token=token-1&since=7');
  });
});

type ElementStub = {
  id: string;
  innerHTML: string;
  textContent: string;
  value: string;
  disabled: boolean;
  className: string;
  style: Record<string, unknown>;
  dataset: Record<string, string>;
  classList: {
    add: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
    toggle: ReturnType<typeof vi.fn>;
    contains: ReturnType<typeof vi.fn>;
  };
  appendChild: ReturnType<typeof vi.fn>;
  addEventListener: ReturnType<typeof vi.fn>;
  querySelector: ReturnType<typeof vi.fn>;
  querySelectorAll: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
  focus: ReturnType<typeof vi.fn>;
};

function loadPublicAppHarness() {
  const elements = new Map<string, ElementStub>();
  const eventSources: Array<{
    url: string;
    onopen?: () => void;
    onmessage: (event: { lastEventId?: string }) => void | Promise<void>;
    onerror?: () => void;
    close: ReturnType<typeof vi.fn>;
  }> = [];
  const dashboard = {
    generatedAt: '2026-06-25T12:00:00.000Z',
    metrics: {
      runsTotal: 3,
      runToPrRate: 0.5,
      verifyPassRate: 1,
      reopens: 0,
      usage: {
        runsReported: 1,
        tokens: { total: 100 },
        cost: { amount: 0.25, currency: 'USD', mixedCurrency: false },
        latencyMs: { average: 250 },
        byAgentProfile: [],
      },
    },
    taskStateCounts: [{ state: 'review', count: 2 }],
    recentRuns: [],
    verifyFailures: [],
    outboxIssues: [],
    syncIssues: [],
  };
  const fetch = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => dashboard,
  }));
  const context = {
    console,
    fetch,
    setTimeout,
    clearTimeout,
    localStorage: {
      getItem: vi.fn(() => ''),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    },
    document: {
      getElementById: (id: string) => getElement(elements, id),
      createElement: (tag: string) => ({ ...getElement(elements, tag), tagName: tag.toUpperCase() }),
      querySelectorAll: vi.fn(() => []),
      addEventListener: vi.fn(),
    },
    EventSource: class MockEventSource {
      url: string;
      onmessage: (event: { lastEventId?: string }) => void | Promise<void> = () => undefined;
      close = vi.fn();

      constructor(url: string) {
        this.url = url;
        eventSources.push(this);
      }
    },
    __agentboardTestHooks: undefined as unknown,
  };
  (context as Record<string, unknown>)['window'] = context;
  vm.runInNewContext(
    readFileSync(resolve(process.cwd(), 'packages/server/public/app.js'), 'utf8'),
    context,
  );
  return { context: context as typeof context & { __agentboardTestHooks: PublicDashboardHooks }, elements, eventSources, fetch };
}

interface PublicDashboardHooks {
  state: {
    token: string;
    projects: Array<{ id: string; slug: string; name: string }>;
    projectKey: string;
    activeTab: string;
    dashboardLastEventId: string | number;
  };
  loadDashboard(withStream: boolean): Promise<void>;
  loadEvents(): Promise<void>;
}

function getElement(elements: Map<string, ElementStub>, id: string): ElementStub {
  const existing = elements.get(id);
  if (existing) return existing;
  const el: ElementStub = {
    id,
    innerHTML: '',
    textContent: '',
    value: '',
    disabled: false,
    className: '',
    style: {},
    dataset: {},
    classList: {
      add: vi.fn(),
      remove: vi.fn(),
      toggle: vi.fn(),
      contains: vi.fn(() => false),
    },
    appendChild: vi.fn(),
    addEventListener: vi.fn(),
    querySelector: vi.fn(() => null),
    querySelectorAll: vi.fn(() => []),
    remove: vi.fn(),
    focus: vi.fn(),
  };
  elements.set(id, el);
  return el;
}
