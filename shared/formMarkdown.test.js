import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFormMarkdown, parseFormMarkdownInline } from './formMarkdown.js';

test('groups headings, soft line breaks, paragraphs and consecutive list items', () => {
  const source = '## Before you arrive\r\nBring your ID\r\nCheck in at reception\r\n\r\n- ID\r\n* Laptop\r\n3. Check in\r\n4. Find your seat\r\n\r\nThanks!';
  assert.deepEqual(parseFormMarkdown(source), [
    { type: 'heading', level: 2, text: 'Before you arrive' },
    { type: 'paragraph', text: 'Bring your ID\nCheck in at reception' },
    { type: 'ul', items: ['ID', 'Laptop'] },
    { type: 'ol', start: 3, items: ['Check in', 'Find your seat'] },
    { type: 'paragraph', text: 'Thanks!' },
  ]);
  assert.deepEqual(parseFormMarkdown('  \r\n'), []);
});

test('formats inline emphasis and code and accepts explicit web or email links', () => {
  assert.deepEqual(parseFormMarkdownInline('**Bring** *your* `<ID>`'), [
    { type: 'strong', text: 'Bring' },
    ' ',
    { type: 'em', text: 'your' },
    ' ',
    { type: 'code', text: '<ID>' },
  ]);
  assert.deepEqual(parseFormMarkdownInline('[Map](https://example.org/Room_(West)) [Site](http://example.org) [Email](mailto:team@example.org)'), [
    { type: 'link', text: 'Map', href: 'https://example.org/Room_(West)' },
    ' ',
    { type: 'link', text: 'Site', href: 'http://example.org/' },
    ' ',
    { type: 'link', text: 'Email', href: 'mailto:team@example.org' },
  ]);
});

test('keeps HTML, images and unsafe link destinations as literal text', () => {
  const literals = [
    '<img src="https://example.org/image.png" onerror="alert(1)">',
    '![Remote image](https://example.org/image.png)',
    '[Run](jAvAsCrIpT:alert(1))',
    '[Run](java\tscript:alert(1))',
    '[Run](javascript&#58;alert(1))',
    '[Data](data:text/html,content)',
    '[Implicit](//example.org)',
    '[Credentials](https://user:pass@example.org)',
    '[Empty](mailto:)',
  ];
  for (const source of literals) {
    assert.deepEqual(parseFormMarkdownInline(source), [source]);
  }
});
