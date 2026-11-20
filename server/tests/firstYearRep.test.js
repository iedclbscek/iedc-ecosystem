import assert from "node:assert/strict";
import test from "node:test";
import jwt from "jsonwebtoken";
import nodemailer from "nodemailer";
import * as admin from "../controllers/adminFirstYearRepController.js";
import { getApplicationStatus, getProfile, requestVerification, submitApplication, verifyOtp } from "../controllers/firstYearRepController.js";
import Application from "../models/FirstYearRepresentativeApplication.js";
import OTP from "../models/FirstYearRepOTP.js";
import Registration from "../models/Registration.js";
import SystemSetting from "../models/SystemSetting.js";

const secret = "offline-first-year-test-key";
const user = { id: "507f1f77bcf86cd799439011", role: "Execom", permissions: ["firstYearReps"] };
const applicant = { membershipId: "IEDC25CS013", email: "applicant@example.test" };
const profile = {
  name: "Test Member", admissionNumber: "2025013", department: "Computer Science", class: "A",
  semester: "S1", email: applicant.email, phone: "1234567890",
};
const answers = {
  motivation: "I want to help students learn to make things.",
  teamworkInitiative: "I organized a workshop with classmates.",
  representativeIdea: "I would arrange an accessible open lab.",
};
const registration = {
  ...applicant, _id: user.id, admissionNo: profile.admissionNumber, department: profile.department,
  semester: profile.semester, class: profile.class, phone: profile.phone,
  firstName: "Test", lastName: "Member", yearOfJoining: "2025", userType: "student",
};

async function run(controller, req = {}) {
  const res = {
    statusCode: 200,
    headers: {},
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    send(body) { this.body = body; return this; },
    setHeader(key, value) { this.headers[key] = value; },
  };
  await controller({ headers: {}, body: {}, params: { id: user.id }, query: {}, ...req }, res);
  return res;
}

test("first-year application settings govern the public status and submission flow", async (t) => {
  let setting;
  t.mock.method(SystemSetting, "findOne", ({ key }) => ({
    lean: async () => key === "first_year_reps_open" ? setting : null,
  }));
  const change = t.mock.method(SystemSetting, "findOneAndUpdate", async ({ key }, data) => {
    assert.equal(key, "first_year_reps_open");
    setting = data;
  });
  const memberLookup = t.mock.method(Registration, "findOne", () => { throw new Error("Unexpected member lookup"); });
  const persist = t.mock.method(Application, "create", () => { throw new Error("Unexpected application"); });

  assert.deepEqual((await run(getApplicationStatus)).body, { isOpen: true });
  assert.equal((await run(admin.updateSettings, { user, body: { isOpen: "false" } })).statusCode, 400);
  assert.equal(change.mock.callCount(), 0);
  assert.equal((await run(admin.updateSettings, { user, body: { isOpen: false } })).statusCode, 200);
  assert.deepEqual((await run(getApplicationStatus)).body, { isOpen: false });
  assert.deepEqual((await run(admin.getSettings, { user })).body, { isOpen: false });
  assert.equal((await run(requestVerification, { body: applicant })).statusCode, 403);
  assert.equal((await run(submitApplication, { body: { profile, answers } })).statusCode, 403);
  assert.equal(memberLookup.mock.callCount(), 0);
  assert.equal(persist.mock.callCount(), 0);
});

