import { randomBytes } from "node:crypto";
import { pipeline } from "node:stream/promises";
import Club from "../models/Club.js";
import Event from "../models/Event.js";
import Form, { DEFAULT_FORM_SUCCESS_MESSAGE } from "../models/Form.js";
import FormSubmission from "../models/FormSubmission.js";
import { formCsvRows } from "../utils/formCsv.js";
import { validateAnswers, validateDefinition } from "../utils/formValidation.js";
import { isHostedEventOpen, matchesEventOwner } from "../utils/hostedEventRegistration.js";
import { paginationMeta, parsePagination } from "../utils/pagination.js";

const OBJECT_ID = /^[a-f0-9]{24}$/i;
const validId = (value) => typeof value === "string" && OBJECT_ID.test(value);
const EVENT_REGISTRATION_FIELDS = "scope club status visibility endAt endDate startAt startDate date";
const SLUG = /^form-[a-f0-9]{24}$/;
const SUBMISSION_ORDER = { submittedAt: -1, _id: -1 };
const FORM_STATUSES = new Set(["draft", "live", "closed"]);

const httpError = (status, message) => Object.assign(new Error(message), { status });
const formMissing = () => httpError(404, "Form not found.");
const formConflict = () => httpError(409, "The form changed. Reload it and try again.");
const formClosed = () => httpError(410, "This form is closed.");
const staleForm = (res) => res.status(409).json({
  code: "FORM_UPDATED", message: "This form was updated. Review the latest version and try again.",
});

const adminView = (form, count = 0) => ({
  id: String(form._id),
  slug: form.slug,
  clubId: form.clubId ? String(form.clubId) : null,
  eventId: form.eventId ? String(form.eventId) : null,
  revision: form.revision,
  draft: form.draft,
  publishedVersion: form.publishedVersion,
  status: form.status,
  responseCount: count,
  updatedAt: form.updatedAt,
  createdAt: form.createdAt,
});

const withCount = async (form) => adminView(
  form, await FormSubmission.countDocuments({ formId: form._id }),
);

const formId = (req) => {
  if (!validId(req.params.id)) throw formMissing();
  return req.params.id;
};

const readForm = async (id) => {
  const form = await Form.findById(id).select("-publishedDefinition -intakeSequence").lean();
  if (!form) throw formMissing();
  return form;
};

const readRevision = (req) => {
  const revision = req.body?.revision;
  if (!Number.isSafeInteger(revision) || revision < 1) {
    throw httpError(400, "A valid revision is required.");
  }
  return revision;
};

const paginate = async (query, total) => {
  const { page, limit } = parsePagination(query, { maxLimit: 50 });
  return paginationMeta({ page, limit, total: await total });
};

export async function listForms(req, res) {
  const filter = {};
  if (typeof req.query.search === "string" && req.query.search.trim()) {
    const term = req.query.search.trim().slice(0, 160).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = { $regex: term, $options: "i" };
    filter.$or = [{ "draft.title": match }, { slug: match }];
  }
  if (req.query.clubId !== undefined) {
    const { clubId } = req.query;
    if (clubId === "organization") filter.clubId = null;
    else if (validId(clubId)) filter.clubId = clubId;
    else throw httpError(400, "Invalid club filter.");
  }
  if (req.query.status !== undefined) {
    if (!FORM_STATUSES.has(req.query.status)) throw httpError(400, "Invalid form status filter.");
    filter.status = req.query.status;
  }
  if (req.query.forEvent !== undefined) {
    if (!validId(req.query.forEvent)) throw httpError(400, "Invalid event filter.");
    filter.$and = [{ $or: [{ eventId: null }, { eventId: req.query.forEvent }] }];
  }
  const meta = await paginate(req.query, Form.countDocuments(filter));
  const forms = await Form.find(filter).select("-publishedDefinition -intakeSequence")
    .sort({ updatedAt: -1, _id: -1 }).skip((meta.page - 1) * meta.limit).limit(meta.limit).lean();
  const counts = forms.length ? await FormSubmission.aggregate([
    { $match: { formId: { $in: forms.map((form) => form._id) } } },
    { $group: { _id: "$formId", count: { $sum: 1 } } },
  ]) : [];
  const byForm = new Map(counts.map(({ _id, count }) => [String(_id), count]));
  return res.json({ forms: forms.map((form) => adminView(form, byForm.get(String(form._id)))), ...meta });
}

