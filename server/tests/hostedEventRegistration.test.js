import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import express from "express";
import { getEventRegistration, getPublicForm, listForms, setEventRegistration, submitForm } from "../controllers/formController.js";
import Event from "../models/Event.js";
import Form from "../models/Form.js";
import FormSubmission from "../models/FormSubmission.js";
import { adminFormRoutes } from "../routes/formRoutes.js";
import { isHostedEventOpen, withHostedEventRegistration } from "../utils/hostedEventRegistration.js";

const eventId = "507f1f77bcf86cd799439011";
const otherEventId = "507f1f77bcf86cd799439012";
const formId = "507f1f77bcf86cd799439013";
const otherFormId = "507f1f77bcf86cd799439014";
const clubId = "507f1f77bcf86cd799439015";
const slug = "form-123456789012345678901234";
const definition = {
  title: "Event signup", description: "", successMessage: "Thanks!",
  fields: [{ id: "name", type: "text", label: "Name", helpText: "", required: true, options: [] }],
};
const registrationForm = {
  _id: formId, slug, clubId: null, eventId, eventRegistration: true, status: "live",
  publishedVersion: 1, publishedDefinition: definition, revision: 5,
};

const publicEvent = {
  _id: eventId, status: "published", visibility: "public", scope: "iedc",
  startAt: new Date("2099-01-01T00:00:00Z"), registrationLink: "https://example.test/rsvp",
};
const query = (value) => ({ select() { return this; }, async lean() { return value; } });
const run = async (controller, body) => {
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
  };
  await controller({ params: { eventId, slug }, body }, res);
  return res;
};

test("event form picker lists only unbound or same-event forms as appropriate", async (t) => {
  const filters = [];
  t.mock.method(Form, "countDocuments", async () => 0);
  t.mock.method(Form, "find", (filter) => {
    filters.push(filter);
    return { ...query([]), sort() { return this; }, skip() { return this; }, limit() { return this; } };
  });
  const list = (forEvent) => listForms({ query: { forEvent, clubId: "organization", status: "live" } }, {
    json: (data) => data,
  });
  assert.deepEqual((await list("new")).forms, []);
  assert.deepEqual((await list(eventId)).forms, []);
  await assert.rejects(list("invalid"), { status: 400 });
  assert.deepEqual(filters, [
    { clubId: null, status: "live", eventId: null },
    { clubId: null, status: "live", $and: [{ $or: [{ eventId: null }, { eventId }] }] },
  ]);
});

test("hosted open state uses an inclusive end date and honors scope, status, and visibility", () => {
  const now = new Date("2026-12-13T09:00:00Z");
  const event = { ...publicEvent, startAt: new Date("2026-12-13T08:00:00Z"), endDate: now.toISOString() };
  assert.equal(isHostedEventOpen(registrationForm, event, now), true);
  assert.equal(isHostedEventOpen(registrationForm, event, Number(now) + 1), false);
  for (const changes of [{ status: "draft" }, { status: "cancelled" }, { visibility: "private" }, { scope: "club", club: clubId }]) {
    assert.equal(isHostedEventOpen(registrationForm, { ...event, ...changes }, now), false);
  }
  assert.equal(isHostedEventOpen(registrationForm, null, now), false);
});

test("public event enrichment batches attachments and keeps external compatibility", async (t) => {
  const externalOnly = { ...publicEvent, _id: otherEventId };
  let attached = { ...registrationForm };
  const lookup = t.mock.method(Form, "find", (filter) => {
    assert.deepEqual(filter, { eventId: { $in: [eventId, otherEventId] }, eventRegistration: true });
    return query(attached ? [attached] : []);
  });
  const events = [publicEvent, externalOnly];
  const [hosted, external] = await withHostedEventRegistration(events);
  assert.equal(lookup.mock.callCount(), 1);
  assert.deepEqual(hosted, { ...publicEvent, registrationSource: "form", registrationFormSlug: slug });
  assert.deepEqual(external, externalOnly);
  attached.status = "closed";
  const [closed] = await withHostedEventRegistration(events);
  assert.deepEqual(closed, { ...publicEvent, registrationSource: "form" });
  attached = null;
  assert.deepEqual(await withHostedEventRegistration(events), events);
});

