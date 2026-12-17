import express from "express";
import User from "../models/User.js";
import CheckInLog from "../models/CheckInLog.js";
import UserStatus from "../models/UserStatus.js";
import BannedMembershipId from "../models/BannedMembershipId.js";
import {
  requireAuth,
  requirePermission,
} from "../middleware/requireAuth.js";

import { setPublicNoStore } from "../utils/httpCache.js";
import {
  isMakerspaceBanned,
  isVisitorMembershipId,
  issueVisitConfirmation,
  matchesVisitConfirmation,
  memberInitials,
  nextVisitAction,
  normalizeMembershipId,
  readMakerspaceMemberState,
  readMakerspaceStatus,
  recordMakerspaceVisit,
  scanIdentifier,
  visitRetryAfter,
  visitorDetails,
  visitorMembershipId,
} from "../utils/makerspaceAccess.js";
import { clientIp, consumeRateLimit } from "../utils/simpleRateLimit.js";

const router = express.Router();
export const publicScanRoutes = express.Router();

const handle = (handler) => (req, res, next) => handler(req, res).catch(next);

const preventAttendanceCaching = (_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
};

const parsePositiveInt = (value, fallback) => {
  const n = Number.parseInt(String(value ?? ""), 10);
  if (Number.isFinite(n) && n > 0) return n;
  return fallback;
};

/**
 * @openapi
 * tags:
 *   - name: Check-In
 *     description: Check-in system endpoints (IN/OUT, live status, history)
 */

const rejectScan = (res, status, code, message) =>
  res.status(status).json({ code, message });

const notFound = (res) =>
  rejectScan(res, 404, "MEMBERSHIP_NOT_FOUND", "No active IEDC membership is linked to this ID.");

const banned = (res) =>
  rejectScan(res, 403, "ACCESS_BLOCKED", "This membership cannot check in. Ask the Makerspace team for help.");

const statusChanged = (res) =>
  rejectScan(res, 409, "STATUS_CHANGED", "Check-in status changed or this confirmation expired. Look up your ID again.");

const retryScan = (res, retryAfterSeconds, message) => {
  res.set("Retry-After", String(retryAfterSeconds));
  return res.status(429).json({ code: "TRY_AGAIN", message, retryAfterSeconds });
};

const protectScan = (req, res, next) => {
  setPublicNoStore(res);
  const limit = consumeRateLimit(`makerspace-scan:${req.route.path}:${clientIp(req)}`, {
    max: 90,
    windowMs: 60_000,
  });
  if (!limit.ok) {
    return retryScan(res, Math.ceil(limit.retryAfterMs / 1000), "Too many requests. Try again shortly.");
  }
  next();
};

const parseScanForm = express.urlencoded({ extended: false, limit: "4kb", parameterLimit: 8 });
const parseScanJson = express.json({ limit: "4kb" });
const parseScanBody = (req, res, next) => {
  const parse = req.is("application/x-www-form-urlencoded") ? parseScanForm : parseScanJson;
  parse(req, res, (error) => {
    if (!error) return next();
    if (error.status === 413) {
      return rejectScan(res, 413, "INVALID_SCAN_BODY", "The visit request is too large.");
    }
    if (error.status >= 400 && error.status < 500) {
      return rejectScan(res, error.status, "INVALID_SCAN_BODY", "The visit request could not be read.");
    }
    return next(error);
  });
};

/**
 * @openapi
 * /api/makerspace/lookup:
 *   post:
 *     tags: [Check-In]
 *     summary: Find an IEDC member and the available visit action
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [identifier]
 *             properties:
 *               identifier: { type: string, maxLength: 80 }
 *         application/x-www-form-urlencoded:
 *           schema:
 *             type: object
 *             required: [identifier]
 *             properties:
 *               identifier: { type: string, maxLength: 80 }
 *     responses:
 *       200:
 *         description: Initials, current status, next action, and a short-lived confirmation
 *       404:
 *         description: No active linked membership
 */
