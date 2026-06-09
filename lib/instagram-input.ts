// Translate campaign criteria into the afanasenko/instagram-profile-scraper
// input object. Uses Network Expansion mode: seed accounts -> similar profiles.
//
// startUsernames must be an ARRAY of usernames (confirmed against the live
// actor input schema). Verify other fields at:
//   https://apify.com/afanasenko/instagram-profile-scraper/input-schema

import { CampaignCriteria, clampProfiles } from "./types";

export interface InstagramActorInput {
  operationMode: "networkExpansion";
  startUsernames: string[];
  maxProfilesToAnalyze: number;
  searchDepth: number;
  minFollowers?: number;
  maxFollowers?: number;
  extractEmail: boolean;
  analyzeQuality: boolean;
  lastPostDays?: number;
}

export function buildInstagramInput(criteria: CampaignCriteria): InstagramActorInput {
  const seeds = criteria.seedAccounts
    .map((s) => s.trim().replace(/^@/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/\/.*$/, ""))
    .filter(Boolean);

  return {
    operationMode: "networkExpansion",
    startUsernames: seeds,
    maxProfilesToAnalyze: clampProfiles(criteria.maxProfiles),
    searchDepth: 1,
    minFollowers: criteria.followerMin > 0 ? criteria.followerMin : undefined,
    maxFollowers: criteria.followerMax > 0 ? criteria.followerMax : undefined,
    extractEmail: true,
    analyzeQuality: true,
    lastPostDays: criteria.lastPostDays ?? 60,
  };
}
