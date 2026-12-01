import test from 'node:test';
import assert from 'node:assert/strict';
import { getNexusCatalogue, getNexusEvents, getNexusPage, getNexusTeam } from './nexusService.js';
test('a detail withdrawal after catalogue load never restores a legacy page',async()=>{
 const original=globalThis.fetch;
 globalThis.fetch=async url=>String(url).endsWith('/nexus')?{ok:true,json:async()=>({pages:[],withdrawn:[]})}:{ok:false,status:404,json:async()=>({withdrawn:true,message:'Withdrawn'})};
 try {await assert.rejects(getNexusPage('gdg'),error=>error.status===404&&error.withdrawn===true);}finally{globalThis.fetch=original;}
});
test('only an explicit legacy detail response permits static fallback',async()=>{
 const original=globalThis.fetch;
 globalThis.fetch=async url=>String(url).endsWith('/nexus')?{ok:true,json:async()=>({pages:[],withdrawn:[]})}:{ok:false,status:404,json:async()=>({legacy:true})};
 try {const data=await getNexusPage('gdg');assert.equal(data.slug,'gdg');assert.equal(data.clubId,null);}finally{globalThis.fetch=original;}
});
test('prototype names are not legacy pages',async()=>{
 const original=globalThis.fetch;
 globalThis.fetch=async url=>String(url).endsWith('/nexus')?{ok:true,json:async()=>({pages:[],withdrawn:[]})}:{ok:false,status:404,json:async()=>({legacy:true})};
 try {await assert.rejects(getNexusPage('constructor'),error=>error.status===404);}finally{globalThis.fetch=original;}
});
test('live team uses the published slug endpoint and propagates its safe people response',async()=>{
 const {getNexusTeam}=await import('./nexusService.js');
 const original=globalThis.fetch;let requested;
 const people=[{name:'Club lead',role:'Lead',image:'',url:''}];
 globalThis.fetch=async url=>{requested=url;return {ok:true,json:async()=>({people})};};
 try {assert.deepEqual(await getNexusTeam('example-club'),people);assert.match(requested,/\/api\/public\/nexus\/example-club\/team$/);}finally{globalThis.fetch=original;}
});

test('published Nexus pages need one request and no directory round trip', async () => {
 const original = globalThis.fetch; const requests = [];
 globalThis.fetch = async url => { requests.push(String(url)); return {ok:true,json:async()=>({slug:'gdg',page:{card:{title:'GDG'}},clubId:'club'})}; };
 try {const data=await getNexusPage('gdg');assert.equal(data.slug,'gdg');assert.equal(requests.length,1);assert.match(requests[0],/\/nexus\/gdg$/);} finally {globalThis.fetch=original;}
});

test('Nexus reads bypass responses cached for the admin origin', async () => {
 const original=globalThis.fetch;
 globalThis.fetch=async(_url,options)=>{assert.equal(options.cache,'no-store');return {ok:true,json:async()=>({pages:[],withdrawn:[],order:[]})};};
 try {await getNexusCatalogue();} finally {globalThis.fetch=original;}
});

test('published Nexus directory cards respect display order and exclude withdrawn clubs', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    pages: [
      { slug: 'gdg', card: { title: 'Updated Developer Club', summary: 'Build together', cover: '/gdg.webp' } },
      { slug: 'robotics-lab', card: { title: 'Robotics Lab' } },
    ],
    withdrawn: ['gdg'],
    order: ['robotics-lab'],
  }));

  const { communities, withdrawn } = await getNexusCatalogue();
  assert.deepEqual(communities[0], {
    id: 'robotics-lab', path: '/nexus/robotics-lab', name: 'Robotics Lab', description: '', cover: '',
  });
  assert.ok(communities.length > 1, 'unmodified legacy communities are still listed');
  assert.equal(communities.some(community => community.id === 'gdg'), false);
  assert.deepEqual(withdrawn, ['gdg']);
});

test('a Nexus community requests only its own events and passes the cancellation signal', async t => {
  const controller = new AbortController();
  const events = [{ _id: 'event-1', title: 'Robotics Workshop', location: 'Innovation Lab' }];
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input, 'https://iedc.example.invalid');
    assert.equal(url.pathname, '/api/events');
    assert.equal(url.searchParams.get('clubId'), 'robotics & electronics');
    assert.equal(url.searchParams.get('limit'), '12');
    assert.equal(options.signal, controller.signal);
    return Response.json({ events });
  });

  assert.deepEqual(await getNexusEvents('robotics & electronics', controller.signal), events);
});

test('a withdrawn page never falls back, even when also marked legacy', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ legacy: true, withdrawn: true }, { status: 404 }));
  await assert.rejects(getNexusPage('gdg'), error => error.status === 404 && error.withdrawn);
});

test('missing or inconsistent Nexus responses fail visibly while empty feeds remain valid', async t => {
  let body;
  t.mock.method(globalThis, 'fetch', async () => Response.json(body));

  body = { slug: 'another-club', page: {} };
  await assert.rejects(getNexusPage('gdg'), /could not load/i);
  body = { slug: 'gdg', page: null };
  await assert.rejects(getNexusPage('gdg'), /could not load/i);
  body = {};
  await assert.rejects(getNexusCatalogue(), /could not load/i);
  await assert.rejects(getNexusEvents('club'), /could not load/i);
  await assert.rejects(getNexusTeam('gdg'), /could not load/i);
  body = { events: [], people: [] };
  assert.deepEqual(await getNexusEvents('club'), []);
  assert.deepEqual(await getNexusTeam('gdg'), []);
});