publicScanRoutes.post("/makerspace/lookup", protectScan, parseScanBody, handle(async (req, res) => {
  const identifier = scanIdentifier(req.body?.identifier);
  if (!identifier) return rejectScan(res, 400, "INVALID_IDENTIFIER", "Enter an IEDC ID or admission number.");

  const state = await readMakerspaceMemberState(identifier);
  if (!state) return notFound(res);
  const { member, status, banned: accessBlocked } = state;
  const nextAction = nextVisitAction(status);
  if (nextAction === "IN" && accessBlocked) return banned(res);

  return res.json({
    displayName: memberInitials(member.name),
    currentStatus: status?.currentStatus ?? "OUT",
    nextAction,
    confirmation: issueVisitConfirmation(member.membershipId, nextAction, status),
  });
}));

/**
 * @openapi
 * /api/makerspace/visit:
 *   post:
 *     tags: [Check-In]
 *     summary: Confirm the visit action from lookup
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [identifier, action, confirmation]
 *             properties:
 *               identifier: { type: string, maxLength: 80 }
 *               action: { type: string, enum: [IN, OUT] }
 *               confirmation: { type: string }
 *         application/x-www-form-urlencoded:
 *           schema:
 *             type: object
 *             required: [identifier, action, confirmation]
 *             properties:
 *               identifier: { type: string, maxLength: 80 }
 *               action: { type: string, enum: [IN, OUT] }
 *               confirmation: { type: string }
 *     responses:
 *       201:
 *         description: Visit recorded
 *       409:
 *         description: Confirmation expired or the visit status changed
 *       429:
 *         description: Retry after cooldown or rate limit
 */
publicScanRoutes.post("/makerspace/visit", protectScan, parseScanBody, handle(async (req, res) => {
  const identifier = scanIdentifier(req.body?.identifier);
  const { action, confirmation } = req.body ?? {};
  if (!identifier || (action !== "IN" && action !== "OUT") || typeof confirmation !== "string") {
    return rejectScan(res, 400, "INVALID_VISIT", "Look up your ID and confirm the available action.");
  }

  const state = await readMakerspaceMemberState(identifier);
  if (!state) return notFound(res);
  const { member, status: previous, banned: accessBlocked } = state;
  const { membershipId } = member;
  if (action !== nextVisitAction(previous) || !matchesVisitConfirmation(confirmation, membershipId, action, previous)) {
    return statusChanged(res);
  }
  if (action === "IN" && accessBlocked) return banned(res);

  const retryAfterSeconds = await visitRetryAfter(membershipId, previous);
  if (retryAfterSeconds) return retryScan(res, retryAfterSeconds, "A visit was just recorded. Try again shortly.");

  const visit = await recordMakerspaceVisit(member, action, previous);
  if (visit.conflict) return statusChanged(res);
  if (visit.banned) return banned(res);
  return res.status(201).json({ currentStatus: action, timestamp: visit.timestamp });
}));

/**
 * @openapi
 * /api/makerspace/visitor/status:
 *   post:
 *     tags: [Check-In]
 *     summary: Read Makerspace attendance status for a staff or guest browser token
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [token]
 *             properties:
 *               token: { type: string, pattern: '^[a-f0-9]{64}$' }
 *         application/x-www-form-urlencoded:
 *           schema:
 *             type: object
 *             required: [token]
 *             properties:
 *               token: { type: string, pattern: '^[a-f0-9]{64}$' }
 *     responses:
 *       200:
 *         description: Current visit status
 *       400:
 *         description: Invalid visitor token
 */
publicScanRoutes.post("/makerspace/visitor/status", protectScan, parseScanBody, handle(async (req, res) => {
  const membershipId = visitorMembershipId(req.body?.token);
  if (!membershipId) return rejectScan(res, 400, "INVALID_VISITOR_TOKEN", "This visitor session is invalid.");
  const previous = await readMakerspaceStatus(membershipId);
  return res.json({ currentStatus: previous?.currentStatus ?? "OUT" });
}));

