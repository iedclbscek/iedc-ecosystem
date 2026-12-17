import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import jwt from "jsonwebtoken";
import nodemailer from "nodemailer";
import { sendOTP, verifyOTP } from "../controllers/authController.js";
import { createCheckIn } from "../controllers/checkInController.js";
import { getMemberById } from "../controllers/publicMemberController.js";
import { createStudentRegistration, registerStaffGuest, verifyMember } from "../controllers/registrationController.js";
import CheckIn from "../models/CheckIn.js";
import EmailTemplate from "../models/EmailTemplate.js";
import OTP from "../models/OTP.js";
import Registration from "../models/Registration.js";
import StaffGuestRegistration from "../models/StaffGuestRegistration.js";
import User from "../models/User.js";

const email = "student@example.test";
const secret = "offline-membership-test-key";

async function run(controller, req) {
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await controller(req, res);
  return res;
}

function queryResult(document) {
  return {
    select() { return this; },
    sort() { return this; },
    lean: async () => document,
  };
}

function stubMail(t) {
  process.env.EMAIL_USER = "sender@example.test";
  process.env.EMAIL_PASS = "offline-mail-test-password";
  const messages = [];
  t.mock.method(nodemailer, "createTransport", () => ({
    async sendMail(message) { messages.push(message); },
  }));
  t.mock.method(EmailTemplate, "findOne", async () => null);
  return messages;
}

test("student registration issues a private OTP and activates a verified membership", async (t) => {
  process.env.OTP_TOKEN_SECRET = secret;
  assert.equal(new Registration().status, "active");
  const messages = stubMail(t);
  let savedStudent;
  t.mock.method(Registration, "findOne", () => queryResult(savedStudent));
  t.mock.method(StaffGuestRegistration, "findOne", () => queryResult(null));
  let challenge;
  t.mock.method(OTP, "findOne", async (filter) => filter.email === challenge?.email ? challenge : null);
  t.mock.method(OTP, "deleteMany", async (filter) => { if (filter.email === challenge?.email) challenge = undefined; });
  t.mock.method(OTP, "create", async (data) => { challenge = data; });
  t.mock.method(Registration, "create", async (fields) => {
    savedStudent = { ...fields, membershipId: "IEDC25CS001", accessCode: "IEDC25CS001", _id: "registration-id" };
    return savedStudent;
  });

  const sent = await run(sendOTP, { body: { email: " STUDENT@example.test ", purpose: "registration" } });
  assert.equal(sent.statusCode, 200);
  assert.deepEqual(sent.body, { success: true, sent: true });
  assert.equal(messages[0].to, email);
  const otp = messages[0].html.match(/<b>(\d{6})<\/b>/)?.[1];
  assert.ok(otp);
  assert.equal(challenge.otp, createHash("sha256").update(otp).digest("hex"));
  assert.ok(challenge.expiresAt > new Date());

  const wrong = await run(verifyOTP, { body: { email, otp: "invalid" } });
  assert.equal(wrong.statusCode, 400);
  assert.ok(challenge);
  const verified = await run(verifyOTP, { body: { email, otp } });
  assert.equal(verified.statusCode, 200);
  const { otpToken } = verified.body;
  const claims = jwt.verify(otpToken, secret);
  assert.equal(claims.email, email);
  assert.equal(claims.scope, "makerspace_register");
  assert.ok(claims.exp > claims.iat);
  const reused = await run(verifyOTP, { body: { email, otp } });
  assert.equal(reused.statusCode, 400);
  assert.equal(reused.body.otpToken, undefined);

  const form = {
    email, otpToken, firstName: " Test ", lastName: "Student", phone: "1234567890", department: "cse",
    admissionNo: "2025001", yearOfJoining: "2025", semester: "S1", referralCode: "REF", motivation: "Build new things",
    interests: [" Robotics ", " "],
  };
  const wrongEmail = await run(createStudentRegistration, { body: { ...form, email: "other@example.test" } });
  assert.equal(wrongEmail.statusCode, 400);
  assert.equal(savedStudent, undefined);

  const created = await run(createStudentRegistration, { body: { ...form, status: "rejected" } });
  assert.equal(created.statusCode, 201);
  assert.equal(created.body.membershipId, "IEDC25CS001");
  assert.equal(created.body.status, "active");
  assert.equal(savedStudent.firstName, "Test");
  assert.equal(savedStudent.department, "Computer Science and Engineering");
  assert.deepEqual(savedStudent.interests, ["Robotics"]);
  assert.equal(savedStudent.status, "active");
  assert.equal(savedStudent.userType, "student");
  assert.match(messages[1].html, /IEDC25CS001/);

  const duplicate = await run(createStudentRegistration, { body: form });
  assert.equal(duplicate.statusCode, 409);
  assert.equal(duplicate.body.membershipId, "IEDC25CS001");
  assert.equal(messages.length, 2);
});

