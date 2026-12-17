// Stündlich: Erinnerungen als Push-Benachrichtigung aufs Handy
// - 7 Uhr: Morgen-Übersicht pro Person (heute fällig, überfällig, Termine heute)
// - ab 9 Uhr: Aufgaben-Erinnerung X Tage vor Fälligkeit
// - Termine: X Stunden/Tage vor Beginn
import { store, berlinNow, loadUsers, loadTeamItems, loadEvents, sendPush, REMIND_MIN } from "../lib/core.mjs";

const URL_ = "/admin/";
const dmy = (d) => d.split("-").reverse().join(".");
const addDays = (iso, n) => { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// Minuten zwischen zwei Berliner Zeitpunkten "YYYY-MM-DDTHH:MM"
const minutes = (a, b) => (Date.parse(b + ":00Z") - Date.parse(a + ":00Z")) / 60000;

export async function runReminders(now = berlinNow()) {
  const today = now.slice(0, 10), hour = Number(now.slice(11, 13));
  const st = await store("team");
  const once = async (key) => { if (await st.get("sent/" + key, { type: "text" })) return false; await st.set("sent/" + key, now); return true; };
  const users = (await loadUsers()).filter((u) => u.active);
  const allIds = [...users.map((u) => u.id), "root"];
  const to = (who) => (who === "alle" || !who ? allIds : [who]);
  const tasks = (await loadTeamItems("task/")).filter((t) => t.status !== "erledigt");
  const cal = await loadTeamItems("cal/");
  const log = [];

  // 1) Morgen-Übersicht um 7 Uhr
  if (hour === 7 && (await once("morning/" + today))) {
    const events = (await loadEvents()).filter((e) => e.date === today);
    for (const uid of allIds) {
      const mine = tasks.filter((t) => t.assignee === uid || t.assignee === "alle");
      const due = mine.filter((t) => t.due === today).length, late = mine.filter((t) => t.due && t.due < today).length;
      const appts = cal.filter((c) => c.date <= today && today <= (c.endDate || c.date) && (c.who === "alle" || c.who === uid)).length + events.length;
      if (!due && !late && !appts) continue;
      const name = users.find((u) => u.id === uid)?.name || "";
      const parts = [due && `${due} Aufgabe${due > 1 ? "n" : ""} heute fällig`, late && `${late} überfällig`, appts && `${appts} Termin${appts > 1 ? "e" : ""} heute`].filter(Boolean);
      await sendPush([uid], { title: "☀️ Guten Morgen" + (name ? ", " + name : ""), body: parts.join(" · "), url: URL_, tag: "morning" });
      log.push("morning " + uid);
    }
  }

  // 2) Aufgaben X Tage vorher (ab 9 Uhr, einmalig)
  if (hour >= 9 && hour <= 20) {
    for (const t of tasks) {
      if (!t.due || t.remind === "" || t.remind == null) continue;
      const day = addDays(t.due, -Number(t.remind));
      if (day !== today) continue;
      if (!(await once(`task/${t.id}/${t.due}/${t.remind}`))) continue;
      const when = t.remind === "0" ? "heute fällig" : t.remind === "1" ? "morgen fällig" : `fällig am ${dmy(t.due)}`;
      await sendPush(to(t.assignee), { title: "⏰ Aufgabe " + when, body: t.title, url: URL_ + "#task=" + t.id, tag: "task-" + t.id });
      log.push("task " + t.id);
    }
    // überfällige Aufgaben: einmal pro Tag um 9 Uhr nachhaken
    if (hour === 9) for (const t of tasks.filter((x) => x.due && x.due < today)) {
      if (!(await once(`late/${t.id}/${today}`))) continue;
      await sendPush(to(t.assignee), { title: "⚠️ Überfällig seit " + dmy(t.due), body: t.title + " – bitte erledigen oder neues Datum setzen", url: URL_ + "#task=" + t.id, tag: "task-" + t.id });
      log.push("late " + t.id);
    }
  }

  // 3) Termine X vor Beginn
  for (const c of cal) {
    const off = REMIND_MIN[c.remind];
    if (!off) continue;
    const start = `${c.date}T${c.time || "08:00"}`;
    const left = minutes(now, start);
    if (left < 0 || left > off) continue;
    if (!(await once(`cal/${c.id}/${c.date}/${c.time}/${c.remind}`))) continue;
    const rel = left < 120 ? "gleich" : left < 1440 ? "heute" : left < 2880 ? "morgen" : "am " + dmy(c.date);
    await sendPush(to(c.who), { title: "📅 " + rel[0].toUpperCase() + rel.slice(1) + ": " + c.title, body: (c.time ? c.time + " Uhr" : "ganztägig") + (c.place ? " · " + c.place : ""), url: URL_ + "#cal=" + c.id, tag: "cal-" + c.id });
    log.push("cal " + c.id);
  }

  // Alte Merker (älter als 40 Tage) aufräumen, einmal pro Nacht
  if (hour === 3) {
    const { blobs } = await st.list({ prefix: "sent/" });
    for (const b of blobs) { const v = await st.get(b.key, { type: "text" }); if (v && v.slice(0, 10) < addDays(today, -40)) await st.delete(b.key); }
  }
  return log;
}

export default async () => { await runReminders(); };
export const config = { schedule: "0 * * * *" };
