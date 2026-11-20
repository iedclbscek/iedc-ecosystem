import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import cookieParser from "cookie-parser";
import express from "express";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import BannedMembershipId from "../models/BannedMembershipId.js";
import CheckInLog from "../models/CheckInLog.js";
import User from "../models/User.js";
import UserStatus from "../models/UserStatus.js";

const mongoUri = process.env.TEST_MONGO_URI;

test("Makerspace records check-ins, enforces cooldowns and applies a supervisor ban", { skip: !mongoUri }, async () => {
  process.env.CHECKIN_COOLDOWN_SECONDS = "60";
  process.env.JWT_SECRET = "offline-makerspace-test-key";
  const { default: router } = await import("../routes/checkinRoutes.js");
  const app = express().use(express.json(), cookieParser()).use("/api", router);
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
    const scan = (action) => request("checkin", { body: { membershipId: " IEDC25CS001 ", action } });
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
    assert.deepEqual(active.body.data.map(({ membershipId }) => membershipId), [member.membershipId]);
    const ban = () => request("ban", { cookie, body: { membershipId: member.membershipId, reason: "Test safety procedure" } });
    assert.equal((await ban()).status, 201);
    assert.equal((await ban()).status, 409);
    assert.equal((await request("active", { cookie })).body.total, 0);
    assert.equal((await scan("IN")).status, 403);

    const history = await request(`history?membershipId=${member.membershipId}&action=OUT&limit=1`, { cookie });
    assert.equal(history.status, 200);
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
