import { defineTool } from "eve/tools";
import { z } from "zod";
import { recordOffer } from "../lib/hunts";
import { judge } from "../lib/judge";
import { extractFacts, fetchPage, hostOf } from "../lib/page";
import { loadPageText, requireHunt, saveHunt } from "../lib/store";
import { verdictValue } from "../lib/types";

const numberClaim = z
  .object({
    value: z.number(),
    quote: z.string().describe("Exact text copied from pageText that shows this number"),
  })
  .nullable()
  .optional();

export default defineTool({
  description:
    "Judge an inspected offer against every rule of the hunt. For each rule give pass/fail/unknown and an exact quote copied from pageText. The tool checks each quote against the real page: a quote that is not on the page turns the rule into unknown. Structured data overrides claimed numbers. Saves the offer and returns its scorecard.",
  inputSchema: z.object({
    huntId: z.string(),
    url: z.string().url().describe("The url returned by inspect_offer"),
    title: z.string().max(200).optional(),
    claims: z.array(
      z.object({
        ruleId: z.string(),
        verdict: verdictValue,
        quote: z.string().max(400).nullable().optional().describe("Verbatim text from pageText proving the verdict"),
      }),
    ),
    price: numberClaim.describe("Only if structuredData had no price"),
    shipping: numberClaim.describe("Shipping cost to the user, if the page states it (0 for free shipping)"),
    rating: numberClaim.describe("Only if structuredData had no rating; out of 5"),
  }),
  async execute(input) {
    const hunt = await requireHunt(input.huntId);
    const pageText = await loadPageText(input.url);
    if (pageText === null) throw new Error("Call inspect_offer on this url first.");

    // Structured data is re-read from the store page, not taken from the model.
    const page = await fetchPage(input.url);
    const facts = page.ok ? page.facts : extractFacts("");
    const judgement = judge(
      hunt.rules,
      hunt.currency,
      facts,
      input.claims,
      { price: input.price, shipping: input.shipping, rating: input.rating },
      pageText,
    );
    const { offer, alerts } = recordOffer(hunt, {
      url: input.url,
      store: hostOf(input.url),
      title: input.title ?? (page.ok ? page.title : null),
      judgement,
    });
    await saveHunt(hunt);
    return { status: offer.status, offer, alerts };
  },
  toModelOutput(output) {
    const { offer } = output;
    return {
      type: "json",
      value: {
        status: offer.status,
        url: offer.url,
        total: offer.total,
        currency: offer.currency,
        results: offer.results.map((r) => ({ ruleId: r.ruleId, verdict: r.verdict, evidence: r.evidence, note: r.note })),
        alerts: output.alerts.map((a) => a.message),
      },
    };
  },
});
