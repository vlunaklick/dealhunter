import { defineTool } from "eve/tools";
import { z } from "zod";
import { shortlist } from "../lib/hunts";
import { listHuntIds, loadHunt, requireHunt } from "../lib/store";

export default defineTool({
  description:
    "Show a hunt's rules, ranked offers (matches first, cheapest first) and recent alerts. Without huntId, lists existing hunts.",
  inputSchema: z.object({ huntId: z.string().optional() }),
  async execute({ huntId }) {
    if (!huntId) {
      const ids = await listHuntIds();
      const hunts = await Promise.all(ids.slice(0, 20).map((id) => loadHunt(id)));
      return {
        hunts: hunts.filter((h) => h !== null).map((h) => ({ huntId: h.id, title: h.title, offers: Object.keys(h.offers).length })),
      };
    }
    const hunt = await requireHunt(huntId);
    return {
      huntId: hunt.id,
      title: hunt.title,
      query: hunt.query,
      currency: hunt.currency,
      rules: hunt.rules,
      offers: shortlist(hunt).map((o) => ({
        status: o.status,
        title: o.title,
        store: o.store,
        url: o.url,
        total: o.total,
        currency: o.currency,
        failed: o.results.filter((r) => r.verdict === "fail").map((r) => r.ruleId),
        unproven: o.results.filter((r) => r.verdict === "unknown").map((r) => r.ruleId),
        priceHistory: o.priceHistory,
      })),
      alerts: hunt.alerts.slice(-10),
    };
  },
});
