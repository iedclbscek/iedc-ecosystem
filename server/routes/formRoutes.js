import express from "express";
import {
  closeForm,
  createForm,
  exportFormResponses,
  getEventRegistration,
  getForm,
  getPublicForm,
  getPublicFormReceipt,
  listFormResponses,
  listForms,
  publishForm,
  retryFormResponseEmail,
  reviewFormResponse,
  saveFormDraft,
  setEventRegistration,
  submitForm,
} from "../controllers/formController.js";
import { isSuperAdmin } from "../utils/authorization.js";
import { setPublicNoStore } from "../utils/httpCache.js";
import { clientIp, consumeRateLimit } from "../utils/simpleRateLimit.js";

const handle = (controller) => (req, res, next) => controller(req, res).catch((error) => {
  if (error.code === "FORM_FULL" || error.code === "FORM_UPDATED") {
    return res.status(error.status).json({ code: error.code, message: error.message });
  }
  return next(error);
});

export function publicFormHeaders(req, res, next) {
  setPublicNoStore(res);
  res.set("X-Robots-Tag", "noindex, nofollow");
  res.set("Referrer-Policy", "no-referrer");
  next();
}

export function formJsonError(error, req, res, next) {
  if (error.type === "entity.too.large") {
    return res.status(413).json({ message: "Form request is too large." });
  }
  if (error.type === "entity.parse.failed") {
    return res.status(400).json({ message: "Invalid JSON request." });
  }
  return next(error);
}

const adminFormRoutes = express.Router();
adminFormRoutes.use((req, res, next) => {
  if (!isSuperAdmin(req.user)) return res.status(403).json({ message: "Forbidden" });
  return next();
});
adminFormRoutes.get("/", handle(listForms));
adminFormRoutes.post("/", handle(createForm));
adminFormRoutes.get("/event-registration/:eventId", handle(getEventRegistration));
adminFormRoutes.put("/event-registration/:eventId", handle(setEventRegistration));
adminFormRoutes.get("/:id", handle(getForm));
adminFormRoutes.patch("/:id", handle(saveFormDraft));
adminFormRoutes.post("/:id/publish", handle(publishForm));
adminFormRoutes.post("/:id/close", handle(closeForm));
adminFormRoutes.get("/:id/responses", handle(listFormResponses));
adminFormRoutes.patch("/:id/responses/:responseId", handle(reviewFormResponse));
adminFormRoutes.post("/:id/responses/:responseId/retry-email", handle(retryFormResponseEmail));
adminFormRoutes.get("/:id/responses.csv", handle(exportFormResponses));

const publicFormRoutes = express.Router();
publicFormRoutes.use(publicFormHeaders);
publicFormRoutes.get("/:slug", handle(getPublicForm));
publicFormRoutes.get("/:slug/receipts/:token", handle(getPublicFormReceipt));
publicFormRoutes.post("/:slug/submissions", (req, res, next) => {
  const limit = consumeRateLimit(`public-form-submit:${clientIp(req)}`, { max: 30, windowMs: 60_000 });
  if (!limit.ok) {
    res.set("Retry-After", String(Math.ceil(limit.retryAfterMs / 1000)));
    return res.status(429).json({ message: "Too many requests. Try again shortly." });
  }
  return next();
}, handle(submitForm));

export { adminFormRoutes, publicFormRoutes };
