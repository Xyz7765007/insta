import { NextRequest, NextResponse } from "next/server";
import { runDiscovery, persistLeads } from "@/lib/pipeline";
import { CompanyProfile, CampaignCriteria, RUN_BUDGET_USD } from "@/lib/types";
import { ScoringRuleset } from "@/lib/scoring/types";

// Discovery can take several minutes for large scrapes. maxDuration raises the
// Vercel function ceiling, but note: very large runs (toward 2,500 profiles)
// can still exceed serverless limits synchronously. Keep maxProfiles modest for
// the synchronous path; see the README for the queued/webhook pattern.
export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(req: NextRequest) {
  try {
    const apifyToken = process.env.APIFY_TOKEN;
    const anthropicKey = process.env.ANTHROPIC_API_KEY;
    if (!apifyToken) return NextResponse.json({ error: "APIFY_TOKEN is not set" }, { status: 500 });
    if (!anthropicKey) return NextResponse.json({ error: "ANTHROPIC_API_KEY is not set" }, { status: 500 });

    const body = (await req.json()) as {
      company: CompanyProfile;
      criteria: CampaignCriteria;
      ruleset: ScoringRuleset;
      persist?: boolean;
      oneLinerTopN?: number;
    };
    if (!body?.ruleset || !body?.criteria || !body?.company) {
      return NextResponse.json({ error: "company, criteria, and ruleset are required" }, { status: 400 });
    }

    const { leads, scrapedCount, usageUsd } = await runDiscovery({
      company: body.company,
      criteria: body.criteria,
      ruleset: body.ruleset,
      apify: { token: apifyToken, maxTotalChargeUsd: RUN_BUDGET_USD },
      claude: { apiKey: anthropicKey },
      oneLinerTopN: body.oneLinerTopN ?? 50,
    });

    let persisted = 0;
    const airtablePat = process.env.AIRTABLE_PAT;
    const airtableBaseId = process.env.AIRTABLE_BASE_ID;
    if (body.persist && airtablePat && airtableBaseId) {
      persisted = await persistLeads(
        { pat: airtablePat, baseId: airtableBaseId },
        body.company.name,
        leads
      );
    }

    // Trim the raw payload out of the response to keep it light.
    const slim = leads.map((e) => ({
      handle: e.features.handle,
      profileUrl: e.features.profileUrl,
      fullName: e.features.fullName,
      followers: e.features.followers,
      engagementPct: e.features.engagementRate === null ? null : Number((e.features.engagementRate * 100).toFixed(2)),
      category: e.features.businessCategory,
      location: e.features.declaredLocation,
      email: e.features.email,
      score: e.result.score,
      tier: e.result.tier,
      status: e.result.status,
      whyRelevant: e.whyRelevant,
      topReasons: e.result.topReasons,
    }));

    return NextResponse.json({ leads: slim, scrapedCount, usageUsd, persisted });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
