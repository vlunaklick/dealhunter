import { gateway, wrapLanguageModel, type LanguageModelMiddleware } from "ai";
import { defineAgent } from "eve";

// The AI Gateway free tier only serves this model, at 5 requests per minute.
// With credit, set DEALHUNTER_MODEL (e.g. anthropic/claude-sonnet-5.5).
const FREE_MODEL = "nvidia/nemotron-3.5-lightning-free";
const modelId = process.env.DEALHUNTER_MODEL ?? FREE_MODEL;

// Space model calls so a hunt never trips the free tier's per-minute limit.
const MIN_GAP_MS = 13_000;
let nextSlot = 0;
async function waitForSlot(): Promise<void> {
  const now = Date.now();
  const at = Math.max(now, nextSlot);
  nextSlot = at + MIN_GAP_MS;
  if (at > now) await new Promise((resolve) => setTimeout(resolve, at - now));
}

const throttle: LanguageModelMiddleware = {
  specificationVersion: "v4",
  async wrapGenerate({ doGenerate }) {
    await waitForSlot();
    return doGenerate();
  },
  async wrapStream({ doStream }) {
    await waitForSlot();
    return doStream();
  },
};

export default defineAgent({
  ...(modelId === FREE_MODEL
    ? {
        model: wrapLanguageModel({ model: gateway(FREE_MODEL), middleware: throttle }),
        // A wrapped model has no catalog entry; this is the model's real window.
        modelContextWindowTokens: 1_000_000,
      }
    : { model: modelId }),
  reasoning: "medium",
  // Only the tools in agent/tools/: no shell, no file editing.
  defaultTools: false,
});
