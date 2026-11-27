// POST /api/prayer – Gebetsanliegen speichern (nur das Team sieht es)
import { json, readBody, clean, oneOf, TOPICS, GENDERS, AGES, store, rid } from "../lib/core.mjs";

export default async (req) => {
  if (req.method !== "POST") return json({ error: "method" }, 405);
  let b; try { b = await readBody(req, 30_000); } catch { return json({ error: "bad_request" }, 400); }
  if (b.website) return json({ ok: true });

  const topics = Array.isArray(b.topics) ? [...new Set(b.topics.filter((t) => TOPICS.includes(t)))] : [];
  const own = clean(b.own, 120), text = clean(b.text, 2000);
  if (!topics.length && !own && !text) return json({ error: "empty" }, 400);
  const anonymous = b.anonymous !== false;
  const now = new Date().toISOString();
  const entry = {
    topics, own, text, anonymous,
    name: anonymous ? "" : clean(b.name, 80),
    phone: anonymous ? "" : clean(b.phone, 40),
    contact: !anonymous && !!b.contact,
    pray: !!b.pray,
    gender: oneOf(b.gender, GENDERS, "keine Angabe"),
    age: oneOf(b.age, AGES, "keine Angabe"),
    createdAt: now,
  };
  const st = await store("prayers");
  await st.setJSON(`p/${now.replace(/[:.]/g, "-")}-${rid(4)}`, entry);
  return json({ ok: true });
};
export const config = { path: "/api/prayer" };
