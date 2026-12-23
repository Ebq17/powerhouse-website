// POST /api/prayer – Gebetsanliegen speichern (nur das Team sieht es)
import { json, readBody, clean, oneOf, TOPICS, GENDERS, AGES, store, rid, env, sendMail, simpleMail, SITE } from "../lib/core.mjs";

export default async (req) => {
  if (req.method !== "POST") return json({ error: "method" }, 405);
  let b; try { b = await readBody(req, 30_000); } catch { return json({ error: "bad_request" }, 400); }
  if (b.website) return json({ ok: true });

  const topics = Array.isArray(b.topics) ? [...new Set(b.topics.filter((t) => TOPICS.includes(t)))] : [];
  const own = clean(b.own, 120), text = clean(b.text, 2000);
  if (!topics.length && !own && !text) return json({ error: "empty" }, 400);
  if (b.consent !== true) return json({ error: "consent" }, 400); // ausdrückliche Einwilligung (Art. 9 DSGVO)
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
    consentAt: now,
    createdAt: now,
  };
  const st = await store("prayers");
  await st.setJSON(`p/${now.replace(/[:.]/g, "-")}-${rid(4)}`, entry);

  // Benachrichtigung per E-Mail ans Gebetsteam (Zoho-Postfächer), damit kein Anliegen untergeht
  try {
    const to = (env("PRAYER_NOTIFY") || "hilary.quainoo@powerhouseministries.de,service@powerhouseministries.de").split(",").map((x) => x.trim()).filter(Boolean);
    const e = (t) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const who = entry.anonymous ? "Anonym" : (entry.name || "ohne Namen") + (entry.phone ? " · " + entry.phone : "");
    const paras = [
      `<b>Von:</b> ${e(who)}${entry.contact ? " · <b>möchte kontaktiert werden</b>" : ""}${entry.pray ? " · möchte, dass jemand mit ihr/ihm betet" : ""}`,
      topics.length || own ? `<b>Themen:</b> ${e([...topics, own].filter(Boolean).join(", "))}` : "",
      text ? `<b>Anliegen:</b><br>${e(text).replace(/\n/g, "<br>")}` : "",
      `<span style="font-size:13px;color:#8A867F">Bitte vertraulich behandeln. Alle Anliegen findest du auch im Team-Bereich unter „Gebet“.</span>`,
    ].filter(Boolean);
    const m = simpleMail({ kicker: "Neues Gebetsanliegen", title: entry.anonymous ? "Ein neues Anliegen" : `Anliegen von ${entry.name.split(" ")[0] || "jemandem"}`, paragraphs: paras, button: "Im Team-Bereich öffnen", buttonUrl: SITE + "/admin/" });
    for (const addr of to) await sendMail({ to: addr, name: "Gebetsteam", subject: "🙏 Neues Gebetsanliegen" + (entry.contact ? " – Kontakt gewünscht" : ""), html: m.html, text: m.text, tag: "gebet", bcc: false });
  } catch (err) { console.error("prayer-mail", err); }
  return json({ ok: true });
};
export const config = { path: "/api/prayer" };
