import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import axios from 'axios';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';

const apiUrl = 'https://iedc.example.invalid';
const email = 'student@example.invalid';
let vite;

before(async () => {
  vite = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    configFile: false,
    envFile: false,
    appType: 'custom',
    define: { 'import.meta.env.VITE_API_URL': JSON.stringify(apiUrl) },
    esbuild: { jsx: 'automatic' },
    // Shared JSX outside this workspace must use the app's React instance.
    resolve: { dedupe: ['react'] },
    // Match Node's ESM resolution for Router so fixtures share its router context.
    ssr: { resolve: { externalConditions: ['node', 'module-sync'] } },
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  });
});

after(async () => {
  await vite?.close();
});

async function render(path, props = {}) {
  const { default: Component } = await vite.ssrLoadModule(`/src/${path}.jsx`);
  return renderToStaticMarkup(createElement(MemoryRouter, null, createElement(Component, props)));
}

function recordHttp(t, client, replies) {
  const original = client.defaults.adapter;
  t.after(() => { client.defaults.adapter = original; });
  const requests = [];
  client.defaults.adapter = async config => {
    const data = replies[requests.length];
    requests.push({
      url: axios.getUri(config),
      method: config.method,
      body: config.data && JSON.parse(config.data),
      authorization: config.headers.get('Authorization'),
    });
    return { status: 200, data, headers: {}, config };
  };
  return requests;
}

test('public navigation links to the main sections and the membership form', async () => {
  const markup = await render('components/layout/Navbar');
  const destinations = [...markup.matchAll(/<a\b[^>]*href="([^"]+)"/g)].map(match => match[1]);
  for (const url of ['/', '/about', '/events', '/team', '/nexus', '/register']) {
    assert.ok(destinations.includes(url), `Navigation is missing ${url}`);
  }
  assert.match(markup, /aria-label="Open navigation" aria-expanded="false" aria-controls="mobile-navigation"/);
});

test('the event preview links to registration only while it is open', async () => {
  const event = {
    _id: 'workshop-1',
    title: 'Design Workshop',
    startAt: new Date(Date.now() + 86_400_000).toISOString(),
    registrationUrl: 'https://events.example.invalid/signup',
  };
  const markup = await render('components/ui/EventDetailModal', { event, isOpen: true });
  assert.match(markup, /<h2[^>]*>Design Workshop<\/h2>/);
  assert.match(markup, /href="\/events\/workshop-1"/);
  assert.match(markup, /href="https:\/\/events\.example\.invalid\/signup"[^>]*>Register now/);

  const closed = await render('components/ui/EventDetailModal', {
    event: { ...event, isRegistrationOpen: false },
    isOpen: true,
  });
  assert.doesNotMatch(closed, /events\.example\.invalid\/signup/);
});

test('a published Nexus page renders member links and omits hidden sections', async () => {
  const page = {
    hero: { title: 'Robotics Community' },
    containers: [
      {
        id: 'public',
        title: 'Public team',
        widgets: [
          { id: 'intro', type: 'text', settings: { body: 'Join our **weekly lab**.' } },
          { id: 'people', type: 'people', settings: { people: [
            { name: 'Ada Rao', role: 'Lead', url: '/team/ada', github: 'https://github.com/ada' },
          ] } },
          { id: 'demo', type: 'custom', settings: { title: 'Lab demo', html: '<p>Demo</p>' } },
        ],
      },
      {
        id: 'hidden',
        hidden: true,
        title: 'Planning notes',
        widgets: [{ id: 'notes', type: 'text', settings: { body: 'Unpublished notes' } }],
      },
    ],
  };
  const markup = await render('components/community/PublishedClubPage', { page });
  assert.match(markup, /<h1>Robotics Community<\/h1>/);
  assert.match(markup, /href="\/nexus"[^>]*>/);
  assert.match(markup, /<strong>weekly lab<\/strong>/);
  assert.match(markup, /href="\/team\/ada"[^>]*>Ada Rao<\/a>/);
  assert.match(markup, /href="https:\/\/github\.com\/ada"[^>]*aria-label="Ada Rao on GitHub"/);
  assert.match(markup, /<iframe[^>]*title="Lab demo" sandbox="allow-scripts" referrerPolicy="no-referrer"/i);
  assert.doesNotMatch(markup, /Planning notes|Unpublished notes/);
});

test('membership registration starts at email verification', async () => {
  const markup = await render('pages/RegistrationPage');
  assert.match(markup, /<input[^>]*name="email"[^>]*>/);
  assert.match(markup, /<button[^>]*disabled=""[^>]*>Request verification code<\/button>/);
  assert.doesNotMatch(markup, /<input[^>]*name="admissionNo"/);
});

