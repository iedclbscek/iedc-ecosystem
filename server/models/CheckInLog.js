import mongoose from "mongoose";

export const makerspaceVisitorSchema = new mongoose.Schema({
  type: { type: String, enum: ["staff", "guest"], required: true },
  organisation: { type: String, trim: true, maxlength: 120 },
}, { _id: false });

const checkInLogSchema = new mongoose.Schema(
  {
    membershipId: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      index: true,
    },
    userName: { type: String, required: true, trim: true },
    visitor: makerspaceVisitorSchema,
    action: {
      type: String,
      enum: ["IN", "OUT"],
      required: true,
    },
    timestamp: { type: Date, default: () => new Date(), index: true },
  },
  { timestamps: true },
);

// Required indexes: timestamp and membershipId
checkInLogSchema.index({ membershipId: 1, timestamp: -1 });
checkInLogSchema.index({ timestamp: -1 });
checkInLogSchema.index({ timestamp: -1, _id: -1 });
checkInLogSchema.index({ action: 1, timestamp: -1, _id: -1 });

export default mongoose.model("CheckInLog", checkInLogSchema, "checkin_logs");
