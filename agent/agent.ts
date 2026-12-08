import { defineAgent } from "eve";

export default defineAgent({
  model: "anthropic/claude-sonnet-5.5",
  reasoning: "medium",
  // Only the tools in agent/tools/: no shell, no file editing.
  defaultTools: false,
});
