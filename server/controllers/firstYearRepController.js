import Registration from "../models/Registration.js";
import FirstYearRepresentativeApplication from "../models/FirstYearRepresentativeApplication.js";
import SystemSetting from "../models/SystemSetting.js";
import OTP from "../models/FirstYearRepOTP.js";
import crypto from "crypto";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { sendMail } from "../utils/mailer.js";
import { normalizeOtpRecipient as normalizeEmail } from "../utils/otpRecipient.js";

const readString = (value) => typeof value === "string" ? value.trim() : "";
const scope = "first_year_rep";
const invalidSession = "Invalid or expired session. Please verify your membership again.";
const invalidOtp = "OTP expired or invalid";

const escapeRegex = (value) =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const hashOtp = (otp) => {
  return crypto.createHash("sha256").update(String(otp)).digest("hex");
};

const getOtpTokenSecret = () => {
  return process.env.OTP_TOKEN_SECRET || process.env.JWT_SECRET;
};

const isFirstYear = (registration) => {
  const semester = readString(registration.semester).toUpperCase();
  return ["S1", "S2", "1", "2"].includes(semester) || registration.yearOfJoining === String(new Date().getFullYear());
};

const loadVerifiedRegistration = async ({ registrationId, membershipId, email }) => {
  if (!mongoose.isObjectIdOrHexString(registrationId) || !readString(membershipId) || !normalizeEmail(email)) return null;
  const registration = await Registration.findOne({ _id: registrationId, membershipId }).lean();
  return registration && normalizeEmail(registration.email) === normalizeEmail(email) && isFirstYear(registration)
    ? registration
    : null;
};

const getVerifiedRegistration = async (req) => {
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;

  let payload;
  try {
    payload = jwt.verify(token, getOtpTokenSecret());
  } catch {
    return null;
  }
  if (payload?.scope !== scope) return null;
  return loadVerifiedRegistration({ registrationId: payload.sub, membershipId: payload.membershipId, email: payload.email });
};

const buildMemberSnapshot = (registration, profile) => ({
  name: `${registration.firstName || ""} ${registration.lastName || ""}`.trim(),
  admissionNumber: registration.admissionNo || "",
  department: registration.department || "",
  semester: registration.semester || "",
  class: readString(profile?.class) || registration.class || "",
  email: registration.email || "",
  phone: readString(profile?.phone) || registration.phone || "",
});

