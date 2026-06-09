// Claude client. Two calls per campaign, both against the verified Messages API:
//   POST https://api.anthropic.com/v1/messages
//   headers: x-api-key, anthropic-version: 2023-06-01, content-type: application/json
//   model: claude-sonnet-4-6
//
//   1. compileRuleset  - turns company profile + criteria into a validated
//      ScoringRuleset. Runs once per campaign. If the model emits an invalid
//      ruleset, we feed the exact validation errors back for ONE repair attempt,
//      then hard-fail rather than scoring on a broken ruleset.
//   2. writeOneLiners  - rewrites the top-N shortlisted leads' one-liners in a
//      SINGLE batched call. The engine never sends individual leads to the model
//      for scoring; this is the only per-lead-ish spend and it is bounded by N.

import { FIELD_TYPES, OPERATORS_BY_TYPE, ScoringRuleset, ScoreResult, InfluencerFeatures } from "./scoring/types";
import { validateRuleset } from "./scoring/validate";
import { CompanyProfile, CampaignCriteria } from "./types";

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const MODEL = "claude-sonnet-4-6";

export interface ClaudeOptions {
  apiKey: string;
  model?: string;
  maxTokens?: number;
}

interface AnthropicResponse {
  content: { type: string; text?: string }[];
  stop_reason?: string;
}

