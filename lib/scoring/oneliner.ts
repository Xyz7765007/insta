// Template one-liner: builds the "why this influencer fits" sentence for free
// from the score breakdown and key metrics. No LLM call. The llm_top_n path in
// claude.ts only rewrites the top shortlisted leads, in a single batched call.
//
// Style: no em dashes, sentence case, semicolon-separated clauses, to match the
// owner's writing conventions.

import { InfluencerFeatures, ScoreResult } from "./types";

function compactNumber(n: number | null): string {
  if (n === null) return "?";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
  return String(n);
}

function metricSnippet(f: InfluencerFeatures): string {
  const bits: string[] = [];
  if (f.followers !== null) bits.push(`${compactNumber(f.followers)} followers`);
  if (f.engagementRate !== null) bits.push(`${(f.engagementRate * 100).toFixed(1)}% engagement`);
  if (f.declaredLocation) bits.push(f.declaredLocation);
  return bits.join(", ");
}

const TIER_PREFIX: Record<ScoreResult["tier"], string> = {
  shortlist: "Strong fit",
  review: "Worth a look",
  skip: "Low fit",
};

export function buildOneLiner(f: InfluencerFeatures, r: ScoreResult): string {
  if (r.status === "dropped") {
    return `Excluded: ${r.dropReason ?? "did not pass filters"}.`;
  }
  const reasons = r.topReasons.slice(0, 2);
  const reasonText = reasons.length ? reasons.join("; ") : "matched baseline criteria";
  const metrics = metricSnippet(f);
  const tail = metrics ? ` (${metrics})` : "";
  return `${TIER_PREFIX[r.tier]}: ${reasonText}${tail}.`;
}
