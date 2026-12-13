import mongoose from "mongoose";
import Form from "../models/Form.js";

const eventClubId = (event) => event.club?._id ?? event.club ?? null;

export function matchesEventOwner(form, event) {
  if (!event) return false;
  const club = eventClubId(event);
  const inferredScope = club ? "club" : "iedc";
  return (event.scope ?? inferredScope) === inferredScope &&
    String(form.clubId ?? "") === String(club ?? "");
}

export function isHostedEventOpen(form, event, now = Date.now()) {
  if (!form.eventRegistration || form.status !== "live" || !form.publishedVersion ||
      !matchesEventOwner(form, event) || event.status !== "published" || event.visibility !== "public") {
    return false;
  }
  const date = event.endAt || event.endDate || event.startAt || event.startDate || event.date;
  return !date || new Date(date).getTime() >= Number(now);
}

export async function withHostedEventRegistration(events, now = Date.now()) {
  const eventIds = events.map(({ _id }) => _id).filter((id) => mongoose.isObjectIdOrHexString(id));
  if (!eventIds.length) return events;
  const forms = await Form.find({ eventId: { $in: eventIds }, eventRegistration: true })
    .select("eventId eventRegistration clubId slug status publishedVersion -_id").lean();
  const byEvent = new Map(forms.map((form) => [String(form.eventId), form]));
  return events.map((event) => {
    const form = byEvent.get(String(event._id));
    if (!form) return event;
    return {
      ...event,
      registrationSource: "form",
      ...(isHostedEventOpen(form, event, now) ? { registrationFormSlug: form.slug } : {}),
    };
  });
}