export async function createForm(req, res) {
  const clubId = req.body?.clubId ?? null;
  if (clubId !== null) {
    if (!validId(clubId)) throw httpError(400, "Invalid club ID.");
    if (!await Club.exists({ _id: clubId })) throw httpError(404, "Club not found.");
  }
  const form = await Form.create({ clubId, slug: `form-${randomBytes(12).toString("hex")}` });
  return res.status(201).json({ form: adminView(form) });
}

export async function getForm(req, res) {
  return res.json({ form: await withCount(await readForm(formId(req))) });
}

async function updateRevision(id, revision, changes) {
  const form = await Form.findOneAndUpdate(
    { _id: id, revision },
    { $set: changes, $inc: { revision: 1 } },
    { new: true, runValidators: true },
  ).select("-publishedDefinition -intakeSequence").lean();
  if (!form) {
    if (!await Form.exists({ _id: id })) throw formMissing();
    throw formConflict();
  }
  return withCount(form);
}

export async function saveFormDraft(req, res) {
  const id = formId(req);
  const revision = readRevision(req);
  const draft = validateDefinition(req.body?.definition);
  return res.json({ form: await updateRevision(id, revision, { draft }) });
}

export async function publishForm(req, res) {
  const id = formId(req);
  const revision = readRevision(req);
  const current = await readForm(id);
  if (current.revision !== revision) throw formConflict();
  const definition = validateDefinition(current.draft, { publish: true });
  const form = await updateRevision(id, revision, {
    publishedDefinition: definition,
    publishedVersion: (current.publishedVersion ?? 0) + 1,
    status: "live",
  });
  return res.json({ form });
}

export async function closeForm(req, res) {
  const id = formId(req);
  const revision = readRevision(req);
  const current = await readForm(id);
  if (current.revision !== revision) throw formConflict();
  if (!current.publishedVersion) throw httpError(409, "Publish the form before closing it.");
  return res.json({ form: await updateRevision(id, revision, { status: "closed" }) });
}

export async function listFormResponses(req, res) {
  const form = await readForm(formId(req));
  const filter = { formId: form._id };
  const meta = await paginate(req.query, FormSubmission.countDocuments(filter));
  const records = await FormSubmission.find(filter).sort(SUBMISSION_ORDER)
    .skip((meta.page - 1) * meta.limit).limit(meta.limit).lean();
  const responses = records.map(({ _id, version, submittedAt, definition, answers }) => ({
    id: String(_id), version, submittedAt, definition, answers,
  }));
  return res.json({ responses, ...meta });
}

export async function exportFormResponses(req, res) {
  const form = await readForm(formId(req));
  const cursor = FormSubmission.find({ formId: form._id }).sort(SUBMISSION_ORDER).lean().cursor();
  res.attachment(`${form.slug}-responses.csv`).type("text/csv; charset=utf-8");
  try {
    await pipeline(formCsvRows(cursor), res);
  } finally {
    await cursor.close();
  }
}

const selectionConflict = () => httpError(409, "Event registration changed. Reload the selection and try again.");

async function readRegistrationEvent(eventId) {
  if (!validId(eventId)) throw httpError(404, "Event not found.");
  const event = await Event.findById(eventId).select(EVENT_REGISTRATION_FIELDS).lean();
  if (!event) throw httpError(404, "Event not found.");
  return event;
}

const currentEventForm = (eventId) => Form.findOne({ eventId, eventRegistration: true })
  .select("-publishedDefinition -intakeSequence").lean();

export async function getEventRegistration(req, res) {
  const { eventId } = req.params;
  await readRegistrationEvent(eventId);
  const form = await currentEventForm(eventId);
  return res.json({ form: form ? await withCount(form) : null });
}

