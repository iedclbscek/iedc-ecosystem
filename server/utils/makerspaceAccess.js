import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import BannedMembershipId from "../models/BannedMembershipId.js";
import CheckInLog from "../models/CheckInLog.js";
import Registration from "../models/Registration.js";
import StaffGuestRegistration from "../models/StaffGuestRegistration.js";
import User from "../models/User.js";
import UserStatus from "../models/UserStatus.js";

const CONFIRMATION_LIFETIME = 5 * 60_000;
const cooldownSeconds = Number.parseInt(process.env.CHECKIN_COOLDOWN_SECONDS ?? "3", 10);
const cooldownMs = cooldownSeconds > 0 ? cooldownSeconds * 1000 : 0;
const STAFF_ORGANISATION = "LBS College of Engineering, Kasaragod";
export const normalizeMembershipId = (value) => String(value ?? "").trim().toLowerCase();

export const isVisitorMembershipId = (value) => value.startsWith("visit-");

export function visitorMembershipId(token) {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return "";
  return `visit-${createHash("sha256").update("iedc-makerspace-visitor:v1:").update(token).digest("hex")}`;
}

function visitorText(value, maxlength) {
  if (typeof value !== "string" || /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(value)) return null;
  const text = value.trim();
  return text.length <= maxlength ? text : null;
}

export function visitorDetails({ visitorType, name, organisation }) {
  if (visitorType !== "staff" && visitorType !== "guest") return null;
  const displayName = visitorText(name, 100);
  const affiliation = visitorType === "staff" ? STAFF_ORGANISATION : visitorText(organisation, 120);
  if (!displayName || !affiliation) return null;
  return { name: displayName, visitor: { type: visitorType, organisation: affiliation } };
}

export const scanIdentifier = (value) => {
  if (typeof value !== "string" || /[\u0000-\u001f\u007f]/.test(value)) return "";
  const trimmed = value.trim();
  return trimmed.length <= 80 ? trimmed : "";
};

function fromRegistration(record) {
  const membershipId = normalizeMembershipId(record?.membershipId);
  if (!membershipId || isVisitorMembershipId(membershipId) || record.status !== "active") return null;
  return { membershipId, name: [record.firstName, record.lastName].filter(Boolean).join(" ") };
}

const memberFields = { firstName: 1, lastName: 1, membershipId: 1, status: 1 };

function membershipFilter(identifier, canonical) {
  const spellings = [...new Set([identifier, canonical, identifier.toUpperCase()])];
  return { membershipId: { $in: spellings } };
}

function registrationFilter(identifier, byMembershipId) {
  return { $or: [byMembershipId, { admissionNo: identifier.toUpperCase() }] };
}

async function findFallbackMember(canonical, byMembershipId) {
  const staffOrGuest = await StaffGuestRegistration.collection.find(byMembershipId)
    .project(memberFields).limit(2).toArray();
  if (staffOrGuest.length) return staffOrGuest.length === 1 ? fromRegistration(staffOrGuest[0]) : null;

  const portalMember = await User.collection.findOne({ membershipId: canonical },
    { projection: { name: 1, registrationRef: 1 } });
  if (portalMember?.registrationRef) {
    // A portal account with a registration must use that registration's active membership.
    const linked = await Registration.findById(portalMember.registrationRef)
      .select(memberFields).lean();
    const member = fromRegistration(linked);
    return member?.membershipId === canonical ? member : null;
  }
  return portalMember?.name ? { membershipId: canonical, name: portalMember.name } : null;
}

export async function readMakerspaceMemberState(identifier) {
  const canonical = normalizeMembershipId(identifier);
  if (!canonical || isVisitorMembershipId(canonical)) return null;
  const byMembershipId = membershipFilter(identifier, canonical);
  const records = await Registration.collection.aggregate([
    { $match: registrationFilter(identifier, byMembershipId) },
    { $limit: 2 },
    {
      $project: {
        firstName: 1, lastName: 1, membershipId: 1, status: 1,
        lookupKey: { $toLower: "$membershipId" },
      },
    },
    {
      $lookup: {
        from: UserStatus.collection.name,
        localField: "lookupKey",
        foreignField: "membershipId",
        as: "visitStatus",
      },
    },
    {
      $lookup: {
        from: BannedMembershipId.collection.name,
        localField: "lookupKey",
        foreignField: "membershipId",
        as: "bans",
      },
    },
    { $project: {
      firstName: 1, lastName: 1, membershipId: 1, status: 1, lookupKey: 1,
      "visitStatus._id": 1, "visitStatus.currentStatus": 1, "visitStatus.lastUpdated": 1,
      "visitStatus.userName": 1, "visitStatus.visitor": 1, "visitStatus.updatedAt": 1,
      "bans._id": 1,
    } },
  ]).toArray();
  if (records.length > 1) return null;
  const [record] = records;
  const member = record ? fromRegistration(record) : await findFallbackMember(canonical, byMembershipId);
  if (!member) return null;
  // Confirm the MongoDB key matches JavaScript normalization, including legacy IDs.
  if (record?.lookupKey === member.membershipId) {
    return { member, status: record.visitStatus[0] ?? null, banned: record.bans.length > 0 };
  }
  const [status, ban] = await Promise.all([
    readMakerspaceStatus(member.membershipId),
    isMakerspaceBanned(member.membershipId),
  ]);
  return { member, status, banned: Boolean(ban) };
}

