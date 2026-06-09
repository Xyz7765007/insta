import { NextRequest, NextResponse } from "next/server";
import { compileCampaignRuleset } from "@/lib/pipeline";
import { CompanyProfile, CampaignCriteria } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) return NextResponse.json({ error: "ANTHROPIC_API_KEY is not set" }, { status: 500 });

    const { company, criteria } = (await req.json()) as {
      company: CompanyProfile;
      criteria: CampaignCriteria;
    };
    if (!company?.name || !criteria?.seedAccounts?.length) {
      return NextResponse.json({ error: "company.name and criteria.seedAccounts are required" }, { status: 400 });
    }

    const { ruleset, warnings, repaired } = await compileCampaignRuleset(company, criteria, { apiKey });
    return NextResponse.json({ ruleset, warnings, repaired });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
