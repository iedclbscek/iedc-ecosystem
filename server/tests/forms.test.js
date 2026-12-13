import assert from "node:assert/strict";
import test from "node:test";
import Form from "../models/Form.js";
import FormSubmission from "../models/FormSubmission.js";
import { getPublicForm, publishForm, saveFormDraft, submitForm } from "../controllers/formController.js";
import { formCsvRows } from "../utils/formCsv.js";
import { validateAnswers, validateDefinition } from "../utils/formValidation.js";

const oid = "507f1f77bcf86cd799439011";
const slug = "form-123456789012345678901234";
const field = (id, type, options = []) => ({
  id, type, options, label: id, helpText: "", required: true,
});
const definition = {
  title: "Registration",
  description: "",
  successMessage: "Thank you",
  fields: [field("name", "text"), field("interests", "checkbox", ["Arts", "Sports"])],
};

const leanResult = (value) => ({ select() { return this; }, async lean() { return value; } });

async function run(controller, { params = { id: oid, slug }, body } = {}) {
  const res = {
    statusCode: 200,
    status(value) { this.statusCode = value; return this; },
    json(value) { this.body = value; return this; },
  };
  await controller({ params, body }, res);
  return res;
}

test("draft validation preserves stable IDs and publication rejects incomplete definitions", () => {
  const incomplete = {
    ...definition,
    fields: [{ ...definition.fields[1], options: ["Arts", " Arts ", ""] }, definition.fields[0]],
  };
  assert.deepEqual(validateDefinition(incomplete).fields.map(({ id }) => id), ["interests", "name"]);
  assert.throws(() => validateDefinition(incomplete, { publish: true }), /distinct, nonempty/);
  assert.throws(() => validateDefinition({ ...definition, fields: [field("__proto__", "text")] }), /valid ID/);
  assert.throws(() => validateDefinition({ ...definition, fields: [field("toString", "text")] }), /valid ID/);
  assert.throws(() => validateDefinition({ ...definition, fields: Array(31).fill(field("x", "text")) }), /30 fields/);
  assert.throws(() => validateDefinition({ ...definition, fields: [field("x", "text"), field("x", "text")] }), /unique/);
});

test("intake checks types, required values, known IDs, dates, numbers, and allowed choices", () => {
  const schema = {
    ...definition,
    fields: [...definition.fields, field("date", "date"), field("number", "number"), field("email", "email")],
  };
  const invalid = validateAnswers(schema, {
    name: " ", interests: ["Arts", "Arts"], date: "2026-02-30", number: "Infinity", email: "wrong",
  });
  assert.deepEqual(Object.keys(invalid.errors), ["name", "interests", "date", "number", "email"]);
  assert.equal(validateAnswers(schema, JSON.parse('{"__proto__":{"name":"A"}}')).malformed, true);
  assert.equal(validateAnswers(schema, { ghost: "A" }).malformed, true);
  assert.equal(validateAnswers(schema, { name: " ".repeat(501) }).errors.name, "Enter a valid answer within the length limit.");
  const valid = { name: "Ada", interests: ["Arts"], date: "2024-02-29", number: "1.25", email: "a@example.test" };
  assert.deepEqual({ ...validateAnswers(schema, valid).answers }, valid);
});

test("publish writes a versioned snapshot and a stale draft update fails", async (t) => {
  const snapshot = { _id: oid, slug, revision: 2, publishedVersion: 3, draft: definition, status: "live" };
  t.mock.method(Form, "findById", () => leanResult(snapshot));
  t.mock.method(Form, "exists", async () => ({ _id: oid }));
  t.mock.method(FormSubmission, "countDocuments", async () => 7);
  const update = t.mock.method(Form, "findOneAndUpdate", (query, changes) => {
    if (query.revision !== snapshot.revision) return leanResult(null);
    assert.deepEqual(query, { _id: oid, revision: 2 });
    assert.deepEqual(changes.$set.publishedDefinition, validateDefinition(definition));
    assert.equal(changes.$set.publishedVersion, 4);
    return leanResult({ ...snapshot, ...changes.$set, revision: 3 });
  });
  const published = await run(publishForm, { body: { revision: 2 } });
  assert.equal(published.body.form.publishedVersion, 4);
  assert.equal(published.body.form.responseCount, 7);
  assert.equal(Object.hasOwn(published.body.form, "publishedDefinition"), false);
  await assert.rejects(run(saveFormDraft, { body: { revision: 1, definition } }), { status: 409 });
  assert.equal(update.mock.callCount(), 2);
});

