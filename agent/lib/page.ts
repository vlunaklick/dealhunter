// Fetches a product page and pulls out what can be trusted without a model:
// schema.org Product/Offer data (JSON-LD or meta tags) and the visible text.

export type StructuredFacts = {
  name: string | null;
  brand: string | null;
  price: number | null;
  currency: string | null;
  availability: "in_stock" | "out_of_stock" | "preorder" | null;
  rating: number | null;
  ratingCount: number | null;
  condition: string | null;
  shipping: number | null;
};

export type FetchedPage =
  | {
      ok: true;
      url: string;
      finalUrl: string;
      store: string;
      title: string | null;
      facts: StructuredFacts;
      text: string;
    }
  | { ok: false; url: string; store: string; reason: string };

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

const MAX_HTML_BYTES = 3_000_000;

const BOT_WALL = /captcha|are you a (robot|human)|robot or human|just a moment|access denied|unusual traffic|tr[aá]fico (inusual|sospechoso)|verify you are human/i;

export async function fetchPage(url: string, signal?: AbortSignal): Promise<FetchedPage> {
  const store = hostOf(url);
  let res: Response;
  try {
    res = await fetch(url, {
      redirect: "follow",
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000),
      headers: {
        "user-agent": USER_AGENT,
        accept: "text/html,application/xhtml+xml",
        "accept-language": "en-US,en;q=0.9,es;q=0.8",
      },
    });
  } catch (error) {
    return { ok: false, url, store, reason: `Network error: ${(error as Error).message}` };
  }
  if (!res.ok) {
    return { ok: false, url, store, reason: `HTTP ${res.status} (the store may block automated visits)` };
  }
  const type = res.headers.get("content-type") ?? "";
  if (!type.includes("html")) {
    return { ok: false, url, store, reason: `Not an HTML page (${type || "unknown type"})` };
  }
  const html = (await res.text()).slice(0, MAX_HTML_BYTES);
  const text = htmlToText(html);
  const head = `${matchTitle(html) ?? ""} ${text.slice(0, 2000)}`;
  if (text.length < 800 || BOT_WALL.test(head)) {
    return { ok: false, url, store, reason: "The store returned a bot check instead of the product page" };
  }
  return {
    ok: true,
    url,
    finalUrl: res.url || url,
    store: hostOf(res.url || url),
    title: matchMeta(html, "og:title") ?? matchTitle(html),
    facts: extractFacts(html, res.url || url),
    text,
  };
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function extractFacts(html: string, pageUrl?: string): StructuredFacts {
  const facts: StructuredFacts = {
    name: null,
    brand: null,
    price: null,
    currency: null,
    availability: null,
    rating: null,
    ratingCount: null,
    condition: null,
    shipping: null,
  };

  const hint = `${matchMeta(html, "og:title") ?? matchTitle(html) ?? ""} ${pageUrl ? safePath(pageUrl) : ""}`;
  const product = pickProduct(findProducts(parseJsonLd(html)), hint);
  if (product) {
    facts.name = str(product.name);
    facts.brand = str(isObj(product.brand) ? product.brand.name : product.brand);
    const offer = firstOffer(product.offers);
    if (offer) {
      facts.price = num(offer.price ?? offer.lowPrice ?? (isObj(offer.priceSpecification) ? offer.priceSpecification.price : undefined));
      facts.currency = str(offer.priceCurrency ?? (isObj(offer.priceSpecification) ? offer.priceSpecification.priceCurrency : undefined));
      facts.availability = availabilityOf(offer.availability);
      facts.condition = conditionOf(offer.itemCondition ?? product.itemCondition);
      facts.shipping = shippingOf(offer.shippingDetails);
    }
    const rating = isObj(product.aggregateRating) ? product.aggregateRating : null;
    if (rating) {
      const value = num(rating.ratingValue);
      const best = num(rating.bestRating) ?? 5;
      facts.rating = value === null ? null : round((value / best) * 5, 2);
      facts.ratingCount = num(rating.reviewCount ?? rating.ratingCount);
    }
  }

  facts.price ??= num(matchMeta(html, "product:price:amount") ?? matchMeta(html, "og:price:amount") ?? matchItemprop(html, "price"));
  facts.currency ??= str(matchMeta(html, "product:price:currency") ?? matchMeta(html, "og:price:currency") ?? matchItemprop(html, "priceCurrency"));
  facts.availability ??= availabilityOf(matchMeta(html, "product:availability") ?? matchItemprop(html, "availability"));
  facts.name ??= str(matchMeta(html, "og:title"));
  return facts;
}

type Json = Record<string, unknown>;

function parseJsonLd(html: string): unknown[] {
  const out: unknown[] = [];
  const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const match of html.matchAll(re)) {
    try {
      out.push(JSON.parse(match[1].trim()));
    } catch {
      // Stores often ship broken JSON-LD; skip that block, keep the rest.
    }
  }
  return out;
}

