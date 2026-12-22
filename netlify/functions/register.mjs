// POST /api/register – Anmeldung zu einem Event, mit Platzlimit
import { isVisible, json, readBody, clean, oneOf, GENDERS, AGES, loadEvents, isPast, publicEvent, takenSeats, store, ticketCode, sendTicketMail, loadDonate, payInfo } from "../lib/core.mjs";

export default async (req) => {
  if (req.method !== "POST") return json({ error: "method" }, 405);
  let b; try { b = await readBody(req, 20_000); } catch { return json({ error: "bad_request" }, 400); }
  if (b.website) return json({ ok: true, code: "PH-OK" }); // Bot-Falle

  const name = clean(b.name, 80);
  const persons = Math.min(10, Math.max(1, parseInt(b.persons, 10) || 1));
  if (name.length < 2) return json({ error: "name" }, 400);
  const email = clean(b.email, 120);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json({ error: "email" }, 400);

  const all = await loadEvents();
  const ev = all.find((e) => e.id === b.eventId && isVisible(e) && !isPast(e));
  if (!ev) return json({ error: "event" }, 404);
  const pub = publicEvent(ev, await takenSeats(ev.id));
  if (pub.status !== "anmeldung") return json({ error: pub.status }, 409);
  if (pub.left != null && persons > pub.left) return json({ error: "zu_wenig_plaetze", left: pub.left }, 409);

  // Teilnahme-Regeln des Events (z. B. nur Frauen, 18–30 Jahre)
  const who = ev.who || "alle";
  if (who !== "alle" && b.gender !== who) return json({ error: who === "Frau" ? "nur_frauen" : "nur_maenner" }, 400);
  let ageVal = oneOf(b.age, AGES, "keine Angabe");
  if (ev.ageMin || ev.ageMax) {
    const n = parseInt(b.ageNum, 10);
    if (!Number.isFinite(n) || (ev.ageMin && n < ev.ageMin) || (ev.ageMax && n > ev.ageMax)) return json({ error: "alter", ageMin: ev.ageMin, ageMax: ev.ageMax }, 400);
    ageVal = String(n);
  }
  const code = ticketCode();
  const now = new Date().toISOString();
  const entry = {
    code, eventId: ev.id, name, persons,
    gender: who !== "alle" ? who : oneOf(b.gender, GENDERS, "keine Angabe"),
    age: ageVal,
    church: clean(b.church, 60),
    email,
    phone: clean(b.phone, 40),
    createdAt: now,
  };
  const st = await store("registrations");
  const key = `reg/${ev.id}/${now.replace(/[:.]/g, "-")}-${code}_${persons}`;
  await st.setJSON(key, entry);
  let mailed = false;
  try { mailed = await sendTicketMail(entry, ev); } catch (err) { console.error("mail", err); }
  if (mailed) await st.setJSON(key, { ...entry, mailedAt: new Date().toISOString() });
  const pay = payInfo(ev, entry, await loadDonate());
  return json({ ok: true, code, mailed, pay, event: { title: ev.title, date: ev.date, time: ev.time, place: ev.place, address: ev.address } });
};
export const config = { path: "/api/register" };