export async function setEventRegistration(req, res) {
  const { formId: selected, expectedFormId: expected } = req.body ?? {};
  if ((selected !== null && !validId(selected)) || (expected !== null && !validId(expected))) {
    throw httpError(400, "Provide a valid formId and expectedFormId, or null.");
  }

  const { eventId } = req.params;
  const event = await readRegistrationEvent(eventId);
  const current = await currentEventForm(eventId);
  const currentId = current ? String(current._id) : null;
  const selectedId = selected?.toLowerCase() ?? null;
  if (currentId === selectedId) return res.json({ form: current ? await withCount(current) : null });
  if (currentId !== (expected?.toLowerCase() ?? null)) throw selectionConflict();

  if (!selectedId) {
    const detached = await Form.updateOne(
      { _id: current._id, eventId, eventRegistration: true, revision: current.revision },
      { $set: { eventRegistration: false }, $inc: { revision: 1 } },
    );
    if (!detached.matchedCount) throw selectionConflict();
    return res.json({ form: null });
  }
  if (current) throw httpError(409, "Detach the current form before selecting another.");

  const candidate = await readForm(selectedId);
  if (!matchesEventOwner(candidate, event)) throw httpError(403, "Choose a form from this event's workspace.");
  if (candidate.eventId && String(candidate.eventId) !== String(event._id)) {
    throw httpError(409, "This form is permanently linked to another event.");
  }
  if (candidate.status !== "live" || !candidate.publishedVersion) {
    throw httpError(409, "Publish the form before attaching it.");
  }
  try {
    const attached = await Form.findOneAndUpdate(
      { _id: candidate._id, revision: candidate.revision, status: "live", eventRegistration: { $ne: true },
        $or: [{ eventId: null }, { eventId }] },
      { $set: { eventId, eventRegistration: true }, $inc: { revision: 1 } },
      { new: true, runValidators: true },
    ).select("-publishedDefinition -intakeSequence").lean();
    if (!attached) throw selectionConflict();
    return res.json({ form: await withCount(attached) });
  } catch (error) {
    if (error.code === 11000) throw selectionConflict();
    throw error;
  }
}

async function publicForm(slug) {
  if (!SLUG.test(slug)) throw formMissing();
  const form = await Form.findOne({ slug })
    .select("slug status publishedDefinition publishedVersion clubId eventId eventRegistration").lean();
  if (!form?.publishedVersion) throw formMissing();
  if (form.status !== "live") throw formClosed();
  if (form.eventId) {
    if (!form.eventRegistration) throw formClosed();
    const event = await Event.findById(form.eventId).select(EVENT_REGISTRATION_FIELDS).lean();
    if (!isHostedEventOpen(form, event)) throw formClosed();
  }
  return form;
}

export async function getPublicForm(req, res) {
  const { slug, publishedVersion, publishedDefinition } = await publicForm(req.params.slug);
  return res.json({ form: { slug, version: publishedVersion, definition: publishedDefinition } });
}

export async function submitForm(req, res) {
  const form = await publicForm(req.params.slug);
  const { version, answers } = req.body ?? {};
  if (!Number.isSafeInteger(version) || version < 1) throw httpError(400, "A valid form version is required.");
  if (form.publishedVersion !== version) return staleForm(res);

  const validated = validateAnswers(form.publishedDefinition, answers);
  if (validated.malformed || Object.keys(validated.errors).length) {
    return res.status(422).json({
      message: validated.malformed ? "Send answers for fields on this form." : "Check your answers and try again.",
      errors: validated.errors,
    });
  }

  // Admit each submission atomically against the current version and status.
  // A request admitted before a close or publish can finish with its original snapshot.
  const admitted = await Form.updateOne(
    {
      _id: form._id, status: "live", publishedVersion: version, eventId: form.eventId ?? null,
      eventRegistration: form.eventId ? true : { $ne: true },
    },
    { $inc: { intakeSequence: 1 } },
    { timestamps: false },
  );
  if (!admitted.matchedCount) {
    await publicForm(req.params.slug);
    return staleForm(res);
  }
  await FormSubmission.create({
    formId: form._id, version, definition: form.publishedDefinition, answers: { ...validated.answers },
  });
  return res.status(201).json({
    success: true, message: form.publishedDefinition.successMessage || DEFAULT_FORM_SUCCESS_MESSAGE,
  });
}
