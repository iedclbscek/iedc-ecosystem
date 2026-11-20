import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";

import Event from "../models/Event.js";

const mongoUri = process.env.TEST_MONGO_URI;

test("club event pagination examines only the selected page of documents", { skip: !mongoUri }, async () => {
  await mongoose.connect(mongoUri, { dbName: `club_event_index_test_${randomUUID().replaceAll("-", "")}` });

  try {
    await Event.init();
    const clubs = Array.from({ length: 4 }, () => new mongoose.Types.ObjectId());
    const now = Date.now();
    await Event.collection.insertMany(clubs.flatMap((club) => Array.from({ length: 300 }, (_, i) => ({
      club,
      title: `Event ${i}`,
      startAt: new Date(now + Math.floor(i / 3) * 60_000),
      createdAt: new Date(now + Math.floor(i / 2) * 1000),
    }))));

    const plan = await Event.find({ club: clubs[0] })
      .sort({ startAt: -1, createdAt: -1, _id: -1 }).skip(80).limit(20).explain("executionStats");
    assert.equal(plan.executionStats.nReturned, 20);
    assert.equal(plan.executionStats.totalDocsExamined, 20);
    assert.equal(plan.executionStats.totalKeysExamined, 100);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
