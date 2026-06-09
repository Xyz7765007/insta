import { test } from "node:test";
import assert from "node:assert/strict";
import { validateRuleset } from "../lib/scoring/validate";
import { b2bSaasRuleset } from "./fixtures";

test("a well-formed ruleset validates clean", () => {
  const res = validateRuleset(b2bSaasRuleset());
  assert.equal(res.ok, true, res.errors.join("\n"));
});

test("unknown field is rejected with a helpful message", () => {
  const rs = b2bSaasRuleset();
  // @ts-expect-error intentionally bad field
  rs.dimensions.audience_fit.rules[0].when = { field: "audienceQuality", op: "gte", value: 0.5 };
  const res = validateRuleset(rs);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes("not an allowed field")));
});

test("operator that does not fit the field type is rejected", () => {
  const rs = b2bSaasRuleset();
  // contains_any is invalid on a numeric field
  rs.dimensions.follower_fit.rules[0].when = { field: "followers", op: "contains_any", value: ["x"] } as never;
  const res = validateRuleset(rs);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes("not valid on field")));
});

test("between without a 2-element array is rejected", () => {
  const rs = b2bSaasRuleset();
  rs.dimensions.follower_fit.rules[0].when = { field: "followers", op: "between", value: [10000] } as never;
  const res = validateRuleset(rs);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes("between")));
});

test("weight without matching dimension is an error", () => {
  const rs = b2bSaasRuleset();
  rs.weights.nonexistent = 0.1;
  const res = validateRuleset(rs);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes("no matching entry in dimensions")));
});

test("weights not summing to 1 is a warning, not an error", () => {
  const rs = b2bSaasRuleset();
  rs.weights.audience_fit = 0.9; // now sums > 1
  const res = validateRuleset(rs);
  assert.equal(res.ok, true);
  assert.ok(res.warnings.some((w) => w.includes("normalized")));
});
