// GET /api/ticket?c=PH-XXXXX – Ticket anzeigen (nur wer den Code kennt)
import { json, loadEvents, findTicket, loadDonate, payInfo } from "../lib/core.mjs";

export default async (req) => {
  const c = new URL(req.url).searchParams.get("c") || "";
  const t = await findTicket(c);
  if (!t) return json({ error: "not_found" }, 404);
  const ev = (await loadEvents()).find((e) => e.id === t.entry.eventId);
  if (!ev) return json({ error: "not_found" }, 404);
  const first = t.entry.name;
  return json({
    code: t.entry.code, name: first, persons: t.entry.persons, checkedIn: t.entry.checkedInAt || "",
    pay: payInfo(ev, t.entry, await loadDonate()),
    event: { title: ev.title, subtitle: ev.subtitle, date: ev.date, time: ev.time, place: ev.place, address: ev.address, image: ev.image, info: ev.info || "" },
  });
};
export const config = { path: "/api/ticket" };
