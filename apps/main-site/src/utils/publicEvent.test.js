import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizePublicEvent, publicEventRegistration } from './publicEvent.js';

const now = new Date('2026-11-19T10:00:00Z');
const published = {
  title: 'Workshop',
  club: { name: 'Innovation Club' },
  status: 'published',
  startAt: '2026-11-20T08:30:00Z',
  registrationLink: 'forms.gle/fixture',
  posterUrl: '/poster.webp',
};
const registration = fields => publicEventRegistration(normalizePublicEvent({ ...published, ...fields }), now);

test('modern public events use the club, poster and actual schedule', () => {
  const event = normalizePublicEvent(published);
  assert.equal(event.category, 'Innovation Club');
  assert.equal(event.image, '/poster.webp');
  assert.equal(event.date.toISOString(), '2026-11-20T08:30:00.000Z');
  assert.equal(event.endDate, null);
  assert.equal(normalizePublicEvent({ createdAt: published.startAt }).date, null);
});

test('a future admin-authored event with a registration URL accepts registration', () => {
  assert.equal(registration({}).registrationHref, 'https://forms.gle/fixture');
  assert.equal(registration({}).isOpen, true);
  assert.equal(registration({ registrationLink: '', registrationUrl: 'https://example.org/apply' }).isOpen, true);
});

test('closed, full, past, cancelled and invalid-link events do not offer registration', () => {
  for (const fields of [
    { isRegistrationOpen: false }, { isFull: true }, { isPast: true }, { status: 'cancelled' },
    { endAt: '2026-11-18T10:00:00Z' }, { registrationDeadline: '2026-11-18T10:00:00Z' },
    { registrationLink: 'broken link' }, { registrationLink: 'data:text/plain,test' },
  ]) assert.equal(registration(fields).isOpen, false, JSON.stringify(fields));
});

test('legacy event dates, images and external registration links remain supported', () => {
  const event = normalizePublicEvent({
    date: '2026-11-20', time: 'Afternoon', image: '/legacy.jpg', venue: 'Hall', isRegistrationOpen: true,
    registrationUrl: 'https://example.org/legacy-registration',
  });
  assert.equal(event.time, 'Afternoon');
  assert.equal(event.image, '/legacy.jpg');
  assert.equal(event.location, 'Hall');
  assert.equal(publicEventRegistration(event, now).isOpen, true);
  assert.equal(registration({ registrationLink: 'mailto:events@example.org' }).registrationHref, 'mailto:events@example.org');
});

test('only real poster URLs render; missing or placeholder data posters are omitted', () => {
 for (const posterUrl of [undefined, '', 'data:image/svg+xml,<svg>Mock Cloudinary Upload</svg>', 'javascript:alert(1)']) {
  assert.equal(normalizePublicEvent({posterUrl}).image,null);
 }
 assert.equal(normalizePublicEvent({posterUrl:'https://res.cloudinary.com/example/image/upload/poster.jpg'}).image,'https://res.cloudinary.com/example/image/upload/poster.jpg');
 assert.equal(normalizePublicEvent({posterUrl:'data:image/svg+xml,mock',image:'/uploaded.jpg'}).image,'/uploaded.jpg');
});

test('a legacy open flag never offers unsupported internal enrollment', () => {
  for (const fields of [
    {}, { registrationLink: '', registrationUrl: '' },
    { registrationLink: '   ' }, { registrationUrl: 'broken link' },
    { externalLink: 'https://example.org/event-information' },
  ]) {
    const event = normalizePublicEvent({
      startAt: '2026-11-20T08:30:00Z', isRegistrationOpen: true, ...fields,
    });
    const result = publicEventRegistration(event, now);
    assert.equal(result.registrationHref, '', JSON.stringify(fields));
    assert.equal(result.isOpen, false, JSON.stringify(fields));
  }
});

test('hosted registration takes precedence while View More keeps its external link', () => {
  const externalLink = 'https://example.org/event-details';
  const hosted = registration({ registrationSource: 'form', registrationFormSlug: 'form-a12b', externalLink });
  assert.equal(hosted.registrationHref, '/forms/form-a12b');
  assert.equal(hosted.isHosted, true);
  assert.equal(hosted.isOpen, true);
  assert.equal(hosted.externalHref, externalLink);

  const external = registration({
    registrationSource: 'external',
    registrationFormSlug: 'form-a12b',
    registrationLink: '',
    registrationUrl: 'https://example.org/legacy-registration',
    externalLink,
  });
  assert.equal(external.registrationHref, 'https://example.org/legacy-registration');
  assert.equal(external.isHosted, false);
  assert.equal(external.isOpen, true);
  assert.equal(external.externalHref, externalLink);
});

test('unavailable hosted registration never exposes a legacy signup URL', () => {
  const externalLink = 'https://example.org/event-details';
  for (const fields of [
    { registrationFormSlug: undefined },
    { registrationFormSlug: '../../legacy' },
    { registrationFormSlug: 'form-a12b?redirect=evil' },
    { registrationFormSlug: 'form-a12b#fragment' },
    { registrationFormSlug: 'form-a12b\n' },
    { isRegistrationOpen: false },
    { isFull: true },
    { status: 'cancelled' },
    { endAt: '2026-11-18T10:00:00Z' },
    { registrationDeadline: '2026-11-18T10:00:00Z' },
  ]) {
    const result = registration({
      registrationSource: 'form',
      registrationFormSlug: 'form-a12b',
      registrationUrl: 'https://example.org/legacy-alternate',
      externalLink,
      ...fields,
    });
    assert.equal(result.registrationHref, '', JSON.stringify(fields));
    assert.equal(result.isHosted, true, JSON.stringify(fields));
    assert.equal(result.isOpen, false, JSON.stringify(fields));
    assert.equal(result.externalHref, externalLink, JSON.stringify(fields));
  }
});
