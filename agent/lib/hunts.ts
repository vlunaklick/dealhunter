import type { Judgement } from "./judge";
import type { Alert, Hunt, Offer } from "./types";

export function offerKey(url: string): string {
  try {
    const u = new URL(url);
    u.hash = "";
    for (const p of [...u.searchParams.keys()]) {
      if (/^(utm_|ref|gclid|fbclid|tracking|srsltid)/i.test(p)) u.searchParams.delete(p);
    }
    return u.toString();
  } catch {
    return url;
  }
}

/** Records a judged offer on the hunt and returns the alerts it raised. */
export function recordOffer(
  hunt: Hunt,
  input: { url: string; store: string; title: string | null; judgement: Judgement },
  now = new Date().toISOString(),
): { offer: Offer; alerts: Alert[] } {
  const key = offerKey(input.url);
  const prev = hunt.offers[key];
  const { numbers, results, status } = input.judgement;

  const offer: Offer = {
    url: key,
    store: input.store,
    title: input.title ?? prev?.title ?? null,
    currency: numbers.currency,
    price: numbers.price,
    shipping: numbers.shipping,
    total: numbers.total,
    rating: numbers.rating,
    quotes: input.judgement.quotes,
    status,
    results,
    firstSeen: prev?.firstSeen ?? now,
    lastChecked: now,
    priceHistory: [...(prev?.priceHistory ?? [])],
  };
  const last = offer.priceHistory.at(-1);
  if (!last || last.total !== numbers.total) offer.priceHistory.push({ at: now, total: numbers.total });
  offer.priceHistory = offer.priceHistory.slice(-50);

  const alerts: Alert[] = [];
  const label = offer.title ?? offer.store;
  if (status === "match" && prev?.status !== "match") {
    alerts.push({ at: now, kind: "new_match", url: key, message: `${label} at ${offer.store} meets every rule: ${fmt(offer.total, offer.currency)}` });
  }
  if (prev?.total != null && numbers.total != null && numbers.total < prev.total && status !== "reject") {
    alerts.push({ at: now, kind: "price_drop", url: key, message: `${label} dropped from ${fmt(prev.total, offer.currency)} to ${fmt(numbers.total, offer.currency)}` });
  }
  const stockRules = new Set(hunt.rules.filter((r) => r.kind === "in_stock").map((r) => r.id));
  const wasOut = prev?.results.some((r) => stockRules.has(r.ruleId) && r.verdict === "fail");
  const nowIn = results.some((r) => stockRules.has(r.ruleId) && r.verdict === "pass");
  if (wasOut && nowIn) {
    alerts.push({ at: now, kind: "back_in_stock", url: key, message: `${label} is back in stock at ${offer.store}` });
  }
  if (prev?.status === "match" && status !== "match") {
    alerts.push({ at: now, kind: "lost_match", url: key, message: `${label} no longer meets every rule` });
  }

  hunt.offers[key] = offer;
  hunt.alerts = [...hunt.alerts, ...alerts].slice(-100);
  return { offer, alerts };
}

export function shortlist(hunt: Hunt): Offer[] {
  const rank = { match: 0, maybe: 1, reject: 2 } as const;
  return Object.values(hunt.offers).sort(
    (a, b) => rank[a.status] - rank[b.status] || (a.total ?? Infinity) - (b.total ?? Infinity),
  );
}

export function fmt(n: number | null, currency: string | null): string {
  if (n === null) return "price unknown";
  return `${n.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${currency ?? ""}`.trim();
}

export function newHuntId(title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32);
  return `${slug || "hunt"}-${Math.random().toString(36).slice(2, 8)}`;
}
