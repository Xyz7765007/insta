// Adapter: maps raw records from the Apify actor afanasenko/instagram-profile-scraper
// into the canonical InfluencerFeatures shape.
//
// Field names below are taken verbatim from the actor's documented output
// examples (note the spaces and the "2.45%" string format for Median ER):
//   "Account", "Source", "Full Name", "Biography", "Followers Count",
//   "Following Count", "Category", "Email", "Phone", "External URL",
//   "Detected Language", "Median Reel Views", "Views/Followers Ratio",
//   "Median ER", "Quality", "Last Post Within (Days)", "Posts in Last 30 Days",
//   "Has Recent Reel", "Business Address", "Post 1".."Post 8".
//
// The actor's field naming can drift, so each field is read through a list of
// aliases and the parsing is defensive. Run scripts/inspect-dataset.ts against
// one real run to confirm the keys before a large campaign.

import { InfluencerFeatures } from "./types";
import {
  normText,
  toNumber,
  percentToFraction,
  toBool,
  extractHashtags,
  handleFromInstagramUrl,
} from "./normalize";

type Raw = Record<string, unknown>;

function pick(raw: Raw, keys: string[]): unknown {
  for (const k of keys) {
    if (raw[k] !== undefined && raw[k] !== null && raw[k] !== "") return raw[k];
  }
  return undefined;
}

function collectPosts(raw: Raw): string {
  const parts: string[] = [];
  // "Post 1".."Post 12" plus a possible "Recent Posts" array.
  for (let i = 1; i <= 12; i++) {
    const v = raw[`Post ${i}`];
    if (typeof v === "string" && v.trim()) parts.push(v);
  }
  const arr = pick(raw, ["Recent Posts", "recentPosts", "posts"]);
  if (Array.isArray(arr)) {
    for (const p of arr) {
      if (typeof p === "string") parts.push(p);
      else if (p && typeof p === "object" && "caption" in (p as Raw)) {
        parts.push(String((p as Raw).caption ?? ""));
      }
    }
  }
  return parts.join("  ");
}

function extractLocation(raw: Raw, bioNorm: string): string | null {
  const addr = pick(raw, ["Business Address", "businessAddress", "Location", "location"]);
  if (addr) return normText(addr);
  // Best-effort: text following a pin emoji in the bio.
  const m = bioNorm.match(/📍\s*([^|\n]+)/);
  if (m) return normText(m[1]);
  return null;
}

export function adaptInstagramProfile(raw: Raw): InfluencerFeatures {
  const profileUrl = (pick(raw, ["Account", "url", "profileUrl", "inputUrl"]) as string) ?? null;
  const handle =
    handleFromInstagramUrl(profileUrl) ??
    normText(pick(raw, ["username", "Username", "handle"])) ??
    "";

  const bioRaw = pick(raw, ["Biography", "biography", "bio"]);
  const bio = normText(bioRaw);

  const recentCaptions = normText(collectPosts(raw));
  const qualityRaw = pick(raw, ["Quality", "quality", "Quality Score"]);
  const qualityNorm = qualityRaw ? normText(qualityRaw) : null;
  const qualityFlag: InfluencerFeatures["qualityFlag"] =
    qualityNorm === "good" ? "good" : qualityNorm === "poor" ? "poor" : null;

  return {
    handle,
    platform: "instagram",
    profileUrl,
    fullName: (pick(raw, ["Full Name", "fullName", "name"]) as string) ?? null,
    bio,
    followers: toNumber(pick(raw, ["Followers Count", "followersCount", "followers"])),
    following: toNumber(pick(raw, ["Following Count", "followingCount", "following"])),
    postsCount: toNumber(pick(raw, ["Posts Count", "postsCount", "Posts in Last 30 Days"])),
    engagementRate: percentToFraction(pick(raw, ["Median ER", "engagementRate", "medianER", "ER"])),
    avgLikes: toNumber(pick(raw, ["Average Likes", "avgLikes"])),
    avgComments: toNumber(pick(raw, ["Average Comments", "avgComments"])),
    medianReelViews: toNumber(pick(raw, ["Median Reel Views", "medianReelViews"])),
    viewsFollowersRatio: percentToFraction(pick(raw, ["Views/Followers Ratio", "viewsFollowersRatio"])),
    isVerified: toBool(pick(raw, ["Verified", "isVerified", "verified"])), // often absent -> null
    isPrivate: toBool(pick(raw, ["Private", "isPrivate", "private"])) ?? false, // actor skips private
    businessCategory: normText(pick(raw, ["Category", "businessCategory", "category"])) || null,
    qualityFlag,
    language: normText(pick(raw, ["Detected Language", "language", "Language"])) || null,
    declaredLocation: extractLocation(raw, bio),
    externalUrl: (pick(raw, ["External URL", "externalUrl", "website"]) as string) ?? null,
    email: (pick(raw, ["Email", "email"]) as string) ?? null,
    recentHashtags: extractHashtags(String(bioRaw ?? "") + " " + collectPosts(raw)),
    recentCaptions,
    lastPostDays: toNumber(pick(raw, ["Last Post Within (Days)", "lastPostDays"])),
    scrapedAt: new Date().toISOString(),
    raw,
  };
}

export function adaptInstagramProfiles(records: Raw[]): InfluencerFeatures[] {
  return records.map(adaptInstagramProfile).filter((f) => f.handle.length > 0);
}
