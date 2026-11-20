import assert from 'node:assert/strict';
import test from 'node:test';
import api from './axios.js';
import * as admin from './adminService.js';
import * as auth from './authService.js';

function captureRequests(t, respond = () => Response.json({ ok: true })) {
  const { adapter, baseURL, env } = api.defaults;
  const requests = [];
  t.after(() => Object.assign(api.defaults, { adapter, baseURL, env }));

  api.defaults.baseURL = 'https://api.example.invalid/api';
  api.defaults.adapter = 'fetch';
  api.defaults.env = {
    ...env,
    fetch: async request => {
      const { pathname, searchParams } = new URL(request.url);
      requests.push({
        route: `${request.method} ${pathname}`,
        ...(searchParams.size && { query: Object.fromEntries(searchParams) }),
        ...(request.body && { body: await request.json() }),
      });
      return respond(request);
    },
  };
  return requests;
}

test('admin authentication uses the cookie session for sign-in, identity, and sign-out', async t => {
  const user = {
    id: 'member-1', name: 'Anu Joseph', email: 'anu@example.invalid', membershipId: 'MEM-001',
    role: 'super_admin', portalAccessEnabled: true, permissions: [], websiteProfile: null, workspaces: [],
    portalRole: 'super_admin', isClubLead: false, canUseIedc: true,
  };
  const requests = captureRequests(t, request => {
    assert.equal(request.credentials, 'include');
    return Response.json(request.url.endsWith('/logout') ? { message: 'Logged out' } : user);
  });

  assert.deepEqual(await auth.login({ membershipId: 'MEM-001', password: 'test-password' }), user);
  assert.deepEqual(await auth.me(), user);
  assert.deepEqual(await auth.logout(), { message: 'Logged out' });

  assert.deepEqual(requests, [
    { route: 'POST /api/admin/auth/login', body: { membershipId: 'MEM-001', password: 'test-password' } },
    { route: 'GET /api/admin/auth/me' },
    { route: 'POST /api/admin/auth/logout' },
  ]);
});

test('password setup sends the invitation in the body and surfaces validation failures', async t => {
  const message = 'Password setup link is invalid or expired';
  const requests = captureRequests(t, () => Response.json({ message }, { status: 400 }));
  const body = { userId: 'member-1', token: 'test-invitation', password: 'test-password' };
  await assert.rejects(auth.setPassword(body), ({ response }) => {
    assert.equal(response?.status, 400);
    assert.deepEqual(response.data, { message });
    return true;
  });
  assert.deepEqual(requests, [{ route: 'POST /api/admin/auth/set-password', body }]);
});

test('member filtering, edits, and deletions keep the selected registration type', async t => {
  const requests = captureRequests(t);
  await admin.fetchMembers({ page: 2, search: 'Anu Joseph', memberType: 'staff' });
  await admin.updateMember({ id: 'staff-1', memberType: 'staff', updateData: { name: 'Anu Joseph' } });
  await admin.deleteMember({ id: 'guest-1', memberType: 'guest' });

  assert.deepEqual(requests, [
    { route: 'GET /api/admin/registrations', query: { page: '2', limit: '10', search: 'Anu Joseph', memberType: 'staff' } },
    { route: 'PATCH /api/admin/registrations/staff-1', query: { memberType: 'staff' }, body: { name: 'Anu Joseph' } },
    { route: 'DELETE /api/admin/registrations/guest-1', query: { memberType: 'guest' } },
  ]);
});

test('event filters and writes distinguish global and club workspaces', async t => {
  const requests = captureRequests(t);
  await admin.fetchEvents('  Demo day  ', { page: 2, limit: 5, scope: 'iedc' });
  await admin.createEvent({ title: 'Demo day', registrationLink: 'https://example.invalid/signup' });
  await admin.fetchClubEvents({ clubId: 'robotics', search: '  Workshop  ', limit: 3 });
  await admin.updateClubEvent({
    clubId: 'robotics',
    eventId: 'workshop',
    registrationUrl: '',
    coordinatorUserIds: [],
  });
  await admin.deleteClubEvent({ clubId: 'robotics', eventId: 'workshop' });

  assert.deepEqual(requests, [
    { route: 'GET /api/admin/events', query: { search: 'Demo day', page: '2', limit: '5', scope: 'iedc' } },
    {
      route: 'POST /api/admin/events',
      body: {
        title: 'Demo day',
        registrationUrl: 'https://example.invalid/signup',
        registrationLink: 'https://example.invalid/signup',
      },
    },
    { route: 'GET /api/admin/clubs/robotics/events', query: { search: 'Workshop', limit: '3' } },
    { route: 'PATCH /api/admin/clubs/robotics/events/workshop', body: { registrationUrl: '', coordinatorUserIds: [] } },
    { route: 'DELETE /api/admin/clubs/robotics/events/workshop' },
  ]);
});

