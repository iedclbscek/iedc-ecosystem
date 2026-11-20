import mongoose from "mongoose";

const otpSchema = new mongoose.Schema({
  email: { type: String, required: true, unique: true },
  membershipId: { type: String, required: true },
  registrationId: { type: mongoose.Schema.Types.ObjectId, required: true },
  otp: { type: String, required: true },
  expiresAt: { type: Date, required: true },
});

otpSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model("FirstYearRepOTP", otpSchema, "first_year_rep_otps");