test("eligible first-year applicants can verify, resume their profile and submit once", async (t) => {
  process.env.OTP_TOKEN_SECRET = secret;
  process.env.EMAIL_USER = "sender@example.test";
  process.env.EMAIL_PASS = "offline-mail-test-password";
  let message;
  t.mock.method(nodemailer, "createTransport", () => ({ sendMail: async (mail) => { message = mail; } }));
  t.mock.method(SystemSetting, "findOne", () => ({ lean: async () => ({ value: true }) }));

  let member = { ...registration, semester: "S7", yearOfJoining: "2000" };
  t.mock.method(Registration, "findOne", ({ membershipId }) => ({
    lean: async () => membershipId instanceof RegExp
      ? (membershipId.test(member.membershipId) ? member : null)
      : (membershipId === member.membershipId ? member : null),
  }));
  let challenge;
  const issue = t.mock.method(OTP, "findOneAndUpdate", async (_filter, { $set }) => {
    challenge = { _id: user.id, ...$set };
    return challenge;
  });
  t.mock.method(OTP, "findOne", ({ email, otp, expiresAt }) => ({
    lean: async () => email === challenge?.email && otp === challenge.otp && expiresAt.$gt < challenge.expiresAt ? challenge : null,
  }));
  t.mock.method(OTP, "deleteOne", async ({ _id, otp }) => {
    if (_id !== challenge?._id || otp !== challenge.otp) return { deletedCount: 0 };
    challenge = undefined;
    return { deletedCount: 1 };
  });
  let application;
  t.mock.method(Application, "findOne", ({ membershipId }) => ({
    lean: async () => membershipId === application?.membershipId ? application : null,
  }));
  t.mock.method(Application, "create", async (data) => {
    if (application) throw Object.assign(new Error("Duplicate fixture"), { code: 11000 });
    application = new Application(data);
    assert.equal(application.validateSync(), undefined);
    return application;
  });

  assert.equal((await run(requestVerification, { body: applicant })).statusCode, 403);
  assert.equal(issue.mock.callCount(), 0);
  member = registration;
  const sent = await run(requestVerification, { body: applicant });
  assert.equal(sent.statusCode, 200);
  assert.equal(sent.body.otp, undefined);
  assert.equal(message.to, applicant.email);
  const otp = message.html.match(/\b\d{6}\b/)?.[0];
  assert.ok(otp);

  const verified = await run(verifyOtp, { body: { ...applicant, otp } });
  assert.equal(verified.statusCode, 200);
  assert.deepEqual(verified.body.profile, profile);
  const { otpToken } = verified.body;
  assert.equal(jwt.verify(otpToken, secret).scope, "first_year_rep");
  assert.equal((await run(verifyOtp, { body: { ...applicant, otp } })).statusCode, 400);

  const headers = { authorization: `Bearer ${otpToken}` };
  assert.deepEqual((await run(getProfile, { headers })).body, { profile });
  const unrelatedToken = jwt.sign({ ...applicant, scope: "second_year_rep" }, secret);
  assert.equal((await run(getProfile, { headers: { authorization: `Bearer ${unrelatedToken}` } })).statusCode, 401);
  assert.equal((await run(submitApplication, { headers, body: { profile, answers: { motivation: "One answer" } } })).statusCode, 400);
  const submitted = await run(submitApplication, { headers, body: { profile, answers } });
  assert.equal(submitted.statusCode, 201);
  assert.equal(String(submitted.body.applicationId), String(application._id));
  assert.equal(application.membershipId, applicant.membershipId);
  assert.equal(application.status, "Applied");
  assert.deepEqual(application.memberSnapshot.toObject(), profile);
  assert.equal(application.representativeIdea, answers.representativeIdea);
  assert.equal((await run(submitApplication, { headers, body: { profile, answers } })).statusCode, 409);
  assert.equal((await run(requestVerification, { body: applicant })).statusCode, 409);
  assert.equal(issue.mock.callCount(), 1);
});

test("first-year admin handlers require their own workspace permission", async () => {
  for (const [name, handler] of Object.entries(admin)) {
    const res = await run(handler, { user: { ...user, permissions: ["secondYearReps"] } });
    assert.equal(res.statusCode, 403, name);
  }
});

test("first-year reviewer can select an application and clear notes with attribution", async (t) => {
  const record = { _id: user.id, status: "Applied", review: { remarks: "Old review" } };
  const change = t.mock.method(Application, "findByIdAndUpdate", (id, { $set }, options) => ({
    async populate() {
      assert.equal(id, record._id);
      assert.equal(options.runValidators, true);
      return { ...record, status: $set.status, review: { remarks: $set["review.remarks"], reviewedBy: $set["review.reviewedBy"], reviewedAt: $set["review.reviewedAt"] } };
    },
  }));
  assert.equal((await run(admin.updateApplication, { user, body: { status: "Unknown" } })).statusCode, 400);
  assert.equal(change.mock.callCount(), 0);
  const reviewed = await run(admin.updateApplication, { user, body: { status: "Selected", remarks: "" } });
  assert.equal(reviewed.statusCode, 200);
  assert.equal(reviewed.body.application.status, "Selected");
  assert.equal(reviewed.body.application.review.remarks, "");
  assert.equal(reviewed.body.application.review.reviewedBy, user.id);
  assert.ok(reviewed.body.application.review.reviewedAt instanceof Date);
});

test("first-year CSV respects review filters and safely quotes applicant data", async (t) => {
  const find = t.mock.method(Application, "find", () => ({
    select() { return this; },
    sort() { return this; },
    lean: async () => [{
      membershipId: applicant.membershipId,
      memberSnapshot: { ...profile, name: 'Test, "Member"', phone: "+911234567890" },
      status: "Selected",
      createdAt: new Date("2026-10-01T12:00:00.000Z"),
    }],
  }));
  const csv = await run(admin.exportApplications, { user, query: { department: profile.department, status: "Selected" } });
  assert.equal(csv.statusCode, 200);
  assert.equal(csv.headers["Content-Type"], "text/csv");
  assert.deepEqual(find.mock.calls[0].arguments[0], { "memberSnapshot.department": profile.department, status: "Selected" });
  assert.equal(csv.body.split("\r\n")[1],
    '"Test, ""Member""","IEDC25CS013","2025013","Computer Science","S1","A","applicant@example.test","\'+911234567890","Selected","2026-10-01T12:00:00.000Z"');
});
