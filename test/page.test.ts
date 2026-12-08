import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { extractFacts, htmlToText, num } from "../agent/lib/page";

const html = readFileSync(new URL("./fixtures/product.html", import.meta.url), "utf8");

describe("extractFacts", () => {
  it("reads schema.org Product inside @graph", () => {
    expect(extractFacts(html)).toEqual({
      name: "Sony WH-1000XM6",
      brand: "Sony",
      price: 329.99,
      currency: "USD",
      availability: "in_stock",
      rating: 4.7,
      ratingCount: 1288,
      condition: "new",
      shipping: null,
    });
  });

  it("falls back to meta tags", () => {
    const facts = extractFacts(
      `<meta property="product:price:amount" content="1299.5"><meta property="product:price:currency" content="EUR">`,
    );
    expect(facts.price).toBe(1299.5);
    expect(facts.currency).toBe("EUR");
  });

  it("normalizes ratings that are not out of 5", () => {
    const facts = extractFacts(
      `<script type="application/ld+json">{"@type":"Product","aggregateRating":{"ratingValue":9,"bestRating":10}}</script>`,
    );
    expect(facts.rating).toBe(4.5);
  });

  it("picks the product the page is about, not a related one", () => {
    const html = `<meta property="og:title" content="Mesa Ratona Ergo Elevable">
      <script type="application/ld+json">{"@type":"Product","name":"Silla Gaudí","offers":{"price":295000,"priceCurrency":"ARS"}}</script>
      <script type="application/ld+json">{"@type":"Product","name":"Mesa Ratona Ergo Elevable","offers":{"price":540000,"priceCurrency":"ARS"}}</script>`;
    expect(extractFacts(html, "https://tienda.example/productos/mesa-ratona-ergo-elevable").price).toBe(540000);
  });

  it("survives broken JSON-LD blocks", () => {
    const facts = extractFacts(
      `<script type="application/ld+json">{broken</script><script type="application/ld+json">{"@type":"Product","offers":[{"price":10,"priceCurrency":"USD"}]}</script>`,
    );
    expect(facts.price).toBe(10);
  });
});

describe("htmlToText", () => {
  it("drops scripts and decodes entities", () => {
    const text = htmlToText(html);
    expect(text).not.toContain("ignore me");
    expect(text).toContain("Battery life: 30 hours");
  });
});

describe("num", () => {
  it.each([
    ["329.99", 329.99],
    ["1.299,99", 1299.99],
    ["1,299.99", 1299.99],
    ["$ 1.234.567", 1234567],
    ["1,299", 1299],
    ["12,5", 12.5],
    [42, 42],
    ["", null],
  ])("parses %s", (input, expected) => {
    expect(num(input)).toBe(expected);
  });
});
