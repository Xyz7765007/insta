"use client";

import { useMemo, useState } from "react";
import type { ScoringRuleset, Condition, LeafCondition } from "@/lib/scoring/types";
import { COST_PER_PROFILE_USD, RUN_BUDGET_USD, MAX_PROFILES_PER_RUN } from "@/lib/types";

// ---- types for API payloads ------------------------------------------------
interface Lead {
  handle: string;
  profileUrl: string | null;
  fullName: string | null;
  followers: number | null;
  engagementPct: number | null;
  category: string | null;
  location: string | null;
  email: string | null;
  score: number;
  tier: "shortlist" | "review" | "skip";
  status: "scored" | "dropped";
  whyRelevant: string;
  topReasons: string[];
}

const SYNC_SAFE_PROFILES = 400; // above this, warn about serverless timeouts

// ---- helpers ---------------------------------------------------------------
function compact(n: number | null): string {
  if (n === null) return "—";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
  return String(n);
}

function leafText(c: LeafCondition): string {
  const v = Array.isArray(c.value) ? c.value.join(", ") : c.value;
  const opMap: Record<string, string> = {
    gte: "≥", gt: ">", lte: "≤", lt: "<", eq: "=", neq: "≠",
    between: "in", in: "in", not_in: "not in",
    contains_any: "mentions any", contains_all: "mentions all",
    regex: "matches", exists: "is present", missing: "is absent",
  };
  const op = opMap[c.op] ?? c.op;
  if (c.op === "exists" || c.op === "missing") {
    return `${c.field} ${op}`;
  }
  return `${c.field} ${op} ${v ?? ""}`.trim();
}

function condText(c: Condition): string {
  if ("all" in c) return c.all.map(leafText).join("  AND  ");
  if ("any" in c) return c.any.map(leafText).join("  OR  ");
  return leafText(c);
}

