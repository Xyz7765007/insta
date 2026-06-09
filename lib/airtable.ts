// Airtable client. Verified contract:
//   Records:  https://api.airtable.com/v0/{baseId}/{tableNameOrId}
//   Meta:     https://api.airtable.com/v0/meta/bases/{baseId}/tables
//   Auth:     Authorization: Bearer <PAT>
//   Limits:   <=10 records per create/update; reads paginate 100 at a time.
//   PAT scopes needed: data.records:read, data.records:write,
//                      and schema.bases:write only if you use ensureTables().
//
// Records returned by Airtable OMIT empty fields, which is why the scoring
// engine is null-safe.

const AIRTABLE_BASE = "https://api.airtable.com/v0";

export interface AirtableOptions {
  pat: string;
  baseId: string;
}

interface AirtableRecord {
  id?: string;
  fields: Record<string, unknown>;
}

async function airtableFetch(url: string, pat: string, init?: RequestInit): Promise<unknown> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${pat}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  let body: unknown;
  try { body = text ? JSON.parse(text) : undefined; } catch { body = text; }
  if (!res.ok) {
    const msg = (body as { error?: { type?: string; message?: string } | string })?.error;
    const detail = typeof msg === "string" ? msg : `${msg?.type ?? ""} ${msg?.message ?? ""}`;
    throw new Error(`Airtable ${res.status}: ${detail || text.slice(0, 300)}`.trim());
  }
  return body;
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/** Create records in batches of 10. typecast lets Airtable coerce strings. */
export async function createRecords(
  opts: AirtableOptions,
  table: string,
  records: Record<string, unknown>[],
  typecast = true
): Promise<string[]> {
  const ids: string[] = [];
  for (const batch of chunk(records, 10)) {
    const url = `${AIRTABLE_BASE}/${opts.baseId}/${encodeURIComponent(table)}`;
    const body = (await airtableFetch(url, opts.pat, {
      method: "POST",
      body: JSON.stringify({ records: batch.map((fields) => ({ fields })), typecast }),
    })) as { records: { id: string }[] };
    ids.push(...body.records.map((r) => r.id));
  }
  return ids;
}

/** List all records from a table, following pagination offsets. */
export async function listRecords(
  opts: AirtableOptions,
  table: string,
  params: Record<string, string> = {}
): Promise<AirtableRecord[]> {
  const out: AirtableRecord[] = [];
  let offset: string | undefined;
  do {
    const qs = new URLSearchParams({ pageSize: "100", ...params });
    if (offset) qs.set("offset", offset);
    const url = `${AIRTABLE_BASE}/${opts.baseId}/${encodeURIComponent(table)}?${qs.toString()}`;
    const body = (await airtableFetch(url, opts.pat)) as { records: AirtableRecord[]; offset?: string };
    out.push(...body.records);
    offset = body.offset;
  } while (offset);
  return out;
}

// --- Optional one-time schema setup via the Meta API ------------------------

interface FieldDef { name: string; type: string; options?: Record<string, unknown> }
interface TableDef { name: string; fields: FieldDef[] }

const SINGLE_SELECT = (name: string, choices: string[]): FieldDef => ({
  name,
  type: "singleSelect",
  options: { choices: choices.map((c) => ({ name: c })) },
});

// Schema the app expects. Run ensureTables() once, or build it in the UI.
export const SCHEMA: TableDef[] = [
  {
    name: "Companies",
    fields: [
      { name: "Name", type: "singleLineText" },
      { name: "Description", type: "multilineText" },
      { name: "ICP", type: "multilineText" },
      { name: "Positioning", type: "multilineText" },
    ],
  },
  {
    name: "Campaigns",
    fields: [
      { name: "Name", type: "singleLineText" },
      { name: "Industry", type: "singleLineText" },
      { name: "Geographies", type: "multilineText" },
      { name: "FollowerMin", type: "number", options: { precision: 0 } },
      { name: "FollowerMax", type: "number", options: { precision: 0 } },
      { name: "SeedAccounts", type: "multilineText" },
      { name: "RulesetJSON", type: "multilineText" },
      { name: "Status", type: "singleLineText" },
    ],
  },
  {
    name: "Influencers",
    fields: [
      { name: "Handle", type: "singleLineText" },
      SINGLE_SELECT("Platform", ["instagram", "twitter"]),
      { name: "ProfileURL", type: "url" },
      { name: "FullName", type: "singleLineText" },
      { name: "Followers", type: "number", options: { precision: 0 } },
      { name: "EngagementPct", type: "number", options: { precision: 2 } },
      { name: "Category", type: "singleLineText" },
      { name: "Location", type: "singleLineText" },
      { name: "Email", type: "email" },
      { name: "Score", type: "number", options: { precision: 0 } },
      SINGLE_SELECT("Tier", ["shortlist", "review", "skip"]),
      { name: "WhyRelevant", type: "multilineText" },
      { name: "Campaign", type: "singleLineText" },
    ],
  },
];

/** Create any missing tables in the base. Requires schema.bases:write scope. */
export async function ensureTables(opts: AirtableOptions): Promise<string[]> {
  const metaUrl = `${AIRTABLE_BASE}/meta/bases/${opts.baseId}/tables`;
  const existing = (await airtableFetch(metaUrl, opts.pat)) as { tables: { name: string }[] };
  const have = new Set(existing.tables.map((t) => t.name));
  const created: string[] = [];
  for (const table of SCHEMA) {
    if (have.has(table.name)) continue;
    await airtableFetch(metaUrl, opts.pat, { method: "POST", body: JSON.stringify(table) });
    created.push(table.name);
  }
  return created;
}
