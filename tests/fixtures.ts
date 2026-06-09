// Fixtures shaped exactly like real afanasenko/instagram-profile-scraper output
// (spaces in keys, "x.xx%" strings, "Yes"/"No"). Used by the test suite so the
// adapter and engine are exercised against the actual data contract, not a
// convenient invented one.

import { ScoringRuleset } from "../lib/scoring/types";

export const RAW_STRONG_FIT = {
  Account: "https://instagram.com/marketing.pro.sarah",
  Source: "Network Expansion",
  "Full Name": "Sarah Chen - B2B Marketing Consultant",
  Biography:
    "💼 B2B SaaS Marketing & RevOps | 📈 Growth + outbound systems | 📧 sarah@marketingpro.com | 📍 Mumbai, India",
  "Followers Count": 48200,
  "Following Count": 980,
  Category: "Business Consultant",
  Email: "sarah@marketingpro.com",
  "External URL": "https://linktr.ee/marketingpro",
  "Detected Language": "English",
  "Median ER": "3.40%",
  Quality: "Good",
  "Last Post Within (Days)": 2,
  "Posts in Last 30 Days": 14,
  "Has Recent Reel": "Yes",
  "Post 1": "How we built an outbound pipeline that books 40 demos a month using automation #b2b #saas #revops",
  "Post 2": "The hidden cost of hiring an SDR before automating your lead gen. Thread 👇 #gtm #sales",
};

export const RAW_MEDIUM_FIT = {
  Account: "https://instagram.com/generic.lifestyle.amy",
  Source: "Network Expansion",
  "Full Name": "Amy | Lifestyle",
  Biography: "✨ lifestyle + a bit of everything | collabs welcome | 📍 London",
  "Followers Count": 14500,
  "Following Count": 1200,
  Category: "Digital creator",
  "Detected Language": "English",
  "Median ER": "1.90%",
  Quality: "Good",
  "Last Post Within (Days)": 5,
  "Post 1": "my morning routine ☕ #lifestyle #morningvibes",
};

export const RAW_LOW_FIT = {
  Account: "https://instagram.com/dropship.deals.store",
  "Full Name": "Daily Deals Store",
  Biography: "🛒 best dropshipping deals | DM to order | discount codes daily",
  "Followers Count": 320000,
  "Following Count": 210,
  Category: "Shopping & retail",
  "Detected Language": "English",
  "Median ER": "0.30%",
  Quality: "Poor",
  "Last Post Within (Days)": 1,
  "Post 1": "FLASH SALE 70% off everything link in bio #deals #sale #shopping",
};

export const RAW_PRIVATE = {
  Account: "https://instagram.com/some.private.user",
  "Full Name": "Private User",
  Biography: "private",
  "Followers Count": 50000,
  Private: "Yes",
  "Median ER": "4.00%",
  Quality: "Good",
};

export const RAW_TINY = {
  Account: "https://instagram.com/tiny.account",
  "Full Name": "Tiny Account",
  Biography: "b2b saas founder building in public #saas #revops",
  "Followers Count": 800,
  "Following Count": 300,
  "Detected Language": "English",
  "Median ER": "6.00%",
  Quality: "Good",
};

export const RAW_MISSING_METRICS = {
  Account: "https://instagram.com/no.metrics.user",
  "Full Name": "No Metrics",
  Biography: "b2b saas growth advisor | revops | outbound | 📍 Bangalore India",
  "Followers Count": 22000,
  "Following Count": 500,
  "Detected Language": "English",
  Category: "Marketing Agency",
  // No "Median ER", no "Quality" -> engagementRate null, qualityFlag null.
  "Post 1": "scaling outbound with ai #automation #pipeline",
};

