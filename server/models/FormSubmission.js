import mongoose from "mongoose";
import { definitionSchema } from "./Form.js";

const { Schema } = mongoose;
const submissionSchema = new Schema({
  formId: { type: Schema.Types.ObjectId, ref: "Form", required: true, immutable: true },
  version: { type: Number, required: true, immutable: true },
  definition: { type: definitionSchema, required: true, immutable: true },
  answers: { type: Schema.Types.Mixed, required: true, immutable: true },
  submittedAt: { type: Date, default: Date.now, immutable: true },
}, { minimize: false });

submissionSchema.index({ formId: 1, submittedAt: -1, _id: -1 });

export default mongoose.model("FormSubmission", submissionSchema);
