// GET /api/events – kommende, veröffentlichte Events (ohne persönliche Daten)
// Mit Header x-ph-preview: <Team-Token> → Entwurf (noch nicht live) für die Vorschau
import { json, loadEvents, loadDraftEvents, session, isPast, isVisible, publicEvent, takenSeats } from "../lib/core.mjs";

export default async (req) => {
  let preview = false;
  const tok = req.headers.get("x-ph-preview");
  if (tok) preview = !!(await session(tok));
  const all = preview ? await loadDraftEvents() : await loadEvents();
  const upcoming = all.filter((e) => (preview ? e.published !== false : isVisible(e)) && !isPast(e)).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const events = await Promise.all(upcoming.map(async (e) => ({ ...publicEvent(e, e.mode === "anmeldung" ? await takenSeats(e.id) : 0), ...(preview && e.showFrom && !isVisible(e) ? { showFrom: e.showFrom } : {}) })));
  return json({ events, preview });
};
export const config = { path: "/api/events" };
