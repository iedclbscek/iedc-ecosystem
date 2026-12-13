import FormSubmission, { seatIndexFields, seatIndexOptions } from "../models/FormSubmission.js";

export const approvedStatus = { $in: [null, "approved"] };

export function formFull() {
  return Object.assign(new Error("This form has reached capacity."), { status: 409, code: "FORM_FULL" });
}

export async function assertFormCapacity(formId, capacity) {
  if (capacity != null && await FormSubmission.countDocuments({ formId, status: approvedStatus }) >= capacity) {
    throw formFull();
  }
}

let seatIndexPromise;
function ensureSeatIndex() {
  // Explicitly await the index, including on deployments with automatic indexing disabled.
  seatIndexPromise ??= FormSubmission.collection.createIndex(seatIndexFields, seatIndexOptions).catch((error) => {
    seatIndexPromise = undefined;
    throw error;
  });
  return seatIndexPromise;
}

export async function writeConfirmedResponse(formId, capacity, write, recheck) {
  await ensureSeatIndex();
  // Legacy approvals remain in place. Their fixed count reserves the first ordinals.
  const legacyCount = await FormSubmission.countDocuments({ formId, status: null });
  for (let attempt = 0; attempt < 32; attempt += 1) {
    const latest = await FormSubmission.findOne({ formId, seatOrdinal: { $type: "number" } })
      .sort({ seatOrdinal: -1 }).select("seatOrdinal").lean();
    const seatOrdinal = Math.max(latest?.seatOrdinal ?? 0, legacyCount) + 1;
    if (capacity != null && seatOrdinal > capacity) throw formFull();
    try {
      return await write(seatOrdinal);
    } catch (error) {
      if (error.code !== 11000 || !error.keyPattern?.seatOrdinal) throw error;
      const current = await recheck?.();
      if (current?.finalized) return current.response;
      if (current) capacity = current.capacity;
    }
  }
  throw Object.assign(new Error("Registration is busy. Try again shortly."), { status: 503 });
}
