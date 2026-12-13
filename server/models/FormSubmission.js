import mongoose from "mongoose";
import { definitionSchema } from "./Form.js";

const { Schema } = mongoose;
const submissionSchema = new Schema({
  formId: { type: Schema.Types.ObjectId, ref: "Form", required: true, immutable: true },
  version: { type: Number, required: true, immutable: true },
  definition: { type: definitionSchema, required: true, immutable: true },
  answers: { type: Schema.Types.Mixed, required: true, immutable: true },
  status: { type: String, enum: ["pending", "approved", "declined"] },
  receiptHash: { type: String, immutable: true, select: false },
  seatOrdinal: Number,
  submittedAt: { type: Date, default: Date.now, immutable: true },
}, { minimize: false });

submissionSchema.index({ formId: 1, submittedAt: -1, _id: -1 });

export const SEAT_INDEX_NAME = "form_confirmed_seats";
export const seatIndexFields = { formId: 1, seatOrdinal: 1 };
export const seatIndexOptions = {
  name: SEAT_INDEX_NAME,
  unique: true,
  partialFilterExpression: { seatOrdinal: { $type: "number" } },
};
submissionSchema.index(seatIndexFields, seatIndexOptions);
submissionSchema.index({ formId: 1, receiptHash: 1 }, {
  partialFilterExpression: { receiptHash: { $type: "string" } },
});

export default mongoose.model("FormSubmission", submissionSchema);