test('club access edits can revoke sign-in, event grants, and page grants', async t => {
  const requests = captureRequests(t);
  await admin.updateClubPortalMember({
    clubId: 'robotics',
    userId: 'lead-1',
    portalAccessEnabled: false,
    permissions: [],
    pagePermissions: [],
  });
  await admin.updateClub({ id: 'robotics', memberRegistrationIds: [] });

  assert.deepEqual(requests, [
    {
      route: 'PATCH /api/admin/clubs/robotics/portal-members/lead-1',
      body: { portalAccessEnabled: false, permissions: [], pagePermissions: [] },
    },
    { route: 'PATCH /api/admin/clubs/robotics', body: { memberRegistrationIds: [] } },
  ]);
});

test('website team entries can be reordered and self-edited with the invitation token', async t => {
  const requests = captureRequests(t);
  await admin.reorderWebsiteTeamEntries({ year: '2026', orderedIds: ['entry-2', 'entry-1'] });
  await admin.fetchWebsiteTeamEntrySelf({ token: 'test-invite+token' });
  await admin.updateWebsiteTeamEntrySelf({ token: 'test-invite+token', linkedin: '', imageUrl: '' });

  assert.deepEqual(requests, [
    { route: 'POST /api/admin/team/entries/reorder', body: { category: 'execom', year: '2026', orderedIds: ['entry-2', 'entry-1'] } },
    { route: 'GET /api/public/team-entry/self', query: { token: 'test-invite+token' } },
    { route: 'POST /api/public/team-entry/self', query: { token: 'test-invite+token' }, body: { linkedin: '', imageUrl: '' } },
  ]);
});

test('Nexus draft and publication calls send the current revision and surface a conflict', async t => {
  const requests = captureRequests(t, request => {
    if (request.url.endsWith('/publish')) return Response.json({ message: 'Page changed' }, { status: 409 });
    return Response.json({ page: { revision: 4 } });
  });
  const draft = { card: { title: 'Robotics' }, hero: { title: 'Robotics' }, containers: [] };
  const saved = await admin.saveClubPage('robotics', { expectedRevision: 3, draft });
  assert.equal(saved.page.revision, 4);
  await assert.rejects(admin.publishClubPage('robotics', saved.page.revision), ({ response }) => {
    assert.equal(response?.status, 409);
    assert.deepEqual(response.data, { message: 'Page changed' });
    return true;
  });

  assert.deepEqual(requests, [
    { route: 'PUT /api/admin/clubs/robotics/page/draft', body: { expectedRevision: 3, draft } },
    { route: 'POST /api/admin/clubs/robotics/page/publish', body: { expectedRevision: 4 } },
  ]);
});

test('Nexus can withdraw a page and reconnect its public URL while preserving directory order', async t => {
  const order = ['robotics-club', 'design-club'];
  const requests = captureRequests(t, request => {
    if (request.url.endsWith('/unpublish')) return Response.json({ page: { slug: 'robotics', revision: 5, published: null } });
    if (request.url.endsWith('/public-binding')) return Response.json({ page: { slug: 'robotics-club', revision: 6, published: null } });
    return Response.json({ order });
  });
  const withdrawn = await admin.unpublishClubPage('robotics', 4);
  await admin.bindClubPage('robotics', { slug: 'robotics-club', expectedRevision: withdrawn.page.revision });
  assert.deepEqual(await admin.saveNexusOrder(order), { order });

  assert.deepEqual(requests, [
    { route: 'POST /api/admin/clubs/robotics/page/unpublish', body: { expectedRevision: 4 } },
    { route: 'PATCH /api/admin/clubs/robotics/public-binding', body: { slug: 'robotics-club', expectedRevision: 5 } },
    { route: 'PUT /api/admin/nexus/order', body: { order: ['robotics-club', 'design-club'] } },
  ]);
});

