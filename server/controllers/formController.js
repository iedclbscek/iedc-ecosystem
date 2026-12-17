import { createHash, randomBytes } from "node:crypto";
import { pipeline } from "node:stream/promises";
import Club from "../models/Club.js";
import Event from "../models/Event.js";
import Form, { DEFAULT_FORM_SUCCESS_MESSAGE } from "../models/Form.js";
import FormSubmission from "../models/FormSubmission.js";
import { approvedStatus, assertFormCapacity, writeConfirmedResponse } from "../utils/formCapacity.js";
import { formCsvRows } from "../utils/formCsv.js";
import { createFormReceiptToken, deliverFormNotification, formNotificationKind } from "../utils/formNotifications.js";
import { validateAnswers, validateDefinition } from "../utils/formValidation.js";
import { isHostedEventOpen, matchesEventOwner } from "../utils/hostedEventRegistration.js";
import { paginationMeta, parsePagination } from "../utils/pagination.js";

const OBJECT_ID = /^[a-f0-9]{24}$/i;
const validId = (value) => typeof value === "string" && OBJECT_ID.test(value);
const EVENT_REGISTRATION_FIELDS = "scope club status visibility endAt endDate startAt startDate date";
const SLUG = /^form-[a-f0-9]{24}$/;
const SUBMISSION_ORDER = { submittedAt: -1, _id: -1 };
const RESPONSE_STATUSES = new Set(["approved", "pending", "declined"]);
const RECEIPT_TOKEN = /^[A-Za-z0-9_-]{43}$/;
const FORM_STATUSES = new Set(["draft", "live", "closed"]);
const FORM_PICKER_FIELDS = "slug clubId eventId draft.title revision publishedVersion status";
const FORM_SUMMARY_FIELDS = `${FORM_PICKER_FIELDS} updatedAt createdAt`;
const RESPONSE_REVIEW_FIELDS = "version submittedAt status answers definition.title definition.fields.id definition.fields.label";
const RESPONSE_DELIVERY_FIELDS = ["requested", "going", "rejected"]
  .flatMap((kind) => [`emailDelivery.${kind}.state`, `emailDelivery.${kind}.updatedAt`])
  .join(" ");

const httpError = (status, message) => Object.assign(new Error(message), { status });
const formMissing = () => httpError(404, "Form not found.");
const formConflict = () => httpError(409, "The form changed. Reload it and try again.");
const formClosed = () => httpError(410, "This form is closed.");
const staleForm = () => Object.assign(
  httpError(409, "This form was updated. Review the latest version and try again."),
  { code: "FORM_UPDATED" },
);
const receiptHash = (token) => createHash("sha256").update(token).digest("hex");
const emailDeliveryView = (emailDelivery) => {
  const delivery = {};
  for (const kind of ["requested", "going", "rejected"]) {
    const result = emailDelivery?.[kind];
    if (result) delivery[kind] = { state: result.state, updatedAt: result.updatedAt };
  }
  return Object.keys(delivery).length ? { emailDelivery: delivery } : {};
};
const responseView = ({ _id, version, submittedAt, definition, answers, status, emailDelivery }) => ({
  id: String(_id), version, submittedAt, definition, answers, status: status ?? "approved",
  ...emailDeliveryView(emailDelivery),
});
const queuedEmail = () => ({ state: "queued", updatedAt: new Date() });
const confirmation = ({ successMessage, redirectUrl }) => ({
  message: successMessage || DEFAULT_FORM_SUCCESS_MESSAGE,
  ...(redirectUrl ? { redirectUrl } : {}),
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
  ...(count === null ? {} : { responseCount: count }),
  updatedAt: form.updatedAt,
  createdAt: form.createdAt,
});

const withCount = async (form) => adminView(
  form, await FormSubmission.countDocuments({ formId: form._id }),
);

const formDetails = (req, form) => req.query?.view === "editor" ? adminView(form, null) : withCount(form);

const formId = (req) => {
  if (!validId(req.params.id)) throw formMissing();
  return req.params.id;
};

const responseFilter = (req) => {
  const id = formId(req);
  if (!validId(req.params.responseId)) throw httpError(404, "Response not found.");
  return { formId: id, _id: req.params.responseId };
};