// Route 0: getApplicationStatus (public)
export const getApplicationStatus = async (req, res) => {
  try {
    const setting = await SystemSetting.findOne({ key: "first_year_reps_open" }).lean();
    const isOpen = setting ? Boolean(setting.value) : true;
    res.json({ isOpen });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
};

// Route 1: requestVerification
export const requestVerification = async (req, res) => {
  try {
    // Check if applications are closed
    const setting = await SystemSetting.findOne({ key: "first_year_reps_open" }).lean();
    const isOpen = setting ? Boolean(setting.value) : true;
    if (!isOpen) {
      return res.status(403).json({ message: "Applications for First-Year Representatives are currently closed." });
    }

    const membershipId = readString(req.body?.membershipId);
    const email = normalizeEmail(req.body?.email);

    if (!membershipId || !email) {
      return res.status(400).json({ message: "Membership ID and registered email are required." });
    }

    // Lookup registration by membershipId and email
    const idRegex = new RegExp(`^${escapeRegex(membershipId)}$`, "i");
    const registration = await Registration.findOne({ membershipId: idRegex }).lean();

    if (!registration || normalizeEmail(registration.email) !== email) {
      return res.status(404).json({ message: "We couldn't find a matching IEDC membership with this ID and email." });
    }

    if (!isFirstYear(registration)) {
      return res.status(403).json({ message: "This application is only open to first-year students." });
    }

    // Check duplicate application
    const existingApp = await FirstYearRepresentativeApplication.findOne({ membershipId: registration.membershipId }).lean();
    if (existingApp) {
      return res.status(409).json({ 
        message: "APPLICATION ALREADY SUBMITTED: An application for this membership has already been received.",
        status: existingApp.status
      });
    }

    // Send OTP
    const rawOtp = crypto.randomInt(100000, 1000000).toString();
    const hashed = hashOtp(rawOtp);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

    const challenge = await OTP.findOneAndUpdate(
      { email },
      { $set: { email, membershipId: registration.membershipId, registrationId: registration._id, otp: hashed, expiresAt } },
      { upsert: true, new: true, runValidators: true },
    );

    const subject = "IEDC First-Year Representative Application - Verification Code";
    const html = `
      <div style="font-family:sans-serif;line-height:1.6">
        <h2>Verification Code</h2>
        <p>Your verification code for the IEDC First-Year Representative Application is:</p>
        <div style="font-size:24px;font-weight:bold;letter-spacing:4px;margin:20px 0;">${rawOtp}</div>
        <p>This code will expire in 10 minutes.</p>
      </div>
    `;

    try {
      const result = await sendMail({ to: email, subject, html });
      if (!result?.sent) throw new Error("Verification email was not sent");
    } catch {
      await OTP.deleteOne({ _id: challenge._id, otp: hashed });
      return res.status(500).json({ message: "Failed to send verification email. Please try again later." });
    }

    res.json({ success: true, message: "OTP sent to your registered email." });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
};

// Route 2: verifyOtp
export const verifyOtp = async (req, res) => {
  try {
    const membershipId = readString(req.body?.membershipId);
    const email = normalizeEmail(req.body?.email);
    const otp = readString(req.body?.otp);

    if (!membershipId || !email || !/^\d{6}$/.test(otp)) {
      return res.status(400).json({ message: "Membership ID, email, and OTP are required." });
    }

    const secret = getOtpTokenSecret();
    if (!secret) throw new Error("OTP_TOKEN_SECRET not configured");

    const incomingHash = hashOtp(otp);
    const record = await OTP.findOne({ email, otp: incomingHash, expiresAt: { $gt: new Date() } }).lean();
    if (!record || record.membershipId.toLowerCase() !== membershipId.toLowerCase()) {
      return res.status(400).json({ message: invalidOtp });
    }

    const registration = await loadVerifiedRegistration(record);
    if (!registration) return res.status(400).json({ message: invalidOtp });

    const consumed = await OTP.deleteOne({
      _id: record._id,
      otp: incomingHash,
      membershipId: record.membershipId,
      registrationId: record.registrationId,
      expiresAt: { $eq: record.expiresAt, $gt: new Date() },
    });
    if (consumed.deletedCount !== 1) return res.status(400).json({ message: invalidOtp });

    const otpToken = jwt.sign(
      { email, membershipId: registration.membershipId, scope },
      secret,
      { subject: String(registration._id), expiresIn: "1h" },
    );

    res.json({ success: true, otpToken, profile: buildMemberSnapshot(registration) });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
};

// Route 3: getProfile (optional, if they reload the page and have the token)
export const getProfile = async (req, res) => {
  try {
    const registration = await getVerifiedRegistration(req);
    if (!registration) return res.status(401).json({ message: invalidSession });
    res.json({ profile: buildMemberSnapshot(registration) });
  } catch {
    res.status(500).json({ message: "Server error" });
  }
};

// Route 4: apply
export const submitApplication = async (req, res) => {
  try {
    // Check if applications are closed
    const setting = await SystemSetting.findOne({ key: "first_year_reps_open" }).lean();
    const isOpen = setting ? Boolean(setting.value) : true;
    if (!isOpen) {
      return res.status(403).json({ message: "Applications for First-Year Representatives are currently closed." });
    }

    const registration = await getVerifiedRegistration(req);
    if (!registration) return res.status(401).json({ message: invalidSession });

    const { profile, answers } = req.body || {};
    const motivation = readString(answers?.motivation);
    if (motivation.length < 30 || motivation.length > 1500) {
      return res.status(400).json({ message: "The motivation answer must be 30 to 1500 characters." });
    }
    const optionalAnswers = [answers.teamworkInitiative, answers.representativeIdea];
    if (optionalAnswers.some((value) => value != null && (typeof value !== "string" || value.trim().length > 1500))) {
      return res.status(400).json({ message: "Optional answers must be at most 1500 characters." });
    }
    if (!readString(registration.admissionNo)) {
      return res.status(400).json({ message: "Your membership record is missing an admission number. Please contact IEDC to update it before applying." });
    }

    const application = await FirstYearRepresentativeApplication.create({
      membershipId: registration.membershipId,
      memberSnapshot: buildMemberSnapshot(registration, profile),
      motivation,
      teamworkInitiative: readString(answers.teamworkInitiative),
      representativeIdea: readString(answers.representativeIdea),
      status: "Applied"
    }).catch(async (err) => {
      if (err.code === 11000) return null;
      // Validation runs before the unique index if a prior applicant's record is now incomplete.
      if (err instanceof mongoose.Error.ValidationError &&
          await FirstYearRepresentativeApplication.exists({ membershipId: registration.membershipId })) return null;
      throw err;
    });
    if (!application) {
      return res.status(409).json({ message: "APPLICATION ALREADY SUBMITTED: An application for this membership has already been received." });
    }

    res.status(201).json({ success: true, message: "Application submitted successfully", applicationId: application._id });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
};
