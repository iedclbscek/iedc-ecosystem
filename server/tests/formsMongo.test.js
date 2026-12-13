import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import express from "express";
import mongoose from "mongoose";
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
});