const readFormResponse = async (filter) => {
  const response = await FormSubmission.findOne(filter).lean();
  if (!response) throw httpError(404, "Response not found.");
  return response;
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
  const { forEvent } = req.query;
  if (forEvent === "new") {
    filter.eventId = null;
  } else if (forEvent !== undefined) {
    if (!validId(forEvent)) throw httpError(400, "Invalid event filter.");
    filter.$and = [{ $or: [{ eventId: null }, { eventId: forEvent }] }];
  }
  const meta = await paginate(req.query, Form.countDocuments(filter));
  const { view } = req.query;
  const projection = view === "picker" ? FORM_PICKER_FIELDS
    : view === "summary" ? FORM_SUMMARY_FIELDS : "-publishedDefinition -intakeSequence";
  const forms = await Form.find(filter).select(projection)
    .sort({ updatedAt: -1, _id: -1 }).skip((meta.page - 1) * meta.limit).limit(meta.limit).lean();
  if (view === "picker") {
    return res.json({
      forms: forms.map((form) => {
        const { id, slug, clubId, eventId, draft, revision, publishedVersion, status } = adminView(form);
        return { id, slug, clubId, eventId, draft, revision, publishedVersion, status };
      }),
      ...meta,
    });
  }
  const counts = forms.length ? await FormSubmission.aggregate([
    { $match: { formId: { $in: forms.map((form) => form._id) } } },
    { $group: { _id: "$formId", count: { $sum: 1 } } },
  ]) : [];
  const byForm = new Map(counts.map(({ _id, count }) => [String(_id), count]));
  return res.json({ forms: forms.map((form) => adminView(form, byForm.get(String(form._id)))), ...meta });
}

export async function createForm(req, res) {
  const { clubId = null, templateId = null } = req.body ?? {};
  if (clubId !== null) {
    if (!validId(clubId)) throw httpError(400, "Invalid club ID.");
    if (!await Club.exists({ _id: clubId })) throw httpError(404, "Club not found.");
  }

  let draft;
  if (templateId !== null) {
    if (!validId(templateId)) throw httpError(400, "Invalid template ID.");
    const template = await Form.findById(templateId).select("draft").lean();
    if (!template) throw httpError(404, "Template form not found.");
    const sourceTitle = template.draft?.title?.trim() || "untitled form";
    const title = `Copy of ${sourceTitle}`.slice(0, 160).replace(/[\uD800-\uDBFF]$/, "");
    draft = validateDefinition({ ...template.draft, title });
  }

  const form = await Form.create({
    clubId,
    slug: `form-${randomBytes(12).toString("hex")}`,
    ...(draft ? { draft } : {}),
  });
  return res.status(201).json({ form: adminView(form) });
}

export async function getForm(req, res) {
  return res.json({ form: await formDetails(req, await readForm(formId(req))) });
}

async function updateRevision(id, revision, changes, guard = {}) {
  const form = await Form.findOneAndUpdate(
    { _id: id, revision, ...guard },
    { $set: changes, $inc: { revision: 1 } },
    { new: true, runValidators: true },
  ).select("-publishedDefinition -intakeSequence").lean();
  if (!form) {
    if (!await Form.exists({ _id: id })) throw formMissing();
    throw formConflict();
  }
  return form;
}

export async function saveFormDraft(req, res) {
  const id = formId(req);
  const revision = readRevision(req);
  const draft = validateDefinition(req.body?.definition);
  const form = await updateRevision(id, revision, { draft });
  return res.json({ form: await formDetails(req, form) });
}

export async function publishForm(req, res) {
  const id = formId(req);
  const revision = readRevision(req);
  const current = await readForm(id);
  if (current.revision !== revision) throw formConflict();
  const definition = validateDefinition(current.draft, { publish: true });
  let guard;
  if (definition.capacity !== null) {
    const { intakeSequence } = await Form.findById(id).select("intakeSequence").lean() ?? {};
    guard = { intakeSequence: intakeSequence ?? { $exists: false } };
    const approvedCount = await FormSubmission.countDocuments({ formId: id, status: approvedStatus });
    if (approvedCount > definition.capacity) {
      throw httpError(409, "Capacity cannot be below the number of approved responses.");
    }
  }
  const form = await updateRevision(id, revision, {
    publishedDefinition: definition,
    publishedVersion: (current.publishedVersion ?? 0) + 1,
    status: "live",
  }, guard);
  return res.json({ form: await formDetails(req, form) });
}

export async function closeForm(req, res) {
  const id = formId(req);
  const revision = readRevision(req);
  const current = await readForm(id);
  if (current.revision !== revision) throw formConflict();
  if (!current.publishedVersion) throw httpError(409, "Publish the form before closing it.");
  const form = await updateRevision(id, revision, { status: "closed" });
  return res.json({ form: await formDetails(req, form) });
}

