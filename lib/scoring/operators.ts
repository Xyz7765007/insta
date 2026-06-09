// Operator implementations. Each takes the lead's value for a field and the
// rule's comparison value, and returns a boolean. Semantics are deliberately
// strict and null-safe:
//
//   - If the lead value is null/undefined, EVERY operator returns false except
//     `missing` (true) and `exists` (false). This means a missing field never
//     accidentally "matches" a negative operator like neq/not_in. Document this
//     in the README so rule authors expect it.
//   - Text operators compare normalized text (see normalize.ts).
//   - Numeric operators coerce both sides; non-numeric -> no match.

import { Operator } from "./types";
import { normText, toNumber } from "./normalize";

const REGEX_MAX_LEN = 200; // guardrail against pathological patterns

function isNil(v: unknown): boolean {
  return v === null || v === undefined || (typeof v === "string" && v === "");
}

function asArray(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  return [v];
}

function textHaystack(leadValue: unknown): string[] {
  // For text -> single normalized string; for arrays -> each element normalized.
  if (Array.isArray(leadValue)) return leadValue.map((x) => normText(x));
  return [normText(leadValue)];
}

export function evaluateOperator(op: Operator, leadValue: unknown, ruleValue: unknown): boolean {
  // exists / missing handle nil explicitly and must run before the nil short-circuit.
  if (op === "exists") return !isNil(leadValue);
  if (op === "missing") return isNil(leadValue);

  // Every other operator is false on a missing lead value.
  if (isNil(leadValue)) return false;

  switch (op) {
    case "eq": {
      if (typeof leadValue === "boolean" || typeof ruleValue === "boolean") {
        return Boolean(leadValue) === Boolean(ruleValue);
      }
      const ln = toNumber(leadValue);
      const rn = toNumber(ruleValue);
      if (ln !== null && rn !== null) return ln === rn;
      return normText(leadValue) === normText(ruleValue);
    }
    case "neq":
      return !evaluateOperator("eq", leadValue, ruleValue);

    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      const ln = toNumber(leadValue);
      const rn = toNumber(ruleValue);
      if (ln === null || rn === null) return false;
      if (op === "gt") return ln > rn;
      if (op === "gte") return ln >= rn;
      if (op === "lt") return ln < rn;
      return ln <= rn; // lte
    }

    case "between": {
      const ln = toNumber(leadValue);
      const arr = asArray(ruleValue);
      const lo = toNumber(arr[0]);
      const hi = toNumber(arr[1]);
      if (ln === null || lo === null || hi === null) return false;
      const min = Math.min(lo, hi);
      const max = Math.max(lo, hi);
      return ln >= min && ln <= max;
    }

    case "in":
    case "not_in": {
      const candidates = asArray(ruleValue);
      let hit = false;
      const ln = toNumber(leadValue);
      for (const c of candidates) {
        const cn = toNumber(c);
        if (ln !== null && cn !== null) {
          if (ln === cn) { hit = true; break; }
        } else if (normText(leadValue) === normText(c)) {
          hit = true; break;
        }
      }
      return op === "in" ? hit : !hit;
    }

    case "contains_any":
    case "contains_all": {
      const needles = asArray(ruleValue).map((x) => normText(x)).filter((x) => x.length > 0);
      if (needles.length === 0) return false;
      const haystacks = textHaystack(leadValue);
      const has = (needle: string) =>
        haystacks.some((h) => h.includes(needle));
      return op === "contains_any" ? needles.some(has) : needles.every(has);
    }

    case "regex": {
      const pattern = String(ruleValue ?? "");
      if (pattern.length === 0 || pattern.length > REGEX_MAX_LEN) return false;
      let re: RegExp;
      try {
        re = new RegExp(pattern, "i");
      } catch {
        return false; // invalid pattern never matches (and never throws)
      }
      const haystacks = textHaystack(leadValue);
      return haystacks.some((h) => re.test(h));
    }

    default:
      return false;
  }
}
