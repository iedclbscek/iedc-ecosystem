import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';

let vite;
let api;
let ViewModeContext;

before(async () => {
  vite = await createServer({
    root: fileURLToPath(new URL('../../', import.meta.url)),
    configFile: false,
    logLevel: 'silent',
    esbuild: { jsx: 'automatic' },
    server: { middlewareMode: true, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  ({ default: api } = await vite.ssrLoadModule('/src/api/axios.js'));
  ({ ViewModeContext } = await vite.ssrLoadModule('/src/context/ViewModeContext.jsx'));
});

after(async () => vite?.close());

function browserLocation(t, href, isSecureContext = true) {
  globalThis.window = { location: new URL(href), isSecureContext };
  t.after(() => delete globalThis.window);
}

function stubApi(t, fetch) {
  const { adapter, baseURL, env } = api.defaults;
  t.after(() => Object.assign(api.defaults, { adapter, baseURL, env }));
  Object.assign(api.defaults, {
    adapter: 'fetch',
    baseURL: 'https://api.example.invalid/api',
    env: { ...env, fetch },
  });
}

function renderWorkspace(t, Page) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  t.after(() => client.clear());
  return {
    render: (value = { mode: 'iedc' }) => renderToStaticMarkup(
      createElement(QueryClientProvider, { client },
        createElement(MemoryRouter, null,
          createElement(ViewModeContext.Provider, { value }, createElement(Page)))),
    ),
    // Render discovers the component queries without mounting browser hooks.
    fetchRegistered: () => Promise.all(
      client.getQueryCache().getAll()
        .filter(query => query.state.status === 'pending')
        .map(query => client.fetchQuery(query.options)),
    ),
    refetchRegistered: () => client.refetchQueries({ type: 'all' }, { throwOnError: true }),
  };
}

test('dashboard requests the selected workspace and renders only the metrics it receives', async t => {
  const { default: Dashboard } = await vite.ssrLoadModule('/src/pages/Dashboard.jsx');
  const { render, fetchRegistered } = renderWorkspace(t, Dashboard);
  const activity = {
    start: '2026-11-01', end: '2026-11-03', previousTotal: 2,
    daily: [
      { date: '2026-11-01', count: 1 },
      { date: '2026-11-02', count: 3 },
      { date: '2026-11-03', count: 0 },
    ],
  };
  const requests = [];
  stubApi(t, async request => {
    const { pathname, searchParams } = new URL(request.url);
    assert.equal(pathname, '/api/admin/overview');
    requests.push(Object.fromEntries(searchParams));
    const club = searchParams.has('clubId');
    return Response.json({
      events: { published: 3, draft: 1, completed: 0, cancelled: 0 },
      students: club ? null : 27,
      newStudents: club ? null : 6,
      pending: club ? null : 2,
      upcoming: club ? [] : [{ _id: 'demo-day', title: 'Demo day', startAt: '2026-11-26T09:00:00Z', status: 'published' }],
      activity,
    });
  });

  assert.match(render(), /aria-label="Loading dashboard"/);
  await fetchRegistered();
  const organisation = render();
  assert.match(organisation, /aria-label="75% of workspace events have published status"/);
  assert.match(organisation, /href="\/events\?scope=iedc"/);
  assert.match(organisation, /href="\/registrations"/);
  assert.match(organisation, /href="\/first-year-reps\?status=Applied"/);
  assert.match(organisation, /<time dateTime="2026-11-26T09:00:00Z">/i);
  assert.match(organisation, /Demo day/);

  const club = { mode: 'club', clubId: 'robotics' };
  assert.match(render(club), /aria-label="Loading dashboard"/);
  await fetchRegistered();
  const scoped = render(club);
  assert.match(scoped, /href="\/events"/);
  assert.doesNotMatch(scoped, /Demo day|href="\/registrations"|href="\/first-year-reps/);
  assert.deepEqual(requests, [{ days: '30' }, { clubId: 'robotics', days: '30' }]);
});

test('dashboard handles empty activity and keeps loaded events when a refresh fails', async t => {
  const { default: Dashboard } = await vite.ssrLoadModule('/src/pages/Dashboard.jsx');
  const { render, fetchRegistered, refetchRegistered } = renderWorkspace(t, Dashboard);
  let fail = false;
  stubApi(t, async () => fail ? Response.json({}, { status: 503 }) : Response.json({
    events: { published: 1 }, students: null, newStudents: null, pending: null,
    upcoming: [{ _id: 'pending-date', title: 'Workshop awaiting a date' }],
    activity: { start: '2026-11-01', end: '2026-11-03', previousTotal: 0, daily: [] },
  }));

  render();
  await fetchRegistered();
  assert.match(render(), /No daily activity is available/);
  assert.match(render(), /Workshop awaiting a date/);
  assert.match(render(), /Date unavailable/);

  fail = true;
  await assert.rejects(refetchRegistered());
  const stale = render();
  assert.match(stale, /Showing the last loaded results/);
  assert.match(stale, /Workshop awaiting a date/);
});

test('settings reports the deployment API host and browser session capability', async t => {
  const { default: Settings } = await vite.ssrLoadModule('/src/pages/Settings.jsx');
  browserLocation(t, 'https://portal.example.invalid/settings');
  const { baseURL, withCredentials } = api.defaults;
  t.after(() => Object.assign(api.defaults, { baseURL, withCredentials }));

  api.defaults.baseURL = 'https://api.example.invalid/service/api';
  assert.equal(api.defaults.withCredentials, true);
  const secure = renderToStaticMarkup(createElement(Settings));
  assert.match(secure, /href="https:\/\/api\.example\.invalid\/docs"/);
  assert.match(secure, />https:\/\/api\.example\.invalid\/service\/api</);
  assert.match(secure, />https:\/\/portal\.example\.invalid</);
  assert.match(secure, />HTTPS</);
  assert.match(secure, />Yes<\/dd>/);
  assert.match(secure, />Include credentials</);

  globalThis.window = { location: new URL('http://portal.example.invalid/settings'), isSecureContext: false };
  Object.assign(api.defaults, { baseURL: '/api', withCredentials: false });
  const proxy = renderToStaticMarkup(createElement(Settings));
  assert.match(proxy, /href="http:\/\/portal\.example\.invalid\/docs"/);
  assert.match(proxy, />http:\/\/portal\.example\.invalid\/api</);
  assert.match(proxy, />No<\/dd>/);
  assert.match(proxy, />Omit credentials</);
});

for (const [year, page] of [['first', 'FirstYearReps'], ['second', 'SecondYearReps']]) {
  test(`${year}-year representative export waits for the selected list to load`, async t => {
    const { default: Representatives } = await vite.ssrLoadModule(`/src/pages/${page}.jsx`);
    const { render, fetchRegistered } = renderWorkspace(t, Representatives);
    browserLocation(t, `https://portal.example.invalid/${year}-year-reps?status=Applied`);
    stubApi(t, async request => {
      const { pathname, searchParams } = new URL(request.url);
      if (pathname === `/api/admin/${year}-year-reps/settings`) {
        return Response.json({ isOpen: year === 'first' });
      }
      assert.equal(pathname, `/api/admin/${year}-year-reps`);
      assert.equal(searchParams.get('status'), 'Applied');
      return Response.json({
        applications: [], departments: [], page: 1, pages: 1, limit: 20, total: 0,
        stats: { applied: 0, reviewed: 0, shortlisted: 0, interview: 0, selected: 0, rejected: 0, total: 0 },
      });
    });

    const exportButton = /<button([^>]*)>(?:(?!<\/button>).)*Export CSV<\/button>/;
    assert.match(exportButton.exec(render())?.[1] ?? '', /\bdisabled/);
    await fetchRegistered();
    const loaded = render();
    const exportAttributes = exportButton.exec(loaded)?.[1];
    assert.ok(exportAttributes, 'Export CSV action is rendered');
    assert.doesNotMatch(exportAttributes, /\bdisabled/);
    assert.match(loaded, year === 'first' ? /Close applications<\/button>/ : /Open applications<\/button>/);
  });
}