export async function listFormResponses(req, res) {
  const form = await readForm(formId(req));
  const filter = { formId: form._id };
  const { status } = req.query;
  if (status !== undefined) {
    if (!RESPONSE_STATUSES.has(status)) throw httpError(400, "Invalid response status filter.");
    filter.status = status === "approved" ? approvedStatus : status;
  }
  const approvedCountQuery = FormSubmission.countDocuments({ formId: form._id, status: approvedStatus }).exec();
  const total = status === "approved" ? approvedCountQuery : FormSubmission.countDocuments(filter);
  const [meta, approvedCount] = await Promise.all([paginate(req.query, total), approvedCountQuery]);
  const recordsQuery = FormSubmission.find(filter).sort(SUBMISSION_ORDER)
    .skip((meta.page - 1) * meta.limit).limit(meta.limit).lean();
  if (req.query.view === "review") {
    recordsQuery.select(`${RESPONSE_REVIEW_FIELDS} ${RESPONSE_DELIVERY_FIELDS}`);
  }
  const records = await recordsQuery;
  return res.json({ responses: records.map(responseView), approvedCount, ...meta });
}

export async function reviewFormResponse(req, res) {
  const id = formId(req);
  const { status } = req.body ?? {};
  if (status !== "approved" && status !== "declined") {
    throw httpError(400, "Choose approved or declined.");
  }
  const filter = responseFilter(req);
  const readResponse = async () => {
    const response = await readFormResponse(filter);
    const current = response.status ?? "approved";
    if (current !== "pending" && current !== status) {
      throw httpError(409, "This response has already been reviewed.");
    }
    return response;
  };
  const initial = await readResponse();
  if (initial.status !== "pending") return res.json({ response: responseView(initial) });

  const notify = initial.definition.emailNotifications?.enabled;
  let didFinalize = false;
  const finalize = async (seatOrdinal) => {
    const finalized = await FormSubmission.findOneAndUpdate(
      { ...filter, status: "pending" },
      { $set: {
        status,
        ...(seatOrdinal === undefined ? {} : { seatOrdinal }),
        ...(notify ? { [`emailDelivery.${formNotificationKind(status)}`]: queuedEmail() } : {}),
      } },
      { new: true, runValidators: true },
    ).lean();
    didFinalize = Boolean(finalized);
    return finalized;
  };

  let response;
  if (status === "declined") {
    response = await finalize();
  } else {
    const admitApproval = async () => {
      const form = await Form.findById(id).select("publishedDefinition.capacity publishedVersion").lean();
      if (!form?.publishedVersion) throw formMissing();
      const admitted = await Form.updateOne(
        { _id: id, publishedVersion: form.publishedVersion },
        { $inc: { intakeSequence: 1 } },
        { timestamps: false },
      );
      if (!admitted.matchedCount) throw formConflict();
      return form.publishedDefinition.capacity ?? null;
    };
    try {
      response = await writeConfirmedResponse(id, await admitApproval(), finalize, async () => {
        const current = await readResponse();
        return current.status === "pending"
          ? { capacity: await admitApproval() }
          : { finalized: true, response: current };
      });
    } catch (error) {
      if (error.code !== "FORM_FULL") throw error;
      const current = await readResponse();
      if (current.status === "pending") throw error;
      response = current;
    }
  }
  response ??= await readResponse();
  if (notify && didFinalize) {
    const delivery = await deliverFormNotification(response._id, { expectedStatus: status });
    response.emailDelivery = delivery ?? response.emailDelivery;
  }
  return res.json({ response: responseView(response) });
}