function findProducts(nodes: unknown[]): Json[] {
  const found: Json[] = [];
  const queue = [...nodes];
  while (queue.length > 0) {
    const node = queue.shift();
    if (Array.isArray(node)) {
      queue.push(...node);
      continue;
    }
    if (!isObj(node)) continue;
    const type = node["@type"];
    const types = Array.isArray(type) ? type : [type];
    if (types.some((t) => t === "Product" || t === "ProductGroup" || t === "IndividualProduct")) {
      if (types.includes("ProductGroup") && Array.isArray(node.hasVariant) && !node.offers) {
        queue.push(...node.hasVariant);
        continue;
      }
      found.push(node);
      continue;
    }
    if (node["@graph"]) queue.push(node["@graph"]);
    if (node.mainEntity) queue.push(node.mainEntity);
    if (node.itemListElement) queue.push(node.itemListElement);
    if (node.item) queue.push(node.item);
  }
  return found;
}

/** Pages often embed related products too; pick the one the page is about. */
function pickProduct(products: Json[], hint: string): Json | null {
  if (products.length <= 1) return products[0] ?? null;
  const want = tokens(hint);
  let best = products[0];
  let bestScore = -1;
  for (const product of products) {
    const have = tokens(`${str(product.name) ?? ""} ${str(product.url) ?? ""}`);
    let score = 0;
    for (const t of have) if (want.has(t)) score++;
    if (score > bestScore) {
      best = product;
      bestScore = score;
    }
  }
  return best;
}

function tokens(s: string): Set<string> {
  return new Set(
    s
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 3),
  );
}

function safePath(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return "";
  }
}

function firstOffer(offers: unknown): Json | null {
  if (Array.isArray(offers)) return offers.find(isObj) ?? null;
  if (!isObj(offers)) return null;
  if (offers["@type"] === "AggregateOffer" && Array.isArray(offers.offers) && offers.price === undefined && offers.lowPrice === undefined) {
    return offers.offers.find(isObj) ?? offers;
  }
  return offers;
}

function shippingOf(details: unknown): number | null {
  const first = Array.isArray(details) ? details[0] : details;
  if (!isObj(first) || !isObj(first.shippingRate)) return null;
  return num(first.shippingRate.value);
}

function availabilityOf(value: unknown): StructuredFacts["availability"] {
  const s = str(value)?.toLowerCase();
  if (!s) return null;
  if (s.includes("outofstock") || s.includes("soldout") || s.includes("discontinued") || s === "oos") return "out_of_stock";
  if (s.includes("preorder") || s.includes("presale") || s.includes("backorder")) return "preorder";
  if (s.includes("instock") || s.includes("limitedavailability") || s.includes("onlineonly") || s === "in stock") return "in_stock";
  return null;
}

function conditionOf(value: unknown): string | null {
  const s = str(value);
  if (!s) return null;
  const tail = s.split("/").pop() ?? s;
  return tail.replace(/Condition$/, "").toLowerCase();
}

function matchMeta(html: string, property: string): string | null {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const a = new RegExp(`<meta[^>]+(?:property|name)=["']${escaped}["'][^>]*content=["']([^"']*)["']`, "i").exec(html);
  if (a) return decodeEntities(a[1]);
  const b = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${escaped}["']`, "i").exec(html);
  return b ? decodeEntities(b[1]) : null;
}

function matchItemprop(html: string, prop: string): string | null {
  const m = new RegExp(`itemprop=["']${prop}["'][^>]*?(?:content|href)=["']([^"']+)["']`, "i").exec(html);
  return m ? decodeEntities(m[1]) : null;
}

function matchTitle(html: string): string | null {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return m ? decodeEntities(m[1]).trim() || null : null;
}

export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style|noscript|svg|template|iframe)[^>]*>[\s\S]*?<\/\1>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6]|\/section|\/article|\/td|\/th)[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n[\s]*/g, "\n")
    .trim();
}

const NAMED_ENTITIES: Record<string, string> = {
  rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—",
  hellip: "…", reg: "®", trade: "™", copy: "©", sup1: "¹", sup2: "²",
  deg: "°", euro: "€", pound: "£", times: "×", iacute: "í", aacute: "á",
  eacute: "é", oacute: "ó", uacute: "ú", ntilde: "ñ",
};

function decodeEntities(s: string): string {
  return s
    .replace(/&([a-z]+[0-9]?);/g, (m, name: string) => NAMED_ENTITIES[name] ?? m)
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)));
}

function isObj(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function str(v: unknown): string | null {
  if (typeof v === "string") return v.trim() || null;
  if (typeof v === "number") return String(v);
  return null;
}

/** Parses "1.299,99", "1,299.99", "$ 1.299" and plain numbers. */
export function num(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  let s = v.replace(/[^\d.,-]/g, "");
  if (!s) return null;
  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  if (lastDot !== -1 && lastComma !== -1) {
    s = lastComma > lastDot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (lastComma !== -1) {
    s = /,\d{3}$/.test(s) && (s.match(/,/g)?.length ?? 0) >= 1 && !/,\d{1,2}$/.test(s) ? s.replace(/,/g, "") : s.replace(",", ".");
  } else if (lastDot !== -1 && /\.\d{3}$/.test(s) && (s.match(/\./g)?.length ?? 0) > 1) {
    s = s.replace(/\./g, "");
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function round(n: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}
