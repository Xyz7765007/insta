import { test } from "node:test";
import assert from "node:assert/strict";
import { adaptInstagramProfile, adaptInstagramProfiles } from "../lib/scoring/adapter";
import { RAW_STRONG_FIT, RAW_MISSING_METRICS, RAW_PRIVATE } from "./fixtures";

test("adapter parses handle, percent ER, and core fields", () => {
  const f = adaptInstagramProfile(RAW_STRONG_FIT);
  assert.equal(f.handle, "marketing.pro.sarah");
  assert.equal(f.platform, "instagram");
  assert.equal(f.followers, 48200);
  assert.equal(f.following, 980);
  // "3.40%" -> 0.034
  assert.ok(Math.abs((f.engagementRate ?? 0) - 0.034) < 1e-9);
  assert.equal(f.qualityFlag, "good");
  assert.equal(f.language, "english");
  assert.equal(f.businessCategory, "business consultant");
  assert.equal(f.email, "sarah@marketingpro.com");
  // location extracted from pin emoji in bio
  assert.ok(f.declaredLocation?.includes("mumbai"));
  // captions concatenated and normalized
  assert.ok(f.recentCaptions.includes("outbound pipeline"));
  // hashtags extracted from posts
  assert.ok(f.recentHashtags.includes("revops"));
});

test("adapter is null-safe when metrics are absent", () => {
  const f = adaptInstagramProfile(RAW_MISSING_METRICS);
  assert.equal(f.engagementRate, null);
  assert.equal(f.qualityFlag, null);
  assert.equal(f.followers, 22000);
  // private defaults to false (actor skips private accounts)
  assert.equal(f.isPrivate, false);
  assert.ok(f.declaredLocation?.includes("bangalore"));
});

test("adapter reads explicit Private flag", () => {
  const f = adaptInstagramProfile(RAW_PRIVATE);
  assert.equal(f.isPrivate, true);
});

test("adaptInstagramProfiles drops records without a handle", () => {
  const out = adaptInstagramProfiles([RAW_STRONG_FIT, { foo: "bar" } as Record<string, unknown>]);
  assert.equal(out.length, 1);
});
