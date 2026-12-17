import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import cookieParser from "cookie-parser";
import express from "express";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import BannedMembershipId from "../models/BannedMembershipId.js";
import CheckInLog from "../models/CheckInLog.js";
import Registration from "../models/Registration.js";
import StaffGuestRegistration from "../models/StaffGuestRegistration.js";
import User from "../models/User.js";
import UserStatus from "../models/UserStatus.js";

const mongoUri = process.env.TEST_MONGO_URI;

test("Makerspace records check-ins, enforces cooldowns and applies a supervisor ban", { skip: !mongoUri }, async () => {
  process.env.CHECKIN_COOLDOWN_SECONDS = "60";
  process.env.JWT_SECRET = "offline-makerspace-test-key";
  const { default: router, publicScanRoutes } = await import("../routes/checkinRoutes.js");
  const app = express().use(cookieParser()).use("/api", publicScanRoutes).use(express.json()).use("/api", router);
  let server;

  await mongoose.connect(mongoUri, { dbName: `makerspace_test_${randomUUID().replaceAll("-", "")}` });
  try {
    await Promise.all([User.init(), UserStatus.init(), CheckInLog.init(), BannedMembershipId.init()]);
    const member = await User.create({ name: "Test Member", membershipId: "iedc25cs001", password: "unused" });
    const operator = await User.create({ name: "Test Supervisor", membershipId: "iedc25cs002", password: "unused", role: "Execom", permissions: ["makerspace"] });
    const sessionFor = (user) => `token=${jwt.sign({ id: user._id }, process.env.JWT_SECRET)}`;
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");

    async function request(path, { body, cookie } = {}) {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/api/makerspace/${path}`, {
        method: body ? "POST" : "GET",
        headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(cookie ? { cookie } : {}) },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(5000),
      });
      return { status: res.status, headers: res.headers, body: await res.json() };
    }
    const cookie = sessionFor(operator);
    const scan = (action) => request("checkin", { cookie, body: { membershipId: " IEDC25CS001 ", action } });
    const unsigned = await request("checkin", { body: {} });
    assert.equal(unsigned.status, 401);
    assert.equal(unsigned.headers.get("Cache-Control"), "private, no-store");
    assert.equal((await request("checkin", { body: {}, cookie: sessionFor(member) })).status, 403);
    assert.equal((await request("active")).status, 401);
    assert.equal((await request("active", { cookie: sessionFor(member) })).status, 403);
    assert.equal((await scan("OUT")).status, 409);
    assert.equal((await scan("INVALID")).status, 400);

    const checkedIn = await scan("in");
    assert.equal(checkedIn.status, 201);
    assert.equal(checkedIn.body.currentStatus, "IN");
    assert.equal((await scan("IN")).status, 409);
    const coolingDown = await scan("OUT");
    assert.equal(coolingDown.status, 429);
    assert.equal(Number(coolingDown.headers.get("Retry-After")), coolingDown.body.retryAfterSeconds);
    assert.ok(coolingDown.body.retryAfterSeconds > 0);

    const active = await request("active", { cookie });
    assert.equal(active.headers.get("Cache-Control"), "private, no-store");
    assert.deepEqual(active.body.data.map(({ membershipId }) => membershipId), [member.membershipId]);
    const ban = () => request("ban", { cookie, body: { membershipId: member.membershipId, reason: "Test safety procedure" } });
    assert.equal((await ban()).status, 201);
    assert.equal((await ban()).status, 409);
    assert.equal((await request("active", { cookie })).body.total, 0);
    assert.equal((await scan("IN")).status, 403);

    const history = await request(`history?membershipId=${member.membershipId}&action=OUT&limit=1`, { cookie });
    assert.equal(history.status, 200);
    assert.equal(history.headers.get("Cache-Control"), "private, no-store");
    assert.equal(history.body.total, 1);
    assert.equal(history.body.data[0].action, "OUT");

    const unban = () => request("unban", { cookie, body: { membershipId: member.membershipId } });
    assert.equal((await unban()).status, 200);
    assert.equal((await unban()).status, 404);
    await CheckInLog.updateMany({ membershipId: member.membershipId }, { timestamp: new Date("2024-01-01T00:00:00Z") });
    assert.equal((await scan("IN")).status, 201);
    const forcedOut = await request("checkout", { cookie, body: { membershipId: member.membershipId } });
    assert.equal(forcedOut.status, 200);
    assert.equal(forcedOut.body.currentStatus, "OUT");
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); }
  }
});

test("Makerspace student access shares a single visit state across both identifiers", { skip: !mongoUri }, async () => {
  process.env.CHECKIN_COOLDOWN_SECONDS = "60";
  process.env.JWT_SECRET = "offline-makerspace-test-key";
  const { default: router, publicScanRoutes } = await import("../routes/checkinRoutes.js");
  const app = express().use(cookieParser()).use("/api", publicScanRoutes).use(express.json()).use("/api", router);
  const student = {
    firstName: "Synthetic",
    lastName: "Student",
    email: "synthetic.student@example.test",
    admissionNo: "TEST000172",
    userType: "student",
    status: "active",
  };
  const member = { ...student, membershipId: "IEDC25CS172" };
  const id = member.membershipId.toLowerCase();
  let server;

  await mongoose.connect(mongoUri, { dbName: `makerspace_test_${randomUUID().replaceAll("-", "")}` });
  try {
    await Promise.all([Registration.init(), User.init(), UserStatus.init(), CheckInLog.init(), BannedMembershipId.init()]);
    await Registration.collection.insertMany([
      member,
      { ...student, email: "unlinked@example.test", admissionNo: "TEST000173" },
      { ...member, email: "pending@example.test", admissionNo: "TEST000174", membershipId: "IEDC25CS174", status: "pending" },
      { ...member, email: "other@example.test", admissionNo: "TEST000176", membershipId: "IEDC25CS176" },
      { ...member, email: "legacy@example.test", admissionNo: "TEST000178", membershipId: " ÉDX178 " },
      { ...member, email: "collision@example.test", admissionNo: "IEDC25CS176", membershipId: "IEDC25CS177" },
    ]);
    await StaffGuestRegistration.init();
    await StaffGuestRegistration.collection.insertOne({
      firstName: "Legacy", lastName: "Staff", email: "legacy.staff@example.test",
      membershipId: "STAFF178", status: "active",
    });
    const operator = await User.create({ name: "Test Operator", membershipId: "iedc25cs175", password: "unused", role: "Execom", permissions: ["makerspace"] });
    const pendingStudent = await User.create({ name: "Pending Student", membershipId: "iedc25cs174", password: "unused" });
    assert.equal(await User.exists({ membershipId: id }), null);
    const cookie = `token=${jwt.sign({ id: operator._id }, process.env.JWT_SECRET)}`;
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");

    async function request(path, body, session = false) {
      const sessionCookie = session === true ? cookie : session;
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/makerspace/${path}`, {
        method: body ? "POST" : "GET",
        headers: { ...(body && !(body instanceof URLSearchParams) ? { "Content-Type": "application/json" } : {}), ...(sessionCookie ? { cookie: sessionCookie } : {}) },
        body: body instanceof URLSearchParams ? body : body && JSON.stringify(body),
        signal: AbortSignal.timeout(5000),
      });
      return { status: response.status, headers: response.headers, body: await response.json() };
    }

    const byId = " iEdC25Cs172 ";
    const byAdmission = " test000172 ";
    const lookup = (identifier) => request("lookup", { identifier });
    const visit = (identifier, action, confirmation) => request("visit", { identifier, action, confirmation });
    const deskCheckIn = (identifier, session = true) => request("desk-checkin", { identifier }, session);
    const assertStatusChanged = (response) => {
      assert.equal(response.status, 409);
      assert.equal(response.body.code, "STATUS_CHANGED");
    };

    assert.equal((await lookup({ $ne: null })).status, 400);
    const duplicate = new URLSearchParams([["identifier", byAdmission], ["identifier", byId]]);
    assert.equal((await request("lookup", duplicate)).status, 400);
    const tooLarge = await request("lookup", new URLSearchParams({ identifier: "x".repeat(4096) }));
    assert.equal(tooLarge.status, 413);
    assert.equal(tooLarge.body.code, "INVALID_SCAN_BODY");
    const jsonTooLarge = await lookup("x".repeat(4096));
    assert.equal(jsonTooLarge.status, 413);
    assert.equal(jsonTooLarge.body.code, "INVALID_SCAN_BODY");
    assert.equal((await lookup(operator.membershipId)).body.displayName, "T. O.");
    assert.equal((await lookup("staff178")).body.displayName, "L. S.");
    assert.equal((await deskCheckIn(byAdmission, false)).status, 401);
    const pendingCookie = `token=${jwt.sign({ id: pendingStudent._id }, process.env.JWT_SECRET)}`;
    assert.equal((await deskCheckIn(byAdmission, pendingCookie)).status, 403);
    for (const identifier of ["TEST00017", "TEST000173", "TEST000174", "iedc25cs174", "iedc25cs176"]) {
      const missing = await lookup(identifier);
      assert.equal(missing.status, 404);
      assert.equal(missing.body.code, "MEMBERSHIP_NOT_FOUND");
      assert.equal((await deskCheckIn(identifier)).status, 404);
    }

    const first = await request("lookup", new URLSearchParams({ identifier: byAdmission }));
    assert.equal(first.status, 200);
    assert.match(first.headers.get("Cache-Control") ?? "", /no-store/i);
    assert.equal(first.body.currentStatus, "OUT");
    assert.equal(first.body.nextAction, "IN");
    assert.match(first.body.displayName, /S.*S/i);
    assert.equal(typeof first.body.confirmation, "string");
    assert.ok(first.body.confirmation.length > 0);
    const publicPayload = JSON.stringify(first.body).toLowerCase();
    const fullName = `${member.firstName} ${member.lastName}`;
    for (const value of [fullName, member.email, member.admissionNo, member.membershipId]) {
      assert.ok(!publicPayload.includes(value.toLowerCase()));
    }
    assert.equal(await CheckInLog.countDocuments(), 0);
    assert.equal(await UserStatus.countDocuments(), 0);

    const alias = await lookup(byId);
    assert.equal(alias.status, 200);
    assert.equal(alias.body.displayName, first.body.displayName);
    assert.equal(alias.body.nextAction, "IN");
    assertStatusChanged(await visit("IEDC25CS177", "IN", first.body.confirmation));
    const confirmations = await Promise.all([
      request("visit", new URLSearchParams({ identifier: byAdmission, action: "IN", confirmation: first.body.confirmation })),
      visit(byId, "IN", alias.body.confirmation),
    ]);
    const recorded = confirmations.find(({ status }) => status === 201);
    assert.equal(recorded?.body.currentStatus, "IN");
    assert.ok(Number.isFinite(Date.parse(recorded.body.timestamp)));
    assertStatusChanged(confirmations.find(({ status }) => status !== 201));
    assert.equal(await CheckInLog.countDocuments({ membershipId: id, action: "IN" }), 1);
    assertStatusChanged(await visit(byAdmission, "IN", first.body.confirmation));

    const active = await request("active", undefined, true);
    assert.equal(active.status, 200);
    assert.deepEqual(active.body.data.map(({ membershipId }) => membershipId), [id]);
    assert.equal((await request("active?view=total")).status, 401);
    const activeTotal = await request("active?view=total", undefined, true);
    assert.equal(activeTotal.status, 200);
    assert.deepEqual(activeTotal.body, { total: active.body.data.length });
    const initiallyInside = await lookup(byId);
    assert.equal(initiallyInside.body.currentStatus, "IN");
    assert.equal(initiallyInside.body.nextAction, "OUT");
    const coolingDown = await visit(byId, "OUT", initiallyInside.body.confirmation);
    assert.equal(coolingDown.status, 429);
    assert.ok(Number(coolingDown.headers.get("Retry-After")) > 0);

    const past = new Date("2024-01-01T00:00:00Z");
    await CheckInLog.updateMany({ membershipId: id }, { timestamp: past });
    await UserStatus.updateOne({ membershipId: id }, { lastUpdated: past });
    const readyToLeave = await lookup(byId);
    const left = await visit(byId, "OUT", readyToLeave.body.confirmation);
    assert.equal(left.status, 201);
    assert.equal(left.body.currentStatus, "OUT");

    await CheckInLog.updateMany({ membershipId: id }, { timestamp: past });
    await UserStatus.updateOne({ membershipId: id }, { lastUpdated: past });
    const deskVisit = await deskCheckIn(byAdmission);
    assert.equal(deskVisit.status, 201);
    assert.equal(deskVisit.body.membershipId, id);
    assert.equal(deskVisit.body.userName, fullName);
    assert.equal(deskVisit.body.currentStatus, "IN");
    assert.equal((await lookup(byId)).body.nextAction, "OUT");
    assert.equal((await deskCheckIn(byId)).status, 409);
    const forcedOut = await request("checkout", { membershipId: id }, true);
    assert.equal(forcedOut.status, 200);
    assert.equal(forcedOut.body.currentStatus, "OUT");
    const history = await request(`history?membershipId=${id}`, undefined, true);
    assert.equal(history.status, 200);
    assert.deepEqual(history.body.data.map(({ action }) => action).sort(), ["IN", "IN", "OUT", "OUT"]);

    assert.equal((await request("history?view=total")).status, 401);
    assert.equal((await request("history?view=total", undefined, pendingCookie)).status, 403);
    const total = await request("history?view=total", undefined, true);
    assert.equal(total.status, 200);
    assert.deepEqual(total.body, { total: 4 });
    const departures = await request(`history?view=total&membershipId=${id}&action=OUT`, undefined, true);
    assert.equal(departures.status, 200);
    assert.deepEqual(departures.body, { total: 2 });

    const beforeBan = await lookup(byAdmission);
    assert.equal((await request("ban", { membershipId: id, reason: "Synthetic test" }, true)).status, 201);
    assert.equal((await visit(byAdmission, "IN", beforeBan.body.confirmation)).status, 403);
    assert.equal((await deskCheckIn(byId)).status, 403);
    assert.equal(await CheckInLog.countDocuments({ membershipId: id }), 4);

    const legacyMembershipId = "édx178";
    await UserStatus.create({ membershipId: legacyMembershipId, userName: "Synthetic Student", currentStatus: "IN" });
    assert.equal((await lookup("test000178")).body.nextAction, "OUT");
    await UserStatus.updateOne({ membershipId: legacyMembershipId }, { currentStatus: "OUT" });
    await BannedMembershipId.create({ membershipId: legacyMembershipId, reason: "Synthetic test" });
    assert.equal((await lookup("test000178")).status, 403);
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); }
  }
});

