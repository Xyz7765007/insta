// Ruleset validation. A malformed ruleset must be caught here, before any
// scoring runs. The error strings are deliberately specific so they can be fed
// straight back to Claude for a single self-repair attempt (see claude.ts).

import {
  ScoringRuleset,
  Condition,
  LeafCondition,
  Rule,
  HardFilter,
  FIELD_TYPES,
  OPERATORS_BY_TYPE,
  FieldName,
  Operator,
} from "./types";

export interface ValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

const VALID_OPERATORS = new Set<Operator>([
  "eq", "neq", "gt", "gte", "lt", "lte", "between", "in", "not_in",
  "contains_any", "contains_all", "regex", "exists", "missing",
]);

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function validateLeaf(cond: unknown, path: string, errors: string[]): void {
  if (!isObject(cond)) {
    errors.push(`${path}: condition must be an object`);
    return;
  }
  const { field, op, value } = cond as Record<string, unknown>;

  if (typeof field !== "string" || !(field in FIELD_TYPES)) {
    errors.push(
      `${path}.field: "${String(field)}" is not an allowed field. Allowed: ${Object.keys(FIELD_TYPES).join(", ")}`
    );
    return;
  }
  if (typeof op !== "string" || !VALID_OPERATORS.has(op as Operator)) {
    errors.push(`${path}.op: "${String(op)}" is not a valid operator`);
    return;
  }

  const fieldType = FIELD_TYPES[field as FieldName];
  const allowed = OPERATORS_BY_TYPE[fieldType];
  if (!allowed.includes(op as Operator)) {
    errors.push(
      `${path}: operator "${op}" is not valid on field "${field}" (type ${fieldType}). Allowed: ${allowed.join(", ")}`
    );
    return;
  }

  // Per-operator value shape checks.
  if (op === "between") {
    if (!Array.isArray(value) || value.length !== 2) {
      errors.push(`${path}.value: "between" requires a [min, max] array`);
    }
  } else if (op === "in" || op === "not_in") {
    if (!Array.isArray(value) || value.length === 0) {
      errors.push(`${path}.value: "${op}" requires a non-empty array`);
    }
  } else if (op === "contains_any" || op === "contains_all") {
    if (!Array.isArray(value) || value.length === 0) {
      errors.push(`${path}.value: "${op}" requires a non-empty array of strings`);
    }
  } else if (op === "exists" || op === "missing") {
    // value ignored
  } else {
    if (value === undefined) {
      errors.push(`${path}.value: operator "${op}" requires a value`);
    }
  }
}

function validateCondition(cond: unknown, path: string, errors: string[]): void {
  if (isObject(cond) && Array.isArray((cond as Record<string, unknown>).all)) {
    const arr = (cond as { all: unknown[] }).all;
    if (arr.length === 0) errors.push(`${path}.all: must not be empty`);
    arr.forEach((c, i) => validateLeaf(c, `${path}.all[${i}]`, errors));
  } else if (isObject(cond) && Array.isArray((cond as Record<string, unknown>).any)) {
    const arr = (cond as { any: unknown[] }).any;
    if (arr.length === 0) errors.push(`${path}.any: must not be empty`);
    arr.forEach((c, i) => validateLeaf(c, `${path}.any[${i}]`, errors));
  } else {
    validateLeaf(cond, path, errors);
  }
}

function validateRule(rule: unknown, path: string, errors: string[]): void {
  if (!isObject(rule)) {
    errors.push(`${path}: rule must be an object`);
    return;
  }
  const r = rule as Partial<Rule>;
  if (typeof r.id !== "string" || r.id.length === 0) errors.push(`${path}.id: required string`);
  if (typeof r.score !== "number" || r.score < 0 || r.score > 1) {
    errors.push(`${path}.score: must be a number in [0, 1]`);
  }
  if (typeof r.reason !== "string" || r.reason.length === 0) {
    errors.push(`${path}.reason: required non-empty string`);
  }
  if (r.when === undefined) errors.push(`${path}.when: required condition`);
  else validateCondition(r.when, `${path}.when`, errors);
}