/**
 * @openapi
 * /api/makerspace/visitor/visit:
 *   post:
 *     tags: [Check-In]
 *     summary: Record a staff or guest visit using a browser token
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [token, action]
 *             properties:
 *               token: { type: string, pattern: '^[a-f0-9]{64}$' }
 *               action: { type: string, enum: [IN, OUT] }
 *               visitorType: { type: string, enum: [staff, guest], description: Required for IN }
 *               name: { type: string, maxLength: 100, description: Required for IN }
 *               organisation: { type: string, maxLength: 120, description: Required for guest check-in }
 *         application/x-www-form-urlencoded:
 *           schema:
 *             type: object
 *             required: [token, action]
 *             properties:
 *               token: { type: string, pattern: '^[a-f0-9]{64}$' }
 *               action: { type: string, enum: [IN, OUT] }
 *               visitorType: { type: string, enum: [staff, guest], description: Required for IN }
 *               name: { type: string, maxLength: 100, description: Required for IN }
 *               organisation: { type: string, maxLength: 120, description: Required for guest check-in }
 *     responses:
 *       201:
 *         description: Visitor attendance recorded
 *       400:
 *         description: Invalid visitor details or token
 *       409:
 *         description: The requested action conflicts with the current visit status
 */
publicScanRoutes.post("/makerspace/visitor/visit", protectScan, parseScanBody, handle(async (req, res) => {
  const { token, action } = req.body ?? {};
  const membershipId = visitorMembershipId(token);
  if (!membershipId) return rejectScan(res, 400, "INVALID_VISITOR_TOKEN", "This visitor session is invalid.");
  if (action !== "IN" && action !== "OUT") {
    return rejectScan(res, 400, "INVALID_VISIT", "Choose Check in or Check out.");
  }

  const details = action === "IN" ? visitorDetails(req.body) : null;
  if (action === "IN" && !details) {
    const message = req.body.visitorType === "guest"
      ? "Enter your name and organisation."
      : "Enter your name and choose Staff or Guest.";
    return rejectScan(res, 400, "INVALID_VISITOR_DETAILS", message);
  }

  const previous = await readMakerspaceStatus(membershipId);
  const conflict = () => rejectScan(res, 409, "STATUS_CHANGED", "Your visit status changed. Refresh your visit status and try again.");
  if (action !== nextVisitAction(previous)) return conflict();
  if (action === "IN" && await isMakerspaceBanned(membershipId)) return banned(res);

  const retryAfterSeconds = await visitRetryAfter(membershipId, previous);
  if (retryAfterSeconds) return retryScan(res, retryAfterSeconds, "A visit was just recorded. Try again shortly.");

  const visit = await recordMakerspaceVisit({ membershipId, ...(details ?? { name: previous.userName }) }, action, previous);
  if (visit.conflict) return conflict();
  if (visit.banned) return banned(res);
  return res.status(201).json({ currentStatus: action, timestamp: visit.timestamp });
}));

/**
 * @openapi
 * /api/makerspace/checkin:
 *   post:
 *     tags:
 *       - Check-In
 *     summary: Check a member IN/OUT
 *     description: Record attendance by membership ID with an authorized Makerspace operator session.
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               membershipId:
 *                 type: string
 *               action:
 *                 type: string
 *                 enum: [IN, OUT]
 *             required:
 *               - membershipId
 *               - action
 *     responses:
 *       201:
 *         description: Check-in recorded
 *       400:
 *         description: Invalid input
 *       401:
 *         description: Sign-in required
 *       403:
 *         description: Operator or member access blocked
 *       404:
 *         description: User not found
 *       409:
 *         description: Invalid state transition (already IN / not IN yet)
 *       429:
 *         description: Scan too frequent (cooldown)
 */
