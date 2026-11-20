import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import nodemailer from "nodemailer";
import { getProfile, requestVerification, submitApplication, verifyOtp } from "../controllers/firstYearRepController.js";
import Application from "../models/FirstYearRepresentativeApplication.js";
import FirstYearRepOTP from "../models/FirstYearRepOTP.js";
import OTP from "../models/OTP.js";
import Registration from "../models/Registration.js";

async function run(handler, body = {}, token) {
  const response = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; },
  };
  await handler({ body, headers: token ? { authorization: `Bearer ${token}` } : {} }, response);
  return response;
}

const mongoUri = process.env.TEST_MONGO_URI;

test("first-year verification and application use the same registration record", { skip: !mongoUri }, async (t) => {
  await mongoose.connect(mongoUri, {
    dbName: `first_year_test_${randomUUID().replaceAll("-", "")}`,
    monitorCommands: true,
  });
  t.after(async () => {
    try { await mongoose.connection.dropDatabase(); }
    finally { await mongoose.disconnect(); }
  });
  await Promise.all([FirstYearRepOTP.init(), Application.init()]);

  const secret = "local-first-year-identity-test";
  process.env.OTP_TOKEN_SECRET = secret;
  process.env.EMAIL_USER = "sender@example.test";
  process.env.EMAIL_PASS = "local-test-password";
  let emailMessage;
  t.mock.method(nodemailer, "createTransport", () => ({ sendMail: async (mail) => { emailMessage = mail; } }));

  const member = await Registration.create({
    firstName: "Test", lastName: "Student", email: "student@example.test", phone: "1234567890",
    admissionNo: "TEST101", department: "Computer Science and Engineering", semester: "S1",
    referralCode: "TEST", yearOfJoining: "2025", motivation: "Join the club", membershipId: "IEDC25CS101",
  });
  const identity = { email: member.email, membershipId: member.membershipId };
  const request = { email: " STUDENT@EXAMPLE.TEST ", membershipId: member.membershipId.toLowerCase() };
  const generalCode = await OTP.create({ email: member.email, otp: "unrelated-registration-code", expiresAt: new Date(Date.now() + 600_000) });

  assert.equal((await run(requestVerification, request)).statusCode, 200);
  assert.equal(emailMessage.to, member.email);
  assert.ok(await OTP.exists({ _id: generalCode._id }), "representative challenges leave general OTPs alone");
  const challenge = await FirstYearRepOTP.findOne({ email: member.email }).lean();
  assert.equal(challenge.membershipId, member.membershipId);
  assert.equal(String(challenge.registrationId), String(member._id));

  const code = emailMessage.html.match(/\b\d{6}\b/)[0];
  const verifications = await Promise.all([1, 2].map(() => run(verifyOtp, { ...request, otp: code })));
  assert.deepEqual(verifications.map(({ statusCode }) => statusCode).sort(), [200, 400]);
  const { otpToken, profile } = verifications.find(({ statusCode }) => statusCode === 200).body;
  const claims = jwt.verify(otpToken, secret);
  assert.equal(claims.sub, String(member._id));
  assert.equal(claims.membershipId, member.membershipId);
  assert.equal(claims.email, member.email);
  assert.deepEqual((await run(getProfile, {}, otpToken)).body, { profile });

  const profileEdits = { ...profile, name: "Different Name", admissionNumber: "OTHER", email: "different@example.test", class: " A ", phone: "9876543210" };
  const body = { profile: profileEdits, answers: { motivation: "I will help make our club more accessible to new students." } };

  const legacyToken = jwt.sign({ ...identity, scope: "first_year_rep" }, secret);
  assert.equal((await run(getProfile, {}, legacyToken)).statusCode, 401);

  await Registration.updateOne({ _id: member._id }, { email: "changed@example.test" });
  assert.equal((await run(getProfile, {}, otpToken)).statusCode, 401);
  assert.equal((await run(submitApplication, body, otpToken)).statusCode, 401);
  assert.equal(await Application.countDocuments(), 0);

  await Registration.updateOne({ _id: member._id }, { email: member.email });
  const applicationCommands = [];
  const client = mongoose.connection.getClient();
  const recordApplicationCommand = ({ commandName, command }) => {
    if (command[commandName] === Application.collection.name) applicationCommands.push(commandName);
  };
  client.on("commandStarted", recordApplicationCommand);
  const submissions = await Promise.all([1, 2].map(() => run(submitApplication, body, otpToken)));
  client.off("commandStarted", recordApplicationCommand);
  assert.deepEqual(submissions.map(({ statusCode }) => statusCode).sort(), [201, 409]);
  assert.deepEqual(applicationCommands, ["insert", "insert"]);
  const submitted = submissions.find(({ statusCode }) => statusCode === 201);
  const application = await Application.findById(submitted.body.applicationId).lean();
  assert.equal(application.membershipId, member.membershipId);
  assert.deepEqual(application.memberSnapshot, { ...profile, class: "A", phone: "9876543210" });
  assert.equal(application.motivation, body.answers.motivation);
  const duplicate = await run(submitApplication, body, otpToken);
  assert.equal(duplicate.statusCode, 409);

  await Registration.collection.updateOne({ _id: member._id }, { $unset: { phone: 1 } });
  const legacyDuplicate = await run(submitApplication, { answers: body.answers }, otpToken);
  assert.equal(legacyDuplicate.statusCode, 409);
  assert.deepEqual(legacyDuplicate.body, duplicate.body);
});