// A realistic ruleset for a B2B SaaS company selling RevOps / outbound
// automation. This is the kind of object claude.ts produces, hand-written here
// so the engine is tested independently of any API call.
export function b2bSaasRuleset(): ScoringRuleset {
  return {
    version: "1.0",
    campaignId: "test-campaign",
    weights: {
      audience_fit: 0.32,
      engagement_quality: 0.25,
      follower_fit: 0.15,
      geo_fit: 0.13,
      content_alignment: 0.1,
      authenticity: 0.05,
    },
    hardFilters: [
      { id: "hf_private", when: { field: "isPrivate", op: "eq", value: true }, action: "drop", reason: "private account, cannot evaluate" },
      { id: "hf_floor", when: { field: "followers", op: "lt", value: 2000 }, action: "drop", reason: "below 2k follower floor" },
      {
        id: "hf_excluded_niche",
        when: { field: "bio", op: "contains_any", value: ["onlyfans", "escort", "dropshipping"] },
        action: "drop",
        reason: "excluded niche",
      },
    ],
    dimensions: {
      audience_fit: {
        aggregation: "max",
        default: 0,
        rules: [
          {
            id: "af_bio_b2b",
            when: { field: "bio", op: "contains_any", value: ["b2b", "saas", "revops", "gtm", "outbound", "sales ops"] },
            score: 1.0,
            reason: "bio signals B2B SaaS / RevOps audience",
          },
          {
            id: "af_cat",
            when: { field: "businessCategory", op: "in", value: ["business consultant", "marketing agency", "software", "entrepreneur"] },
            score: 0.8,
            reason: "business category aligns with software / marketing",
          },
          {
            id: "af_founder",
            when: { field: "bio", op: "contains_any", value: ["founder", "startup", "marketing", "growth"] },
            score: 0.55,
            reason: "adjacent founder / growth audience",
          },
        ],
      },
      engagement_quality: {
        aggregation: "max",
        default: 0,
        rules: [
          { id: "eq_high", when: { field: "engagementRate", op: "gte", value: 0.03 }, score: 1.0, reason: "engagement at or above 3%" },
          { id: "eq_mid", when: { field: "engagementRate", op: "between", value: [0.015, 0.03] }, score: 0.6, reason: "engagement 1.5 to 3%" },
          { id: "eq_quality", when: { field: "qualityFlag", op: "eq", value: "good" }, score: 0.55, reason: "actor quality flag is Good" },
          { id: "eq_low", when: { field: "engagementRate", op: "lt", value: 0.01 }, score: 0.0, reason: "engagement under 1%, likely inflated" },
        ],
      },
      follower_fit: {
        aggregation: "max",
        default: 0,
        rules: [
          { id: "ff_ideal", when: { field: "followers", op: "between", value: [10000, 200000] }, score: 1.0, reason: "followers in target 10k to 200k band" },
          { id: "ff_micro", when: { field: "followers", op: "between", value: [2000, 10000] }, score: 0.6, reason: "micro creator, 2k to 10k" },
          { id: "ff_mega", when: { field: "followers", op: "gt", value: 200000 }, score: 0.45, reason: "large account, above target band" },
        ],
      },
      geo_fit: {
        aggregation: "max",
        default: 0.2,
        rules: [
          {
            id: "geo_target",
            when: { field: "declaredLocation", op: "contains_any", value: ["india", "mumbai", "bangalore", "bengaluru", "delhi", "united states", "usa", "new york", "san francisco"] },
            score: 1.0,
            reason: "located in a target geography",
          },
          { id: "geo_lang", when: { field: "language", op: "eq", value: "english" }, score: 0.5, reason: "English-language profile" },
        ],
      },
      content_alignment: {
        aggregation: "max",
        default: 0,
        rules: [
          {
            id: "ca_topics",
            when: { any: [
              { field: "recentCaptions", op: "contains_any", value: ["automation", "pipeline", "outbound", "lead gen", "ai", "gtm", "sales"] },
              { field: "recentHashtags", op: "contains_any", value: ["automation", "revops", "saas", "b2b", "gtm"] },
            ] },
            score: 1.0,
            reason: "recent content is on-topic for outbound / automation",
          },
        ],
      },
      authenticity: {
        aggregation: "max",
        default: 0.5,
        rules: [
          { id: "auth_good", when: { field: "qualityFlag", op: "eq", value: "good" }, score: 1.0, reason: "passes actor authenticity quality check" },
          { id: "auth_poor", when: { field: "qualityFlag", op: "eq", value: "poor" }, score: 0.15, reason: "fails actor authenticity quality check" },
        ],
      },
    },
    thresholds: { shortlistMin: 65, reviewBand: [45, 65] },
  };
}