router.post("/makerspace/checkin", preventAttendanceCaching, requireAuth, requirePermission("makerspace"), handle(async (req, res) => {
  const membershipId = normalizeMembershipId(req.body?.membershipId);
  const action = String(req.body?.action ?? "")
    .trim()
    .toUpperCase();

  if (!membershipId) {
    return res.status(400).json({ message: "membershipId is required" });
  }

  if (action !== "IN" && action !== "OUT") {
    return res.status(400).json({ message: "action must be one of: IN, OUT" });
  }
  if (isVisitorMembershipId(membershipId)) return res.status(404).json({ message: "User not found" });

  // Check if banned
  const isBanned = await BannedMembershipId.findOne({ membershipId }).lean();
  if (isBanned && action === "IN") {
    return res
      .status(403)
      .json({ message: "This membership ID is banned from makerspace" });
  }

  const user = await User.findOne({ membershipId }).select("name membershipId");
  if (!user) {
    return res.status(404).json({ message: "User not found" });
  }

  const previous = await readMakerspaceStatus(membershipId);
  const invalidTransition = (status) => res.status(409).json({
    message: status?.currentStatus === "IN" ? "User is already checked in" : "User is not currently checked in",
    membershipId,
    currentStatus: status?.currentStatus ?? "OUT",
  });

  if (action !== nextVisitAction(previous)) return invalidTransition(previous);

  const retryAfterSeconds = await visitRetryAfter(membershipId);
  if (retryAfterSeconds) {
    res.set("Retry-After", String(retryAfterSeconds));
    return res.status(429).json({
      message: "Scan too frequent. Please try again shortly.",
      membershipId,
      retryAfterSeconds,
    });
  }

  const visit = await recordMakerspaceVisit(user, action, previous);
  if (visit.conflict) return invalidTransition(await readMakerspaceStatus(membershipId));
  if (visit.banned) return res.status(403).json({ message: "This membership ID is banned from makerspace" });

  return res.status(201).json({
    message: "Recorded",
    membershipId,
    userName: user.name,
    action,
    timestamp: visit.timestamp,
    currentStatus: action,
    lastUpdated: visit.timestamp,
  });
}));

/**
 * @openapi
 * /api/makerspace/active:
 *   get:
 *     tags:
 *       - Check-In
 *     summary: List currently active (IN) members
 *     security:
 *       - cookieAuth: []
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: view
 *         description: Use total to return only the number of checked-in attendees.
 *         schema: { type: string, enum: [total] }
 *     responses:
 *       200:
 *         description: Active users
 *       401:
 *         description: Not authenticated
 */
router.get("/makerspace/active", preventAttendanceCaching, requireAuth, requirePermission("makerspace"), handle(async (req, res) => {
  const filter = { currentStatus: "IN" };
  if (req.query?.view === "total") {
    return res.json({ total: await UserStatus.countDocuments(filter) });
  }

  const active = await UserStatus.find(filter)
    .sort({ userName: 1 })
    .lean();

  return res.json({ total: active.length, data: active });
}));

/**
 * @openapi
 * /api/makerspace/history:
 *   get:
 *     tags:
 *       - Check-In
 *     summary: Paginated check-in history
 *     security:
 *       - cookieAuth: []
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: page
 *         schema: { type: integer, minimum: 1 }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 100 }
 *       - in: query
 *         name: membershipId
 *         schema: { type: string }
 *       - in: query
 *         name: action
 *         schema:
 *           type: string
 *           enum: [IN, OUT]
 *       - in: query
 *         name: view
 *         description: Use total to return only the exact count for the given filters.
 *         schema: { type: string, enum: [total] }
 *     responses:
 *       200:
 *         description: History page
 *       401:
 *         description: Not authenticated
 */
