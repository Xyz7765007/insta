// Core type system for the scoring engine.
//
// Two halves:
//   1. InfluencerFeatures  - the canonical, actor-agnostic shape every lead is
//      normalized into before scoring. Rules ONLY reference these field names.
//   2. ScoringRuleset      - the machine-executable rules Claude compiles once
//      per campaign. A deterministic engine applies it to every lead.

export type Platform = "instagram" | "twitter";

// ---------------------------------------------------------------------------
// Canonical feature shape
// ---------------------------------------------------------------------------
// Any field can be null. Airtable omits empty fields and scrapers vary, so the
// engine must never assume a value is present. Operators are null-safe.

export interface InfluencerFeatures {
  handle: string;                 // "chef.maria.recipes"
  platform: Platform;
  profileUrl: string | null;
  fullName: string | null;
  bio: string;                    // normalized lowercase text, "" if missing
  followers: number | null;
  following: number | null;
  postsCount: number | null;
  engagementRate: number | null;  // 0..1  (e.g. 0.0245 for 2.45%)
  avgLikes: number | null;
  avgComments: number | null;
  medianReelViews: number | null;
  viewsFollowersRatio: number | null; // 0..1
  isVerified: boolean | null;
  isPrivate: boolean | null;
  businessCategory: string | null;    // normalized lowercase
  qualityFlag: "good" | "poor" | null; // actor's own quality scoring
  language: string | null;             // normalized lowercase, e.g. "english"
  declaredLocation: string | null;     // normalized lowercase, best-effort
  externalUrl: string | null;
  email: string | null;
  recentHashtags: string[];            // normalized lowercase, no leading '#'
  recentCaptions: string;              // normalized concatenation of recent posts
  lastPostDays: number | null;
  scrapedAt: string;                   // ISO timestamp
  raw?: unknown;                       // original record, for debugging
}

// The only field names a rule may reference, with their value type. The
// validator rejects any rule that points at a field outside this map, which is
// what stops Claude from emitting a rule that crashes the engine at runtime.
export const FIELD_TYPES = {
  handle: "text",
  platform: "enum",
  profileUrl: "text",
  fullName: "text",
  bio: "text",
  followers: "number",
  following: "number",
  postsCount: "number",
  engagementRate: "number",
  avgLikes: "number",
  avgComments: "number",
  medianReelViews: "number",
  viewsFollowersRatio: "number",
  isVerified: "boolean",
  isPrivate: "boolean",
  businessCategory: "text",
  qualityFlag: "text",
  language: "text",
  declaredLocation: "text",
  externalUrl: "text",
  email: "text",
  recentHashtags: "array",
  recentCaptions: "text",
  lastPostDays: "number",
} as const;

export type FieldName = keyof typeof FIELD_TYPES;
export type FieldType = (typeof FIELD_TYPES)[FieldName];

// ---------------------------------------------------------------------------
// Operators
// ---------------------------------------------------------------------------

export type Operator =
  | "eq"
  | "neq"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "between"
  | "in"
  | "not_in"
  | "contains_any"
  | "contains_all"
  | "regex"
  | "exists"
  | "missing";

// Which operators are legal on which field type. Enforced by the validator.
export const OPERATORS_BY_TYPE: Record<FieldType, Operator[]> = {
  number: ["eq", "neq", "gt", "gte", "lt", "lte", "between", "in", "not_in", "exists", "missing"],
  text: ["eq", "neq", "in", "not_in", "contains_any", "contains_all", "regex", "exists", "missing"],
  boolean: ["eq", "neq", "exists", "missing"],
  array: ["contains_any", "contains_all", "in", "not_in", "exists", "missing"],
  enum: ["eq", "neq", "in", "not_in", "exists", "missing"],
};

// ---------------------------------------------------------------------------
// Conditions and rules
// ---------------------------------------------------------------------------

export interface LeafCondition {
  field: FieldName;
  op: Operator;
  value?: unknown; // shape depends on op; validated per-operator
}

// One level of nesting only (keeps evaluation bounded and easy to reason about).
export type Condition =
  | LeafCondition
  | { all: LeafCondition[] }
  | { any: LeafCondition[] };

export interface Rule {
  id: string;
  when: Condition;
  score: number;   // 0..1 contribution to its dimension when matched
  reason: string;  // human-readable, surfaced in score breakdown + one-liner
}

export type Aggregation = "max" | "sum_capped" | "first_match";

export interface Dimension {
  rules: Rule[];
  aggregation: Aggregation; // how matched rule scores combine
  default: number;          // dimension score when no rule matches (0..1)
}

export interface HardFilter {
  id: string;
  when: Condition;
  action: "drop" | "flag";
  reason: string;
}

export interface ScoringRuleset {
  version: string;
  campaignId?: string;
  // dimension name -> weight. Normalized to sum 1 at score time.
  weights: Record<string, number>;
  dimensions: Record<string, Dimension>;
  hardFilters: HardFilter[];
  thresholds: {
    shortlistMin: number;      // 0..100
    reviewBand: [number, number]; // [low, high] on 0..100
  };
}

// ---------------------------------------------------------------------------
// Scoring output
// ---------------------------------------------------------------------------

export interface DimensionResult {
  dimension: string;
  weight: number;        // normalized weight actually used
  rawScore: number;      // 0..1 dimension score before weighting
  weighted: number;      // weight * rawScore
  matched: { ruleId: string; reason: string; score: number }[];
}

export interface ScoreResult {
  handle: string;
  platform: Platform;
  status: "scored" | "dropped";
  dropReason?: string;
  flags: string[];
  score: number;         // 0..100, 0 if dropped
  tier: "shortlist" | "review" | "skip";
  dimensions: DimensionResult[];
  // top contributing reasons, ordered by weighted contribution (for one-liners)
  topReasons: string[];
}