// ---- component -------------------------------------------------------------
export default function Page() {
  const [company, setCompany] = useState({ name: "", description: "", icp: "", positioning: "" });
  const [criteria, setCriteria] = useState({
    seedAccounts: "",
    industry: "",
    geographies: "",
    followerMin: 5000,
    followerMax: 200000,
    minEngagementPct: 1.5,
    maxProfiles: 300,
  });

  const [ruleset, setRuleset] = useState<ScoringRuleset | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [scrapedCount, setScrapedCount] = useState<number | null>(null);
  const [compiling, setCompiling] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const estCost = Math.min(criteria.maxProfiles * COST_PER_PROFILE_USD, RUN_BUDGET_USD);
  const budgetPct = Math.min(100, (estCost / RUN_BUDGET_USD) * 100);
  const overSync = criteria.maxProfiles > SYNC_SAFE_PROFILES;

  const criteriaPayload = useMemo(
    () => ({
      platform: "instagram" as const,
      seedAccounts: criteria.seedAccounts.split(",").map((s) => s.trim()).filter(Boolean),
      industry: criteria.industry,
      geographies: criteria.geographies.split(",").map((s) => s.trim()).filter(Boolean),
      followerMin: Number(criteria.followerMin),
      followerMax: Number(criteria.followerMax),
      minEngagementPct: Number(criteria.minEngagementPct),
      maxProfiles: Number(criteria.maxProfiles),
    }),
    [criteria]
  );

  async function compile() {
    setError(null);
    setCompiling(true);
    setRuleset(null);
    setLeads(null);
    try {
      const res = await fetch("/api/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ company, criteria: criteriaPayload }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to compile ruleset");
      setRuleset(data.ruleset);
      setWarnings(data.warnings || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setCompiling(false);
    }
  }

  async function run() {
    if (!ruleset) return;
    setError(null);
    setRunning(true);
    setLeads(null);
    try {
      const res = await fetch("/api/discover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ company, criteria: criteriaPayload, ruleset, persist: false }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Discovery failed");
      setLeads(data.leads);
      setScrapedCount(data.scrapedCount);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  }

  const canCompile = company.name.trim() && criteriaPayload.seedAccounts.length > 0 && !compiling;

  return (
    <div className="wrap">
      <header className="masthead">
        <span className="brand">scout<span className="dot"> // </span>signal console</span>
        <span className="tagline">discover · score · rank — deterministically</span>
      </header>

      <div className="grid">
        {/* ---- intake ---- */}
        <div>
          <div className="panel">
            <p className="section-label"><span className="idx">01</span> your company</p>
            <div className="field">
              <label>company name</label>
              <input value={company.name} onChange={(e) => setCompany({ ...company, name: e.target.value })} placeholder="Acme RevOps" />
            </div>
            <div className="field">
              <label>what you sell</label>
              <textarea value={company.description} onChange={(e) => setCompany({ ...company, description: e.target.value })} placeholder="Outbound automation for B2B SaaS sales teams" />
            </div>
            <div className="field">
              <label>who you sell to (ICP)</label>
              <textarea value={company.icp} onChange={(e) => setCompany({ ...company, icp: e.target.value })} placeholder="RevOps leaders and founders at 50-150 person SaaS companies" />
            </div>
            <div className="field">
              <label>positioning <span className="hint">optional</span></label>
              <input value={company.positioning} onChange={(e) => setCompany({ ...company, positioning: e.target.value })} placeholder="build-free pilots, pay on results" />
            </div>
          </div>

          <div className="panel">
            <p className="section-label"><span className="idx">02</span> who to find</p>
            <div className="field">
              <label>seed accounts <span className="hint">3-5 handles in the niche, comma-separated</span></label>
              <input value={criteria.seedAccounts} onChange={(e) => setCriteria({ ...criteria, seedAccounts: e.target.value })} placeholder="hubspot, gong, apollo.io" />
              <p className="hint">discovery expands from these via Instagram&apos;s similar-accounts graph.</p>
            </div>
            <div className="field">
              <label>industry / topic</label>
              <input value={criteria.industry} onChange={(e) => setCriteria({ ...criteria, industry: e.target.value })} placeholder="B2B SaaS, sales, RevOps" />
            </div>
            <div className="field">
              <label>geographies <span className="hint">comma-separated</span></label>
              <input value={criteria.geographies} onChange={(e) => setCriteria({ ...criteria, geographies: e.target.value })} placeholder="India, United States" />
            </div>
            <div className="row2">
              <div className="field">
                <label>followers min</label>
                <input type="number" value={criteria.followerMin} onChange={(e) => setCriteria({ ...criteria, followerMin: Number(e.target.value) })} />
              </div>
              <div className="field">
                <label>followers max</label>
                <input type="number" value={criteria.followerMax} onChange={(e) => setCriteria({ ...criteria, followerMax: Number(e.target.value) })} />
              </div>
            </div>
            <div className="row2">
              <div className="field">
                <label>min engagement %</label>
                <input type="number" step="0.1" value={criteria.minEngagementPct} onChange={(e) => setCriteria({ ...criteria, minEngagementPct: Number(e.target.value) })} />
              </div>
              <div className="field">
                <label>max profiles</label>
                <input type="number" value={criteria.maxProfiles} max={MAX_PROFILES_PER_RUN} onChange={(e) => setCriteria({ ...criteria, maxProfiles: Number(e.target.value) })} />
              </div>
            </div>

            <div className={`budget ${estCost >= RUN_BUDGET_USD ? "over" : ""}`}>
              <div className="meta">
                <span>est. cost ${estCost.toFixed(2)}</span>
                <span>cap ${RUN_BUDGET_USD}</span>
              </div>
              <div className="bar"><span style={{ width: `${budgetPct}%` }} /></div>
            </div>
            {overSync && (
              <p className="note"><b>heads up:</b> runs over ~{SYNC_SAFE_PROFILES} profiles can exceed a serverless request window. start smaller, or use the queued pattern in the README.</p>
            )}

            <div style={{ marginTop: 16 }}>
              <button className="btn" disabled={!canCompile} onClick={compile}>
                {compiling ? <><span className="spinner" />compiling ruleset…</> : "Compile ruleset"}
              </button>
            </div>
          </div>
        </div>

        {/* ---- output ---- */}
        <div>
          {error && <div className="panel error-box" style={{ marginBottom: 20 }}><strong>Error.</strong> {error}</div>}

          {!ruleset && !compiling && (
            <div className="empty">
              <h3>No ruleset yet</h3>
              <p>Describe your company and target, then compile. Claude writes the scoring rules once; the engine applies them to every lead at zero token cost.</p>
            </div>
          )}

          {compiling && (
            <div className="status-box"><span className="spinner" />Compiling your judgment into a deterministic ruleset…</div>
          )}

          {ruleset && (
            <>
              <div className="panel">
                <div className="ledger-head">
                  <h2>Compiled ruleset</h2>
                  <span className="ver">v{ruleset.version} · {Object.keys(ruleset.dimensions).length} dimensions</span>
                </div>

                {Object.entries(ruleset.weights).map(([name, weight]) => {
                  const dim = ruleset.dimensions[name];
                  if (!dim) return null;
                  return (
                    <div className="dim" key={name}>
                      <div className="dim-row">
                        <span className="dim-name">{name}</span>
                        <span className="dim-weight-track"><span className="dim-weight-fill" style={{ width: `${Math.round(weight * 100)}%` }} /></span>
                        <span className="dim-weight-num">{Math.round(weight * 100)}%</span>
                      </div>
                      {dim.rules.map((r) => (
                        <div className="rule" key={r.id}>
                          <span className="score-pill">+{r.score.toFixed(2)}</span>
                          <span className="rule-body">
                            {r.reason}
                            <span className="cond"><span className="op">if</span> {condText(r.when)}</span>
                          </span>
                        </div>
                      ))}
                      <div className="dim-agg" style={{ marginTop: 6, marginLeft: 16 }}>aggregate: {dim.aggregation}</div>
                    </div>
                  );
                })}

                {ruleset.hardFilters?.length > 0 && (
                  <div className="hardfilters">
                    <p className="section-label">hard filters</p>
                    {ruleset.hardFilters.map((f) => (
                      <span className={`chip ${f.action === "drop" ? "drop" : ""}`} key={f.id} title={condText(f.when)}>
                        {f.action === "drop" ? "drop" : "flag"}: {f.reason}
                      </span>
                    ))}
                  </div>
                )}

                {warnings.length > 0 && (
                  <p className="note">{warnings.map((w, i) => <span key={i}>{w}<br /></span>)}</p>
                )}

                <div style={{ marginTop: 18 }}>
                  <button className="btn" disabled={running} onClick={run}>
                    {running ? <><span className="spinner" />running discovery…</> : `Run discovery ($${estCost.toFixed(2)})`}
                  </button>
                </div>
              </div>
            </>
          )}

          {running && (
            <div className="status-box" style={{ marginTop: 20 }}>
              <span className="spinner" />Scraping and scoring. Large runs take a few minutes — keep this tab open.
            </div>
          )}

          {leads && (
            <div style={{ marginTop: 20 }}>
              <div className="results-head">
                <h2>Ranked leads</h2>
                <span className="results-stats">
                  {leads.filter((l) => l.tier === "shortlist").length} shortlist ·{" "}
                  {leads.filter((l) => l.tier === "review").length} review ·{" "}
                  {scrapedCount} scraped
                </span>
              </div>
              {leads.filter((l) => l.status === "scored").length === 0 && (
                <div className="empty" style={{ marginTop: 12 }}><h3>No leads passed the filters</h3><p>Loosen the follower range or engagement floor, or widen your seed accounts.</p></div>
              )}
              {leads.filter((l) => l.status === "scored").map((l) => (
                <div className={`lead ${l.tier}`} key={l.handle}>
                  <div className="score">{l.score}<small>/ 100</small></div>
                  <div>
                    <div className="handle">
                      {l.profileUrl ? <a href={l.profileUrl} target="_blank" rel="noreferrer">@{l.handle}</a> : `@${l.handle}`}
                      {l.fullName ? <span style={{ color: "var(--faint)", fontWeight: 400 }}> · {l.fullName}</span> : null}
                    </div>
                    <p className="why">{l.whyRelevant}</p>
                    <div className="metrics">
                      <span><b>followers</b> {compact(l.followers)}</span>
                      <span><b>engagement</b> {l.engagementPct === null ? "—" : `${l.engagementPct}%`}</span>
                      {l.location && <span><b>geo</b> {l.location}</span>}
                      {l.category && <span><b>category</b> {l.category}</span>}
                      {l.email && <span><b>email</b> {l.email}</span>}
                    </div>
                  </div>
                  <span className={`tier-badge ${l.tier}`}>{l.tier}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