router.get("/makerspace/history", preventAttendanceCaching, requireAuth, requirePermission("makerspace"), handle(async (req, res) => {
  const page = parsePositiveInt(req.query?.page, 1);
  const limit = Math.min(parsePositiveInt(req.query?.limit, 20), 100);

  const membershipId = normalizeMembershipId(req.query?.membershipId);
  const action = String(req.query?.action ?? "")
    .trim()
    .toUpperCase();

  const filter = {};
  if (membershipId) filter.membershipId = membershipId;
  if (action === "IN" || action === "OUT") filter.action = action;

  const count = CheckInLog.countDocuments(filter);
  if (!filter.membershipId && !filter.action) count.hint("_id_");
  if (req.query?.view === "total") return res.json({ total: await count });

  const skip = (page - 1) * limit;

  const [total, data] = await Promise.all([
    count,
    CheckInLog.find(filter)
      .sort({ timestamp: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
  ]);

  return res.json({
    page,
    limit,
    total,
    totalPages: Math.max(1, Math.ceil(total / limit)),
    data,
  });
}));

/**
 * @openapi
 * /api/makerspace/desk-checkin:
 *   post:
 *     tags: [Check-In]
 *     summary: Check in an IEDC member by membership ID or admission number
 *     security:
 *       - cookieAuth: []
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [identifier]
 *             properties:
 *               identifier: { type: string, maxLength: 80 }
 *     responses:
 *       201:
 *         description: Member checked in
 *       400:
 *         description: Invalid identifier
 *       401:
 *         description: Sign-in required
 *       403:
 *         description: Operator or member access blocked
 *       404:
 *         description: No active linked membership
 *       409:
 *         description: Member already checked in or another visit updated attendance
 *       429:
 *         description: Retry after cooldown
 */
router.post("/makerspace/desk-checkin", requireAuth, requirePermission("makerspace"), handle(async (req, res) => {
  const identifier = scanIdentifier(req.body?.identifier);
  if (!identifier) return rejectScan(res, 400, "INVALID_IDENTIFIER", "Enter an IEDC ID or admission number.");

  const state = await readMakerspaceMemberState(identifier);
  if (!state) return notFound(res);
  const { member, status: previous, banned: accessBlocked } = state;
  const { membershipId } = member;
  if (accessBlocked) return banned(res);

  if (previous?.currentStatus === "IN") {
    return rejectScan(res, 409, "ALREADY_CHECKED_IN", "This member is already checked in.");
  }

  const retryAfterSeconds = await visitRetryAfter(membershipId, previous);
  if (retryAfterSeconds) return retryScan(res, retryAfterSeconds, "A visit was just recorded. Try again shortly.");

  const visit = await recordMakerspaceVisit(member, "IN", previous);
  if (visit.conflict) {
    return rejectScan(res, 409, "STATUS_CHANGED", "Attendance changed while checking in this member. Refresh and try again.");
  }
  if (visit.banned) return banned(res);
  return res.status(201).json({ currentStatus: "IN", timestamp: visit.timestamp, userName: member.name, membershipId });
}));

/**
 * @openapi
 * /api/makerspace/checkout:
 *   post:
 *     tags:
 *       - Check-In
 *     summary: Force checkout a member
 *     security:
 *       - cookieAuth: []
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               membershipId:
 *                 type: string
 *             required:
 *               - membershipId
 *     responses:
 *       200:
 *         description: Member checked out
 *       400:
 *         description: Invalid input
 *       404:
 *         description: User not found
 *       409:
 *         description: User not checked in
 */
router.post("/makerspace/checkout", requireAuth, requirePermission("makerspace"), handle(async (req, res) => {
  const membershipId = normalizeMembershipId(req.body?.membershipId);

  if (!membershipId) {
    return res.status(400).json({ message: "membershipId is required" });
  }

  const previous = await readMakerspaceStatus(membershipId);
  if (!previous && !await readMakerspaceMemberState(membershipId)) {
    return res.status(404).json({ message: "User not found" });
  }

  const notCheckedIn = () => res.status(409).json({
    message: "User is not currently checked in",
    membershipId,
    currentStatus: "OUT",
  });
  if (previous?.currentStatus !== "IN") return notCheckedIn();

  const visit = await recordMakerspaceVisit({ membershipId, name: previous.userName }, "OUT", previous);
  if (visit.conflict) return notCheckedIn();

  return res.json({
    message: "Checked out",
    membershipId,
    userName: previous.userName,
    currentStatus: "OUT",
    lastUpdated: visit.timestamp,
  });
}));

async function banAndCheckOut(fields, session) {
  const [ban] = await BannedMembershipId.create([fields], { session });
  let member;
  try {
    member = await UserStatus.findOneAndUpdate(
      { membershipId: fields.membershipId, currentStatus: "IN" },
      { $set: { currentStatus: "OUT", lastUpdated: ban.bannedAt } },
      { session, new: false },
    ).lean();
    if (member) {
      await CheckInLog.create([{
        _id: ban._id,
        membershipId: member.membershipId,
        userName: member.userName,
        ...(member.visitor ? { visitor: member.visitor } : {}),
        action: "OUT",
        timestamp: ban.bannedAt,
      }], { session });
    }
  } catch (error) {
    if (!session) {
      // A standalone MongoDB has no multi-document transactions.
      // If a log write succeeded but its acknowledgement was lost, the work is complete.
      if (member && await CheckInLog.exists({ _id: ban._id })) return;
      if (member) {
        await UserStatus.updateOne(
          { _id: member._id, currentStatus: "OUT", lastUpdated: ban.bannedAt },
          { $set: { currentStatus: "IN", lastUpdated: member.lastUpdated, updatedAt: member.updatedAt } },
          { timestamps: false },
        );
      }
      await BannedMembershipId.deleteOne({ _id: ban._id });
    }
    throw error;
  }
}

/**
 * @openapi
 * /api/makerspace/ban:
 *   post:
 *     tags:
 *       - Check-In
 *     summary: Ban a membership ID from makerspace
 *     security:
 *       - cookieAuth: []
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               membershipId:
 *                 type: string
 *               reason:
 *                 type: string
 *             required:
 *               - membershipId
 *     responses:
 *       201:
 *         description: Membership ID banned
 *       400:
 *         description: Invalid input
 *       409:
 *         description: Already banned
 */
router.post("/makerspace/ban", requireAuth, requirePermission("makerspace"), handle(async (req, res) => {
  const membershipId = normalizeMembershipId(req.body?.membershipId);
  const reason = String(req.body?.reason ?? "").trim();

  if (!membershipId) {
    return res.status(400).json({ message: "membershipId is required" });
  }

  const fields = { membershipId, reason, bannedBy: req.user?.membershipId || "unknown" };
  try {
    try {
      await BannedMembershipId.db.transaction(session => banAndCheckOut(fields, session));
    } catch (error) {
      const transactionError = error.originalError ?? error;
      if (transactionError.code !== 20 || !/replica set member or mongos/i.test(transactionError.message)) throw error;
      await banAndCheckOut(fields, null);
    }
  } catch (error) {
    if (error.code === 11000 && error.keyPattern?.membershipId) {
      return res.status(409).json({ message: "Membership ID is already banned" });
    }
    console.error("Could not block makerspace access", error);
    return res.status(500).json({ message: "Could not block makerspace access" });
  }

  return res.status(201).json({
    message: "Banned",
    membershipId,
  });
}));

/**
 * @openapi
 * /api/makerspace/unban:
 *   post:
 *     tags:
 *       - Check-In
 *     summary: Unban a membership ID from makerspace
 *     security:
 *       - cookieAuth: []
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               membershipId:
 *                 type: string
 *             required:
 *               - membershipId
 *     responses:
 *       200:
 *         description: Membership ID unbanned
 *       400:
 *         description: Invalid input
 *       404:
 *         description: Not banned
 */
router.post("/makerspace/unban", requireAuth, requirePermission("makerspace"), handle(async (req, res) => {
  const membershipId = normalizeMembershipId(req.body?.membershipId);

  if (!membershipId) {
    return res.status(400).json({ message: "membershipId is required" });
  }

  const result = await BannedMembershipId.deleteOne({ membershipId });

  if (result.deletedCount === 0) {
    return res.status(404).json({ message: "Membership ID is not banned" });
  }

  return res.json({
    message: "Unbanned",
    membershipId,
  });
}));

export default router;
