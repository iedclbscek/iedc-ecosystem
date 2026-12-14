import { createHash, createHmac, randomUUID } from "node:crypto";
import { parseFormMarkdown, parseFormMarkdownInline } from "../../shared/formMarkdown.js";
import Form from "../models/Form.js";
import FormSubmission from "../models/FormSubmission.js";
import { sendMail } from "./mailer.js";
import { normalizeOtpRecipient } from "./otpRecipient.js";

const DEFAULT_PUBLIC_ORIGIN = "https://www.iedclbscek.in";
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const KINDS = ["requested", "going", "rejected"];

export function formNotificationKind(status) {
  switch (status) {
    case "pending": return "requested";
    case "approved": return "going";
    case "declined": return "rejected";
    default: return null;
  }
}

export function createFormReceiptToken(responseId) {
  if (!process.env.JWT_SECRET) throw new Error("Form receipt signing is unavailable.");
  return createHmac("sha256", process.env.JWT_SECRET)
    .update(`iedc-form-receipt:v1:${responseId}`)
    .digest("base64url");
}

function publicOrigin() {
  const url = new URL(process.env.FORMS_PUBLIC_ORIGIN || DEFAULT_PUBLIC_ORIGIN);
  const localHttp = process.env.NODE_ENV !== "production" &&
    url.protocol === "http:" && LOOPBACK.has(url.hostname);

  if ((!localHttp && url.protocol !== "https:") || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Form status origin is invalid.");
  }
  return url.origin;
}

function escapeHtml(text) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function renderEmail(template, formTitle, statusLink) {
  const renderTitle = (text) => text.replace(/{{\s*formTitle\s*}}/g, () => formTitle);
  const subject = renderTitle(template.subject)
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").trim();
  const statusPlaceholder = /{{[ \t]*statusLink[ \t]*}}/g;
  const placeholderUrl = `https://receipt-placeholder.invalid/${randomUUID()}`;
  const inertPlaceholder = ` ${placeholderUrl} `;
  let hasStatusLink = false;

  function inlineHtml(text) {
    const markdown = text.replace(/(!?\[[^\]\n]+\]\()([^()\n]*(?:\([^()\n]*\)[^()\n]*)*)\)/g,
      (source, opening, destination) => {
        if (!/{{[ \t]*statusLink[ \t]*}}/.test(destination)) return source;
        if (!opening.startsWith("!") && /^[ \t]*{{[ \t]*statusLink[ \t]*}}[ \t]*$/.test(destination)) {
          return `${opening}${placeholderUrl})`;
        }
        // Whitespace makes the shared parser leave a templated destination as text.
        return `${opening}${destination.replace(statusPlaceholder, inertPlaceholder)})`;
      });
    const renderText = (value, expandStatus = true) => {
      const restored = value
        .replace(/(^|\s){{[ \t]*statusLink[ \t]*}}(?=\s|$)/g,
          (placeholder, space) => expandStatus ? space + statusLink : placeholder)
        .replaceAll(inertPlaceholder, "{{statusLink}}")
        .replaceAll(placeholderUrl, "{{statusLink}}");
      return escapeHtml(renderTitle(restored));
    };

    return parseFormMarkdownInline(markdown).map((run) => {
      if (typeof run === "string") return renderText(run).replaceAll("\n", "<br>");
      if (run.type === "link") {
        const isStatusLink = run.href === placeholderUrl;
        if (!isStatusLink && run.href.includes(placeholderUrl)) {
          return renderText(`[${run.text}](${run.href})`, false);
        }
        hasStatusLink ||= isStatusLink;
        const href = isStatusLink ? statusLink : run.href;
        return `<a href="${escapeHtml(href)}" rel="noreferrer">${renderText(run.text, isStatusLink)}</a>`;
      }
      return `<${run.type}>${renderText(run.text, false)}</${run.type}>`;
    }).join("");
  }

  const blocks = parseFormMarkdown(template.body).map((block) => {
    if (block.type === "heading") {
      return `<h${block.level}>${inlineHtml(block.text)}</h${block.level}>`;
    }
    if (block.type === "paragraph") return `<p>${inlineHtml(block.text)}</p>`;
    const start = block.type === "ol" ? ` start="${block.start}"` : "";
    const items = block.items.map((item) => `<li>${inlineHtml(item)}</li>`).join("");
    return `<${block.type}${start}>${items}</${block.type}>`;
  });

  if (!hasStatusLink) {
    blocks.push(`<p><a href="${escapeHtml(statusLink)}" rel="noreferrer">View your response status</a></p>`);
  }

  return { subject, html: blocks.join("") };
}

async function buildMessage(response, kind) {
  const { emailNotifications, fields, title } = response.definition;
  const template = emailNotifications?.[kind];
  const fieldId = emailNotifications?.fieldId;
  const field = fields.find(({ id }) => id === fieldId);
  const to = field?.type === "email" && field.required === true &&
    Object.hasOwn(response.answers, fieldId) && normalizeOtpRecipient(response.answers[fieldId]);
  if (emailNotifications?.enabled !== true || !to || !template?.subject?.trim() || !template?.body?.trim()) {
    return null;
  }

  const token = createFormReceiptToken(response._id);
  if (createHash("sha256").update(token).digest("hex") !== response.receiptHash) return null;

  const form = await Form.findById(response.formId).select("slug").lean();
  if (!/^form-[a-f0-9]{24}$/.test(form?.slug)) return null;
  const statusLink = `${publicOrigin()}/forms/${form.slug}/status/${token}`;
  return { to, ...renderEmail(template, title || "", statusLink) };
}

function deliveryView(delivery) {
  return Object.fromEntries(KINDS.flatMap((kind) => {
    const entry = delivery?.[kind];
    return entry?.state ? [[kind, { state: entry.state, updatedAt: entry.updatedAt }]] : [];
  }));
}

export async function deliverFormNotification(responseId, { retry = false, expectedStatus } = {}) {
  try {
    const filter = { _id: responseId };
    const status = expectedStatus ?? (await FormSubmission.findById(responseId).select("status").lean())?.status;
    const kind = formNotificationKind(status);
    if (!kind) return undefined;

    const path = `emailDelivery.${kind}`;
    const claimId = randomUUID();
    const claimed = await FormSubmission.findOneAndUpdate({
      ...filter,
      status,
      [`${path}.state`]: { $in: retry ? ["queued", "failed"] : ["queued"] },
    }, {
      $set: { [path]: { state: "sending", updatedAt: new Date(), claimId } },
    }, { new: true }).select("formId status definition answers emailDelivery +receiptHash").lean();
    if (!claimed) return undefined;

    const claim = { ...filter, [`${path}.state`]: "sending", [`${path}.claimId`]: claimId };
    let state = "failed";
    try {
      const message = await buildMessage(claimed, kind);
      if (message && await FormSubmission.exists({ ...claim, status })) {
        if ((await sendMail(message)).sent === true) state = "sent";
      }
    } catch {
      // Transport and rendering errors may contain private response information.
    }

    const updated = await FormSubmission.findOneAndUpdate(claim, {
      $set: { [path]: { state, updatedAt: new Date() } },
    }, { new: true }).select("emailDelivery").lean();
    return updated ? deliveryView(updated.emailDelivery) : undefined;
  } catch {
    // Preserve submission success even when delivery bookkeeping is unavailable.
    return undefined;
  }
}