test("public data omits private metadata and stale or closed writes preserve responses", async (t) => {
  const current = {
    _id: oid, slug, status: "live", publishedVersion: 2, publishedDefinition: definition,
    clubId: oid, draft: { title: "Private draft" },
  };
  t.mock.method(Form, "findOne", () => leanResult(current));
  const gate = t.mock.method(Form, "updateOne", async (query) => {
    assert.deepEqual(query, {
      _id: oid, status: "live", publishedVersion: 2, eventId: null, eventRegistration: { $ne: true },
    });
    return { matchedCount: 1 };
  });
  t.mock.method(FormSubmission.collection, "createIndex", async () => {});
  t.mock.method(FormSubmission, "countDocuments", async () => 0);
  t.mock.method(FormSubmission, "findOne", () => ({
    sort() { return this; }, ...leanResult(null),
  }));
  const record = t.mock.method(FormSubmission, "create", async (data) => {
    assert.deepEqual(data.definition, definition);
    assert.deepEqual(data.answers, { name: "Ada", interests: ["Arts"] });
  });

  const { title, description, fields } = definition;
  assert.deepEqual((await run(getPublicForm)).body, {
    form: { slug, version: 2, definition: { title, description, fields, requireApproval: false } },
  });
  const answers = { name: "Ada", interests: ["Arts"] };
  await assert.rejects(run(submitForm, { body: { version: 1, answers } }), { status: 409, code: "FORM_UPDATED" });
  assert.equal((await run(submitForm, { body: { version: 2, answers: {} } })).statusCode, 422);
  assert.equal((await run(submitForm, { body: { version: 2, answers } })).statusCode, 201);
  current.status = "closed";
  await assert.rejects(run(submitForm, { body: { version: 2, answers } }), { status: 410 });
  assert.equal(gate.mock.callCount(), 1);
  assert.equal(record.mock.callCount(), 1);
});

test("a publish racing with submission validation rejects the older version", async (t) => {
  const current = { _id: oid, slug, status: "live", publishedVersion: 2, publishedDefinition: definition };
  t.mock.method(Form, "findOne", () => leanResult({ ...current }));
  t.mock.method(Form, "updateOne", async () => {
    current.publishedVersion = 3;
    return { matchedCount: 0 };
  });
  const record = t.mock.method(FormSubmission, "create", async () => {});
  await assert.rejects(
    run(submitForm, { body: { version: 2, answers: { name: "Ada", interests: ["Arts"] } } }),
    { status: 409, code: "FORM_UPDATED" },
  );
  assert.equal(record.mock.callCount(), 0);
});

test("CSV preserves historic labels and neutralizes spreadsheet formulas in all cells", async () => {
  const row = {
    _id: oid,
    version: 1,
    submittedAt: new Date("2026-12-13T12:00:00Z"),
    definition: { title: "@title", fields: [{ id: "name", label: '=Prior "name"' }] },
    answers: { name: "  +2+2" },
  };
  const rows = [];
  for await (const line of formCsvRows([row])) rows.push(line);
  assert.match(rows[0], /"Field label","Answer","Status"/);
  assert.equal(rows[1], `"${oid}","2026-12-13T12:00:00.000Z","1","'@title","name","'=Prior ""name""","'  +2+2","approved"\r\n`);
});

test("registration settings validate types, Markdown limits and HTTPS destinations", () => {
  const redirectUrl = "https://example.test/next?q=welcome%20here#group";
  const successMessage = "**Approved**\n".repeat(100);
  const valid = validateDefinition({ ...definition, redirectUrl, successMessage, requireApproval: true, capacity: 10 });
  assert.equal(valid.redirectUrl, redirectUrl);
  assert.equal(valid.successMessage, successMessage.trim());
  for (const redirectUrl of [
    "http://example.test", "/somewhere", "//example.test", "https://@example.test",
    "https://user:pass@example.test", "https://example.test/a b", "https://example.test/\n",
    "https://example.test/\u0000", "https://\\example.test", "https://example.test/" + "a".repeat(2048),
  ]) {
    assert.throws(() => validateDefinition({ ...definition, redirectUrl }), /HTTPS/);
  }
  for (const capacity of [0, 10001, 1.5, "10", false]) {
    assert.throws(() => validateDefinition({ ...definition, capacity }), /Capacity/);
  }
  assert.throws(() => validateDefinition({ ...definition, requireApproval: "true" }), /approval/);
  assert.throws(() => validateDefinition({ ...definition, successMessage: "a".repeat(2001) }), /2000/);
});
