// Campaign-level types (distinct from the scoring-engine types). These describe
// the user's intake: who they are, and what kind of influencers they want.

export interface CompanyProfile {
  name: string;
  description: string;   // what the company sells / does
  icp: string;           // who they sell to
  positioning?: string;  // optional differentiator
}

export interface CampaignCriteria {
  platform: "instagram";
  // Network-expansion discovery starts from representative accounts in the
  // target niche. The actor finds similar profiles via Instagram's own
  // "suggested for you" graph. (This actor discovers by similarity, not by
  // free-text keyword.)
  seedAccounts: string[];
  industry: string;        // free text, fed to ruleset compilation
  geographies: string[];   // e.g. ["India", "United States"]
  followerMin: number;
  followerMax: number;
  minEngagementPct?: number; // e.g. 1.5 for 1.5%
  lastPostDays?: number;     // recency filter, default 60
  maxProfiles: number;       // requested cap, clamped to budget below
}

// Apify afanasenko/instagram-profile-scraper pricing: $0.01 per analyzed
// profile. A $25 hard cap therefore allows up to 2,500 profiles.
export const ACTOR_ID = "afanasenko/instagram-profile-scraper";
export const COST_PER_PROFILE_USD = 0.01;
export const RUN_BUDGET_USD = 25;
export const MAX_PROFILES_PER_RUN = Math.floor(RUN_BUDGET_USD / COST_PER_PROFILE_USD); // 2500

export function clampProfiles(requested: number): number {
  if (!Number.isFinite(requested) || requested <= 0) return 500;
  return Math.min(Math.floor(requested), MAX_PROFILES_PER_RUN);
}
