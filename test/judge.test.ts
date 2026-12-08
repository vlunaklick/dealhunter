import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { recordOffer } from "../agent/lib/hunts";
import { judge, quoteOnPage } from "../agent/lib/judge";
import { extractFacts, htmlToText } from "../agent/lib/page";
import type { Hunt, Rule } from "../agent/lib/types";

const html = readFileSync(new URL("./fixtures/product.html", import.meta.url), "utf8");
const facts = extractFacts(html);
const page = htmlToText(html);

const rules: Rule[] = [
  { id: "budget", kind: "max_total_price", text: "under 400 USD with shipping", value: 400 },
  { id: "rating", kind: "min_rating", text: "4.5 stars or more", value: 4.5 },
  { id: "stock", kind: "in_stock", text: "available now" },
  { id: "battery", kind: "must", text: "at least 30h battery" },
  { id: "not_used", kind: "must_not", text: "not used or refurbished" },
];

const goodClaims = [
  { ruleId: "battery", verdict: "pass" as const, quote: "Battery life: 30 hours" },
  { ruleId: "not_used", verdict: "pass" as const, quote: "condition: new, sealed in box" },
];
const shipping = { value: 24.5, quote: "Shipping to Argentina: US$ 24.50" };

describe("quoteOnPage", () => {
  it("ignores case, accents and spacing", () => {
    expect(quoteOnPage("BATTERY   life: 30 hours", page)).toBe(true);
    expect(quoteOnPage("Condición: New", "condicion: new")).toBe(true);
  });
  it("rejects invented and too-short quotes", () => {
    expect(quoteOnPage("Battery life: 40 hours", page)).toBe(false);
    expect(quoteOnPage("30", page)).toBe(false);
    expect(quoteOnPage(null, page)).toBe(false);
  });
});

describe("judge", () => {
  it("matches when every rule is proven", () => {
    const j = judge(rules, "USD", facts, goodClaims, { shipping }, page);
    expect(j.status).toBe("match");
    expect(j.numbers.total).toBe(354.49);
    expect(j.results.find((r) => r.ruleId === "budget")?.source).toBe("structured-data");
  });

  it("throws out a hallucinated quote", () => {
    const j = judge(
      rules,
      "USD",
      facts,
      [{ ruleId: "battery", verdict: "pass", quote: "Battery life: 60 hours" }, goodClaims[1]],
      { shipping },
      page,
    );
    const battery = j.results.find((r) => r.ruleId === "battery");
    expect(battery?.verdict).toBe("unknown");
    expect(battery?.note).toMatch(/not on the page/);
    expect(j.status).toBe("maybe");
  });

  it("structured price beats a claimed price", () => {
    const j = judge(rules, "USD", facts, goodClaims, { price: { value: 99, quote: "Battery life: 30 hours" }, shipping }, page);
    expect(j.numbers.price).toBe(329.99);
  });

  it("rejects a claimed shipping cost whose quote lacks that number", () => {
    const j = judge(rules, "USD", facts, goodClaims, { shipping: { value: 5, quote: "Shipping to Argentina: US$ 24.50" } }, page);
    expect(j.numbers.shipping).toBeNull();
  });

  it("fails over budget and refuses to compare other currencies", () => {
    const tight: Rule[] = [{ id: "budget", kind: "max_total_price", text: "under 300", value: 300 }];
    expect(judge(tight, "USD", facts, [], { shipping }, page).status).toBe("reject");
    const ars = judge(tight, "ARS", facts, [], {}, page);
    expect(ars.results[0].verdict).toBe("unknown");
    expect(ars.results[0].note).toMatch(/USD/);
  });

  it("uses structured condition for new_only", () => {
    const only: Rule[] = [{ id: "new", kind: "new_only", text: "new only" }];
    expect(judge(only, "USD", facts, [], {}, page).results[0]).toMatchObject({ verdict: "pass", source: "structured-data" });
    expect(judge(only, "USD", { ...facts, condition: "refurbished" }, [], {}, page).status).toBe("reject");
    expect(judge(only, "USD", { ...facts, condition: null }, [], {}, page).results[0].verdict).toBe("unknown");
  });

  it("uses structured availability for in_stock", () => {
    const out = judge(rules, "USD", { ...facts, availability: "out_of_stock" }, goodClaims, { shipping }, page);
    expect(out.results.find((r) => r.ruleId === "stock")?.verdict).toBe("fail");
  });
});

describe("recordOffer", () => {
  const baseHunt = (): Hunt => ({
    id: "h",
    title: "Headphones",
    query: "noise cancelling headphones",
    country: "Argentina",
    currency: "USD",
    rules,
    createdAt: "2026-12-08T00:00:00Z",
    offers: {},
    alerts: [],
  });
  const url = "https://shop.example/p/xm6?utm_source=x";

  it("raises new_match once, then price_drop", () => {
    const hunt = baseHunt();
    const first = judge(rules, "USD", facts, goodClaims, { shipping }, page);
    const a = recordOffer(hunt, { url, store: "shop.example", title: "XM6", judgement: first }, "t1");
    expect(a.alerts.map((x) => x.kind)).toEqual(["new_match"]);
    expect(Object.keys(hunt.offers)).toEqual(["https://shop.example/p/xm6"]);

    const cheaper = judge(rules, "USD", { ...facts, price: 299.99 }, goodClaims, { shipping }, page);
    const b = recordOffer(hunt, { url, store: "shop.example", title: "XM6", judgement: cheaper }, "t2");
    expect(b.alerts.map((x) => x.kind)).toEqual(["price_drop"]);
    expect(b.offer.priceHistory.map((p) => p.total)).toEqual([354.49, 324.49]);
    expect(b.offer.firstSeen).toBe("t1");
  });

  it("reports back in stock and lost match", () => {
    const hunt = baseHunt();
    const out = judge(rules, "USD", { ...facts, availability: "out_of_stock" }, goodClaims, { shipping }, page);
    recordOffer(hunt, { url, store: "s", title: "XM6", judgement: out }, "t1");
    const back = judge(rules, "USD", facts, goodClaims, { shipping }, page);
    const kinds = recordOffer(hunt, { url, store: "s", title: "XM6", judgement: back }, "t2").alerts.map((a) => a.kind);
    expect(kinds).toContain("back_in_stock");
    expect(kinds).toContain("new_match");
    const gone = recordOffer(hunt, { url, store: "s", title: "XM6", judgement: out }, "t3").alerts.map((a) => a.kind);
    expect(gone).toEqual(["lost_match"]);
  });
});

describe("numberInQuote", () => {
  it("needs the exact number", async () => {
    const { numberInQuote } = await import("../agent/lib/judge");
    expect(numberInQuote(24.5, "Shipping: US$ 24.50")).toBe(true);
    expect(numberInQuote(1299.99, "Precio $ 1.299,99 final")).toBe(true);
    expect(numberInQuote(5, "Shipping: US$ 24.50")).toBe(false);
    expect(numberInQuote(0, "Envío gratis a todo el país")).toBe(true);
    expect(numberInQuote(0, "Complimentary shipping & returns")).toBe(true);
  });
});
