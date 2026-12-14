import { normalizeOtpRecipient } from "./otpRecipient.js";

const FIELD_TYPES = new Set([
  "text", "textarea", "email", "tel", "number", "date", "select", "radio", "checkbox",
]);
const CHOICE_TYPES = new Set(["select", "radio", "checkbox"]);
const FIELD_ID = /^[a-zA-Z0-9_-]{1,64}$/;

export const isFormObject = (value) =>
  value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype;

const invalid = (message) => {
  throw Object.assign(new Error(message), { status: 400 });
};

const text = (value, limit, name) => {
  if (typeof value !== "string" || value.length > limit || value.includes("\0")) {
    invalid(`${name} must be plain text of at most ${limit} characters.`);
  }
  return value.trim();
};

function validateRedirectUrl(value) {
  if (value === "") return value;
  const authority = typeof value === "string" && /^https:\/\/([^/?#]+)/i.exec(value);
  if (!authority || authority[1].includes("@") || value.length > 2048 || /[\s\p{Cc}\\]/u.test(value)) {
    invalid("Redirect URL must be an absolute HTTPS URL without credentials.");
  }
  try {
    new URL(value);
  } catch {
    invalid("Redirect URL must be an absolute HTTPS URL without credentials.");
  }
  return value;
}

function validateEmailNotifications(value, fields, publish) {
  if (!isFormObject(value) || typeof value.enabled !== "boolean") {
    invalid("Email notifications must have an enabled flag.");
  }
  const { enabled } = value;
  const fieldId = text(value.fieldId ?? "", 64, "Notification recipient field ID");
  if (publish && enabled && !fields.some((field) =>
    field.id === fieldId && field.type === "email" && field.required
  )) {
    invalid("Select a required Email field for notifications before publishing.");
  }
  const notifications = { enabled, fieldId };
  for (const [kind, label] of [["requested", "Requested"], ["going", "Going"], ["rejected", "Rejected"]]) {
    const template = value[kind] ?? {};
    if (!isFormObject(template)) invalid(`${label} email template must be an object.`);
    const subject = text(template.subject ?? "", 160, `${label} email subject`);
    const body = text(template.body ?? "", 2000, `${label} email body`);
    if (publish && enabled && (!subject || !body)) {
      invalid(`Add a subject and body for the ${label} email before publishing.`);
    }
    notifications[kind] = { subject, body };
  }
  return notifications;
}

export function validateDefinition(value, { publish = false } = {}) {
  if (!isFormObject(value) || !Array.isArray(value.fields) || value.fields.length > 30) {
    invalid("A form definition must have an array of up to 30 fields.");
  }
  const title = text(value.title, 160, "Title");
  if (publish && (!title || !value.fields.length)) {
    invalid("Add a title and at least one field before publishing.");
  }
  const ids = new Set();
  const fields = value.fields.map((field, index) => {
    const name = `Field ${index + 1}`;
    if (!isFormObject(field) || typeof field.id !== "string" ||
        !FIELD_ID.test(field.id) || Object.hasOwn(Object.prototype, field.id) || field.id === "prototype" || ids.has(field.id)) {
      invalid(`${name} must have a unique, valid ID.`);
    }
    ids.add(field.id);

    if (!FIELD_TYPES.has(field.type) || typeof field.required !== "boolean" ||
        !Array.isArray(field.options) || field.options.length > 30) {
      invalid(`${name} has an invalid type, required flag or options list.`);
    }
    const label = text(field.label, 160, `${name} label`);
    const helpText = text(field.helpText, 500, `${name} help text`);
    const options = CHOICE_TYPES.has(field.type)
      ? field.options.map((option) => text(option, 160, `${name} option`))
      : [];
    if (publish && !label) invalid(`${name} needs a label.`);
    if (publish && CHOICE_TYPES.has(field.type) &&
        (!options.length || options.includes("") || new Set(options).size !== options.length)) {
      invalid(`${name} needs distinct, nonempty options.`);
    }
    return { id: field.id, type: field.type, label, helpText, required: field.required, options };
  });
  const { requireApproval = false, capacity = null, redirectUrl = "", emailNotifications } = value;
  if (typeof requireApproval !== "boolean") invalid("Require approval must be true or false.");
  if (capacity !== null && (!Number.isInteger(capacity) || capacity < 1 || capacity > 10000)) {
    invalid("Capacity must be a whole number between 1 and 10000 or null.");
  }
  return {
    title,
    description: text(value.description, 2000, "Description"),
    successMessage: text(value.successMessage, 2000, "Success message"),
    requireApproval,
    capacity,
    redirectUrl: validateRedirectUrl(redirectUrl),
    fields,
    ...(emailNotifications === undefined ? {} : {
      emailNotifications: validateEmailNotifications(emailNotifications, fields, publish),
    }),
  };
}

const validDate = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value && !value.startsWith("0000");
};

function answerError(field, value) {
  if (value === undefined) return field.required ? "This field is required." : null;

  if (field.type === "checkbox") {
    if (!Array.isArray(value) || value.length > field.options.length ||
        new Set(value).size !== value.length || !value.every((option) => field.options.includes(option))) {
      return "Choose only the available options.";
    }
    return field.required && !value.length ? "This field is required." : null;
  }
  if (typeof value !== "string" || value.length > (field.type === "textarea" ? 2000 : 500) ||
      value.includes("\0") || (field.type !== "textarea" && /[\r\n]/.test(value))) {
    return "Enter a valid answer within the length limit.";
  }
  if (value.trim() === "") return field.required ? "This field is required." : null;
  if (CHOICE_TYPES.has(field.type) && !field.options.includes(value)) return "Choose an available option.";
  if (field.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())) {
    return "Enter a valid email address.";
  }
  if (field.type === "tel" && (!/^\+?[\d .()\-]+$/.test(value.trim()) || !/\d/.test(value))) {
    return "Enter a valid telephone number.";
  }
  if (field.type === "number" &&
      (!/^-?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()) ||
        !Number.isFinite(Number(value)))) {
    return "Enter a valid number.";
  }
  if (field.type === "date" && !validDate(value.trim())) return "Enter a valid date.";
  return null;
}

export function validateAnswers(definition, value) {
  const answers = Object.create(null);
  const errors = Object.create(null);
  const known = new Set(definition.fields.map((field) => field.id));
  const malformed = !isFormObject(value) || Object.keys(value).some((id) => !known.has(id));
  if (malformed) return { answers, errors, malformed };
  for (const field of definition.fields) {
    const raw = Object.hasOwn(value, field.id) ? value[field.id] : undefined;
    const error = answerError(field, raw);
    if (error) errors[field.id] = error;
    else if (typeof raw === "string" && raw.trim() !== "") answers[field.id] = raw.trim();
    else if (Array.isArray(raw) && raw.length) answers[field.id] = raw;
  }
  const { emailNotifications } = definition;
  if (emailNotifications?.enabled) {
    const { fieldId } = emailNotifications;
    if (!errors[fieldId] && !normalizeOtpRecipient(value[fieldId])) {
      errors[fieldId] = "Enter one valid email address.";
    }
  }
  return { answers, errors, malformed };
}