export function memberInitials(name) {
  return name.trim().split(/\s+/).slice(0, 2).map((word) => {
    const initial = Array.from(word).find((character) => /\p{L}/u.test(character));
    return initial && `${initial.toUpperCase()}.`;
  }).filter(Boolean).join(" ") || "IEDC member";
}

export const readMakerspaceStatus = (membershipId) => UserStatus.collection.findOne({ membershipId: normalizeMembershipId(membershipId) });
export const nextVisitAction = (status) => status?.currentStatus === "IN" ? "OUT" : "IN";
export const isMakerspaceBanned = (membershipId) => BannedMembershipId.collection.findOne(
  { membershipId: normalizeMembershipId(membershipId) },
  { projection: { _id: 1 } },
);

function signConfirmation(membershipId, action, status, expiresAt) {
  return createHmac("sha256", process.env.JWT_SECRET)
    .update(JSON.stringify([
      "makerspace-visit:v1", membershipId, action, status?._id, status?.lastUpdated, expiresAt,
    ]))
    .digest();
}

export function issueVisitConfirmation(membershipId, action, status) {
  const expiresAt = Date.now() + CONFIRMATION_LIFETIME;
  return `${expiresAt}.${signConfirmation(membershipId, action, status, expiresAt).toString("base64url")}`;
}

export function matchesVisitConfirmation(confirmation, membershipId, action, status) {
  if (typeof confirmation !== "string" || !/^\d{13}\.[\w-]{43}$/.test(confirmation)) return false;
  const [expiry, digest] = confirmation.split(".");
  const expiresAt = Number(expiry);
  if (expiresAt <= Date.now() || expiresAt > Date.now() + CONFIRMATION_LIFETIME) return false;
  return timingSafeEqual(Buffer.from(digest, "base64url"), signConfirmation(membershipId, action, status, expiresAt));
}

export async function visitRetryAfter(membershipId, status) {
  if (!cooldownMs) return 0;
  const last = await CheckInLog.collection.findOne(
    { membershipId: normalizeMembershipId(membershipId) },
    { projection: { timestamp: 1 }, sort: { timestamp: -1 } },
  );
  const lastLogTime = last?.timestamp?.getTime() ?? 0;
  const lastStatusTime = status?.lastUpdated?.getTime() ?? 0;
  const cooldownRemaining = Math.max(lastLogTime, lastStatusTime) + cooldownMs - Date.now();
  return Math.max(0, Math.ceil(cooldownRemaining / 1000));
}

function visitFilter(status) {
  return { _id: status._id, currentStatus: status.currentStatus, lastUpdated: status.lastUpdated };
}

export async function recordMakerspaceVisit(member, action, previous, { enforceBan = true } = {}) {
  const { membershipId, name: userName } = member;
  const visitor = action === "OUT" ? previous?.visitor : member.visitor;
  const visitorFields = visitor ? { visitor } : {};
  // Make this a distinct version even when two changes land in the same millisecond.
  const timestamp = new Date(Math.max(Date.now(), (+previous?.lastUpdated || 0) + 1));
  const changes = { userName, ...visitorFields, currentStatus: action, lastUpdated: timestamp };
  let status;
  if (previous) {
    status = await UserStatus.findOneAndUpdate(visitFilter(previous), { $set: changes }, { returnDocument: "after" }).lean();
    if (!status) return { conflict: true };
  } else {
    try {
      status = await UserStatus.create({ membershipId, ...changes });
    } catch (error) {
      if (error.code === 11000) return { conflict: true };
      throw error;
    }
  }

  async function restoreStatus() {
    if (!previous) await UserStatus.deleteOne(visitFilter(status));
    else await UserStatus.updateOne(visitFilter(status), {
      $set: {
        userName: previous.userName,
        currentStatus: previous.currentStatus,
        lastUpdated: previous.lastUpdated,
        updatedAt: previous.updatedAt,
        ...(previous.visitor ? { visitor: previous.visitor } : {}),
      },
      ...(visitor && !previous.visitor ? { $unset: { visitor: "" } } : {}),
    }, { timestamps: false });
  }

  const log = new CheckInLog({ membershipId, userName, ...visitorFields, action, timestamp });
  try {
    // Recheck after the atomic claim so a concurrent ban can still block entry.
    if (enforceBan && action === "IN" && await isMakerspaceBanned(membershipId)) {
      await restoreStatus();
      return { banned: true };
    }
    await log.save();
  } catch (error) {
    // A lost acknowledgement can still mean the log was saved.
    if (!await CheckInLog.exists({ _id: log._id })) {
      await restoreStatus();
      throw error;
    }
  }

  return { timestamp };
}
