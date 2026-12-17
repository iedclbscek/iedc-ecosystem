import assert from 'node:assert/strict';
import test from 'node:test';
import {
  findMakerspaceMember,
  getMakerspaceVisitorStatus,
  recordMakerspaceVisit,
  recordMakerspaceVisitorVisit,
} from './makerspaceService.js';

test('public Makerspace requests send flat fields without credentials or query parameters', async t => {
  const payload = { currentStatus: 'IN' };
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json(payload));
  const identifier = 'ADM+2026 & 01';
  const token = 'a'.repeat(64);
  const confirmation = 'test-confirmation';
  const visitor = { token, action: 'IN', visitorType: 'guest', name: 'A + B', organisation: 'Café & Co' };
  const requests = [
    [() => findMakerspaceMember(identifier), 'lookup', { identifier }],
    [() => recordMakerspaceVisit(identifier, 'IN', confirmation), 'visit', { identifier, action: 'IN', confirmation }],
    [() => getMakerspaceVisitorStatus(token), 'visitor/status', { token }],
    [() => recordMakerspaceVisitorVisit({ ...visitor, optional: null, absent: undefined }), 'visitor/visit', visitor],
  ];

  for (const [index, [submit, path, fields]] of requests.entries()) {
    assert.deepEqual(await submit(), payload);
    const [url, options] = fetchMock.mock.calls[index].arguments;
    assert.equal(url, `/api/makerspace/${path}`);
    assert.equal(options.method, 'POST');
    assert.equal(options.credentials, 'omit');
    assert.ok(options.signal instanceof AbortSignal);
    assert.ok(options.body instanceof URLSearchParams);
    const request = new Request(new URL(url, 'http://localhost'), options);
    assert.match(request.headers.get('Content-Type'), /^application\/x-www-form-urlencoded\b/);
    assert.deepEqual(Object.fromEntries(await request.formData()), fields);
  }
});

test('Makerspace retry errors preserve status, code and Retry-After precedence', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json(
    { code: 'TRY_AGAIN', retryAfterSeconds: 9 },
    { status: 429, headers: { 'Retry-After': '2' } },
  ));

  await assert.rejects(
    findMakerspaceMember('IEDC-DEMO'),
    { status: 429, code: 'TRY_AGAIN', retryAfter: 2 },
  );
});
