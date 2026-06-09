// Apify client. Built to the documented v2 API contract:
//   - Start run:    POST https://api.apify.com/v2/acts/{actorId}/runs
//   - Poll run:     GET  https://api.apify.com/v2/actor-runs/{runId}?waitForFinish=60
//   - Fetch items:  GET  https://api.apify.com/v2/datasets/{datasetId}/items
//
// Long scrapes exceed the 300s synchronous limit, so this always runs async and
// polls. Cost is hard-capped per run via the maxTotalChargeUsd and maxItems
// query params (ACTOR_MAX_TOTAL_CHARGE_USD / ACTOR_MAX_PAID_DATASET_ITEMS).
//
// Note: this module performs live network I/O to api.apify.com. It is built to
// the contract above and is exercised by scripts/inspect-dataset.ts and the
// integration smoke test, both of which require a real APIFY_TOKEN.

const APIFY_BASE = "https://api.apify.com/v2";

export interface ApifyRunOptions {
  token: string;
  maxTotalChargeUsd?: number; // hard cost cap, default 25
  maxItems?: number;          // pay-per-result cap
  memoryMbytes?: number;
  buildTag?: string;
  pollIntervalMs?: number;    // default 5000
  maxWaitMs?: number;         // default 15 min
  onStatus?: (status: string, info?: unknown) => void;
}

interface RunInfo {
  id: string;
  status: string; // READY | RUNNING | SUCCEEDED | FAILED | ABORTED | TIMED-OUT
  defaultDatasetId?: string;
  usageTotalUsd?: number;
}

function authQuery(token: string, extra: Record<string, string | number | undefined> = {}): string {
  const params = new URLSearchParams({ token });
  for (const [k, v] of Object.entries(extra)) {
    if (v !== undefined) params.set(k, String(v));
  }
  return params.toString();
}

async function apifyFetch(url: string, init?: RequestInit): Promise<unknown> {
  const res = await fetch(url, init);
  const text = await res.text();
  let body: unknown = undefined;
  try { body = text ? JSON.parse(text) : undefined; } catch { body = text; }
  if (!res.ok) {
    const errType = (body as { error?: { type?: string; message?: string } })?.error;
    throw new Error(
      `Apify ${res.status}: ${errType?.type ?? ""} ${errType?.message ?? text.slice(0, 300)}`.trim()
    );
  }
  return body;
}

/** Start an actor run (async). Returns the run id and default dataset id. */
export async function startRun(
  actorId: string,
  input: unknown,
  opts: ApifyRunOptions
): Promise<RunInfo> {
  const actorPath = actorId.replace("/", "~"); // owner/name -> owner~name
  const query = authQuery(opts.token, {
    maxTotalChargeUsd: opts.maxTotalChargeUsd ?? 25,
    maxItems: opts.maxItems,
    memory: opts.memoryMbytes,
    build: opts.buildTag,
  });
  const url = `${APIFY_BASE}/acts/${actorPath}/runs?${query}`;
  const body = (await apifyFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  })) as { data: RunInfo };
  return body.data;
}

/** Poll a run until it reaches a terminal status or the wait budget runs out. */
export async function waitForRun(runId: string, opts: ApifyRunOptions): Promise<RunInfo> {
  const pollInterval = opts.pollIntervalMs ?? 5000;
  const maxWait = opts.maxWaitMs ?? 15 * 60 * 1000;
  const deadline = Date.now() + maxWait;
  const terminal = new Set(["SUCCEEDED", "FAILED", "ABORTED", "TIMED-OUT"]);

  // waitForFinish blocks server-side up to 60s per call, so we are not hammering.
  while (true) {
    const url = `${APIFY_BASE}/actor-runs/${runId}?${authQuery(opts.token, { waitForFinish: 60 })}`;
    const body = (await apifyFetch(url)) as { data: RunInfo };
    const run = body.data;
    opts.onStatus?.(run.status, run);
    if (terminal.has(run.status)) return run;
    if (Date.now() > deadline) {
      throw new Error(`Apify run ${runId} did not finish within the wait budget (last status ${run.status})`);
    }
    await new Promise((r) => setTimeout(r, pollInterval));
  }
}

/** Fetch all items from a dataset, paginating in pages of `pageSize`. */
export async function fetchDatasetItems(
  datasetId: string,
  opts: ApifyRunOptions,
  pageSize = 1000
): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  let offset = 0;
  while (true) {
    const url = `${APIFY_BASE}/datasets/${datasetId}/items?${authQuery(opts.token, {
      format: "json",
      clean: "true",
      limit: pageSize,
      offset,
    })}`;
    const page = (await apifyFetch(url)) as Record<string, unknown>[];
    if (!Array.isArray(page) || page.length === 0) break;
    out.push(...page);
    if (page.length < pageSize) break;
    offset += page.length;
  }
  return out;
}

/** Convenience: start, wait, and return dataset items. Throws on non-success. */
export async function runActorAndGetItems(
  actorId: string,
  input: unknown,
  opts: ApifyRunOptions
): Promise<{ items: Record<string, unknown>[]; run: RunInfo }> {
  const started = await startRun(actorId, input, opts);
  const run = await waitForRun(started.id, opts);
  if (run.status !== "SUCCEEDED") {
    throw new Error(`Apify run ended with status ${run.status}`);
  }
  if (!run.defaultDatasetId) {
    throw new Error("Apify run succeeded but returned no defaultDatasetId");
  }
  const items = await fetchDatasetItems(run.defaultDatasetId, opts);
  return { items, run };
}
