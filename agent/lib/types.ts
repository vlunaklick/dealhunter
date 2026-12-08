import { z } from "zod";

export const ruleSchema = z.object({
  id: z
    .string()
    .regex(/^[a-z0-9_]{1,32}$/)
    .describe("Short snake_case id, e.g. max_price, ram_16gb"),
  kind: z
    .enum(["max_total_price", "min_rating", "in_stock", "new_only", "must", "must_not"])
    .describe(
      "max_total_price: price + shipping must be <= value (in the hunt currency). " +
        "min_rating: average rating must be >= value (out of 5). " +
        "in_stock: product must be purchasable now. " +
        "new_only: brand new, not used, refurbished or open-box. " +
        "must: a free-text requirement that must be proven true on the page. " +
        "must_not: a free-text condition that must NOT be true (e.g. refurbished).",
    ),
  text: z.string().min(2).max(200).describe("The rule as the user said it"),
  value: z.number().optional().describe("Numeric threshold for max_total_price and min_rating"),
});
export type Rule = z.infer<typeof ruleSchema>;

export const verdictValue = z.enum(["pass", "fail", "unknown"]);
export type VerdictValue = z.infer<typeof verdictValue>;

export type RuleResult = {
  ruleId: string;
  rule: string;
  verdict: VerdictValue;
  evidence: string | null;
  source: "structured-data" | "page-quote" | "none";
  note?: string;
};

export type OfferStatus = "match" | "maybe" | "reject";

export type PricePoint = { at: string; total: number | null };

export type Offer = {
  url: string;
  store: string;
  title: string | null;
  currency: string | null;
  price: number | null;
  shipping: number | null;
  total: number | null;
  rating: number | null;
  quotes: { price?: string; shipping?: string; rating?: string };
  status: OfferStatus;
  results: RuleResult[];
  firstSeen: string;
  lastChecked: string;
  priceHistory: PricePoint[];
};

export type Alert = {
  at: string;
  kind: "new_match" | "price_drop" | "back_in_stock" | "lost_match";
  url: string;
  message: string;
};

export type Hunt = {
  id: string;
  title: string;
  query: string;
  country: string | null;
  currency: string;
  rules: Rule[];
  createdAt: string;
  offers: Record<string, Offer>;
  alerts: Alert[];
};
