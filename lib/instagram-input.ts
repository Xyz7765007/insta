// Translate campaign criteria into the afanasenko/instagram-profile-scraper
// input object. Uses Network Expansion mode: seed accounts -> similar profiles.
//
// Input field names follow the actor's documented examples. Field naming on
// community actors can change, so verify against the live input schema page:
//   https://apify.com/afanasenko/instagram-profile-scraper/input-schema

import { CampaignCriteria, clampProfiles } from "./types";

export interface InstagramActorInput {
  operationMode: "networkExpansion";
  startUsernames: string;        // comma-separated, per the actor's examples
  maxProfilesToAnalyze: number;
  searchDepth: number;
  minFollowers?: number;
  maxFollowers?: number;
  extractEmail: boolean;
  analyzeQuality: boolean;       // required so engagementRate + Quality flag populate
  lastPostDays?: number;
}

export function buildInstagramInput(criteria: CampaignCriteria): InstagramActorInput {
  const seeds = criteria.seedAccounts
    .map((s) => s.trim().replace(/^@/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/\/.*$/, ""))
    .filter(Boolean);

  return {
    operationMode: "networkExpansion",
    startUsernames: seeds.join(", "),
    maxProfilesToAnalyze: clampProfiles(criteria.maxProfiles),
    searchDepth: 1,
    minFollowers: criteria.followerMin > 0 ? criteria.followerMin : undefined,
    maxFollowers: criteria.followerMax > 0 ? criteria.followerMax : undefined,
    extractEmail: true,
    analyzeQuality: true,
    lastPostDays: criteria.lastPostDays ?? 60,
  };
}
