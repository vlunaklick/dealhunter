import { recordOffer } from "./hunts";
import { judge, type ModelClaim } from "./judge";
import { fetchPage } from "./page";
import { requireHunt, saveHunt, savePageText } from "./store";
import type { Alert } from "./types";

/**
 * Re-checks every tracked offer of a hunt without a model: structured data is
 * read again, and each earlier quote must still be on the page to keep its verdict.
 */
export async function recheckHunt(huntId: string): Promise<{ checked: number; unreachable: string[]; alerts: Alert[] }> {
  const hunt = await requireHunt(huntId);
  const tracked = Object.values(hunt.offers).filter((o) => o.status !== "reject");
  const alerts: Alert[] = [];
  const unreachable: string[] = [];

  for (const offer of tracked) {
    const page = await fetchPage(offer.url);
    if (!page.ok) {
      unreachable.push(offer.url);
      continue;
    }
    await savePageText(offer.url, page.text);
    const claims: ModelClaim[] = offer.results
      .filter((r) => r.source === "page-quote" && r.evidence)
      .map((r) => ({ ruleId: r.ruleId, verdict: r.verdict, quote: r.evidence }));
    const claimed = Object.fromEntries(
      (["price", "shipping", "rating"] as const)
        .filter((key) => offer.quotes?.[key] && offer[key] !== null)
        .map((key) => [key, { value: offer[key] as number, quote: offer.quotes[key] as string }]),
    );
    const judgement = judge(hunt.rules, hunt.currency, page.facts, claims, claimed, page.text);
    alerts.push(...recordOffer(hunt, { url: offer.url, store: offer.store, title: offer.title, judgement }).alerts);
  }

  await saveHunt(hunt);
  return { checked: tracked.length, unreachable, alerts };
}
