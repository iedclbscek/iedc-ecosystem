import assert from 'node:assert/strict';
import test from 'node:test';
import { QueryClient } from '@tanstack/react-query';
import api from '../api/axios.js';
import { userDirectoryQuery } from '../api/adminService.js';

test('the user directory reuses fresh data only for the same account and refetches when invalidated or expired', async (t) => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, retry: false } } });
  const originalAdapter = api.defaults.adapter;
  let reads = 0;
  api.defaults.adapter = async config => {
    assert.equal(config.url, '/admin/users');
    assert.deepEqual(config.params, {});
    assert.ok(config.signal instanceof AbortSignal);
    return { data: { users: [{ _id: String(++reads) }] } };
  };
  t.after(() => {
    client.clear();
    api.defaults.adapter = originalAdapter;
  });

  const account = userDirectoryQuery('account-a');
  const initial = await client.fetchQuery(account);
  assert.equal(await client.fetchQuery(userDirectoryQuery('account-a')), initial);
  assert.equal(reads, 1);

  await client.fetchQuery(userDirectoryQuery('account-b'));
  assert.equal(reads, 2);
  assert.equal(client.getQueryData(account.queryKey), initial);

  await client.invalidateQueries({ queryKey: ['users'] });
  await client.fetchQuery(account);
  assert.equal(reads, 3);

  client.setQueryData(account.queryKey, initial, { updatedAt: Date.now() - 16_000 });
  await client.fetchQuery(account);
  assert.equal(reads, 4);
});