test('membership signup sends a registration OTP and includes its verified token in the application', async t => {
  const { registrationApi, sendRegistrationOtp, verifyRegistrationOtp, submitRegistration } =
    await vite.ssrLoadModule('/src/services/registrationService.js');
  const verification = { success: true, message: 'OTP verified', otpToken: 'verified-email' };
  const registered = {
    success: true, message: 'Registration completed', membershipId: 'IEDC-1001',
    accessCode: 'example-code', userType: 'student', emailSent: true,
  };
  const requests = recordHttp(t, registrationApi, [
    { success: true, sent: true },
    verification,
    registered,
  ]);
  const application = {
    firstName: 'Ada', lastName: 'Rao', email, admissionNo: 'AB123', phone: '9876543210',
    department: 'CSE', yearOfJoining: '2025', motivation: 'Learn robotics', referralCode: 'DREAMITDOIT',
  };

  assert.deepEqual(await sendRegistrationOtp(email), { success: true, sent: true });
  const result = await verifyRegistrationOtp({ email, otp: '123456' });
  assert.deepEqual(result, verification);
  assert.deepEqual(await submitRegistration({ ...application, otpToken: result.otpToken }), registered);
  assert.deepEqual(requests, [
    { url: `${apiUrl}/api/public/send-otp`, method: 'post', body: { email, purpose: 'registration' }, authorization: undefined },
    { url: `${apiUrl}/api/public/verify-otp`, method: 'post', body: { email, otp: '123456' }, authorization: undefined },
    { url: `${apiUrl}/api/registrations`, method: 'post', body: { ...application, otpToken: 'verified-email' }, authorization: undefined },
  ]);
});

test('membership submission preserves the existing membership ID on a duplicate response', async t => {
  const { registrationApi, submitRegistration } = await vite.ssrLoadModule('/src/services/registrationService.js');
  const data = { message: 'Already registered', membershipId: 'IEDC-1001' };
  const original = registrationApi.defaults.adapter;
  t.after(() => { registrationApi.defaults.adapter = original; });
  registrationApi.defaults.adapter = async () => {
    const error = new Error('Request failed');
    error.response = { status: 409, data };
    throw error;
  };

  await assert.rejects(submitRegistration({ email }), { message: 'Already registered', status: 409, data });
});

for (const [year, loadingMessage] of [
  ['first', /aria-busy="true" aria-label="Checking application status"/],
  ['second', /role="status"[^>]*>Checking application status/],
]) {
  test(`${year}-year representative applications wait for availability before offering verification`, async () => {
    const page = year === 'first' ? 'FirstYearRepresentativesPage' : 'SecondYearRepresentativesPage';
    const markup = await render(`pages/${page}`);
    assert.match(markup, loadingMessage);
    assert.doesNotMatch(markup, /Verify Membership|Confirm OTP/);
  });

  test(`${year}-year representative verification and applications use the correct endpoints and token`, async t => {
    const path = year === 'first' ? 'firstYearRepService' : 'secondYearRepService';
    const service = await vite.ssrLoadModule(`/src/services/${path}.js`);
    const getStatus = year === 'first' ? service.getFirstYearRepStatus : service.getSecondYearRepStatus;
    const membershipId = 'IEDC-1001';
    const profile = {
      name: 'Ada Rao', email, admissionNumber: 'AB123', department: 'CSE', semester: 'S3',
      class: 'CSE A', phone: '9876543210',
    };
    const answers = {
      motivation: 'Help students try robotics for the first time.',
      teamworkInitiative: 'We combined our project groups to run a demo together.',
      representativeIdea: 'Host a short prototyping session before each lab.',
    };
    const otpSent = { success: true, message: 'OTP sent to your registered email.' };
    const verified = { success: true, otpToken: 'verified-member', profile };
    const application = {
      success: true, message: 'Application submitted successfully', applicationId: 'application-1',
    };
    const base = `${apiUrl}/api/${year}-year-representatives`;
    const requests = recordHttp(t, axios, [{ isOpen: true }, otpSent, verified, { profile }, application]);

    assert.deepEqual(await getStatus(), { isOpen: true });
    assert.deepEqual(await service.requestVerification(membershipId, email), otpSent);
    const verification = await service.verifyOtp(membershipId, email, '123456');
    assert.deepEqual(verification, verified);
    assert.deepEqual(await service.getProfile(verification.otpToken), { profile });
    assert.deepEqual(await service.submitApplication(verification.otpToken, profile, answers), application);
    assert.deepEqual(requests, [
      { url: `${base}/status`, method: 'get', body: undefined, authorization: undefined },
      { url: `${base}/request-verification`, method: 'post', body: { membershipId, email }, authorization: undefined },
      { url: `${base}/verify-otp`, method: 'post', body: { membershipId, email, otp: '123456' }, authorization: undefined },
      { url: `${base}/profile`, method: 'get', body: undefined, authorization: 'Bearer verified-member' },
      { url: `${base}/apply`, method: 'post', body: { profile, answers }, authorization: 'Bearer verified-member' },
    ]);
  });
}
