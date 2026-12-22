// GET /api/team-kalender.ics?k=GEHEIM – Team-Kalender zum Abonnieren (Google, Apple, Outlook)
import { checkIcalKey, loadTeamItems, loadEvents, loadUsers, REMIND_MIN } from "../lib/core.mjs";

const esc = (s) => String(s ?? "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const d8 = (d) => d.replace(/-/g, "");
const t6 = (t) => t.replace(":", "") + "00";
const nextDay = (d) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };
// Zeilen über 75 Zeichen umbrechen (iCal-Regel)
const fold = (line) => { const out = []; let s = line; while (s.length > 74) { out.push(s.slice(0, 74)); s = " " + s.slice(74); } out.push(s); return out.join("\r\n"); };

function vevent({ uid, title, date, endDate, time, endTime, place, desc, stamp, alarm }) {
  const L = ["BEGIN:VEVENT", "UID:" + uid + "@powerhouseministries.de", "DTSTAMP:" + stamp, "SUMMARY:" + esc(title)];
  if (time) {
    L.push("DTSTART;TZID=Europe/Berlin:" + d8(date) + "T" + t6(time));
    const end = endTime && endTime > time ? endTime : null;
    if (end) L.push("DTEND;TZID=Europe/Berlin:" + d8(endDate || date) + "T" + t6(end));
    else L.push("DURATION:PT2H");
  } else {
    L.push("DTSTART;VALUE=DATE:" + d8(date), "DTEND;VALUE=DATE:" + d8(nextDay(endDate || date)));
  }
  if (place) L.push("LOCATION:" + esc(place));
  if (desc) L.push("DESCRIPTION:" + esc(desc));
  // Erinnerung direkt im Handy-Kalender (z. B. "-PT60M")
  if (alarm) L.push("BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:" + esc(title), "TRIGGER:" + alarm, "END:VALARM");
  L.push("END:VEVENT");
  return L.map(fold).join("\r\n");
}

export default async (req) => {
  const k = new URL(req.url).searchParams.get("k");
  if (!(await checkIcalKey(k))) return new Response("Nicht gefunden", { status: 404 });

  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  const users = await loadUsers();
  const nameOf = (id) => id === "alle" ? "Alle" : (users.find((u) => u.id === id)?.name || "");
  const items = [];

  for (const c of await loadTeamItems("cal/")) {
    items.push(vevent({ uid: c.id, title: c.type === "Extern" && c.org ? `${c.title} (${c.org})` : `${c.title}`, date: c.date, endDate: c.endDate, time: c.time, endTime: c.endTime, place: c.place, stamp,
      desc: [c.type + (c.thema ? ": " + c.thema : ""), nameOf(c.who) && "Verantwortlich: " + nameOf(c.who), c.note, c.ziel && "Ziel: " + c.ziel, c.team && "Team: " + c.team, !c.place && !c.time ? "Ort & Uhrzeit folgen" : ""].filter(Boolean).join("\n"), alarm: REMIND_MIN[c.remind] ? "-PT" + REMIND_MIN[c.remind] + "M" : "" }));
  }
  for (const e of await loadEvents()) {
    items.push(vevent({ uid: "ev-" + e.id, title: "POWERHOUSE: " + e.title, date: e.date, time: e.time, endTime: e.endTime, place: [e.place, e.address].filter(Boolean).join(", "), stamp,
      desc: e.subtitle || "", alarm: "-P1D" }));
  }
  for (const t of await loadTeamItems("task/")) {
    if (!t.due || t.status === "erledigt") continue;
    items.push(vevent({ uid: "task-" + t.id, title: "Aufgabe fällig: " + t.title, date: t.due, stamp,
      desc: ["Zuständig: " + (nameOf(t.assignee) || "Alle"), t.note].filter(Boolean).join("\n"),
      alarm: t.remind === "" || t.remind == null ? "" : (t.remind === "0" ? "PT9H" : "-PT" + (Number(t.remind) * 24 - 9) + "H") }));
  }

  const body = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//POWERHOUSE//Team-Kalender//DE", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "X-WR-CALNAME:POWERHOUSE Team", "X-WR-TIMEZONE:Europe/Berlin", "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H",
    "BEGIN:VTIMEZONE", "TZID:Europe/Berlin",
    "BEGIN:DAYLIGHT", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", "TZNAME:CEST", "DTSTART:19700329T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "END:DAYLIGHT",
    "BEGIN:STANDARD", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "TZNAME:CET", "DTSTART:19701025T030000", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "END:STANDARD",
    "END:VTIMEZONE",
    ...items, "END:VCALENDAR", "",
  ].join("\r\n");
  return new Response(body, { headers: { "content-type": "text/calendar; charset=utf-8", "cache-control": "private, max-age=600", "x-robots-tag": "noindex" } });
};
export const config = { path: "/api/team-kalender.ics" };
