// GET /api/events – kommende, veröffentlichte Events (ohne persönliche Daten)
import { json, loadEvents, isPast, publicEvent, takenSeats } from "../lib/core.mjs";

export default async () => {
  const all = await loadEvents();
  const upcoming = all.filter((e) => e.published && !isPast(e)).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const events = await Promise.all(upcoming.map(async (e) => publicEvent(e, e.mode === "anmeldung" ? await takenSeats(e.id) : 0)));
  return json({ events });
};
export const config = { path: "/api/events" };