test('event poster uploads send the owning club and retain the returned public ID', async t => {
  const uploaded = {
    url: 'https://res.cloudinary.com/example/image/upload/robotics/poster.jpg',
    publicId: 'robotics/poster',
  };
  const requests = captureRequests(t, () => Response.json(uploaded));
  const source = 'data:image/jpeg;base64,dGVzdA==';
  assert.deepEqual(await admin.uploadCloudinaryImage({ source, purpose: 'club_event', clubId: 'robotics' }), uploaded);

  assert.deepEqual(requests, [
    { route: 'POST /api/admin/uploads/cloudinary', body: { source, purpose: 'club_event', clubId: 'robotics' } },
  ]);
});

test('first-year and second-year representative applications use separate filters and settings', async t => {
  const requests = captureRequests(t);
  const filters = { page: 2, search: 'Anu', department: 'CSE', status: 'shortlisted' };
  await admin.fetchFirstYearReps(filters);
  await admin.fetchSecondYearReps(filters);
  await admin.updateFirstYearRep('first-1', { status: 'shortlisted' });
  await admin.updateSecondYearRep('second-1', { status: 'shortlisted' });
  await admin.updateFirstYearRepsSettings({ isOpen: false });
  await admin.updateSecondYearRepsSettings({ isOpen: false });

  const query = { page: '2', search: 'Anu', department: 'CSE', status: 'shortlisted' };
  assert.deepEqual(requests, [
    { route: 'GET /api/admin/first-year-reps', query: { ...query, limit: '20', sort: '-submittedAt' } },
    { route: 'GET /api/admin/second-year-reps', query },
    { route: 'PATCH /api/admin/first-year-reps/first-1', body: { status: 'shortlisted' } },
    { route: 'PATCH /api/admin/second-year-reps/second-1', body: { status: 'shortlisted' } },
    { route: 'PATCH /api/admin/first-year-reps/settings', body: { isOpen: false } },
    { route: 'PATCH /api/admin/second-year-reps/settings', body: { isOpen: false } },
  ]);
});

test('Makerspace sends distinct attendance and access changes with the selected membership ID', async t => {
  const requests = captureRequests(t);
  const member = { membershipId: 'MEM-001' };
  await admin.checkInMember({ ...member, action: 'IN' });
  await admin.forceCheckOutMember(member.membershipId);
  await admin.banMembershipId(member.membershipId);
  await admin.unbanMembershipId(member.membershipId);
  await admin.getCheckInHistory(2, 10, { ...member, action: 'OUT' });

  assert.deepEqual(requests, [
    { route: 'POST /api/makerspace/checkin', body: { membershipId: 'MEM-001', action: 'IN' } },
    { route: 'POST /api/makerspace/checkout', body: { membershipId: 'MEM-001' } },
    { route: 'POST /api/makerspace/ban', body: { membershipId: 'MEM-001' } },
    { route: 'POST /api/makerspace/unban', body: { membershipId: 'MEM-001' } },
    { route: 'GET /api/makerspace/history', query: { page: '2', limit: '10', membershipId: 'MEM-001', action: 'OUT' } },
  ]);
});

test('email center sends distinct recipient modes and retains partial delivery results', async t => {
  const partial = {
    mode: 'list', total: 2, sent: 1, failed: 1,
    failures: [{ email: 'failed@example.invalid', reason: 'Delivery failed' }],
  };
  const delivered = { mode: 'all', total: 1, sent: 1, failed: 0, failures: [] };
  const requests = captureRequests(t, () => Response.json(requests.at(-1).body.sendTo === 'all' ? delivered : partial));
  const recipients = [
    { email: 'anu@example.invalid', data: { name: 'Anu' } },
    { email: 'failed@example.invalid', data: { name: 'Jo' } },
  ];
  assert.deepEqual(await admin.sendBulkEmailTemplate({
    id: 'template-1', sendTo: 'all', filters: { department: 'CSE' },
  }), delivered);
  assert.deepEqual(await admin.sendBulkEmailTemplate({ id: 'template-1', sendTo: 'list', recipients }), partial);

  assert.deepEqual(requests, [
    { route: 'POST /api/admin/email/templates/template-1/bulk', body: { sendTo: 'all', filters: { department: 'CSE' } } },
    { route: 'POST /api/admin/email/templates/template-1/bulk', body: { sendTo: 'list', recipients } },
  ]);
});
