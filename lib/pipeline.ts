// End-to-end pipeline. Ties the verified clients to the tested scoring engine.
//
//   compileCampaignRuleset : 1 Claude call -> validated ruleset (store per campaign)
//   runDiscovery           : Apify run -> adapt -> deterministic score ->
//                            template one-liners -> 1 batched Claude call for the
//                            shortlist's one-liners -> optional Airtable write
//
// Token spend is exactly two Claude calls per campaign, independent of how many
// leads were scraped. That is the whole point of compiling rules once.

import { ACTOR_ID, CampaignCriteria, CompanyProfile } from "./types";
import { buildInstagramInput } from "./instagram-input";
import { runActorAndGetItems, ApifyRunOptions } from "./apify";
import { adaptInstagramProfiles } from "./scoring/adapter";
import { scoreLeads } from "./scoring/engine";
import { buildOneLiner } from "./scoring/oneliner";
import { ScoringRuleset, InfluencerFeatures, ScoreResult } from "./scoring/types";
import { compileRuleset, writeOneLiners, toOneLinerInput, ClaudeOptions } from "./claude";
import { AirtableOptions, createRecords } from "./airtable";

export interface EnrichedLead {
  features: InfluencerFeatures;
  result: ScoreResult;
  whyRelevant: string;
}

export async function compileCampaignRuleset(
  company: CompanyProfile,
  criteria: CampaignCriteria,
  claude: ClaudeOptions
): Promise<{ ruleset: ScoringRuleset; warnings: string[]; repaired: boolean }> {
  return compileRuleset(company, criteria, claude);
}

export interface DiscoveryConfig {
  company: CompanyProfile;
  criteria: CampaignCriteria;
  ruleset: ScoringRuleset;
  apify: ApifyRunOptions;
  claude: ClaudeOptions;
  oneLinerTopN?: number;     // default 50; 0 disables LLM one-liners (template only)
  onStatus?: (msg: string) => void;
}

export async function runDiscovery(cfg: DiscoveryConfig): Promise<{
  leads: EnrichedLead[];
  scrapedCount: number;
  usageUsd?: number;
}> {
  const log = cfg.onStatus ?? (() => {});

  // 1. Discovery via Apify (async run, polled, cost-capped).
  log("Starting Instagram discovery run");
  const input = buildInstagramInput(cfg.criteria);
  const { items, run } = await runActorAndGetItems(ACTOR_ID, input, {
    ...cfg.apify,
    onStatus: (s) => log(`Apify run status: ${s}`),
  });
  log(`Scraped ${items.length} profiles`);

  // 2. Normalize to canonical features.
  const features = adaptInstagramProfiles(items);

  // 3. Deterministic scoring (no LLM, no per-lead cost).
  const results = scoreLeads(features, cfg.ruleset);
  const byHandle = new Map(features.map((f) => [f.handle, f]));

  // 4. Template one-liners for everyone (free).
  const enriched: EnrichedLead[] = results.map((result) => {
    const features = byHandle.get(result.handle)!;
    return { features, result, whyRelevant: buildOneLiner(features, result) };
  });

  // 5. Batched LLM one-liners for the top N shortlisted leads (1 call).
  const topN = cfg.oneLinerTopN ?? 50;
  if (topN > 0) {
    const shortlist = enriched
      .filter((e) => e.result.status === "scored" && e.result.tier !== "skip")
      .slice(0, topN);
    if (shortlist.length > 0) {
      log(`Writing sharpened one-liners for top ${shortlist.length}`);
      const lines = await writeOneLiners(
        cfg.company,
        shortlist.map((e) => toOneLinerInput(e.features, e.result)),
        cfg.claude
      );
      for (const e of shortlist) {
        const better = lines[e.features.handle];
        if (better) e.whyRelevant = better;
      }
    }
  }

  return { leads: enriched, scrapedCount: items.length, usageUsd: run.usageTotalUsd };
}

/** Write scored leads to the Airtable "Influencers" table. */
export async function persistLeads(
  airtable: AirtableOptions,
  campaignName: string,
  leads: EnrichedLead[],
  includeDropped = false
): Promise<number> {
  const rows = leads
    .filter((e) => includeDropped || e.result.status === "scored")
    .map((e) => ({
      Handle: e.features.handle,
      Platform: e.features.platform,
      ProfileURL: e.features.profileUrl ?? undefined,
      FullName: e.features.fullName ?? undefined,
      Followers: e.features.followers ?? undefined,
      EngagementPct: e.features.engagementRate === null ? undefined : Number((e.features.engagementRate * 100).toFixed(2)),
      Category: e.features.businessCategory ?? undefined,
      Location: e.features.declaredLocation ?? undefined,
      Email: e.features.email ?? undefined,
      Score: e.result.score,
      Tier: e.result.tier,
      WhyRelevant: e.whyRelevant,
      Campaign: campaignName,
    }));
  await createRecords(airtable, "Influencers", rows);
  return rows.length;
}
