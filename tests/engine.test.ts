import { test } from "node:test";
import assert from "node:assert/strict";
import { scoreLead, scoreLeads } from "../lib/scoring/engine";
import { adaptInstagramProfile, adaptInstagramProfiles } from "../lib/scoring/adapter";
import { buildOneLiner } from "../lib/scoring/oneliner";
import {
  b2bSaasRuleset,
  RAW_STRONG_FIT,
  RAW_MEDIUM_FIT,
  RAW_LOW_FIT,
  RAW_PRIVATE,
  RAW_TINY,
  RAW_MISSING_METRICS,
} from "./fixtures";

const ruleset = b2bSaasRuleset();

test("strong B2B fit lands in the shortlist tier with a high score", () => {
  const f = adaptInstagramProfile(RAW_STRONG_FIT);
  const r = scoreLead(f, ruleset);
  assert.equal(r.status, "scored");
  assert.equal(r.tier, "shortlist");
  assert.ok(r.score >= 80, `expected >=80, got ${r.score}`);
  // audience_fit dimension should have fired on the bio rule
  const af = r.dimensions.find((d) => d.dimension === "audience_fit");
  assert.ok(af && af.matched.some((m) => m.ruleId === "af_bio_b2b"));
});

test("private account is dropped by hard filter, never scored", () => {
  const f = adaptInstagramProfile(RAW_PRIVATE);
  const r = scoreLead(f, ruleset);
  assert.equal(r.status, "dropped");
  assert.equal(r.score, 0);
  assert.match(r.dropReason ?? "", /private/i);
});

test("dropshipping bio is dropped by excluded-niche filter", () => {
  const f = adaptInstagramProfile(RAW_LOW_FIT);
  const r = scoreLead(f, ruleset);
  assert.equal(r.status, "dropped");
  assert.match(r.dropReason ?? "", /excluded niche/i);
});

test("sub-2k account is dropped by follower floor", () => {
  const f = adaptInstagramProfile(RAW_TINY);
  const r = scoreLead(f, ruleset);
  assert.equal(r.status, "dropped");
  assert.match(r.dropReason ?? "", /floor/i);
});

test("missing engagement metrics do not crash and score below a strong lead", () => {
  const strong = scoreLead(adaptInstagramProfile(RAW_STRONG_FIT), ruleset);
  const noMetrics = scoreLead(adaptInstagramProfile(RAW_MISSING_METRICS), ruleset);
  assert.equal(noMetrics.status, "scored");
  assert.ok(noMetrics.score < strong.score, `${noMetrics.score} should be < ${strong.score}`);
  // engagement_quality should be 0 (no ER, no good flag) but audience/content still fire
  const eq = noMetrics.dimensions.find((d) => d.dimension === "engagement_quality");
  assert.equal(eq?.rawScore, 0);
});

test("ranking orders strong above medium", () => {
  const leads = adaptInstagramProfiles([RAW_MEDIUM_FIT, RAW_STRONG_FIT, RAW_MISSING_METRICS]);
  const results = scoreLeads(leads, ruleset);
  assert.equal(results[0].handle, "marketing.pro.sarah");
  // scores are monotonic non-increasing
  for (let i = 1; i < results.length; i++) {
    assert.ok(results[i - 1].score >= results[i].score);
  }
});

test("scoring is deterministic", () => {
  const f = adaptInstagramProfile(RAW_STRONG_FIT);
  const a = scoreLead(f, ruleset);
  const b = scoreLead(f, ruleset);
  assert.deepEqual(a, b);
});

test("weighted total never exceeds 100 and dropped leads are 0", () => {
  const all = adaptInstagramProfiles([
    RAW_STRONG_FIT, RAW_MEDIUM_FIT, RAW_LOW_FIT, RAW_PRIVATE, RAW_TINY, RAW_MISSING_METRICS,
  ]);
  for (const f of all) {
    const r = scoreLead(f, ruleset);
    assert.ok(r.score >= 0 && r.score <= 100);
    if (r.status === "dropped") assert.equal(r.score, 0);
  }
});

test("template one-liner reads cleanly with no em dashes", () => {
  const f = adaptInstagramProfile(RAW_STRONG_FIT);
  const r = scoreLead(f, ruleset);
  const line = buildOneLiner(f, r);
  assert.ok(line.startsWith("Strong fit:"));
  assert.ok(!line.includes("\u2014"));
  assert.ok(line.includes("48.2k followers"));
});
