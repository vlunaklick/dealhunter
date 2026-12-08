import { defineTool } from "eve/tools";
import { z } from "zod";
import { newHuntId } from "../lib/hunts";
import { saveHunt } from "../lib/store";
import { ruleSchema, type Hunt } from "../lib/types";

export default defineTool({
  description:
    "Create a hunt: the product the user wants plus their hard rules. Call this once the rules are clear, before inspecting any offer. Returns the huntId used by every other tool.",
  inputSchema: z.object({
    title: z.string().min(2).max(80).describe("Short name, e.g. 'Noise-cancelling headphones under 300 USD'"),
    query: z.string().min(2).max(200).describe("What to search for"),
    currency: z.string().min(1).max(8).describe("ISO code of the budget currency, e.g. USD, ARS, EUR"),
    country: z.string().max(60).optional().describe("Where the user is / needs delivery"),
    rules: z.array(ruleSchema).min(1).max(12),
  }),
  async execute(input) {
    const ids = new Set<string>();
    for (const rule of input.rules) {
      if (ids.has(rule.id)) throw new Error(`Duplicate rule id "${rule.id}"`);
      ids.add(rule.id);
      if ((rule.kind === "max_total_price" || rule.kind === "min_rating") && rule.value === undefined) {
        throw new Error(`Rule "${rule.id}" (${rule.kind}) needs a numeric value`);
      }
    }
    const hunt: Hunt = {
      id: newHuntId(input.title),
      title: input.title,
      query: input.query,
      country: input.country ?? null,
      currency: input.currency.toUpperCase(),
      rules: input.rules,
      createdAt: new Date().toISOString(),
      offers: {},
      alerts: [],
    };
    await saveHunt(hunt);
    return { huntId: hunt.id, title: hunt.title, currency: hunt.currency, rules: hunt.rules };
  },
});
