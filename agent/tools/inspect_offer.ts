import { defineTool } from "eve/tools";
import { z } from "zod";
import { fetchPage } from "../lib/page";
import { requireHunt, savePageText } from "../lib/store";
import type { Rule } from "../lib/types";

const EXCERPT_CHARS = 14_000;

export default defineTool({
  description:
    "Open a product page for a hunt. Returns the store's structured data (schema.org price, currency, rating, stock) and an excerpt of the visible page text. Use it on product pages, not search or category pages. Then call judge_offer with a verdict and an exact quote per rule.",
  inputSchema: z.object({
    huntId: z.string(),
    url: z.string().url().describe("A single product page URL"),
  }),
  async execute({ huntId, url }, ctx) {
    const hunt = await requireHunt(huntId);
    const page = await fetchPage(url, ctx.abortSignal);
    if (!page.ok) {
      return { ok: false as const, url, store: page.store, reason: page.reason, hint: "Skip this offer or try the same product at another store." };
    }
    await savePageText(page.finalUrl, page.text);
    if (page.finalUrl !== url) await savePageText(url, page.text);
    return {
      ok: true as const,
      url: page.finalUrl,
      store: page.store,
      title: page.title,
      structuredData: page.facts,
      rulesToJudge: hunt.rules,
      pageText: excerpt(page.text, hunt.rules),
    };
  },
});

/** Head of the page plus windows around words from the rules, within budget. */
function excerpt(text: string, rules: Rule[]): string {
  if (text.length <= EXCERPT_CHARS) return text;
  const head = text.slice(0, 5000);
  const words = new Set(
    rules
      .flatMap((r) => r.text.toLowerCase().split(/[^\p{L}\p{N}]+/u))
      .filter((w) => w.length >= 3)
      .concat(["price", "precio", "shipping", "envío", "envio", "stock", "rating", "condition", "estado"]),
  );
  const lower = text.toLowerCase();
  const windows: Array<[number, number]> = [];
  for (const word of words) {
    let from = 5000;
    for (let hits = 0; hits < 3; hits++) {
      const at = lower.indexOf(word, from);
      if (at === -1) break;
      windows.push([Math.max(5000, at - 250), Math.min(text.length, at + 350)]);
      from = at + word.length;
    }
  }
  windows.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const w of windows) {
    const last = merged.at(-1);
    if (last && w[0] <= last[1]) last[1] = Math.max(last[1], w[1]);
    else merged.push([...w]);
  }
  let out = head;
  for (const [a, b] of merged) {
    if (out.length >= EXCERPT_CHARS) break;
    out += `\n[…]\n${text.slice(a, b)}`;
  }
  return out.slice(0, EXCERPT_CHARS);
}