async function callClaude(
  opts: ClaudeOptions,
  system: string,
  userContent: string,
  maxTokens: number
): Promise<string> {
  const res = await fetch(ANTHROPIC_URL, {
    method: "POST",
    headers: {
      "x-api-key": opts.apiKey,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: opts.model ?? MODEL,
      max_tokens: maxTokens,
      system,
      messages: [{ role: "user", content: userContent }],
    }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Anthropic ${res.status}: ${text.slice(0, 400)}`);
  const body = JSON.parse(text) as AnthropicResponse;
  return body.content
    .filter((b) => b.type === "text" && b.text)
    .map((b) => b.text as string)
    .join("\n");
}

// Strip ```json fences and pull out the first JSON object/array.
function extractJson(raw: string): string {
  const fenced = raw.replace(/```json|```/g, "").trim();
  const start = fenced.search(/[\[{]/);
  if (start === -1) return fenced;
  // find matching end by scanning from the last closing brace/bracket
  const lastObj = fenced.lastIndexOf("}");
  const lastArr = fenced.lastIndexOf("]");
  const end = Math.max(lastObj, lastArr);
  return end > start ? fenced.slice(start, end + 1) : fenced.slice(start);
}

function fieldReference(): string {
  const lines: string[] = [];
  for (const [field, type] of Object.entries(FIELD_TYPES)) {
    const ops = OPERATORS_BY_TYPE[type as keyof typeof OPERATORS_BY_TYPE];
    lines.push(`- ${field} (${type}): ${ops.join(", ")}`);
  }
  return lines.join("\n");
}

const RULESET_SYSTEM = `You are a scoring-rules compiler for an influencer lead-generation tool.
Given a company profile and target criteria, output a single JSON ScoringRuleset that a deterministic engine will run against every scraped influencer. You are NOT scoring individual leads; you are authoring the rules once.

Output ONLY the JSON object. No prose, no markdown fences.

Schema:
{
  "version": "1.0",
  "weights": { "<dimension>": <number 0..1>, ... },   // should sum to ~1
  "dimensions": {
    "<dimension>": {
      "aggregation": "max" | "sum_capped" | "first_match",
      "default": <number 0..1>,                        // score when no rule matches
      "rules": [
        { "id": "<short id>", "when": <condition>, "score": <number 0..1>, "reason": "<short human reason>" }
      ]
    }, ...
  },
  "hardFilters": [
    { "id": "<id>", "when": <condition>, "action": "drop" | "flag", "reason": "<reason>" }
  ],
  "thresholds": { "shortlistMin": <0..100>, "reviewBand": [<low>, <high>] }
}

A <condition> is one of:
  { "field": "<field>", "op": "<operator>", "value": <value> }
  { "all": [ <leaf condition>, ... ] }
  { "any": [ <leaf condition>, ... ] }

You may ONLY reference these fields with these operators:
%FIELDS%

Rules:
- Every field/operator pair must be from the list above. Do not invent fields.
- engagementRate is a FRACTION (0.03 means 3%), not a percentage.
- contains_any / contains_all / in / not_in take an array value. between takes [min, max]. exists/missing take no value.
- Use 4 to 6 dimensions. Reasons should be short, specific, and free of em dashes.
- Encode the company's ICP, the requested follower range, geographies, engagement floor, and any obvious exclusions (as drop hardFilters).`;

export async function compileRuleset(
  company: CompanyProfile,
  criteria: CampaignCriteria,
  opts: ClaudeOptions
): Promise<{ ruleset: ScoringRuleset; warnings: string[]; repaired: boolean }> {
  const system = RULESET_SYSTEM.replace("%FIELDS%", fieldReference());
  const userContent = JSON.stringify({ company, criteria }, null, 2);

  const first = await callClaude(opts, system, userContent, opts.maxTokens ?? 4000);
  let parsed: unknown;
  try { parsed = JSON.parse(extractJson(first)); }
  catch (e) { parsed = { __parseError: String(e) }; }

  let result = validateRuleset(parsed);
  let repaired = false;

  if (!result.ok) {
    // One self-repair attempt with the exact errors.
    repaired = true;
    const repairContent = `Your previous output failed validation with these errors:\n${result.errors.join("\n")}\n\nHere was your output:\n${first}\n\nReturn a corrected JSON ScoringRuleset that fixes every error. Output ONLY the JSON.`;
    const second = await callClaude(opts, system, repairContent, opts.maxTokens ?? 4000);
    try { parsed = JSON.parse(extractJson(second)); }
    catch (e) { throw new Error(`Ruleset JSON did not parse after repair: ${String(e)}`); }
    result = validateRuleset(parsed);
    if (!result.ok) {
      throw new Error(`Ruleset still invalid after repair:\n${result.errors.join("\n")}`);
    }
  }

  const ruleset = parsed as ScoringRuleset;
  if (criteria.platform) ruleset.campaignId = ruleset.campaignId ?? undefined;
  return { ruleset, warnings: result.warnings, repaired };
}

// --- Batched one-liners for the shortlist -----------------------------------

export interface OneLinerInput {
  handle: string;
  followers: number | null;
  engagementRatePct: number | null;
  bio: string;
  topReasons: string[];
  score: number;
}

const ONELINER_SYSTEM = `You write one-sentence relevance notes for influencer leads.
For each lead, write a single sentence explaining why this creator fits the company, grounded in the provided reasons and metrics. Be specific and concrete. No em dashes. No hype words. Under 30 words each.
Output ONLY a JSON array: [{ "handle": "<handle>", "line": "<sentence>" }, ...]. Same order as input.`;

export async function writeOneLiners(
  company: CompanyProfile,
  leads: OneLinerInput[],
  opts: ClaudeOptions
): Promise<Record<string, string>> {
  if (leads.length === 0) return {};
  const userContent = JSON.stringify({ company, leads }, null, 2);
  const raw = await callClaude(opts, ONELINER_SYSTEM, userContent, opts.maxTokens ?? 2000);
  const out: Record<string, string> = {};
  try {
    const arr = JSON.parse(extractJson(raw)) as { handle: string; line: string }[];
    for (const item of arr) {
      if (item && typeof item.handle === "string" && typeof item.line === "string") {
        out[item.handle] = item.line;
      }
    }
  } catch {
    // Non-fatal: caller falls back to the template one-liners.
  }
  return out;
}

export function toOneLinerInput(f: InfluencerFeatures, r: ScoreResult): OneLinerInput {
  return {
    handle: f.handle,
    followers: f.followers,
    engagementRatePct: f.engagementRate === null ? null : Number((f.engagementRate * 100).toFixed(2)),
    bio: f.bio.slice(0, 280),
    topReasons: r.topReasons,
    score: r.score,
  };
}
