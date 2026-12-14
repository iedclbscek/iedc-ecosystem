import mongoose from "mongoose";

const { Schema } = mongoose;

export const DEFAULT_FORM_SUCCESS_MESSAGE = "Thank you for your response.";

const fieldSchema = new Schema({
  id: String,
  type: String,
  label: String,
  helpText: String,
  required: Boolean,
  options: [String],
}, { _id: false, id: false });

const notificationTemplateSchema = new Schema({
  subject: String,
  body: String,
}, { _id: false, id: false });

const emailNotificationsSchema = new Schema({
  enabled: Boolean,
  fieldId: String,
  requested: notificationTemplateSchema,
  going: notificationTemplateSchema,
  rejected: notificationTemplateSchema,
}, { _id: false, id: false });

export const definitionSchema = new Schema({
  title: String,
  description: String,
  successMessage: String,
  requireApproval: { type: Boolean, default: false },
  capacity: { type: Number, default: null },
  redirectUrl: { type: String, default: "" },
  fields: [fieldSchema],
  emailNotifications: emailNotificationsSchema,
}, { _id: false });

const formSchema = new Schema({
  slug: { type: String, required: true, unique: true, immutable: true },
  clubId: { type: Schema.Types.ObjectId, ref: "Club", default: null, immutable: true },
  eventId: { type: Schema.Types.ObjectId, ref: "Event", default: null },
  eventRegistration: { type: Boolean, default: false },
  draft: {
    type: definitionSchema,
    default: () => ({
      title: "Untitled form",
      description: "",
      successMessage: DEFAULT_FORM_SUCCESS_MESSAGE,
      fields: [],
    }),
  },
  publishedDefinition: { type: definitionSchema, default: null },
  publishedVersion: { type: Number, default: null },
  status: { type: String, enum: ["draft", "live", "closed"], default: "draft" },
  revision: { type: Number, default: 1 },
  intakeSequence: { type: Number, default: 0 },
}, { timestamps: true });

formSchema.index({ eventId: 1 }, {
  unique: true,
  partialFilterExpression: { eventRegistration: true },
});
formSchema.index({ updatedAt: -1, _id: -1 });

export default mongoose.model("Form", formSchema);
