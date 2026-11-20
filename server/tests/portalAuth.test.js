import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { login, logout, me, setPassword } from "../controllers/authController.js";
import { requireAuth } from "../middleware/requireAuth.js";
import Club from "../models/Club.js";
import ClubMembership from "../models/ClubMembership.js";
import User from "../models/User.js";

const secret = "offline-auth-test-key";
const userId = "6757592300b04723f8fd5359";
const clubId = "6757592300b04723f8fd535a";

function response() {
  return {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    cookie(name, value, options) { this.session = { name, value, options }; return this; },
    clearCookie(name, options) { this.cleared = { name, options }; return this; },
  };
}

test("portal login returns a scoped session that honors later access revocation", async (t) => {
  process.env.JWT_SECRET = secret;
  process.env.NODE_ENV = "production";
  process.env.COOKIE_DOMAIN = "example.test";

  const password = "a local test password";
  const user = {
    _id: userId,
    membershipId: "iedc25cs001",
    role: "Custom",
    permissions: [],
    name: "Test Member",
    email: "member@example.test",
    password: await bcrypt.hash(password, 4),
    portalAccessEnabled: true,
  };
  const users = t.mock.method(User, "findOne", async () => user);
  t.mock.method(User, "findById", (id) => {
    assert.equal(id, userId);
    return { select() { return this; }, lean: async () => user, then: (resolve) => resolve(user) };
  });
  t.mock.method(ClubMembership, "find", () => ({
    select() { return this; },
    lean: async () => [{ clubId, role: "member", status: "active", permissions: ["club_events_edit"] }],
  }));
  t.mock.method(Club, "find", () => ({
    select() { return this; }, sort() { return this; },
    lean: async () => [{ _id: clubId, name: "Robotics" }],
  }));

  const rejected = response();
  await login({ body: { membershipId: user.membershipId, password: "wrong" } }, rejected);
  assert.equal(rejected.statusCode, 401);
  assert.equal(rejected.session, undefined);

  const signedIn = response();
  await login({ body: { membershipId: "  IEDC25CS001  ", password } }, signedIn);
  assert.equal(signedIn.statusCode, 200);
  assert.deepEqual(users.mock.calls.at(-1).arguments, [{ membershipId: "iedc25cs001" }]);
  const { name, value, options } = signedIn.session;
  assert.equal(name, "token");
  assert.equal(jwt.verify(value, secret).id, userId);
  assert.deepEqual(options, {
    httpOnly: true, secure: true, sameSite: "lax", domain: "example.test", path: "/", maxAge: 604800000,
  });
  assert.equal(signedIn.body.password, undefined);
  assert.equal(signedIn.body.canUseIedc, false);
  assert.deepEqual(signedIn.body.workspaces.map(({ id, name: workspaceName }) => [id, workspaceName]), [[clubId, "Robotics"]]);
  assert.equal(signedIn.body.workspaces[0].access.edit, true);
  assert.equal(signedIn.body.workspaces[0].access.publish, false);

  const req = { cookies: { token: value } };
  const session = response();
  await me(req, session);
  assert.equal(session.body.id, userId);
  let entered = 0;
  await requireAuth(req, response(), () => entered++);
  assert.equal(req.user.id, userId);

  user.portalAccessEnabled = false;
  const revoked = response();
  await requireAuth(req, revoked, () => entered++);
  assert.equal(entered, 1);
  assert.equal(revoked.statusCode, 403);
  const revokedSession = response();
  await me(req, revokedSession);
  assert.equal(revokedSession.statusCode, 403);

  const signedOut = response();
  await logout(req, signedOut);
  assert.deepEqual(signedOut.cleared, { name, options: {
    httpOnly: true, secure: true, sameSite: "lax", domain: "example.test", path: "/",
  } });
});

test("password setup stores a hash and consumes the setup link after one use", async (t) => {
  const token = "issued-test-link";
  const password = "a new local test password";
  let tokenHash = createHash("sha256").update(token).digest("hex");
  function matches(filter) {
    return filter._id === userId && filter.passwordSetupTokenHash === tokenHash &&
      filter.passwordSetupExpiresAt.$gt instanceof Date;
  }
  t.mock.method(User, "exists", async (filter) => matches(filter));
  const update = t.mock.method(User, "updateOne", async (filter, changes) => {
    if (!matches(filter)) return { modifiedCount: 0 };
    if (Object.hasOwn(changes.$unset, "passwordSetupTokenHash")) tokenHash = undefined;
    return { modifiedCount: 1 };
  });

  const invalid = response();
  await setPassword({ body: { userId, token: "invalid", password } }, invalid);
  assert.equal(invalid.statusCode, 400);
  assert.equal(update.mock.callCount(), 0);

  const first = response();
  await setPassword({ body: { userId, token, password } }, first);
  assert.equal(first.statusCode, 200);
  const [, changes] = update.mock.calls[0].arguments;
  assert.notEqual(changes.$set.password, password);
  assert.equal(await bcrypt.compare(password, changes.$set.password), true);
  assert.deepEqual(changes.$unset, { passwordSetupTokenHash: "", passwordSetupExpiresAt: "" });

  const consumed = response();
  await setPassword({ body: { userId, token, password } }, consumed);
  assert.equal(consumed.statusCode, 400);
  assert.equal(update.mock.callCount(), 1);
});