export async function retryFormResponseEmail(req, res) {
  const filter = responseFilter(req);
  let response = await readFormResponse(filter);
  if (response.emailDelivery?.[formNotificationKind(response.status)]) {
    await deliverFormNotification(response._id, { retry: true, expectedStatus: response.status });
    // The review may have finished since the first read. Keep status and delivery aligned.
    response = await readFormResponse(filter);
  }
  return res.json({ response: responseView(response) });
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

async function readPublishedForm(slug) {
  if (!SLUG.test(slug)) throw formMissing();
  const form = await Form.findOne({ slug })
    .select("slug status publishedDefinition publishedVersion clubId eventId eventRegistration").lean();
  if (!form?.publishedVersion) throw formMissing();
  return form;
}

async function hasPublicEvent(form) {
  if (!form.eventId) return true;
  if (!form.eventRegistration) return false;
  const event = await Event.findById(form.eventId).select(EVENT_REGISTRATION_FIELDS).lean();
  return isHostedEventOpen({ ...form, status: "live" }, event);
}

async function publicForm(slug) {
  const form = await readPublishedForm(slug);
  if (form.status !== "live" || !await hasPublicEvent(form)) throw formClosed();
  return form;
}

export async function getPublicForm(req, res) {
  const { _id, slug, publishedVersion, publishedDefinition } = await publicForm(req.params.slug);
  await assertFormCapacity(_id, publishedDefinition.capacity);
  const { title, description, fields, requireApproval = false } = publishedDefinition;
  return res.json({
    form: { slug, version: publishedVersion, definition: { title, description, fields, requireApproval } },
  });
}

export async function getPublicFormReceipt(req, res) {
  const { slug, token } = req.params;
  if (!RECEIPT_TOKEN.test(token)) throw httpError(404, "Receipt not found.");
  const form = await readPublishedForm(slug);
  const response = await FormSubmission.findOne({ formId: form._id, receiptHash: receiptHash(token) })
    .select("status definition.successMessage definition.redirectUrl").lean();
  if (!response) throw httpError(404, "Receipt not found.");
  if (response.status === "approved" && await hasPublicEvent(form)) {
    return res.json({ status: response.status, ...confirmation(response.definition) });
  }
  return res.json({ status: response.status });
}

export async function submitForm(req, res) {
  const form = await publicForm(req.params.slug);
  const { version, answers } = req.body ?? {};
  if (!Number.isSafeInteger(version) || version < 1) throw httpError(400, "A valid form version is required.");
  if (form.publishedVersion !== version) throw staleForm();
  const { capacity, requireApproval } = form.publishedDefinition;
  if (!requireApproval) await assertFormCapacity(form._id, capacity);

  const validated = validateAnswers(form.publishedDefinition, answers);
  if (validated.malformed || Object.keys(validated.errors).length) {
    if (requireApproval) await assertFormCapacity(form._id, capacity);
    return res.status(422).json({
      message: validated.malformed ? "Send answers for fields on this form." : "Check your answers and try again.",
      errors: validated.errors,
    });
  }

  // A request admitted before a close or publish can finish with its original snapshot.
  const admissionFilter = {
    _id: form._id, status: "live", publishedVersion: version, eventId: form.eventId ?? null,
    eventRegistration: form.eventId ? true : { $ne: true },
  };
  // Pending responses reserve no seat. Approval records the intake sequence when it admits a seat.
  const admitted = requireApproval
    ? await Form.exists(admissionFilter)
    : (await Form.updateOne(admissionFilter, { $inc: { intakeSequence: 1 } }, { timestamps: false })).matchedCount;
  if (!admitted) {
    await publicForm(req.params.slug);
    throw staleForm();
  }
  const data = {
    formId: form._id, version, definition: form.publishedDefinition, answers: { ...validated.answers },
  };
  const status = requireApproval ? "pending" : "approved";
  const notify = form.publishedDefinition.emailNotifications?.enabled;
  let receiptToken;
  if (notify) {
    data._id = randomBytes(12).toString("hex");
    receiptToken = createFormReceiptToken(data._id);
    data.emailDelivery = { [formNotificationKind(status)]: queuedEmail() };
  } else if (requireApproval) {
    receiptToken = randomBytes(32).toString("base64url");
  }
  if (receiptToken) data.receiptHash = receiptHash(receiptToken);
  if (requireApproval) {
    // Check after admission so approvals during validation are included.
    await assertFormCapacity(form._id, capacity);
    await FormSubmission.create({ ...data, status });
    if (notify) await deliverFormNotification(data._id, { expectedStatus: status });
    return res.status(201).json({ success: true, status: "pending", receiptToken });
  }
  await writeConfirmedResponse(form._id, capacity,
    (seatOrdinal) => FormSubmission.create({ ...data, status, seatOrdinal }),
    async () => {
      const current = await publicForm(req.params.slug);
      if (current.publishedVersion !== version) throw staleForm();
      return { capacity: current.publishedDefinition.capacity };
    },
  );
  if (notify) await deliverFormNotification(data._id, { expectedStatus: status });
  return res.status(201).json({ success: true, status: "approved", ...confirmation(form.publishedDefinition) });
}
