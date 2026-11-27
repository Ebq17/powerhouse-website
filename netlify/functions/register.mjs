// POST /api/register – Anmeldung zu einem Event, mit Platzlimit
import { json, readBody, clean, oneOf, GENDERS, AGES, loadEvents, isPast, publicEvent, takenSeats, store, ticketCode } from "../lib/core.mjs";

export default async (req) => {
  if (req.method !== "POST") return json({ error: "method" }, 405);
  let b; try { b = await readBody(req, 20_000); } catch { return json({ error: "bad_request" }, 400); }
  if (b.website) return json({ ok: true, code: "PH-OK" }); // Bot-Falle

  const name = clean(b.name, 80);
  const persons = Math.min(10, Math.max(1, parseInt(b.persons, 10) || 1));
  if (name.length < 2) return json({ error: "name" }, 400);

  const all = await loadEvents();
  const ev = all.find((e) => e.id === b.eventId && e.published && !isPast(e));
  if (!ev) return json({ error: "event" }, 404);
  const pub = publicEvent(ev, await takenSeats(ev.id));
  if (pub.status !== "anmeldung") return json({ error: pub.status }, 409);
  if (pub.left != null && persons > pub.left) return json({ error: "zu_wenig_plaetze", left: pub.left }, 409);

  const code = ticketCode();
  const now = new Date().toISOString();
  const entry = {
    code, eventId: ev.id, name, persons,
    gender: oneOf(b.gender, GENDERS, "keine Angabe"),
    age: oneOf(b.age, AGES, "keine Angabe"),
    church: clean(b.church, 60),
    email: clean(b.email, 120),
    phone: clean(b.phone, 40),
    createdAt: now,
  };
  const st = await store("registrations");
  await st.setJSON(`reg/${ev.id}/${now.replace(/[:.]/g, "-")}-${code}_${persons}`, entry);
  return json({ ok: true, code, event: { title: ev.title, date: ev.date, time: ev.time, place: ev.place, address: ev.address } });
};
export const config = { path: "/api/register" };
