import { num, type StructuredFacts } from "./page";
import type { OfferStatus, Rule, RuleResult, VerdictValue } from "./types";

// The model proposes a verdict per rule with a quote from the page. This file
// decides what counts: structured data wins for numeric rules, and a quote that
// is not on the page is thrown out. A match needs every rule proven.

export type ModelClaim = {
  ruleId: string;
  verdict: VerdictValue;
  quote?: string | null;
};

export type OfferNumbers = {
  price: number | null;
  shipping: number | null;
  currency: string | null;
  rating: number | null;
  availability: StructuredFacts["availability"];
  condition: string | null;
};

export type ClaimedNumbers = {
  price?: { value: number; quote: string } | null;
  shipping?: { value: number; quote: string } | null;
  rating?: { value: number; quote: string } | null;
};

export type Judgement = {
  numbers: OfferNumbers & { total: number | null };
  /** Page quotes that numbers came from, kept so re-checks can verify them again. */
  quotes: { price?: string; shipping?: string; rating?: string };
  results: RuleResult[];
  status: OfferStatus;
};

export function normalize(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[\s ]+/g, " ")
    .trim();
}

/** True when the quote appears on the page, ignoring case, accents and spacing. */
export function quoteOnPage(quote: string | null | undefined, pageText: string): boolean {
  if (!quote) return false;
  const q = normalize(quote);
  if (q.length < 4) return false;
  return normalize(pageText).includes(q);
}

/** A claimed number only counts when the quote states that exact number. */
export function numberInQuote(value: number, quote: string): boolean {
  if (value === 0 && /\b(free|complimentary|gratis|sin cargo)\b/i.test(quote)) return true;
  const tokens = quote.match(/\d[\d.,]*/g) ?? [];
  return tokens.some((token) => {
    const n = num(token.replace(/[.,]$/, ""));
    return n !== null && Math.abs(n - value) < 0.01;
  });
}

export function resolveNumbers(
  facts: StructuredFacts,
  claimed: ClaimedNumbers,
  pageText: string,
): { numbers: OfferNumbers; notes: Record<string, string>; quotes: Judgement["quotes"] } {
  const notes: Record<string, string> = {};
  const quotes: Judgement["quotes"] = {};
  const pick = (
    key: "price" | "shipping" | "rating",
    structured: number | null,
  ): number | null => {
    if (structured !== null) {
      notes[key] = `structured data (schema.org): ${structured}`;
      return structured;
    }
    const claim = claimed[key];
    if (!claim) return null;
    if (quoteOnPage(claim.quote, pageText) && numberInQuote(claim.value, claim.quote)) {
      notes[key] = `page quote: "${claim.quote}"`;
      quotes[key] = claim.quote;
      return claim.value;
    }
    notes[key] = `rejected claim ${claim.value}: quote not found on page`;
    return null;
  };
  return {
    numbers: {
      price: pick("price", facts.price),
      shipping: pick("shipping", facts.shipping),
      rating: pick("rating", facts.rating),
      currency: facts.currency,
      availability: facts.availability,
      condition: facts.condition,
    },
    notes,
    quotes,
  };
}

export function judge(
  rules: Rule[],
  huntCurrency: string,
  facts: StructuredFacts,
  claims: ModelClaim[],
  claimed: ClaimedNumbers,
  pageText: string,
): Judgement {
  const { numbers, notes, quotes } = resolveNumbers(facts, claimed, pageText);
  const total =
    numbers.price === null ? null : round2(numbers.price + (numbers.shipping ?? 0));
  const byRule = new Map(claims.map((c) => [c.ruleId, c]));

  const results = rules.map((rule): RuleResult => {
    const claim = byRule.get(rule.id);
    const base = { ruleId: rule.id, rule: rule.text };

    if (rule.kind === "max_total_price") {
      if (rule.value === undefined) return { ...base, verdict: "unknown", evidence: null, source: "none", note: "rule has no price limit" };
      if (total === null) return { ...base, verdict: "unknown", evidence: null, source: "none", note: notes.price ?? "no price found" };
      if (numbers.currency && !sameCurrency(numbers.currency, huntCurrency)) {
        return { ...base, verdict: "unknown", evidence: `${total} ${numbers.currency}`, source: "structured-data", note: `price is in ${numbers.currency}, hunt budget is in ${huntCurrency}` };
      }
      const shippingNote = numbers.shipping === null ? " (shipping not shown; price only)" : ` (incl. ${numbers.shipping} shipping)`;
      return {
        ...base,
        verdict: total <= rule.value ? "pass" : "fail",
        evidence: `total ${total} ${numbers.currency ?? huntCurrency}${shippingNote}`,
        source: notes.price?.startsWith("structured") ? "structured-data" : "page-quote",
        note: notes.price,
      };
    }

    if (rule.kind === "min_rating") {
      if (rule.value === undefined) return { ...base, verdict: "unknown", evidence: null, source: "none", note: "rule has no rating threshold" };
      if (numbers.rating === null) return { ...base, verdict: "unknown", evidence: null, source: "none", note: notes.rating ?? "no rating found" };
      return {
        ...base,
        verdict: numbers.rating >= rule.value ? "pass" : "fail",
        evidence: `rating ${numbers.rating}/5`,
        source: notes.rating?.startsWith("structured") ? "structured-data" : "page-quote",
        note: notes.rating,
      };
    }

    if (rule.kind === "in_stock" && numbers.availability !== null) {
      return {
        ...base,
        verdict: numbers.availability === "in_stock" ? "pass" : "fail",
        evidence: `availability: ${numbers.availability}`,
        source: "structured-data",
      };
    }

    if (rule.kind === "new_only" && numbers.condition !== null) {
      return {
        ...base,
        verdict: numbers.condition === "new" ? "pass" : "fail",
        evidence: `condition: ${numbers.condition}`,
        source: "structured-data",
      };
    }

    // Free-text rules (and stock or condition without structured data) need a quote.
    if (!claim || claim.verdict === "unknown") {
      return { ...base, verdict: "unknown", evidence: null, source: "none", note: "no evidence on the page" };
    }
    if (!quoteOnPage(claim.quote, pageText)) {
      return {
        ...base,
        verdict: "unknown",
        evidence: claim.quote ?? null,
        source: "none",
        note: "the quoted evidence is not on the page, so the claim was discarded",
      };
    }
    return { ...base, verdict: claim.verdict, evidence: claim.quote ?? null, source: "page-quote" };
  });

  return { numbers: { ...numbers, total }, quotes, results, status: statusOf(results) };
}

export function statusOf(results: RuleResult[]): OfferStatus {
  if (results.some((r) => r.verdict === "fail")) return "reject";
  if (results.every((r) => r.verdict === "pass")) return "match";
  return "maybe";
}

// "$" alone is ambiguous (USD, ARS, MXN...), so it is not aliased.
const CURRENCY_ALIASES: Record<string, string> = { "US$": "USD", "€": "EUR", "£": "GBP", "R$": "BRL" };

function sameCurrency(a: string, b: string): boolean {
  const norm = (c: string) => (CURRENCY_ALIASES[c.trim()] ?? c.trim()).toUpperCase();
  return norm(a) === norm(b);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