test("Makerspace staff and guest visits use a private device token and shared attendance records", { skip: !mongoUri }, async () => {
  process.env.CHECKIN_COOLDOWN_SECONDS = "60";
  process.env.JWT_SECRET = "offline-makerspace-test-key";
  const { default: router, publicScanRoutes } = await import("../routes/checkinRoutes.js");
  const app = express().use(cookieParser()).use("/api", publicScanRoutes).use(express.json()).use("/api", router);
  let server;

  await mongoose.connect(mongoUri, { dbName: `makerspace_test_${randomUUID().replaceAll("-", "")}` });
  try {
    await Promise.all([User.init(), UserStatus.init(), CheckInLog.init()]);
    const operator = await User.create({ name: "Test Operator", membershipId: "iedc25cs175", password: "unused", role: "Execom", permissions: ["makerspace"] });
    const cookie = `token=${jwt.sign({ id: operator._id }, process.env.JWT_SECRET)}`;
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");

    async function request(path, body, authenticated = false) {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/makerspace/${path}`, {
        method: body ? "POST" : "GET",
        headers: { ...(body && !(body instanceof URLSearchParams) ? { "Content-Type": "application/json" } : {}), ...(authenticated ? { cookie } : {}) },
        body: body instanceof URLSearchParams ? body : body && JSON.stringify(body),
        signal: AbortSignal.timeout(5000),
      });
      return { status: response.status, headers: response.headers, body: await response.json() };
    }

    const staffToken = randomBytes(32).toString("hex");
    const guestToken = randomBytes(32).toString("hex");
    const otherStaffToken = randomBytes(32).toString("hex");
    const visitorStatus = (token) => request("visitor/status", { token });
    const visitorVisit = (fields) => request("visitor/visit", fields);
    const name = "Synthetic Visitor";
    const staffOrg = "LBS College of Engineering, Kasaragod";
    const guestOrg = "Synthetic Lab + Design & Research";
    const staff = { token: staffToken, action: "IN", visitorType: "staff", name };
    const guest = { token: guestToken, action: "IN", visitorType: "guest", name, organisation: ` ${guestOrg} ` };

    assert.equal((await visitorStatus()).status, 400);
    assert.equal((await visitorStatus("invalid-token")).status, 400);
    assert.equal((await visitorVisit({ action: "OUT" })).status, 400);
    assert.equal((await visitorVisit({ ...staff, name: "   " })).status, 400);
    assert.equal((await visitorVisit({ ...guest, organisation: undefined })).status, 400);
    assert.equal((await visitorVisit({ ...guest, organisation: "   " })).status, 400);
    const initial = await visitorStatus(staffToken);
    assert.equal(initial.status, 200);
    assert.deepEqual(initial.body, { currentStatus: "OUT" });
    assert.match(initial.headers.get("Cache-Control") ?? "", /no-store/i);
    assert.equal(await CheckInLog.countDocuments(), 0);

    const attempts = await Promise.all([visitorVisit(staff), visitorVisit(staff)]);
    assert.deepEqual(attempts.map(({ status }) => status).sort(), [201, 409]);
    const staffEntry = attempts.find(({ status }) => status === 201);
    assert.equal(staffEntry.body.currentStatus, "IN");
    assert.ok(Number.isFinite(Date.parse(staffEntry.body.timestamp)));
    assert.deepEqual((await visitorStatus(staffToken)).body, { currentStatus: "IN" });
    assert.equal((await visitorVisit(staff)).status, 409);
    assert.equal((await request("visitor/visit", new URLSearchParams(guest))).status, 201);
    assert.deepEqual((await request("visitor/status", new URLSearchParams({ token: guestToken }))).body, {
      currentStatus: "IN",
    });
    assert.equal((await visitorVisit({ ...staff, token: otherStaffToken, organisation: "Wrong college" })).status, 201);

    const active = await request("active", undefined, true);
    assert.equal(active.status, 200);
    assert.equal(active.body.data.length, 3);
    assert.equal(new Set(active.body.data.map(({ membershipId }) => membershipId)).size, 3);
    for (const entry of active.body.data) {
      assert.equal(entry.userName, name);
      const organisation = entry.visitor.type === "staff" ? staffOrg : guestOrg;
      assert.deepEqual(entry.visitor, { type: entry.visitor.type, organisation });
    }
    assert.equal(active.body.data.filter(({ visitor }) => visitor.type === "staff").length, 2);
    const guestEntry = active.body.data.find(({ visitor }) => visitor.type === "guest");

    const staffOut = { token: staffToken, action: "OUT" };
    const coolingDown = await visitorVisit(staffOut);
    assert.equal(coolingDown.status, 429);
    assert.ok(Number(coolingDown.headers.get("Retry-After")) > 0);
    const past = new Date("2024-01-01T00:00:00Z");
    await CheckInLog.updateMany({}, { timestamp: past });
    await UserStatus.updateMany({}, { lastUpdated: past });
    const departed = await visitorVisit(staffOut);
    assert.equal(departed.status, 201);
    assert.equal(departed.body.currentStatus, "OUT");
    assert.deepEqual((await visitorStatus(staffToken)).body, { currentStatus: "OUT" });
    assert.deepEqual((await visitorStatus(otherStaffToken)).body, { currentStatus: "IN" });
    assert.equal((await visitorVisit(staffOut)).status, 409);

    const forcedOut = await request("checkout", { membershipId: guestEntry.membershipId }, true);
    assert.equal(forcedOut.status, 200);
    assert.equal(forcedOut.body.currentStatus, "OUT");
    assert.deepEqual((await visitorStatus(guestToken)).body, { currentStatus: "OUT" });
    const history = await request("history", undefined, true);
    assert.equal(history.status, 200);
    assert.equal(history.body.total, 5);
    assert.deepEqual(history.body.data.filter(({ action }) => action === "OUT").map(({ visitor }) => visitor).sort((a, b) => a.type.localeCompare(b.type)), [
      { type: "guest", organisation: guestOrg },
      { type: "staff", organisation: staffOrg },
    ]);
    const attendanceRecords = JSON.stringify({ active: active.body, history: history.body });
    for (const token of [staffToken, guestToken, otherStaffToken]) assert.ok(!attendanceRecords.includes(token));
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); }
  }
});
