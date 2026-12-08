import { defineDynamicSchedules } from "eve/schedules";
import { z } from "zod";
import { recheckHunt } from "../lib/recheck";
import { loadHunt } from "../lib/store";

export default defineDynamicSchedules({
  description:
    "Watch a hunt on a schedule: re-check tracked offers for price drops and stock changes, and look for new matches. Payload is the huntId. Default to a daily cron at 09:00 in the user's timezone.",
  inputSchema: z.object({ huntId: z.string().min(1) }).strict(),
  async auth({ payload, schedule }) {
    // A deleted hunt means nothing left to watch.
    if ((await loadHunt(payload.huntId)) === null) {
      await schedule.disable();
      return null;
    }
    return { attributes: {} };
  },
  async run({ payload, occurrence }) {
    const result = await recheckHunt(payload.huntId);
    console.info(`[watch] ${occurrence.displayName}: checked ${result.checked}, ${result.alerts.length} alerts`);
  },
});