test("admin attachment allows an existing draft event and respects ownership and selection state", async (t) => {
  let event = { ...publicEvent, status: "draft" };
  let current = null;
  let candidate = { ...registrationForm, eventId: null, eventRegistration: false };
  t.mock.method(Event, "findById", () => query(event));
  t.mock.method(Form, "findOne", () => query(current));
  t.mock.method(Form, "findById", () => query(candidate));
  t.mock.method(FormSubmission, "countDocuments", async () => 3);
  const update = t.mock.method(Form, "findOneAndUpdate", (filter, changes) => {
    assert.deepEqual(filter.$or, [{ eventId: null }, { eventId }]);
    assert.deepEqual(changes.$set, { eventId, eventRegistration: true });
    current = { ...candidate, ...changes.$set, revision: candidate.revision + 1 };
    return query(current);
  });
  const detach = t.mock.method(Form, "updateOne", (filter, changes) => {
    assert.deepEqual(filter, { _id: formId, eventId, eventRegistration: true, revision: current.revision });
    assert.deepEqual(changes.$set, { eventRegistration: false });
    candidate = { ...current, eventRegistration: false };
    current = null;
    return { matchedCount: 1 };
  });

  candidate.clubId = clubId;
  await assert.rejects(run(setEventRegistration, { formId, expectedFormId: null }), { status: 403 });
  candidate.clubId = null;
  candidate.eventId = otherEventId;
  await assert.rejects(run(setEventRegistration, { formId, expectedFormId: null }), { status: 409 });
  candidate.eventId = null;
  candidate.status = "draft";
  await assert.rejects(run(setEventRegistration, { formId, expectedFormId: null }), { status: 409 });
  candidate.status = "live";
  await assert.rejects(run(setEventRegistration, { formId, expectedFormId: otherFormId }), { status: 409 });

  const attached = await run(setEventRegistration, { formId, expectedFormId: null });
  assert.equal(attached.body.form.eventId, eventId);
  assert.equal(attached.body.form.responseCount, 3);
  assert.equal((await run(getEventRegistration)).body.form.id, formId);
  assert.equal((await run(setEventRegistration, { formId, expectedFormId: formId })).body.form.id, formId);
  await assert.rejects(run(setEventRegistration, { formId: otherFormId, expectedFormId: formId }), { status: 409 });
  assert.deepEqual((await run(setEventRegistration, { formId: null, expectedFormId: formId })).body, { form: null });
  assert.equal(candidate.eventId, eventId);
  assert.equal(detach.mock.callCount(), 1);
  assert.equal(update.mock.callCount(), 1);
  event = null;
  await assert.rejects(run(getEventRegistration), { status: 404 });
});

test("event forms reject direct-slug GET and POST when unavailable and guard detach during intake", async (t) => {
  let event = publicEvent;
  let form = { ...registrationForm };
  t.mock.method(Form, "findOne", () => query({ ...form }));
  t.mock.method(Event, "findById", () => query(event));
  const create = t.mock.method(FormSubmission, "create", async () => {});
  const body = { version: 1, answers: { name: "Ada" } };
  for (const unavailable of [
    null,
    { ...publicEvent, visibility: "private" },
    { ...publicEvent, status: "cancelled" },
    { ...publicEvent, status: "draft" },
    { ...publicEvent, endAt: new Date("2020-01-01T00:00:00Z") },
  ]) {
    event = unavailable;
    await assert.rejects(run(getPublicForm), { status: 410 });
    await assert.rejects(run(submitForm, body), { status: 410 });
  }
  event = publicEvent;
  form = { ...form, status: "closed" };
  await assert.rejects(run(getPublicForm), { status: 410 });
  form = { ...form, status: "live" };
  const { title, description, fields } = definition;
  assert.deepEqual((await run(getPublicForm)).body, {
    form: { slug, version: 1, definition: { title, description, fields, requireApproval: false } },
  });
  const update = t.mock.method(Form, "updateOne", async (filter) => {
    assert.equal(filter.eventId, eventId);
    assert.equal(filter.eventRegistration, true);
    assert.equal(filter.publishedVersion, 1);
    form.eventRegistration = false;
    return { matchedCount: 0 };
  });
  await assert.rejects(run(submitForm, body), { status: 410 });
  await assert.rejects(run(getPublicForm), { status: 410 });
  assert.equal(update.mock.callCount(), 1);
  assert.equal(create.mock.callCount(), 0);
});

test("event registration management routes deny users without superadmin privileges", async (t) => {
  const app = express();
  app.use(express.json(), (req, res, next) => {
    req.user = { role: "iedc_execom", permissions: ["events"] };
    next();
  }, adminFormRoutes);
  const event = t.mock.method(Event, "findById", () => { throw new Error("Must not query the event"); });
  const server = app.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const url = `http://127.0.0.1:${server.address().port}/event-registration/${eventId}`;
    for (const method of ["GET", "PUT"]) {
      const response = await fetch(url, { method });
      assert.equal(response.status, 403);
      await response.json();
    }
    assert.equal(event.mock.callCount(), 0);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