test("staff and guest registrations assign the correct type and membership sequence", async (t) => {
  process.env.OTP_TOKEN_SECRET = secret;
  const messages = stubMail(t);
  const year = String(new Date().getFullYear()).slice(-2);
  t.mock.method(Registration, "findOne", (filter) => queryResult(filter.membershipId ? { membershipId: `IEDC${year}GT003` } : null));
  t.mock.method(StaffGuestRegistration, "findOne", (filter) => queryResult(
    filter.membershipId?.test(`IEDC${year}GT007`) ? { membershipId: `IEDC${year}GT007` } : null,
  ));
  const create = t.mock.method(StaffGuestRegistration, "create", async (fields) => fields);
  const form = {
    email: "visitor@example.test",
    otpToken: jwt.sign({ email: "visitor@example.test", scope: "makerspace_register" }, secret),
    firstName: "Test", lastName: "Visitor", userType: "guest",
  };

  assert.equal((await run(registerStaffGuest, { body: form })).statusCode, 400);
  assert.equal(create.mock.callCount(), 0);

  const guest = await run(registerStaffGuest, { body: { ...form, organization: " Local Lab " } });
  assert.equal(guest.statusCode, 201);
  assert.equal(guest.body.accessCode, `IEDC${year}GT008`);
  assert.equal(create.mock.calls[0].arguments[0].organization, "Local Lab");

  Registration.findOne.mock.mockImplementation(() => queryResult(null));
  const staff = await run(registerStaffGuest, { body: { ...form, userType: " STAFF ", organization: "Ignored" } });
  assert.equal(staff.statusCode, 201);
  assert.equal(staff.body.accessCode, `IEDC${year}ST001`);
  assert.equal(create.mock.calls[1].arguments[0].organization, "LBS College of Engineering Kasaragod");
  assert.equal(messages.length, 2);
});

test("Makerspace public lookup and check-in report registered members and write the correct reference", async (t) => {
  const guest = {
    _id: "guest-id", firstName: "Test", lastName: "Guest", membershipId: "IEDC25GT007",
    userType: "guest", organization: "Local Lab", email: "private@example.test", accessCode: "private-access",
  };
  t.mock.method(User, "findOne", () => ({ select() { return this; }, populate: async () => null }));
  t.mock.method(Registration, "findOne", () => ({ select: () => Object.assign(Promise.resolve(null), { lean: async () => null }) }));
  t.mock.method(StaffGuestRegistration, "findOne", ({ membershipId }) => ({
    select() {
      const result = membershipId.test(guest.membershipId) ? guest : null;
      return Object.assign(Promise.resolve(result), { lean: async () => result });
    },
  }));
  const create = t.mock.method(CheckIn, "create", async (fields) => ({ ...fields, _id: "check-in-id", checkedInAt: new Date() }));

  const missing = await run(verifyMember, { query: { id: "IEDC25GT999" } });
  assert.deepEqual(missing.body, { success: true, isRegistered: false, userType: "guest" });
  const found = await run(verifyMember, { query: { id: " iedc25gt007 " } });
  assert.deepEqual(found.body, { success: true, isRegistered: true, userType: "guest" });

  const profile = await run(getMemberById, { params: { membershipId: "iedc25gt007" } });
  assert.deepEqual(profile.body, { success: true, data: {
    firstName: "Test", lastName: "Guest", admissionNo: "", department: undefined, yearOfJoining: "2025",
    membershipId: "IEDC25GT007", userType: "guest", organization: "Local Lab",
  } });

  assert.equal((await run(createCheckIn, { body: { membershipId: "IEDC25GT999" } })).statusCode, 404);
  assert.equal(create.mock.callCount(), 0);
  const checkIn = await run(createCheckIn, { body: { membershipId: "iedc25gt007" } });
  assert.equal(checkIn.statusCode, 201);
  assert.deepEqual(create.mock.calls[0].arguments, [{
    membershipId: "IEDC25GT007", userType: "guest", registrationModel: "StaffGuestRegistration", registrationRef: "guest-id",
  }]);
  assert.equal(checkIn.body.checkInId, "check-in-id");
});
