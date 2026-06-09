// Normalization helpers. Centralized so the adapter and the operators agree on
// exactly how text is compared. If matching ever feels off, this is the one
// place to tune it.

/**
 * Lowercase, strip diacritics, collapse whitespace, trim. Returns "" for
 * null/undefined so downstream text ops never see null.
 */
export function normText(input: unknown): string {
  if (input === null || input === undefined) return "";
  const s = String(input);
  return s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "") // strip combining diacritics
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Coerce a value to a finite number or null. Handles strings with commas,
 * percent signs, and "N/A". Examples: "12,500" -> 12500, "2.45%" -> 2.45,
 * "N/A" -> null.
 */
export function toNumber(input: unknown): number | null {
  if (input === null || input === undefined) return null;
  if (typeof input === "number") return Number.isFinite(input) ? input : null;
  const cleaned = String(input).replace(/[, %]/g, "").trim();
  if (cleaned === "" || /^n\/?a$/i.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/**
 * Parse a percentage value into a 0..1 fraction. "2.45%" -> 0.0245,
 * 2.45 (number) -> 0.0245. Returns null when unparseable.
 */
export function percentToFraction(input: unknown): number | null {
  const n = toNumber(input);
  if (n === null) return null;
  return n / 100;
}

export function toBool(input: unknown): boolean | null {
  if (input === null || input === undefined) return null;
  if (typeof input === "boolean") return input;
  const s = String(input).trim().toLowerCase();
  if (["yes", "true", "1"].includes(s)) return true;
  if (["no", "false", "0"].includes(s)) return false;
  return null;
}

/** Extract hashtags from arbitrary text, normalized and de-duplicated. */
export function extractHashtags(text: string): string[] {
  const matches = text.match(/#[\p{L}\p{N}_]+/gu) ?? [];
  const out = new Set<string>();
  for (const m of matches) out.add(normText(m.slice(1)));
  return [...out];
}

/** Pull a handle out of an Instagram profile URL. */
export function handleFromInstagramUrl(url: unknown): string | null {
  if (!url) return null;
  const m = String(url).match(/instagram\.com\/([^/?#]+)/i);
  if (!m) return null;
  const h = m[1].trim().replace(/^@/, "");
  return h.length ? h.toLowerCase() : null;
}
