<img src="assets/icon.svg" width="64" height="64" alt="">

# Dealhunter

A shopping agent that only says "this one fits" when it can prove it.

You give it a product and your hard rules: "noise-cancelling headphones, under 350 USD with shipping, new, in stock, 4.3 stars or more, 30 h battery". It searches real stores, opens each product page, and checks every rule against that page. Then it keeps watching, so you hear about it when a new offer matches or a price drops.

Built with [eve](https://eve.dev), Vercel's agent framework, for the eve Builder Challenge.

## Why not just ask a chatbot?

Chat assistants answer once and from memory. They round your rules off ("around 350 USD") and quote specs they never read. Dealhunter works differently:

- **Every verdict carries evidence.** A rule passes only with schema.org data from the store or a quote from the page.
- **Quotes are checked by code, not trusted.** The model must copy the evidence character for character. `judge_offer` looks for that quote in the page it fetched and discards any it can't find, so a hallucinated "30 hours battery" becomes *unknown*, not *pass*.
- **Numbers come from structured data first.** Price, currency, rating and stock are read from the store's JSON-LD or meta tags. When the model claims a number, the quote has to contain that exact number.
- **A match means every rule is proven.** An offer is a *match* (all rules proven), a *maybe* (nothing failed, something unproven) or a *reject* (some rule failed), and the report says which rule and why.
- **It keeps watching.** A schedule you approve re-checks tracked offers without calling the model, and alerts on new matches, price drops, restocks and offers that stop matching.

## How it works

```
user rules ──► start_hunt ──► web_search ──► inspect_offer ──► judge_offer ──► report
                                                 │                  │
                                    fetch page, read JSON-LD,   verify quotes,
                                    keep the full page text     apply numeric rules,
                                                                save offer + alerts
                                                                       │
                     watch (dynamic schedule, approved) ──► recheck: same checks,
                                                            no model, price history
```

| Piece | File |
| --- | --- |
| Agent config (model via AI Gateway, no shell tools) | `agent/agent.ts` |
| Behaviour | `agent/instructions.md` |
| Create a hunt with typed rules | `agent/tools/start_hunt.ts` |
| Fetch a product page, extract structured data | `agent/tools/inspect_offer.ts`, `agent/lib/page.ts` |
| Verify evidence, apply rules, record the offer | `agent/tools/judge_offer.ts`, `agent/lib/judge.ts` |
| Ranked shortlist and alerts | `agent/tools/hunt_status.ts`, `agent/lib/hunts.ts` |
| Recurring watch (needs approval) | `agent/schedules/watch.ts`, `agent/lib/recheck.ts` |
| Storage (Vercel Blob in prod, local JSON in dev) | `agent/lib/store.ts` |

Rule kinds: `max_total_price`, `min_rating`, `in_stock`, plus free-text `must` and `must_not` rules ("ships to Argentina", "not refurbished").

## Run it

Requires Node 24+, pnpm and a Vercel account with AI Gateway.

```sh
pnpm install
pnpm exec eve link      # links a Vercel project and pulls AI Gateway credentials
pnpm exec eve dev       # terminal chat with the agent
pnpm test               # unit tests for extraction, evidence checks and alerts
```

Deploy with `pnpm exec eve deploy`. In production, set `BLOB_READ_WRITE_TOKEN` (create a Blob store in the Vercel dashboard) so hunts survive between runs.

## Limits

- Some big marketplaces (Walmart, B&H, Mercado Libre) answer automated visits with a bot check. Dealhunter reports the store as blocked and moves on rather than trying to get around it.
- Pages that render prices only with JavaScript and ship no structured data give the agent less to quote, so more rules end up *unknown*.
- It never buys anything or asks for payment details.

## License

MIT
