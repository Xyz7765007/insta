// The deterministic scoring engine. Pure functions, no I/O, no LLM, no
// randomness: the same (features, ruleset) pair always produces the identical
// result, which is exactly what makes it unit-testable.

import {
  InfluencerFeatures,
  ScoringRuleset,
  Condition,
  LeafCondition,
  Dimension,
  ScoreResult,
  DimensionResult,
  FieldName,
} from "./types";
import { evaluateOperator } from "./operators";

function readField(features: InfluencerFeatures, field: FieldName): unknown {
  return (features as unknown as Record<string, unknown>)[field];
}

function evalLeaf(features: InfluencerFeatures, cond: LeafCondition): boolean {
  return evaluateOperator(cond.op, readField(features, cond.field), cond.value);
}

export function evalCondition(features: InfluencerFeatures, cond: Condition): boolean {
  if ("all" in cond) return cond.all.every((c) => evalLeaf(features, c));
  if ("any" in cond) return cond.any.some((c) => evalLeaf(features, c));
  return evalLeaf(features, cond);
}

function aggregate(dim: Dimension, matchedScores: number[]): number {
  if (matchedScores.length === 0) return clamp01(dim.default ?? 0);
  switch (dim.aggregation ?? "max") {
    case "sum_capped":
      return clamp01(matchedScores.reduce((a, b) => a + b, 0));
    case "first_match":
      return clamp01(matchedScores[0]);
    case "max":
    default:
      return clamp01(Math.max(...matchedScores));
  }
}

function clamp01(n: number): number {
  if (Number.isNaN(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

// Normalize weights to sum to 1 over the dimensions that actually exist.
function normalizedWeights(ruleset: ScoringRuleset): Record<string, number> {
  const out: Record<string, number> = {};
  let sum = 0;
  for (const [name, w] of Object.entries(ruleset.weights)) {
    if (ruleset.dimensions[name] && typeof w === "number" && w > 0) sum += w;
  }
  if (sum <= 0) return out;
  for (const [name, w] of Object.entries(ruleset.weights)) {
    if (ruleset.dimensions[name] && typeof w === "number" && w > 0) out[name] = w / sum;
  }
  return out;
}

const DEFAULT_THRESHOLDS = { shortlistMin: 65, reviewBand: [45, 65] as [number, number] };

export function scoreLead(features: InfluencerFeatures, ruleset: ScoringRuleset): ScoreResult {
  const flags: string[] = [];

  // 1. Hard filters first. A matching "drop" ends evaluation immediately.
  for (const f of ruleset.hardFilters ?? []) {
    if (evalCondition(features, f.when)) {
      if (f.action === "drop") {
        return {
          handle: features.handle,
          platform: features.platform,
          status: "dropped",
          dropReason: f.reason,
          flags,
          score: 0,
          tier: "skip",
          dimensions: [],
          topReasons: [],
        };
      }
      flags.push(f.reason);
    }
  }

  // 2. Dimensions.
  const weights = normalizedWeights(ruleset);
  const dimResults: DimensionResult[] = [];
  let total = 0;

  for (const [name, weight] of Object.entries(weights)) {
    const dim = ruleset.dimensions[name];
    const matched: { ruleId: string; reason: string; score: number }[] = [];
    for (const rule of dim.rules) {
      if (evalCondition(features, rule.when)) {
        matched.push({ ruleId: rule.id, reason: rule.reason, score: rule.score });
      }
    }
    const rawScore = aggregate(dim, matched.map((m) => m.score));
    const weighted = weight * rawScore;
    total += weighted;
    dimResults.push({ dimension: name, weight, rawScore, weighted, matched });
  }

  const score = Math.round(clamp01(total) * 100);

  // 3. Tiering.
  const thresholds = ruleset.thresholds ?? DEFAULT_THRESHOLDS;
  let tier: ScoreResult["tier"] = "skip";
  if (score >= thresholds.shortlistMin) tier = "shortlist";
  else if (score >= thresholds.reviewBand[0] && score < thresholds.reviewBand[1]) tier = "review";

  // 4. Top reasons: rank matched rules by their weighted contribution so the
  //    one-liner leads with what mattered most.
  const ranked = dimResults
    .flatMap((d) => d.matched.map((m) => ({ reason: m.reason, contribution: d.weight * m.score })))
    .sort((a, b) => b.contribution - a.contribution)
    .map((x) => x.reason);
  const topReasons = [...new Set(ranked)].slice(0, 4);

  return {
    handle: features.handle,
    platform: features.platform,
    status: "scored",
    flags,
    score,
    tier,
    dimensions: dimResults,
    topReasons,
  };
}

export function scoreLeads(leads: InfluencerFeatures[], ruleset: ScoringRuleset): ScoreResult[] {
  return leads
    .map((l) => scoreLead(l, ruleset))
    .sort((a, b) => b.score - a.score);
}