export function validateRuleset(input: unknown): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!isObject(input)) {
    return { ok: false, errors: ["ruleset must be a JSON object"], warnings };
  }
  const rs = input as Partial<ScoringRuleset>;

  if (typeof rs.version !== "string") warnings.push("version: missing; defaulting to '1.0'");

  // weights + dimensions must be present and aligned.
  if (!isObject(rs.weights)) {
    errors.push("weights: required object mapping dimension -> weight");
  }
  if (!isObject(rs.dimensions)) {
    errors.push("dimensions: required object mapping dimension -> { rules, aggregation, default }");
  }

  if (isObject(rs.weights) && isObject(rs.dimensions)) {
    const weightKeys = Object.keys(rs.weights);
    const dimKeys = Object.keys(rs.dimensions);

    if (weightKeys.length === 0) errors.push("weights: must define at least one dimension");

    for (const k of weightKeys) {
      const w = (rs.weights as Record<string, unknown>)[k];
      if (typeof w !== "number" || w < 0) errors.push(`weights.${k}: must be a non-negative number`);
      if (!dimKeys.includes(k)) errors.push(`weights.${k}: has no matching entry in dimensions`);
    }
    for (const k of dimKeys) {
      if (!weightKeys.includes(k)) warnings.push(`dimensions.${k}: has no weight; it will be ignored`);
    }

    const sum = weightKeys.reduce((acc, k) => {
      const w = (rs.weights as Record<string, number>)[k];
      return acc + (typeof w === "number" && w > 0 ? w : 0);
    }, 0);
    if (sum <= 0) errors.push("weights: must sum to a positive value");
    else if (Math.abs(sum - 1) > 0.001) {
      warnings.push(`weights sum to ${sum.toFixed(3)}, not 1.0; they will be normalized at score time`);
    }

    const dims = rs.dimensions as Record<string, unknown>;
    for (const [name, dim] of Object.entries(dims)) {
      const p = `dimensions.${name}`;
      if (!isObject(dim)) {
        errors.push(`${p}: must be an object`);
        continue;
      }
      const d = dim as Record<string, unknown>;
      if (!Array.isArray(d.rules)) errors.push(`${p}.rules: must be an array`);
      else d.rules.forEach((r, i) => validateRule(r, `${p}.rules[${i}]`, errors));

      if (d.aggregation !== undefined && !["max", "sum_capped", "first_match"].includes(String(d.aggregation))) {
        errors.push(`${p}.aggregation: must be one of max | sum_capped | first_match`);
      }
      if (d.default !== undefined && (typeof d.default !== "number" || d.default < 0 || d.default > 1)) {
        errors.push(`${p}.default: must be a number in [0, 1]`);
      }
    }
  }

  // hard filters
  if (rs.hardFilters !== undefined) {
    if (!Array.isArray(rs.hardFilters)) errors.push("hardFilters: must be an array");
    else {
      (rs.hardFilters as unknown[]).forEach((f, i) => {
        const p = `hardFilters[${i}]`;
        if (!isObject(f)) { errors.push(`${p}: must be an object`); return; }
        const hf = f as Partial<HardFilter>;
        if (typeof hf.id !== "string") errors.push(`${p}.id: required string`);
        if (hf.action !== "drop" && hf.action !== "flag") errors.push(`${p}.action: must be "drop" or "flag"`);
        if (typeof hf.reason !== "string") errors.push(`${p}.reason: required string`);
        if (hf.when === undefined) errors.push(`${p}.when: required condition`);
        else validateCondition(hf.when, `${p}.when`, errors);
      });
    }
  }

  // thresholds
  if (!isObject(rs.thresholds)) {
    warnings.push("thresholds: missing; defaulting to shortlistMin=65, reviewBand=[45,65]");
  } else {
    const t = rs.thresholds as Record<string, unknown>;
    if (typeof t.shortlistMin !== "number") errors.push("thresholds.shortlistMin: must be a number (0..100)");
    if (!Array.isArray(t.reviewBand) || t.reviewBand.length !== 2) {
      errors.push("thresholds.reviewBand: must be a [low, high] array");
    }
  }

  return { ok: errors.length === 0, errors, warnings };
}
