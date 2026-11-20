import assert from "node:assert/strict";
import test from "node:test";
import { v2 as cloudinary } from "cloudinary";
import jwt from "jsonwebtoken";
import WebsiteTeamEntry from "../models/WebsiteTeamEntry.js";
import { updateWebsiteTeamEntrySelf, uploadCloudinaryImage } from "./teamController.js";

const jpegBase64 = "/9j/2Q==";
const imageResult = {
  secure_url: "https://res.cloudinary.com/fixture/image/upload/v123/execom/photo.webp",
  public_id: "execom/photo",
};

function response() {
  return {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

test("admin and self-service JPEG uploads request WebP storage and retain their asset IDs", async (t) => {
  const settings = {
    CLOUDINARY_CLOUD_NAME: "fixture",
    CLOUDINARY_API_KEY: "fixture",
    CLOUDINARY_API_SECRET: "fixture",
    JWT_SECRET: "image-upload-test",
  };
  const previous = new Map(Object.keys(settings).map(key => [key, process.env[key]]));
  Object.assign(process.env, settings);
  t.after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const upload = t.mock.method(cloudinary.uploader, "upload", async () => imageResult);
  const adminRes = response();
  await uploadCloudinaryImage({
    user: { role: "super_admin" },
    body: { purpose: "iedc_event", source: `data:image/jpeg;base64,${jpegBase64}` },
  }, adminRes);
  assert.equal(adminRes.statusCode, 200);
  assert.equal(adminRes.body.publicId, imageResult.public_id);
  assert.equal(adminRes.body.url, imageResult.secure_url);

  const entry = { _id: "team-photo", save: async () => {} };
  t.mock.method(WebsiteTeamEntry, "findById", () => ({ populate: async () => entry }));
  t.mock.method(console, "log", () => {});
  const selfRes = response();
  const token = jwt.sign({ typ: "team-self-update", entryId: entry._id }, settings.JWT_SECRET);
  await updateWebsiteTeamEntrySelf({ body: { token, imageBase64: jpegBase64 } }, selfRes);
  assert.equal(selfRes.statusCode, 200);
  assert.equal(entry.imagePublicId, imageResult.public_id);
  assert.equal(selfRes.body.entry.imageUrl, imageResult.secure_url);

  const uploads = upload.mock.calls.map(({ arguments: [source, options] }) => {
    assert.equal(source, `data:image/jpeg;base64,${jpegBase64}`);
    return options;
  });
  assert.deepEqual(uploads.map(({ folder, format }) => [folder, format]), [
    ["events", "webp"],
    ["execom", "webp"],
  ]);
});
