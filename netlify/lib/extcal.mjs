// Kalender von anderen (ICS-Abos): abrufen, zwischenspeichern, in einfache Termine umwandeln
import { store } from "./core.mjs";

const TTL = 3 * 60 * 60 * 1000; // 3 Stunden zwischenspeichern

function unfold(txt) { return txt.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, ""); }
function unesc(v) { return String(v || "").replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1").trim(); }
const pad = (n) => String(n).padStart(2, "0");
function berlin(d) {
  const p = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
  return { date: p.slice(0, 10), time: p.slice(11, 16) };
}
// DTSTART-Zeile → { date, time } (Berliner Zeit); allDay ohne Uhrzeit
function parseDt(params, val) {
  if (!val) return null;
  const v = val.trim();
  if (/VALUE=DATE(?!-)/i.test(params) || /^\d{8}$/.test(v)) return { date: `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`, time: "" };
  const m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z?)$/);
  if (!m) return null;
  if (m[7] === "Z") return berlin(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])));
  // TZID oder „floating“: als Ortszeit nehmen (Kalender in DE sind fast immer Europe/Berlin)
  return { date: `${m[1]}-${m[2]}-${m[3]}`, time: `${m[4]}:${m[5]}` };
}
function addDays(iso, n) { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

export function parseIcs(txt, from, to) {
  const out = [];
  for (const block of unfold(txt).split("BEGIN:VEVENT").slice(1)) {
    const body = block.split("END:VEVENT")[0];
    const f = {};
    for (const line of body.split("\n")) {
      const i = line.indexOf(":"); if (i < 1) continue;
      const head = line.slice(0, i), val = line.slice(i + 1), [name, ...ps] = head.split(";");
      const k = name.toUpperCase();
      if (!(k in f)) f[k] = { params: ps.join(";"), val };
    }
    if (/CANCELLED/i.test(f.STATUS?.val || "")) continue;
    const s = parseDt(f.DTSTART?.params || "", f.DTSTART?.val);
    if (!s) continue;
    const e = parseDt(f.DTEND?.params || "", f.DTEND?.val);
    let endDate = "";
    if (e) { const last = s.time ? e.date : addDays(e.date, -1); if (last > s.date) endDate = last; }
    const base = { uid: unesc(f.UID?.val).slice(0, 120), title: unesc(f.SUMMARY?.val).slice(0, 140) || "(ohne Titel)", place: unesc(f.LOCATION?.val).slice(0, 160),
      link: /^https?:\/\//.test(unesc(f.URL?.val)) ? unesc(f.URL?.val).slice(0, 300) : "", time: s.time, endTime: e && e.date === s.date ? e.time : "" };
    // einfache Wiederholungen (wöchentlich/monatlich/jährlich) aufklappen
    const rr = f.RRULE?.val || "";
    const freq = (rr.match(/FREQ=(\w+)/) || [])[1];
    const until = (rr.match(/UNTIL=(\d{8})/) || [])[1];
    let count = parseInt((rr.match(/COUNT=(\d+)/) || [])[1] || "0", 10) || 0;
    const interval = parseInt((rr.match(/INTERVAL=(\d+)/) || [])[1] || "1", 10) || 1;
    const stop = until ? `${until.slice(0, 4)}-${until.slice(4, 6)}-${until.slice(6, 8)}` : to;
    let d = s.date, n = 0;
    const span = endDate ? (Date.parse(endDate) - Date.parse(s.date)) / 864e5 : 0;
    while (d <= to && d <= stop && n < 400) {
      if ((endDate ? addDays(d, span) : d) >= from) out.push({ ...base, date: d, endDate: span ? addDays(d, span) : "" });
      n++; if (!freq || (count && n >= count)) break;
      if (freq === "DAILY") d = addDays(d, interval);
      else if (freq === "WEEKLY") d = addDays(d, 7 * interval);
      else if (freq === "MONTHLY") { const x = new Date(d + "T12:00:00Z"); x.setUTCMonth(x.getUTCMonth() + interval); d = x.toISOString().slice(0, 10); }
      else if (freq === "YEARLY") d = String(+d.slice(0, 4) + interval) + d.slice(4);
      else break;
    }
  }
  return out;
}

export async function loadExtCals() {
  const st = await store("settings");
  return (await st.get("extcals", { type: "json" })) || [];
}
export async function saveExtCals(list) {
  await (await store("settings")).setJSON("extcals", list);
}

// Alle abonnierten Kalender holen (mit Zwischenspeicher). force = sofort neu laden.
export async function extEvents(force = false) {
  const cals = await loadExtCals();
  if (!cals.length) return { events: [], status: [] };
  const st = await store("settings");
  const y = new Date().getFullYear(), from = `${y - 1}-01-01`, to = `${y + 2}-12-31`;
  const events = [], status = [];
  await Promise.all(cals.map(async (c) => {
    const key = "extcache/" + c.id;
    let cache = await st.get(key, { type: "json" });
    if (force || !cache || Date.now() - cache.at > TTL) {
      try {
        const url = c.url.replace(/^webcal:/i, "https:");
        const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 8000);
        const r = await fetch(url, { signal: ctl.signal, headers: { "user-agent": "POWERHOUSE-Kalender/1.0" } }); clearTimeout(t);
        if (!r.ok) throw new Error("HTTP " + r.status);
        const txt = await r.text();
        if (!/BEGIN:VCALENDAR/i.test(txt)) throw new Error("kein Kalender");
        cache = { at: Date.now(), events: parseIcs(txt, from, to), error: "" };
      } catch (err) {
        cache = { at: Date.now(), events: cache?.events || [], error: String(err.message || err).slice(0, 120) };
      }
      await st.setJSON(key, cache);
    }
    status.push({ id: c.id, count: cache.events.length, at: cache.at, error: cache.error });
    cache.events.forEach((e) => events.push({ ...e, cal: c.id, org: c.name, color: c.color }));
  }));
  return { events, status };
}
