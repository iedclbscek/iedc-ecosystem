import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import express from "express";
import mongoose from "mongoose";
import nodemailer from "nodemailer";
import Club from "../models/Club.js";
import Event from "../models/Event.js";
import Form from "../models/Form.js";
import FormSubmission from "../models/FormSubmission.js";
import { adminFormRoutes, publicFormRoutes } from "../routes/formRoutes.js";

const definition = {
  title: "Registration",
  description: "## Apply",
  successMessage: "**Confirmed**",
  redirectUrl: "https://example.test/invite",
  fields: [{ id: "name", type: "text", label: "Name", helpText: "", required: true, options: [] }],
};
const makeForm = (settings = {}) => Form.create({
  slug: `form-${new mongoose.Types.ObjectId()}`,
  status: "live",
  publishedVersion: 1,
  publishedDefinition: { ...definition, ...settings },
});
const mongoUri = process.env.FORMS_TEST_MONGO_URI || process.env.TEST_MONGO_URI;

test("Forms approvals and capacity against real MongoDB", { skip: !mongoUri }, async (t) => {
  const dbName = `forms_test_${randomUUID().replaceAll("-", "")}`;
  await mongoose.connect(mongoUri, { dbName, serverSelectionTimeoutMS: 5_000 });
  t.after(async () => {
    try {
      await mongoose.connection.dropDatabase();
    } finally {
      await mongoose.disconnect();
    }
  });
  await Promise.all([Form.init(), FormSubmission.init(), Event.init()]);
  const app = express();
  app.use(express.json());
  app.use("/public", publicFormRoutes);
  app.use("/admin", (req, res, next) => {
    if (req.get("X-Test-Admin") !== "true") return res.status(401).end();
    req.user = { role: "super_admin" };
    next();
  }, adminFormRoutes);
  app.use((error, req, res, next) => res.status(error.status ?? 500).json({ message: error.message }));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const request = async (path, method = "GET", body) => {
    const res = await fetch(origin + path, {
      method,
      headers: { "Content-Type": "application/json", "X-Test-Admin": "true" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, headers: res.headers, body: await res.json() };
  };
  const publicPath = (form) => `/public/${form.slug}`;
  const adminPath = (form) => `/admin/${form._id}`;
  const submit = (form, name) => request(`${publicPath(form)}/submissions`, "POST", {
    version: form.publishedVersion, answers: { name },
  });
  const receipt = (form, token) => request(`${publicPath(form)}/receipts/${token}`);
  const review = (form, response, status) => request(`${adminPath(form)}/responses/${response.id}`, "PATCH", { status });

  await t.test("a form template creates an independent unpublished draft in the requested workspace", async () => {
    const blank = await request("/admin", "POST", {});
    assert.equal(blank.status, 201);
    assert.equal(blank.body.form.draft.title, "Untitled form");
    assert.deepEqual(blank.body.form.draft.fields, []);
    assert.equal((await request("/admin", "POST", { templateId: "invalid" })).status, 400);
    const missingId = String(new mongoose.Types.ObjectId());
    assert.equal((await request("/admin", "POST", { templateId: missingId })).status, 404);

    const source = await makeForm();
    const sourceId = String(source._id);
    const club = await Club.create({ name: "Template destination workspace" });
    const draft = {
      ...definition,
      title: "Latest workshop draft",
      description: "## Updated questions",
      requireApproval: true,
      capacity: 4,
      fields: [
        { ...definition.fields[0], label: "Full name" },
        { id: "email", type: "email", label: "Email", helpText: "Your college email", required: true, options: [] },
      ],
      emailNotifications: {
        enabled: true, fieldId: "email",
        requested: { subject: "Request received", body: "Your request is pending." },
        going: { subject: "Approved", body: "Your seat is confirmed." },
        rejected: { subject: "Declined", body: "We could not offer a seat." },
      },
    };
    const saved = await request(adminPath(source), "PATCH", { revision: source.revision, definition: draft });
    assert.equal(saved.status, 200);
    const eventId = new mongoose.Types.ObjectId();
    await Form.updateOne({ _id: source._id }, { $set: { eventId, eventRegistration: true, intakeSequence: 1 } });
    await FormSubmission.create({ formId: source._id, version: 1, definition, answers: { name: "Historical applicant" } });
    const original = await Form.findById(sourceId).lean();
    assert.equal(original.publishedDefinition.title, definition.title);

    const unauthenticated = await fetch(origin + "/admin", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ templateId: sourceId }),
    });
    assert.equal(unauthenticated.status, 401);
    await unauthenticated.text();

    const created = await request("/admin", "POST", { clubId: String(club._id), templateId: sourceId });
    assert.equal(created.status, 201);
    const copy = created.body.form;
    assert.notEqual(copy.id, sourceId);
    assert.notEqual(copy.slug, source.slug);
    assert.equal(copy.clubId, String(club._id));
    assert.equal(copy.eventId, null);
    assert.equal(copy.status, "draft");
    assert.equal(copy.revision, 1);
    assert.equal(copy.publishedVersion, null);
    assert.equal(copy.responseCount, 0);
    assert.deepEqual(copy.draft, { ...saved.body.form.draft, title: `Copy of ${draft.title}` });
    const storedCopy = await Form.findById(copy.id).lean();
    assert.equal(storedCopy.eventRegistration, false);
    assert.equal(storedCopy.publishedDefinition, null);
    assert.equal(storedCopy.intakeSequence, 0);
    assert.equal(await FormSubmission.countDocuments({ formId: copy.id }), 0);
    assert.equal((await request(publicPath(copy))).status, 404);

    const edited = await request(adminPath(storedCopy), "PATCH", {
      revision: copy.revision, definition: { ...copy.draft, title: "Next workshop" },
    });
    assert.equal(edited.status, 200);
    assert.equal(edited.body.form.draft.title, "Next workshop");
    assert.deepEqual(await Form.findById(sourceId).lean(), original);
    assert.equal(await FormSubmission.countDocuments({ formId: sourceId }), 1);
  });

  await t.test("compact admin form views preserve filters and historical response fields", async () => {
    const draft = { ...definition, title: "Compact view workshop" };
    const form = await makeForm();
    await Form.updateOne({ _id: form._id }, { $set: { draft } });
    const historical = { ...definition, fields: [{ ...definition.fields[0], label: "Historical name" }] };
    const [legacy, approved] = await FormSubmission.create([
      { formId: form._id, version: 1, definition: historical, answers: { name: "First" },
        submittedAt: new Date("2025-01-01") },
      { formId: form._id, version: 1, definition: historical, answers: { name: "Second" }, status: "approved",
        submittedAt: new Date("2025-01-02"), receiptHash: "private",
        emailDelivery: { going: { state: "sending", updatedAt: new Date("2025-01-03"), claimId: "private" } } },
      { formId: form._id, version: 1, definition: historical, answers: { name: "Third" }, status: "pending" },
    ]);

    const list = "/admin?search=Compact%20view&status=live&forEvent=new&clubId=organization";
    const responseList = `${adminPath(form)}/responses?status=approved&limit=1`;
    const anonymous = await fetch(origin + list + "&view=summary");
    assert.equal(anonymous.status, 401);
    await anonymous.text();

    const fullList = await request(list);
    assert.equal(fullList.status, 200);
    const [fullForm] = fullList.body.forms;
    assert.equal(fullForm.id, String(form._id));
    assert.equal(fullForm.responseCount, 3);
    assert.equal(fullForm.draft.description, definition.description);
    const summary = await request(list + "&view=summary");
    assert.deepEqual(summary.body, { ...fullList.body, forms: [{ ...fullForm, draft: { title: draft.title } }] });

    const calls = [];
    const originalDebug = mongoose.get("debug");
    mongoose.set("debug", (collection, method) => {
      if (collection === FormSubmission.collection.name) calls.push(method);
    });
    try {
      const picker = await request(list + "&view=picker");
      assert.equal(picker.status, 200);
      const [item] = picker.body.forms;
      assert.equal(item.id, fullForm.id);
      assert.deepEqual(item.draft, { title: draft.title });
      assert.equal(item.eventId, null);
      assert.equal(Object.hasOwn(item, "responseCount"), false);
      assert.deepEqual(calls, []);

      const compact = await request(responseList + "&view=review");
      assert.equal(compact.status, 200);
      assert.equal(calls.filter((method) => method === "countDocuments").length, 1);
      calls.length = 0;
      const pending = await request(`${adminPath(form)}/responses?status=pending&view=review`);
      assert.equal(pending.status, 200);
      assert.equal(pending.body.total, 1);
      assert.equal(pending.body.approvedCount, 2);
      assert.equal(calls.filter((method) => method === "countDocuments").length, 2);

      const full = await request(responseList);
      const [response] = full.body.responses;
      assert.equal(response.id, String(approved._id));
      assert.equal(response.definition.description, definition.description);
      assert.deepEqual(compact.body, {
        ...full.body,
        responses: [{ ...response, definition: {
          title: historical.title, fields: [{ id: "name", label: "Historical name" }],
        } }],
      });
      assert.deepEqual(compact.body.responses[0].emailDelivery.going, {
        state: "sending", updatedAt: "2025-01-03T00:00:00.000Z",
      });
      assert.equal(Object.hasOwn(compact.body.responses[0], "receiptHash"), false);
      assert.equal(compact.body.total, 2);
      assert.equal(compact.body.approvedCount, 2);
      const secondPage = await request(responseList + "&view=review&page=2");
      assert.equal(secondPage.body.responses[0].id, String(legacy._id));
      assert.equal(secondPage.body.responses[0].status, "approved");

      const fullDetail = await request(adminPath(form));
      assert.equal(fullDetail.status, 200);
      const { responseCount, ...editorForm } = fullDetail.body.form;
      assert.equal(responseCount, 3);
      assert.equal(editorForm.draft.description, definition.description);
      assert.deepEqual(editorForm.draft.fields, definition.fields);

      calls.length = 0;
      const editorPath = (action = "") => adminPath(form) + action + "?view=editor";
      const detail = await request(editorPath());
      assert.equal(detail.status, 200);
      assert.deepEqual(detail.body.form, editorForm);

      const saved = await request(editorPath(), "PATCH", {
        revision: editorForm.revision,
        definition: { ...draft, title: "Updated workshop" },
      });
      assert.equal(saved.status, 200);
      assert.equal(saved.body.form.draft.title, "Updated workshop");
      const published = await request(editorPath("/publish"), "POST", { revision: saved.body.form.revision });
      assert.equal(published.status, 200);
      assert.equal(published.body.form.publishedVersion, editorForm.publishedVersion + 1);
      const closed = await request(editorPath("/close"), "POST", { revision: published.body.form.revision });
      assert.equal(closed.status, 200);
      assert.equal(closed.body.form.status, "closed");
      for (const result of [saved, published, closed]) {
        assert.equal(Object.hasOwn(result.body.form, "responseCount"), false);
        assert.deepEqual(result.body.form.draft.fields, definition.fields);
      }
      assert.deepEqual(calls, []);
    } finally {
      mongoose.set("debug", originalDebug);
    }
  });

  await t.test("parallel public writes contest the last seat after a legacy response", async () => {
    const form = await makeForm({ capacity: 2 });
    await FormSubmission.create({ formId: form._id, version: 1, definition, answers: { name: "Historical" } });
    const results = await Promise.all(Array.from({ length: 8 }, (_, index) => submit(form, `Person ${index}`)));
    assert.equal(results.filter(({ status }) => status === 201).length, 1);
    for (const result of results) {
      if (result.status === 201) {
        assert.deepEqual(result.body, { success: true, status: "approved", message: "**Confirmed**", redirectUrl: definition.redirectUrl });
      } else {
        assert.equal(result.status, 409);
        assert.equal(result.body.code, "FORM_FULL");
      }
    }
    const responses = await FormSubmission.find({ formId: form._id }).sort({ seatOrdinal: 1 }).lean();
    assert.deepEqual(responses.map(({ status, seatOrdinal }) => [status, seatOrdinal]), [[undefined, undefined], ["approved", 2]]);
    const full = await request(publicPath(form));
    assert.equal(full.status, 409);
    assert.equal(full.body.code, "FORM_FULL");
    const list = await request(`${adminPath(form)}/responses?status=approved`);
    assert.equal(list.body.approvedCount, 2);
    assert.deepEqual(list.body.responses.map(({ status }) => status), ["approved", "approved"]);

    const saved = await request(adminPath(form), "PATCH", {
      revision: form.revision, definition: { ...definition, capacity: 1 },
    });
    assert.equal(saved.status, 200);
    const publish = await request(`${adminPath(form)}/publish`, "POST", { revision: saved.body.form.revision });
    assert.equal(publish.status, 409);
    const editorPublish = await request(`${adminPath(form)}/publish?view=editor`, "POST", {
      revision: saved.body.form.revision,
    });
    assert.deepEqual(editorPublish.body, publish.body);
    assert.equal(editorPublish.status, 409);
    assert.equal((await Form.findById(form._id).lean()).publishedDefinition.capacity, 2);
  });

  await t.test("reviews contend for one seat, preserve failed requests and keep receipts private", async () => {
    const form = await makeForm({ capacity: 1, requireApproval: true });
    const saved = await request(adminPath(form), "PATCH", {
      revision: form.revision,
      definition: { ...definition, redirectUrl: "https://example.test/draft", successMessage: "# Private draft" },
    });
    assert.equal(saved.status, 200);
    const get = await request(publicPath(form));
    assert.deepEqual(get.body.form.definition, {
      title: definition.title, description: definition.description, fields: definition.fields, requireApproval: true,
    });
    const applicants = ["Ada", "Curie", "Grace"];
    const pending = await Promise.all(applicants.map((name) => submit(form, name)));
    const tokens = new Map();
    for (let index = 0; index < pending.length; index += 1) {
      const result = pending[index];
      assert.equal(result.status, 201);
      const token = result.body.receiptToken;
      assert.match(token, /^[A-Za-z0-9_-]{43}$/);
      tokens.set(applicants[index], token);
      assert.deepEqual(result.body, { success: true, status: "pending", receiptToken: token });
      const resultReceipt = await receipt(form, token);
      assert.deepEqual(resultReceipt.body, { status: "pending" });
      assert.match(resultReceipt.headers.get("cache-control"), /no-store/);
      assert.equal(resultReceipt.headers.get("x-robots-tag"), "noindex, nofollow");
      assert.equal(resultReceipt.headers.get("referrer-policy"), "no-referrer");
      const stored = await FormSubmission.findOne({ formId: form._id, "answers.name": applicants[index] }).select("+receiptHash").lean();
      assert.equal(stored.receiptHash, createHash("sha256").update(token).digest("hex"));
      assert.equal(stored.seatOrdinal, undefined);
    }
    assert.equal((await receipt(await makeForm(), pending[0].body.receiptToken)).status, 404);
    assert.equal((await receipt(form, "x".repeat(43))).status, 404);

    const published = await request(`${adminPath(form)}/publish`, "POST", { revision: saved.body.form.revision });
    assert.equal(published.status, 200);
    const capacitySaved = await request(adminPath(form), "PATCH", {
      revision: published.body.form.revision,
      definition: { ...definition, capacity: 1, requireApproval: true, redirectUrl: "https://example.test/new" },
    });
    assert.equal(capacitySaved.status, 200);
    const capacityPublished = await request(`${adminPath(form)}/publish`, "POST", { revision: capacitySaved.body.form.revision });
    assert.equal(capacityPublished.status, 200);
    const list = await request(`${adminPath(form)}/responses?status=pending`);
    assert.equal(list.body.approvedCount, 0);
    assert.equal(list.body.responses.length, 3);
    assert.ok(list.body.responses.every((response) => !("receiptHash" in response) && !("receiptToken" in response)));
    const results = await Promise.all(list.body.responses.map((response) => review(form, response, "approved")));
    assert.equal(results.filter(({ status }) => status === 200).length, 1);
    assert.equal(results.filter(({ status, body }) => status === 409 && body.code === "FORM_FULL").length, 2);
    const winner = results.find(({ status }) => status === 200).body.response;
    const [toDecline, stillPending] = list.body.responses.filter(({ id }) => id !== winner.id);
    const winnerToken = tokens.get(winner.answers.name);
    assert.deepEqual((await receipt(form, winnerToken)).body, {
      status: "approved", message: definition.successMessage, redirectUrl: definition.redirectUrl,
    });
    assert.equal((await review(form, winner, "approved")).status, 200);
    assert.equal((await review(form, winner, "declined")).status, 409);
    assert.equal((await review(form, toDecline, "declined")).status, 200);
    assert.equal((await review(form, toDecline, "approved")).status, 409);
    assert.deepEqual((await receipt(form, tokens.get(toDecline.answers.name))).body, { status: "declined" });
    assert.deepEqual((await receipt(form, tokens.get(stillPending.answers.name))).body, { status: "pending" });
    const current = await Form.findById(form._id).lean();
    const denied = await submit(current, "New person");
    assert.equal(denied.status, 409);
    assert.equal(denied.body.code, "FORM_FULL");

    const event = { _id: new mongoose.Types.ObjectId(), status: "published", visibility: "public", scope: "iedc" };
    await Event.collection.insertOne(event);
    await Form.updateOne({ _id: form._id }, { status: "closed", eventId: event._id, eventRegistration: true });
    assert.equal((await receipt(form, winnerToken)).body.redirectUrl, definition.redirectUrl);
    await Event.collection.updateOne({ _id: event._id }, { $set: { visibility: "private" } });
    assert.deepEqual((await receipt(form, winnerToken)).body, { status: "approved" });
    await Event.collection.deleteOne({ _id: event._id });
    assert.deepEqual((await receipt(form, winnerToken)).body, { status: "approved" });
    await Event.collection.insertOne(event);
    await Form.updateOne({ _id: form._id }, { eventRegistration: false });
    assert.deepEqual((await receipt(form, winnerToken)).body, { status: "approved" });
  });

  await t.test("concurrent approval of the same response is idempotent at capacity", async () => {
    const form = await makeForm({ capacity: 1, requireApproval: true });
    assert.equal((await submit(form, "Ada")).status, 201);
    const { body: { responses: [response] } } = await request(`${adminPath(form)}/responses`);
    const reviewed = await Promise.all(Array.from({ length: 4 }, () => review(form, response, "approved")));
    assert.ok(reviewed.every(({ status, body }) => status === 200 && body.response.id === response.id));
    const records = await FormSubmission.find({ formId: form._id }).lean();
    assert.equal(records.length, 1);
    assert.equal(records[0].seatOrdinal, 1);
  });

  await t.test("notification routes use versioned templates and retry only the current outcome", async (t) => {
    const settings = {
      JWT_SECRET: "form-email-test-secret",
      EMAIL_USER: "sender@example.test",
      EMAIL_PASS: "form-email-test-password",
      EMAIL_FROM: "sender@example.test",
      FORMS_PUBLIC_ORIGIN: "https://forms.example.test",
    };
    const original = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
    Object.assign(process.env, settings);
    t.after(() => {
      for (const [key, value] of Object.entries(original)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    });
    const messages = [];
    let failRequested = true;
    t.mock.method(nodemailer, "createTransport", () => ({
      async sendMail(message) {
        messages.push(message);
        if (failRequested && message.subject === "Requested Registration") throw new Error("synthetic SMTP failure");
      },
    }));
    const emailNotifications = {
      enabled: true,
      fieldId: "email",
      requested: {
        subject: "Requested {{formTitle}}",
        body: "Your request is under review. [Bad](https://example.invalid/?return={{statusLink}}) [Check]({{statusLink}})",
      },
      going: { subject: "Going {{formTitle}}", body: "[View your status]({{statusLink}})" },
      rejected: { subject: "Rejected {{formTitle}}", body: "Your request was declined." },
    };
    const fields = [
      ...definition.fields,
      { id: "email", type: "email", label: "Email", helpText: "", required: true, options: [] },
    ];
    const form = await makeForm({ requireApproval: true, fields, emailNotifications });
    const submitEmail = (target, name, email) => request(`${publicPath(target)}/submissions`, "POST", {
      version: target.publishedVersion, answers: { name, email },
    });
    const responses = async (target) => (await request(`${adminPath(target)}/responses`)).body.responses;
    const retry = (target, response) => request(`${adminPath(target)}/responses/${response.id}/retry-email`, "POST");
    const get = await request(publicPath(form));
    assert.equal(Object.hasOwn(get.body.form.definition, "emailNotifications"), false);
    assert.equal((await submitEmail(form, "Invalid", "invalid@-example.test")).status, 422);
    assert.equal(messages.length, 0);

    const pending = await submitEmail(form, "Ada", " ADA@Example.test ");
    assert.equal(pending.status, 201);
    const token = pending.body.receiptToken;
    assert.deepEqual((await receipt(form, token)).body, { status: "pending" });
    assert.equal(messages[0].to, "ada@example.test");
    assert.ok(messages[0].html.includes(`https://forms.example.test/forms/${form.slug}/status/${token}`));
    assert.ok(messages[0].html.includes(`href="https://forms.example.test/forms/${form.slug}/status/${token}"`));
    assert.doesNotMatch(messages[0].html, /href="https:\/\/example\.invalid\//);
    let [response] = await responses(form);
    assert.equal(response.emailDelivery.requested.state, "failed");
    assert.equal(Object.hasOwn(response, "receiptHash"), false);
    assert.equal(Object.hasOwn(response.emailDelivery.requested, "claimId"), false);
    assert.equal((await retry(await makeForm(), response)).status, 404);

    failRequested = false;
    await Promise.all([retry(form, response), retry(form, response)]);
    [response] = await responses(form);
    assert.equal(response.emailDelivery.requested.state, "sent");
    assert.equal(messages.filter(({ subject }) => subject === "Requested Registration").length, 2);

    const saved = await request(adminPath(form), "PATCH", {
      revision: form.revision,
      definition: { ...definition, title: "Version two", fields, requireApproval: true, emailNotifications },
    });
    assert.equal(saved.status, 200);
    assert.equal((await request(`${adminPath(form)}/publish`, "POST", { revision: saved.body.form.revision })).status, 200);
    await Promise.all([review(form, response, "approved"), review(form, response, "approved")]);
    [response] = await responses(form);
    assert.equal(response.status, "approved");
    assert.equal(response.emailDelivery.going.state, "sent");
    assert.equal(messages.filter(({ subject }) => subject === "Going Registration").length, 1);
    assert.equal((await receipt(form, token)).body.redirectUrl, definition.redirectUrl);
    const retried = await retry(form, response);
    assert.deepEqual(retried.body.response, response);
    assert.equal(messages.length, 3);

    const current = await Form.findById(form._id).lean();
    assert.equal((await submitEmail(current, "Grace", "grace@example.test")).status, 201);
    const rejected = (await responses(form)).find(({ status }) => status === "pending");
    const declined = await review(form, rejected, "declined");
    assert.equal(declined.body.response.emailDelivery.rejected.state, "sent");
    assert.equal(messages.at(-1).subject, "Rejected Version two");

    const automatic = await makeForm({ fields, emailNotifications });
    const confirmed = await submitEmail(automatic, "Lin", "lin@example.test");
    assert.equal(confirmed.status, 201);
    assert.equal(confirmed.body.status, "approved");
    const [autoResponse] = await responses(automatic);
    assert.equal(autoResponse.emailDelivery.going.state, "sent");
    const autoToken = /\/status\/([A-Za-z0-9_-]{43})/.exec(messages.at(-1).html)[1];
    assert.equal((await receipt(automatic, autoToken)).body.status, "approved");
  });
});
