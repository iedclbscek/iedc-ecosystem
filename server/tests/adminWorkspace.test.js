import assert from "node:assert/strict";
import test from "node:test";
import { createEvent, deleteEvent, listPublicEvents, updateEvent } from "../controllers/eventController.js";
import { getOverview } from "../controllers/overviewController.js";
import Club from "../models/Club.js";
import ClubMembership from "../models/ClubMembership.js";
import Event from "../models/Event.js";
import Application from "../models/FirstYearRepresentativeApplication.js";
import Registration from "../models/Registration.js";

const user = { id: "507f1f77bcf86cd799439011", role: "Execom", permissions: ["events"] };

async function run(controller, req) {
  const res = {
    statusCode: 200,
    headers: {},
    status(code) { this.statusCode = code; return this; },
    sendStatus(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    set(name, value) { this.headers[name] = value; return this; },
  };
  await controller({ query: {}, params: {}, body: {}, ...req }, res, (error) => { throw error; });
  return res;
}

test("an authorized IEDC event editor creates drafts, records publication and can delete the event", async (t) => {
  let event;
  const create = t.mock.method(Event, "create", async (fields) => {
    event = new Event(fields);
    t.mock.method(event, "save", async () => {
      assert.equal(event.validateSync(), undefined);
      return event;
    });
    await event.save();
    return event;
  });
  t.mock.method(Event, "findById", (id) => {
    const result = String(event?._id) === String(id) && event ? event : null;
    return Object.assign(Promise.resolve(result), { populate() { return this; } });
  });
  const remove = t.mock.method(Event, "deleteOne", async ({ _id }) => {
    assert.equal(String(_id), String(event._id));
    event = undefined;
  });

  const readOnly = { ...user, permissions: ["dashboard"] };
  const form = { title: "  Robotics Workshop  ", venue: "Lab", registrationUrl: "https://example.test/registration" };
  assert.equal((await run(createEvent, { user: readOnly, body: form })).statusCode, 403);
  assert.equal(create.mock.callCount(), 0);
  const draft = await run(createEvent, { user, body: form });
  assert.equal(draft.statusCode, 201);
  assert.equal(draft.body.event.title, "Robotics Workshop");
  assert.equal(draft.body.event.status, "draft");
  assert.equal(draft.body.event.scope, "iedc");
  assert.equal(draft.body.event.registrationLink, "https://example.test/registration");
  assert.equal(draft.body.event.publishedAt, undefined);

  const params = { id: String(event._id) };
  assert.equal((await run(updateEvent, { user: readOnly, params, body: { status: "published" } })).statusCode, 403);
  const published = await run(updateEvent, { user, params, body: { status: "published" } });
  assert.equal(published.statusCode, 200);
  assert.equal(published.body.event.status, "published");
  assert.equal(String(published.body.event.publishedBy), user.id);
  const publishedAt = published.body.event.publishedAt;
  assert.ok(publishedAt instanceof Date);

  const edited = await run(updateEvent, { user, params, body: { venue: "New lab", registrationLink: "" } });
  assert.equal(edited.statusCode, 200);
  assert.equal(edited.body.event.venue, "New lab");
  assert.equal(edited.body.event.registrationLink, undefined);
  assert.equal(edited.body.event.registrationUrl, undefined);
  assert.equal(edited.body.event.publishedAt, publishedAt);

  assert.equal((await run(deleteEvent, { user: readOnly, params })).statusCode, 403);
  assert.equal(remove.mock.callCount(), 0);
  assert.equal((await run(deleteEvent, { user, params })).statusCode, 200);
  assert.equal((await run(deleteEvent, { user, params })).statusCode, 404);
});

test("the public event feed trims the pagination sentinel and redacts coordinator contacts", async (t) => {
  const aggregate = t.mock.method(Event, "aggregate", async (pipeline) => {
    if (pipeline.some((stage) => stage.$group)) return [{ _id: "IEDC" }, { _id: "Robotics" }];
    return [
      { _id: "event-1", title: "Workshop", coordinators: [{ name: "Taylor", email: "private@example.test" }] },
      { _id: "event-2", title: "Next result" },
    ];
  });
  const res = await run(listPublicEvents, { query: { page: "2", limit: "1", includeCategories: "true" } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, {
    success: true, page: 2, limit: 1, hasMore: true, categories: ["IEDC", "Robotics"],
    events: [{ _id: "event-1", title: "Workshop", coordinators: [{ name: "Taylor" }] }],
  });
  assert.equal(res.headers["Cache-Control"], "no-store");
  const pipeline = aggregate.mock.calls[0].arguments[0];
  assert.deepEqual(pipeline[0].$match.$or[0], { status: "published", visibility: "public" });
  assert.deepEqual(pipeline.filter((stage) => "$skip" in stage || "$limit" in stage), [{ $skip: 1 }, { $limit: 2 }]);
});

test("dashboard metrics respect feature grants and club dashboards stay club-scoped", async (t) => {
  const club = { _id: "507f1f77bcf86cd799439012", name: "Robotics" };
  let membershipStatus = "active";
  t.mock.method(Club, "findById", () => ({ select() { return this; }, lean: async () => club }));
  t.mock.method(ClubMembership, "findOne", () => ({ lean: async () => ({ role: "member", status: membershipStatus }) }));
  const count = t.mock.method(Registration, "countDocuments", () => { throw new Error("Unexpected organisation count"); });
  const apps = t.mock.method(Application, "countDocuments", () => { throw new Error("Unexpected application count"); });
  const aggregate = t.mock.method(Event, "aggregate", async () => [{ counts: [{ _id: "published", count: 2 }], activity: [] }]);
  const upcoming = [{ title: "New club event" }];
  t.mock.method(Event, "find", () => ({ sort() { return this; }, limit() { return this; }, select() { return this; }, lean: async () => upcoming }));

  const readOnly = { ...user, permissions: ["dashboard"] };
  const overview = await run(getOverview, { user: readOnly });
  assert.equal(overview.statusCode, 200);
  assert.deepEqual(overview.body, { name: "IEDC", events: null, upcoming: [], students: null, pending: null, activity: null, newStudents: null });
  assert.equal(overview.headers["Cache-Control"], "private, no-store");
  assert.equal(aggregate.mock.callCount(), 0);
  assert.equal((await run(getOverview, { user })).statusCode, 403);

  const query = { clubId: club._id, days: "7" };
  const clubOverview = await run(getOverview, { user: { ...user, role: "club_member", permissions: [] }, query });
  assert.equal(clubOverview.statusCode, 200);
  assert.equal(clubOverview.body.name, "Robotics");
  assert.deepEqual(clubOverview.body.events, { published: 2 });
  assert.deepEqual(clubOverview.body.upcoming, upcoming);
  assert.equal(clubOverview.body.students, null);
  assert.equal(clubOverview.body.pending, null);
  assert.deepEqual(aggregate.mock.calls[0].arguments[0][0], { $match: { club: club._id } });
  assert.equal(count.mock.callCount(), 0);
  assert.equal(apps.mock.callCount(), 0);

  membershipStatus = "inactive";
  const revoked = await run(getOverview, { user, query });
  assert.equal(revoked.statusCode, 403);
  assert.equal(aggregate.mock.callCount(), 1);
});
