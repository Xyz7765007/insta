// Verify the actor's exact output field names against a real run before
// trusting the adapter on a large campaign. Runs a tiny (5-profile) scrape and
// prints the keys of the first item plus a sample value for each.
//
// Usage:
//   APIFY_TOKEN=... npx tsx scripts/inspect-dataset.ts hubspot,gong,apollo.io
//
// Costs ~$0.05 (5 profiles x $0.01).

import { runActorAndGetItems } from "../lib/apify";
import { ACTOR_ID } from "../lib/types";
import { buildInstagramInput } from "../lib/instagram-input";
import { adaptInstagramProfile } from "../lib/scoring/adapter";

async function main() {
  const token = process.env.APIFY_TOKEN;
  if (!token) throw new Error("Set APIFY_TOKEN");
  const seeds = (process.argv[2] ?? "hubspot,gong,apollo.io").split(",");

  const input = buildInstagramInput({
    platform: "instagram",
    seedAccounts: seeds,
    industry: "test",
    geographies: [],
    followerMin: 1000,
    followerMax: 1_000_000,
    maxProfiles: 5,
  });

  console.log("Input:", JSON.stringify(input, null, 2));
  const { items } = await runActorAndGetItems(ACTOR_ID, input, {
    token,
    maxTotalChargeUsd: 1,
    maxItems: 5,
    onStatus: (s) => console.log("status:", s),
  });

  if (items.length === 0) {
    console.log("No items returned. Try different seed accounts.");
    return;
  }

  const first = items[0];
  console.log("\n=== EXACT FIELD KEYS (verify against lib/scoring/adapter.ts) ===");
  for (const [k, v] of Object.entries(first)) {
    const sample = typeof v === "string" ? v.slice(0, 60) : JSON.stringify(v);
    console.log(`  ${JSON.stringify(k).padEnd(28)} = ${sample}`);
  }

  console.log("\n=== ADAPTED TO CANONICAL FEATURES ===");
  console.log(JSON.stringify(adaptInstagramProfile(first), null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
