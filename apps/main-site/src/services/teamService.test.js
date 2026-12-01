import assert from 'node:assert/strict';
import test from 'node:test';
import publicApi from './publicApi.js';
import { getTeamPreview, getTeamRoster, getTeamYears } from './teamService.js';

test('the homepage takes up to four leaders from the inline published roster', async t => {
  const roster = [
    { id: 'lead', roleTitle: 'Technology Lead' },
    { id: 'member', roleTitle: 'Contributor' },
    { id: 'president', roleTitle: 'President' },
    { id: 'ceo', roleTitle: 'CEO', user: { name: 'Published Name' } },
    { id: 'nodal', roleTitle: 'Nodal Officer' },
    { id: 'chief', roleTitle: 'Chief Operating Officer' },
    { id: 'another-nodal', roleTitle: 'Nodal Officer' },
    { id: 'another-lead', roleTitle: 'Community Lead' },
  ];
  const request = t.mock.method(publicApi, 'get', async () => ({ data: { years: [2026, 2025], roster } }));
  const members = await getTeamPreview();

  assert.deepEqual(members.map(member => member.id), ['nodal', 'ceo', 'chief', 'lead']);
  assert.equal(members[1].name, 'Published Name');
  assert.equal(request.mock.callCount(), 1);
  assert.deepEqual(request.mock.calls[0].arguments[1].params, { includeRoster: true });
});

test('a published empty inline roster remains empty', async t => {
  const request = t.mock.method(publicApi, 'get', async () => ({ data: { years: ['2026'], roster: [] } }));

  assert.deepEqual(await getTeamPreview(), []);
  assert.equal(request.mock.callCount(), 1);
});

test('the legacy fallback requests the newest published year and uses its exact roster', async t => {
  const request = t.mock.method(publicApi, 'get', async (url) => (
    url.endsWith('/years')
      ? { data: { data: [2024, 2026, 2025] } }
      : {
        data: {
          years: [
            { year: '2024', members: [{ id: 'past', role: 'CEO' }] },
            { year: '2026', members: [{ _id: 'current', role: 'CEO' }] },
          ],
        },
      }
  ));

  assert.deepEqual((await getTeamPreview()).map(member => member.id), ['current']);
  assert.deepEqual(request.mock.calls[1].arguments[1].params, { year: '2026' });
});

test('a missing requested year never displays another year’s roster', async t => {
  t.mock.method(publicApi, 'get', async () => ({
    data: { years: [{ year: '2024', members: [{ id: 'past', role: 'CEO' }] }] },
  }));

  assert.deepEqual(await getTeamRoster('2026'), []);
});

test('unreadable roster responses fail instead of appearing empty', async t => {
  t.mock.method(publicApi, 'get', async () => ({ data: {} }));

  await assert.rejects(getTeamYears, /team years/i);
  await assert.rejects(() => getTeamRoster('2026'), /team roster/i);
});

test('the roster offers profiles only for entries with IDs and fills blank labels', async t => {
  t.mock.method(publicApi, 'get', async () => ({
    data: { years: ['2026'], roster: [
      null, { name: 'No profile' }, { id: 'current', name: ' ', role: ' ', linkedin: 'linkedin.com/in/member', twitter: 42 },
    ] },
  }));
  const { roster } = await getTeamYears();

  assert.deepEqual(roster.map(({ id, name, role }) => ({ id, name, role })), [
    { id: 'current', name: 'Unknown', role: 'Member' },
  ]);
  assert.equal(roster[0].linkedin, 'https://linkedin.com/in/member');
  assert.equal(roster[0].twitter, '');
});
