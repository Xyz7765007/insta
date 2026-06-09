# Scout — influencer signal console

Find Instagram influencers by geography, follower range, and engagement, then
rank them by fit to your company with a one-line reason for each. Discovery runs
on Apify, ranking runs on a deterministic scoring engine, and Claude is used
exactly twice per campaign (never once per lead).

## The core idea: compile once, apply many

The expensive, naive version of this product sends every scraped profile to an
LLM to score it. That burns tokens linearly with lead volume and is
non-deterministic. Scout does the opposite:

1. Claude reads your company profile and target criteria and **compiles a JSON
   ruleset once** (weighted dimensions, rules, hard filters, thresholds).
2. A **deterministic engine** applies that ruleset to every lead. Same input,
   same output, zero token cost, fully unit-tested.
3. Claude is called **one more time** to sharpen the one-line reasons for the
   top shortlisted leads, in a single batched request.

Two Claude calls per campaign, no matter whether you scored 50 leads or 2,500.

```
intake -> [Claude: compile ruleset] -> Apify scrape -> adapter -> deterministic score -> template one-liners -> [Claude: batched one-liners for shortlist] -> ranked list
```

## What is actually tested vs built-to-contract

This matters, so it is stated plainly:

- **Scoring engine, adapter, validator, operators** (`lib/scoring/*`): pure
  functions with no I/O. These are covered by a real unit suite (`npm test`,
  25 tests) that runs locally with no API keys and passes. This is the part the
  whole product depends on, so it is the part that is genuinely tested.
- **Apify / Airtable / Claude clients** (`lib/apify.ts`, `lib/airtable.ts`,
  `lib/claude.ts`): built to each provider's documented API contract. They make
  live network calls and therefore require your own keys to exercise. Verify the
  Apify side end-to-end with `npm run inspect:dataset` before a large run.

No fake "all green" is printed for calls that were never made.

## Setup

```bash
npm install
cp .env.example .env.local   # fill in keys
npm run dev                  # http://localhost:3000
```

### Environment variables

| var | required | purpose |
| --- | --- | --- |
| `APIFY_TOKEN` | yes | runs the Instagram scraper |
| `ANTHROPIC_API_KEY` | yes | compiles the ruleset + writes one-liners |
| `AIRTABLE_PAT` | optional | save results (scopes: `data.records:read`, `data.records:write`) |
| `AIRTABLE_BASE_ID` | optional | which base to write to |

To auto-create the Airtable tables, call `ensureTables()` from `lib/airtable.ts`
once; that additionally needs the `schema.bases:write` scope. Otherwise build
the `Companies`, `Campaigns`, `Influencers` tables by hand (shapes are in
`SCHEMA`).

## Cost

The actor `afanasenko/instagram-profile-scraper` charges **$0.01 per analyzed
profile**. Every run is hard-capped at **$25** (`maxTotalChargeUsd`), which is
2,500 profiles. The UI shows the estimated cost live and clamps `maxProfiles` to
that ceiling.

## Discovery is by seed account, not free-text keyword

This actor discovers via Instagram's own "similar accounts" graph. You give it
3 to 5 seed handles that represent your target niche, and it expands outward to
similar profiles, then filters by your follower and engagement criteria. There
is no free-text keyword search on Instagram without logged-in cookies, so seed
accounts are how you steer the niche.

## Model

Ruleset compilation and one-liners use `claude-sonnet-4-6` via the Messages API
(`POST https://api.anthropic.com/v1/messages`). The dateless `-4-6` id is a
fixed snapshot, not an evergreen alias.

## Verify the actor's field names before a big run

```bash
APIFY_TOKEN=... npm run inspect:dataset -- hubspot,gong,apollo.io
```

This runs a 5-profile scrape (~$0.05) and prints the exact output keys plus how
the adapter maps them. The adapter targets the actor's documented field names
("Followers Count", "Median ER" as a "2.45%" string, etc.) and reads through
aliases, but community actors can change their schema, so confirm.

## Vercel timeout note

`/api/discover` runs the scrape synchronously and sets `maxDuration = 300`.
Large scrapes (toward 2,500 profiles) can take longer than a serverless request
is allowed to run. For the synchronous path, keep `maxProfiles` modest (the UI
warns above ~400). To scale past that, move discovery to a queued pattern: start
the Apify run, register an Apify webhook that fires on run completion, and have
the webhook handler fetch the dataset, score, and persist. The scoring code is
already side-effect free, so only the orchestration in `lib/pipeline.ts` needs
to be split into start + finish halves.

## Run the tests

```bash
npm test        # 25 scoring-engine tests, no keys needed
npm run typecheck
```

## Layout

```
lib/scoring/    tested core: types, normalize, operators, validate, engine, adapter, oneliner
lib/apify.ts    actor run (async) + poll + dataset fetch, cost-capped
lib/airtable.ts records CRUD (chunked) + optional meta-API table setup
lib/claude.ts   ruleset compile (with one self-repair pass) + batched one-liners
lib/pipeline.ts orchestrates discovery -> score -> one-liners -> persist
app/            Next.js UI + /api/campaigns + /api/discover
scripts/        inspect-dataset.ts
tests/          unit suite for the scoring core
```
