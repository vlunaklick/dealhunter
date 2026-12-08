import { defineAgent } from "eve";

export default defineAgent({
  // Free-tier AI Gateway model; switch to anthropic/claude-sonnet-5.5 with credit.
  model: process.env.DEALHUNTER_MODEL ?? "nvidia/nemotron-3.5-lightning-free",
  reasoning: "medium",
  // Only the tools in agent/tools/: no shell, no file editing.
  defaultTools: false,
});
