import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

test('an empty or failed later events page offers a route back to earlier events', async () => {
  const vite = await createServer({
    root: fileURLToPath(new URL('../..', import.meta.url)),
    configFile: false,
    appType: 'custom',
    esbuild: { jsx: 'automatic' },
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  });
  try {
    const { EventPagination } = await vite.ssrLoadModule('/src/pages/Events.jsx');
    const props = { hasEvents: false, onPage() {}, label: 'events', busy: false };
    for (const data of [undefined, { page: 1, totalPages: 1, total: 20 }]) {
      const markup = renderToStaticMarkup(createElement(EventPagination, { ...props, data, requestedPage: 2 }));
      assert.match(markup, /This page is unavailable/);
      assert.match(markup, /<button type="button" aria-label="Previous events page" class=/);
      assert.match(markup, /aria-label="Next events page" disabled/);
    }
    assert.equal(renderToStaticMarkup(createElement(EventPagination, { ...props, requestedPage: 1 })), '');
  } finally {
    await vite.close();
  }
});
