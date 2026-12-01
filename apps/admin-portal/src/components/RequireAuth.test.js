import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';

let vite;
let RequireAuth;

before(async () => {
  vite = await createServer({
    root: fileURLToPath(new URL('../../', import.meta.url)),
    configFile: false,
    logLevel: 'silent',
    esbuild: { jsx: 'automatic' },
    server: { middlewareMode: true, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  ({ default: RequireAuth } = await vite.ssrLoadModule('/src/components/RequireAuth.jsx'));
});

after(async () => vite?.close());

const queryKey = ['me'];

function workspace(t) {
  const client = new QueryClient({ defaultOptions: { queries: { retryOnMount: false, staleTime: Infinity } } });
  t.after(() => client.clear());
  return {
    client,
    render: () => renderToStaticMarkup(createElement(QueryClientProvider, { client },
      createElement(MemoryRouter, null,
        createElement(RequireAuth, null, createElement('p', null, 'Protected workspace'))))),
  };
}

test('a cold session check renders loading feedback before opening the workspace', t => {
  const { client, render } = workspace(t);
  assert.match(render(), /aria-label="Checking your session"/);
  client.setQueryData(queryKey, { id: 'test-member' });
  assert.match(render(), /Protected workspace/);
});

test('a service failure offers retry while an expired session or access revocation hides the workspace', async t => {
  const { client, render } = workspace(t);
  for (const status of [503, 401, 403]) {
    client.removeQueries({ queryKey });
    const error = Object.assign(new Error('Session request failed'), { response: { status } });
    await assert.rejects(client.fetchQuery({ queryKey, retry: false, queryFn: () => Promise.reject(error) }), error);
    const markup = render();
    assert.doesNotMatch(markup, /Protected workspace/);
    if (status === 503) assert.match(markup, /Try again/);
    else assert.doesNotMatch(markup, /Try again/);
  }
});

test('an open workspace survives a transient recheck failure but closes after access is revoked', async t => {
  const { client, render } = workspace(t);
  client.setQueryData(queryKey, { id: 'test-member' });
  for (const status of [503, 403]) {
    const error = Object.assign(new Error('Session recheck failed'), { response: { status } });
    await assert.rejects(client.fetchQuery({ queryKey, staleTime: 0, retry: false, queryFn: () => Promise.reject(error) }), error);
    if (status === 503) assert.match(render(), /Protected workspace/);
    else assert.doesNotMatch(render(), /Protected workspace/);
  }
});
