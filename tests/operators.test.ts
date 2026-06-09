import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateOperator } from "../lib/scoring/operators";

test("numeric comparisons coerce strings and percent-free numbers", () => {
  assert.equal(evaluateOperator("gte", 48200, 10000), true);
  assert.equal(evaluateOperator("lt", 800, 2000), true);
  assert.equal(evaluateOperator("between", 0.034, [0.015, 0.03]), false);
  assert.equal(evaluateOperator("between", 0.02, [0.015, 0.03]), true);
  // string numeric coercion
  assert.equal(evaluateOperator("gte", "48,200", 10000), true);
});

test("null-safety: missing values never match positive operators", () => {
  assert.equal(evaluateOperator("gte", null, 1000), false);
  assert.equal(evaluateOperator("eq", null, "good"), false);
  assert.equal(evaluateOperator("contains_any", null, ["b2b"]), false);
  // neq/not_in must NOT match on a missing value (cannot assert "not equal")
  assert.equal(evaluateOperator("neq", null, "good"), false);
  assert.equal(evaluateOperator("not_in", null, ["a", "b"]), false);
  // exists / missing are the only ones that respond to nil
  assert.equal(evaluateOperator("missing", null, undefined), true);
  assert.equal(evaluateOperator("exists", null, undefined), false);
  assert.equal(evaluateOperator("exists", "x", undefined), true);
});

test("contains_any / contains_all work on text and arrays", () => {
  const bio = "b2b saas marketing and revops";
  assert.equal(evaluateOperator("contains_any", bio, ["revops", "fashion"]), true);
  assert.equal(evaluateOperator("contains_all", bio, ["b2b", "saas"]), true);
  assert.equal(evaluateOperator("contains_all", bio, ["b2b", "fashion"]), false);
  // array haystack (e.g. recentHashtags)
  assert.equal(evaluateOperator("contains_any", ["saas", "gtm"], ["gtm"]), true);
});

test("in / not_in membership with normalization", () => {
  assert.equal(evaluateOperator("in", "Business Consultant".toLowerCase(), ["business consultant", "software"]), true);
  assert.equal(evaluateOperator("not_in", "lifestyle", ["software", "saas"]), true);
});

test("regex is case-insensitive and guarded", () => {
  assert.equal(evaluateOperator("regex", "Mumbai, India", "india"), true);
  // overlong pattern is rejected (returns false, never throws)
  assert.equal(evaluateOperator("regex", "x", "a".repeat(300)), false);
  // invalid pattern never throws
  assert.equal(evaluateOperator("regex", "x", "([a-z"), false);
});

test("boolean eq", () => {
  assert.equal(evaluateOperator("eq", true, true), true);
  assert.equal(evaluateOperator("eq", false, true), false);
});
