import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

test('the home activities photograph is lazy and has small responsive variants', async () => {
  const app = new URL('../../', import.meta.url);
  const vite = await createServer({
    root: fileURLToPath(app),
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  });
  try {
    const { default: WhatWeDoSection } = await vite.ssrLoadModule('/src/components/home/WhatWeDoSection.jsx');
    const markup = renderToStaticMarkup(createElement(WhatWeDoSection));
    const image = markup.match(/<img\b[^>]*\balt="IEDC Activities"[^>]*>/)?.[0];
    assert.ok(image);
    assert.match(image, /\bloading="lazy"/);
    assert.doesNotMatch(markup, /<link\b[^>]*\brel="preload"[^>]*\bas="image"/);
    const candidates = image.match(/\bsrcSet="([^"]+)"/i)?.[1].split(', ');
    assert.deepEqual(candidates?.map(candidate => candidate.split(' ')[1]), ['640w', '1280w']);
    for (const candidate of candidates) {
      const [path] = candidate.split(' ');
      assert.ok((await stat(new URL(`public${path}`, app))).size < 300_000);
    }
  } finally {
    await vite.close();
  }
});
