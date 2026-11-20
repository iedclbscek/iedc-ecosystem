import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";

import ClubMembership from "../models/ClubMembership.js";
import "../models/Registration.js";
import "../models/User.js";
import { createClub, updateClub } from "./clubController.js";

const mongoUri = process.env.TEST_MONGO_URI;

test("club create and edit batch lead upserts without losing grants or reactivating removed leads", { skip: !mongoUri }, async () => {
  await mongoose.connect(mongoUri, {
    dbName: `club_write_test_${randomUUID().replaceAll("-", "")}`,
    monitorCommands: true,
  });

  try {
    await ClubMembership.init();
    const actor = { id: new mongoose.Types.ObjectId(), role: "super_admin" };
    const leadIds = Array.from({ length: 5 }, () => String(new mongoose.Types.ObjectId()));
    const [keptLead, removedLead, , , newLead] = leadIds;
    const writes = [];
    mongoose.connection.getClient().on("commandStarted", ({ command, commandName }) => {
      if (command[commandName] === ClubMembership.collection.name && ["update", "findAndModify"].includes(commandName)) {
        writes.push(commandName === "update" ? command.updates.length : 1);
      }
    });
    const call = async (controller, body, params = {}) => {
      const res = {
        code: 200,
        status(code) { this.code = code; return this; },
        json(payload) { this.payload = payload; },
      };
      await controller({ user: actor, body, params }, res);
      return res;
    };

    const created = await call(createClub, { name: "Batched club", managerUserIds: leadIds.slice(0, 4) });
    assert.equal(created.code, 201);
    assert.deepEqual(writes, [4]);
    const clubId = created.payload.club._id;
    const grant = "club_page_edit";
    await ClubMembership.updateOne({ clubId, userId: keptLead }, { status: "inactive", permissions: [grant] });

    writes.length = 0;
    const updated = await call(updateClub, { managerUserIds: [keptLead, newLead, keptLead] }, { id: String(clubId) });
    assert.equal(updated.code, 200);
    assert.deepEqual(writes, [1, 2]);
    const memberships = await ClubMembership.find({ clubId }).lean();
    const byUser = new Map(memberships.map((membership) => [String(membership.userId), membership]));
    assert.equal(byUser.size, 5);
    assert.equal(byUser.get(keptLead).status, "active");
    assert.deepEqual(byUser.get(keptLead).permissions, [grant]);
    assert.equal(byUser.get(removedLead).status, "inactive");
    assert.equal(byUser.get(newLead).role, "lead");
    assert.equal(byUser.get(newLead).scope, "club");
    assert.equal(byUser.get(newLead).status, "active");
    assert.deepEqual(byUser.get(newLead).permissions, []);
    assert.ok(byUser.get(newLead).joinedAt instanceof Date);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
