import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import express from "express";
import nodemailer from "nodemailer";
import publicRoutes from "../routes/publicRoutes.js";
import firstYearRepRoutes from "../routes/firstYearRepRoutes.js";
import secondYearRepRoutes from "../routes/secondYearRepRoutes.js";
import EmailTemplate from "../models/EmailTemplate.js";
import FirstYearRepOTP from "../models/FirstYearRepOTP.js";
import OTP from "../models/OTP.js";
import Registration from "../models/Registration.js";
import SecondYearRepOTP from "../models/SecondYearRepOTP.js";
import StaffGuestRegistration from "../models/StaffGuestRegistration.js";
import SystemSetting from "../models/SystemSetting.js";
import User from "../models/User.js";

const registrationOtp = "/api/public/send-otp";
const makerspaceOtp = "/api/public/makerspace/send-otp";
const representativePaths = ["first", "second"].map((year) => `/api/${year}-year-representatives/request-verification`);

test("public OTP requests accept one plain recipient and reject invalid input before issuing a challenge", async (t) => {
  process.env.EMAIL_USER = "sender@example.test";
  process.env.EMAIL_PASS = "local-test-only";

  const recipients = [];
  t.mock.method(nodemailer, "createTransport", () => ({ sendMail: async ({ to }) => recipients.push(to) }));
  t.mock.method(EmailTemplate, "findOne", async () => null);
  t.mock.method(SystemSetting, "findOne", () => ({ lean: async () => ({ value: true }) }));
  const query = (result) => ({ select() { return this; }, lean: async () => result });
  let memberEmail;
  const findMember = t.mock.method(Registration, "findOne", (filter) => query(filter.membershipId ? { email: memberEmail } : null));
  t.mock.method(StaffGuestRegistration, "findOne", () => query(null));
  t.mock.method(User, "findOne", () => query(null));
  const removeOtp = t.mock.method(OTP, "deleteMany", async () => {});
  const createOtp = t.mock.method(OTP, "create", async () => {});
  const createFirstYearOtp = t.mock.method(FirstYearRepOTP, "findOneAndUpdate", async () => {});
  const createSecondYearOtp = t.mock.method(SecondYearRepOTP, "findOneAndUpdate", async () => {});

  const app = express();
  app.use(express.json());
  app.use("/api/public", publicRoutes);
  app.use("/api/first-year-representatives", firstYearRepRoutes);
  app.use("/api/second-year-representatives", secondYearRepRoutes);
  const server = app.listen(0, "127.0.0.1");
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  await once(server, "listening");

  const post = (path, body) => fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  for (const path of [registrationOtp, makerspaceOtp, ...representativePaths]) {
    for (const email of [["student@example.test"], { address: "student@example.test" },
      "Student <student@example.test>", "student@example.test\n", "student..name@example.test",
      `${"a".repeat(65)}@example.test`]) {
      const body = representativePaths.includes(path) ? { membershipId: "IEDC25CS001", email } : { email };
      const response = await post(path, body);
      assert.equal(response.status, 400, `${path} rejects ${JSON.stringify(email)}`);
      await response.json();
    }
  }
  const invalidExplicit = await post(makerspaceOtp, { membershipId: "IEDC25CS001", email: ["student@example.test"] });
  assert.equal(invalidExplicit.status, 400);
  await invalidExplicit.json();
  assert.equal(findMember.mock.callCount(), 0);
  assert.equal(createFirstYearOtp.mock.callCount(), 0);
  assert.equal(createSecondYearOtp.mock.callCount(), 0);

  const membershipId = "IEDC25CS001";
  memberEmail = "Student <student@example.test>";
  const invalidStored = await post(makerspaceOtp, { membershipId });
  assert.equal(invalidStored.status, 404);
  await invalidStored.json();
  assert.equal(removeOtp.mock.callCount(), 0);
  assert.equal(createOtp.mock.callCount(), 0);
  assert.deepEqual(recipients, []);

  const direct = await post(registrationOtp, { email: " Student+IEDC@Example.test ", purpose: "registration" });
  assert.equal(direct.status, 200);
  assert.deepEqual(await direct.json(), { success: true, sent: true });
  memberEmail = " Maker@Example.test ";
  const byMember = await post(makerspaceOtp, { membershipId });
  assert.equal(byMember.status, 200);
  assert.deepEqual(await byMember.json(), { success: true, sent: true });
  assert.deepEqual(recipients, ["student+iedc@example.test", "maker@example.test"]);
  assert.deepEqual(createOtp.mock.calls.map(({ arguments: [challenge] }) => challenge.email), recipients);
});
