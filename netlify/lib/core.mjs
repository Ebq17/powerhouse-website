// Gemeinsame Helfer für alle POWERHOUSE-Funktionen.
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

/* ── Speicher ─────────────────────────────────────────────────── */
// Lokal (Tests) kann ein In-Memory-Speicher untergeschoben werden.
export async function store(name) {
  if (globalThis.__memStores) return globalThis.__memStores(name);
  const { getStore } = await import("@netlify/blobs");
  return getStore({ name, consistency: "strong" });
}

export async function listKeys(st, prefix) {
  const { blobs } = await st.list(prefix ? { prefix } : {});
  return blobs.map((b) => b.key);
}

// Viele Einträge parallel laden (in Paketen, damit nichts überläuft).
export async function getMany(st, keys) {
  const out = [];
  for (let i = 0; i < keys.length; i += 25) {
    const part = await Promise.all(keys.slice(i, i + 25).map(async (k) => {
      const v = await st.get(k, { type: "json" });
      return v ? { ...v, key: k } : null;
    }));
    out.push(...part.filter(Boolean));
  }
  return out;
}

/* ── Antworten ────────────────────────────────────────────────── */
export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

export async function readBody(req, max = 8_000_000) {
  const text = await req.text();
  if (text.length > max) throw new Error("too_large");
  return JSON.parse(text || "{}");
}

/* ── Texte säubern ────────────────────────────────────────────── */
export const clean = (v, max = 300) => String(v ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, max);
export const oneOf = (v, list, fallback = "") => (list.includes(v) ? v : fallback);
export const rid = (n = 6) => randomBytes(n).toString("hex");

export function ticketCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const b = randomBytes(5);
  return "PH-" + [...b].map((x) => chars[x % chars.length]).join("");
}

/* ── Feste Listen ─────────────────────────────────────────────── */
export const GENDERS = ["Frau", "Mann", "keine Angabe"];
export const AGES = ["unter 16", "16–20", "21–25", "26–30", "31–40", "über 40", "keine Angabe"];
export const MODES = ["frei", "anmeldung", "geschlossen"];
export const TOPICS = [
  "Ängste & Sorgen", "Depression & Niedergeschlagenheit", "Lust & Reinheit", "Beziehungen & Partnerschaft",
  "Familie", "Gesundheit & Heilung", "Finanzen & Arbeit", "Schule, Studium & Prüfungen", "Einsamkeit",
  "Sucht & Abhängigkeit", "Identität & Selbstwert", "Vergebung & Verletzungen", "Trauer & Verlust",
  "Glaube & Nähe zu Gott", "Führung & Entscheidungen", "Familie & Freunde, die Jesus kennenlernen sollen",
];

/* ── Zeit (immer deutsche Zeit) ───────────────────────────────── */
export function berlinNow() {
  // "2026-11-27 17:54:00" → "2026-11-27T17:54"
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(new Date()).replace(" ", "T");
}
export const eventEnd = (e) => `${e.date}T${e.endTime || "23:59"}`;
export const eventStart = (e) => `${e.date}T${e.time || "00:00"}`;
export const isPast = (e, now = berlinNow()) => eventEnd(e) < now;

/* ── Events ───────────────────────────────────────────────────── */
const SEED = [{
  id: "thron-der-gnade-2026-12-04",
  title: "Thron der Gnade",
  subtitle: "Ein Ort der Zuflucht",
  date: "2026-12-04", time: "19:30", endTime: "22:30",
  place: "Bürgerhaus Lerchenberg", address: "Hebbelstraße 2, 55127 Mainz",
  description: "Ein Abend voller Gebet, Lobpreis und Gemeinschaft. Christen aus verschiedenen Gemeinden kommen zusammen, um Jesus zu begegnen.",
  verse: "So lasset uns nun mit Freimütigkeit hinzutreten zum Thron der Gnade, damit wir Barmherzigkeit erlangen und Gnade finden zu rechtzeitiger Hilfe.",
  verseRef: "Hebräer 4,16",
  image: "/images/poster-thron-der-gnade.jpg",
  mode: "frei", capacity: null, published: true,
  createdAt: "2026-11-27T17:00",
}];

export async function loadEvents() {
  const st = await store("events");
  let list = await st.get("all", { type: "json" });
  if (!Array.isArray(list)) { list = SEED; await st.setJSON("all", list); }
  return list;
}
export async function saveEvents(list) {
  const st = await store("events");
  await st.setJSON("all", list);
}

// Belegte Plätze: Personenanzahl steckt im Schlüssel → kein Nachladen nötig.
export async function takenSeats(eventId) {
  const st = await store("registrations");
  const keys = await listKeys(st, `reg/${eventId}/`);
  return keys.reduce((sum, k) => sum + (parseInt(k.split("_").pop(), 10) || 1), 0);
}

export function publicEvent(e, taken) {
  const cap = Number.isFinite(e.capacity) && e.capacity > 0 ? e.capacity : null;
  const left = cap == null ? null : Math.max(0, cap - taken);
  const started = eventStart(e) <= berlinNow();
  let status = e.mode; // frei | anmeldung | geschlossen
  if (e.mode === "anmeldung" && (started || (cap != null && left <= 0))) status = cap != null && left <= 0 ? "ausgebucht" : "geschlossen";
  return {
    id: e.id, title: e.title, subtitle: e.subtitle, date: e.date, time: e.time, endTime: e.endTime,
    place: e.place, address: e.address, description: e.description, verse: e.verse, verseRef: e.verseRef,
    image: e.image, status, capacity: cap, left,
  };
}

/* ── Admin-Login ──────────────────────────────────────────────── */
const env = (k) => (globalThis.Netlify?.env?.get?.(k) ?? process.env[k] ?? "");

export function checkPassword(pw) {
  const real = env("ADMIN_PASSWORD");
  if (!real) return false;
  const a = Buffer.from(String(pw ?? "")), b = Buffer.from(real);
  return a.length === b.length && timingSafeEqual(a, b);
}
const sign = (payload) => createHmac("sha256", env("ADMIN_PASSWORD") + "|powerhouse").update(payload).digest("base64url");
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };

// Token = Daten (wer, Rolle, Version, Ablauf) + Signatur. Haupt-Passwort = Benutzer "root".
export function makeToken({ uid = "root", role = "admin", ver = 0 } = {}, hours = 12) {
  const payload = Buffer.from(JSON.stringify({ u: uid, r: role, v: ver, e: Date.now() + hours * 3600_000 })).toString("base64url");
  return payload + "." + sign(payload);
}
function readToken(token) {
  if (!env("ADMIN_PASSWORD") || typeof token !== "string") return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig || !safeEq(sign(payload), sig)) return null;
  try { const d = JSON.parse(Buffer.from(payload, "base64url").toString()); return d && d.e > Date.now() ? d : null; } catch { return null; }
}
export const checkToken = (token) => !!readToken(token);

// Liefert die angemeldete Person – oder null. Gesperrte/gelöschte Konten fliegen sofort raus.
export async function session(token) {
  const t = readToken(token);
  if (!t) return null;
  if (t.u === "root") return { id: "root", name: "Admin", role: "admin", root: true };
  const u = (await loadUsers()).find((x) => x.id === t.u);
  if (!u || !u.active || (u.ver || 0) !== t.v) return null;
  return { id: u.id, name: u.name, role: u.role, mustChange: !!u.mustChange };
}

/* ── Team-Konten ──────────────────────────────────────────────── */
export const ROLES = ["admin", "team", "lesen"];
export const ROLE_LABEL = { admin: "Admin", team: "Bearbeiten", lesen: "Nur ansehen" };

// Inhalte für „Vision & Zuständigkeiten“ (übernommen aus Notion, im Team-Bereich durch Admins änderbar)
export const DEFAULT_CONTENT = {
  vision: {
    was: "Powerhouse ist keine Kirche. Wir sind eine Gebetsbewegung, die Christen aus verschiedenen Gemeinden zusammenbringt: um gemeinsam für Mainz und Wiesbaden einzustehen, Gemeinschaft zu haben und im Glauben zu wachsen.",
    geschichte: "Alles fing damit an, dass wir im Gebet für andere Menschen eingestanden sind. Aus diesem Einstehen ist der Name entstanden: POWERHOUSE, ein Haus voller Kraft durch Gebet.",
    satz: "Christen aus verschiedenen Gemeinden kommen zusammen, stehen im Gebet für Mainz und Wiesbaden ein und haben Gemeinschaft. Daraus wachsen Schulungen und missionarische Arbeit.",
    reflexion: "Was hat Gott bewegt? Wo haben wir Frucht gesehen?\nWas lief gut und soll bleiben?\nWas machen wir beim nächsten Mal besser?\nWer braucht Dank, wer braucht Unterstützung?",
  },
  leads: [
    { name: "Stephan", titel: "Schulungen · Ablauf · Social Media", aufgaben: "Plant und leitet die Schulungen fürs Team\nLegt den Ablauf der Events fest: wer macht was und wann\nVerantwortet Social Media: Instagram, TikTok & Co. Sorgt dafür, dass regelmäßig Inhalte kommen", color: "#2F5D8A" },
    { name: "Hilary", titel: "Gebet · Finanzen", aufgaben: "Trägt den Gebetsteil und sammelt die Gebetsanliegen\nVerantwortet die Finanzen: Einnahmen, Ausgaben, Kollekte\nBehält das Budget im Blick", color: "#7A4FA0" },
    { name: "Evelyn", titel: "Organisation · Sekretariat", aufgaben: "Hat den Überblick über alle laufenden Aufgaben\nÜbernimmt das Sekretariat: Protokolle, Termine, Infos weitergeben\nAchtet darauf, dass Aufgaben erledigt werden", color: "#1F7A4D" },
    { name: "Emmanuel", titel: "Überblick · Musik · Sound", aufgaben: "Hält das Team und alle Bereiche zusammen\nPlant die Events mit\nVerantwortet Musik und Sound\nAnsprechpartner im Team, wenn etwas hängt", color: "#B26B00" },
  ],
  gemeinsam: "Räume anfragen, Leute und Gemeinden einladen und den Ablauf gemeinsam tragen. Jeder bringt sich ein, am Ende ziehen wir es zusammen durch. Wenn jemand von außen fragt, wer hinter POWERHOUSE steht: Nennt euch gerne selbst, denn wir machen das zusammen.",
};
export async function loadContent() {
  const c = await (await store("team")).get("content", { type: "json" });
  return { ...DEFAULT_CONTENT, ...(c || {}), vision: { ...DEFAULT_CONTENT.vision, ...(c?.vision || {}) } };
}
export function hashPw(pw) {
  const salt = randomBytes(16);
  return "s1$" + salt.toString("base64url") + "$" + scryptSync(String(pw), salt, 32).toString("base64url");
}
export function verifyPw(pw, stored) {
  const [v, salt, hash] = String(stored || "").split("$");
  if (v !== "s1" || !salt || !hash) return false;
  return safeEq(scryptSync(String(pw ?? ""), Buffer.from(salt, "base64url"), 32).toString("base64url"), hash);
}
export async function loadUsers() {
  const list = await (await store("team")).get("users", { type: "json" });
  return Array.isArray(list) ? list : [];
}
export async function saveUsers(list) { await (await store("team")).setJSON("users", list); }
export const publicUser = (u) => ({ id: u.id, name: u.name, username: u.username, bereich: u.bereich || "", role: u.role, active: !!u.active, color: u.color || "", phone: u.phone || "" });
// Handynummer → internationales Format ohne + (für WhatsApp), z. B. 0151… → 49151…
export const normPhone = (p) => { let d = String(p || "").replace(/[^\d+]/g, ""); if (d.startsWith("+")) d = d.slice(1); else if (d.startsWith("00")) d = d.slice(2); else if (d.startsWith("0")) d = "49" + d.slice(1); return /^\d{8,15}$/.test(d) ? d : ""; };

/* ── Push-Benachrichtigungen (kostenlos, wie bei einer App) ───── */
export async function vapidKeys() {
  const st = await store("team");
  let k = await st.get("vapid", { type: "json" });
  if (!k?.publicKey) {
    const wpm = await import("web-push"); const wp = wpm.default || wpm;
    k = wp.generateVAPIDKeys();
    await st.setJSON("vapid", k);
  }
  return k;
}
const subKey = (uid, endpoint) => `push/${uid}/` + createHmac("sha256", "ep").update(endpoint).digest("hex").slice(0, 24);
export async function savePushSub(uid, sub, ua) {
  if (!sub?.endpoint || !/^https:\/\//.test(sub.endpoint) || !sub.keys?.p256dh || !sub.keys?.auth) return false;
  await (await store("team")).setJSON(subKey(uid, sub.endpoint), { sub: { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } }, ua: String(ua || "").slice(0, 160), at: new Date().toISOString() });
  return true;
}
export async function removePushSub(uid, endpoint) { await (await store("team")).delete(subKey(uid, String(endpoint || ""))); }
export async function pushCount(uid) { return (await listKeys(await store("team"), `push/${uid}/`)).length; }

// Schickt eine Benachrichtigung an alle Geräte der angegebenen Personen. Tote Geräte werden entfernt.
export async function sendPush(uids, payload) {
  const ids = [...new Set(uids)].filter(Boolean);
  if (!ids.length) return 0;
  const wpm = await import("web-push"); const wp = wpm.default || wpm;
  const k = await vapidKeys();
  wp.setVapidDetails("mailto:info@powerhouseministries.de", k.publicKey, k.privateKey);
  const st = await store("team");
  let sent = 0;
  for (const uid of ids) {
    for (const key of await listKeys(st, `push/${uid}/`)) {
      const rec = await st.get(key, { type: "json" });
      if (!rec?.sub) continue;
      try { await wp.sendNotification(rec.sub, JSON.stringify(payload), { TTL: 6 * 3600, urgency: "normal" }); sent++; }
      catch (e) { if (e.statusCode === 404 || e.statusCode === 410) await st.delete(key); }
    }
  }
  return sent;
}
// Wer ist gemeint? "alle" = alle aktiven Konten (+ Haupt-Admin)
export async function recipients(who, exclude) {
  const users = (await loadUsers()).filter((u) => u.active);
  const ids = who === "alle" || !who ? [...users.map((u) => u.id), "root"] : [who];
  return ids.filter((id) => id !== exclude);
}

/* ── Google-Drive-Brücke (Apps Script) ────────────────────────── */
export const driveConfigured = () => !!(env("GDRIVE_BRIDGE_URL") && env("GDRIVE_BRIDGE_SECRET"));

// Schickt eine Datei an die Apps-Script-Web-App, die sie in Google Drive ablegt.
export async function driveSend({ kind = "upload", folder = "Sonstiges", name, mimeType, base64, description = "" }) {
  if (!driveConfigured()) return { ok: false, error: "nicht_eingerichtet" };
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 9000);
  try {
    const res = await fetch(env("GDRIVE_BRIDGE_URL"), {
      method: "POST", redirect: "follow", signal: ctrl.signal,
      headers: { "content-type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ secret: env("GDRIVE_BRIDGE_SECRET"), kind, folder, name, mimeType, data: base64, description }),
    });
    const text = await res.text();
    let d; try { d = JSON.parse(text); } catch { return { ok: false, error: "antwort_" + res.status }; }
    return d.ok ? { ok: true, id: d.id, url: d.url } : { ok: false, error: d.error || "fehler" };
  } catch (e) {
    return { ok: false, error: e.name === "AbortError" ? "zeitueberschreitung" : "verbindung" };
  } finally { clearTimeout(t); }
}

/* ── Dokumente ────────────────────────────────────────────────── */
export const DOC_CATS = ["Vision & Leitbild", "Glaubensgrundlagen", "Finanzen & Belege", "Ordnung & Protokolle", "Events", "Team & Dienste", "Sonstiges"];
export const DEFAULT_LINKS = [
  { id: "l1", title: "Vision 2027–2036", cat: "Vision & Leitbild", desc: "Wo wir in 2, 4, 5 und 10 Jahren stehen wollen", url: "https://docs.google.com/document/d/1Fezo7lXtPDnyyyx9xO-e7MivMq-4rl_dDIYFF49aRs8/edit" },
  { id: "l2", title: "Glaubensgrundlagen", cat: "Glaubensgrundlagen", desc: "Was wir gemeinsam glauben", url: "https://docs.google.com/document/d/1yIRYJagAIPFiOz95Fpj5mACh8pMJA3zG9ReGIjFZDuM/edit" },
  { id: "l3", title: "Finanzplan", cat: "Finanzen & Belege", desc: "Budget, Einzahlungen, Ausgaben, Kontostand", url: "https://docs.google.com/spreadsheets/d/18t7TBC-ULElZyZZwwacqvqNx4gd-eg1hIG8GtRUvDaY/edit" },
  { id: "l4", title: "Ordnung & Transparenz", cat: "Ordnung & Protokolle", desc: "Leitung, Finanzregeln, Datenschutz, Beschlüsse", url: "https://docs.google.com/document/d/1w_ocZsMg7Xm_wEKmhmdk3iTguMJy6ECNotfC9QJjeS8/edit" },
  { id: "l5", title: "Google-Drive-Ordner", cat: "Sonstiges", desc: "Die komplette POWERHOUSE-Zentrale in Google Drive", url: "https://drive.google.com/drive/folders/1aGIdIJi1qa_mNZW-WTjChJ4Io1FROiaY" },
];

/* ── Aufgaben & Team-Kalender ─────────────────────────────────── */
export const TASK_STATUS = ["offen", "in_arbeit", "erledigt"];
export const TASK_AREAS = ["Social Media", "Schulungen & Ablauf", "Gebet", "Finanzen", "Organisation", "Musik & Sound", "Räume & Einladungen", "Sonstiges"];
export const CAL_TYPES = ["Gebet", "Lehre", "Event", "Treffen", "Planung", "Schulung", "Probe", "Deadline", "Entfällt", "Sonstiges"];
export const TASK_REMIND = ["", "0", "1", "3", "7"];        // Tage vor Fälligkeit, morgens um 9
export const CAL_REMIND = ["", "1h", "3h", "1d", "3d", "1w"]; // vor Beginn
export const REMIND_MIN = { "1h": 60, "3h": 180, "1d": 1440, "3d": 4320, "1w": 10080 };

// Vorlagen: Aufgaben rückwärts ab dem Datum (Tage relativ zum Event-Tag)
export const TEMPLATES = {
  event: { name: "Groß-Event", steps: [
    [-56, "Raum anfragen und buchen", "Räume & Einladungen"], [-49, "Thema, Ablauf-Idee und Sprecher festlegen", "Organisation"],
    [-42, "Budget planen", "Finanzen"], [-35, "Flyer & Poster gestalten", "Social Media"], [-28, "Event auf Social Media ankündigen", "Social Media"],
    [-28, "Gemeinden, Gäste und Partner einladen", "Räume & Einladungen"], [-21, "Lobpreis-Setlist festlegen", "Musik & Sound"],
    [-21, "Technik & Sound planen, Equipment prüfen", "Musik & Sound"], [-14, "Helfer einteilen (Media, Einlass, Gebet)", "Schulungen & Ablauf"],
    [-14, "Gebetsteam und Gebetspunkte vorbereiten", "Gebet"], [-10, "Ablaufplan (Minutenplan) erstellen", "Schulungen & Ablauf"],
    [-7, "Lobpreis-Probe", "Musik & Sound"], [-7, "Countdown-Posts und Stories", "Social Media"], [-3, "Folien in ProPresenter vorbereiten", "Musik & Sound"],
    [-2, "Kollekte vorbereiten (QR-Codes, Körbe)", "Finanzen"], [-1, "Aufbau und Soundcheck", "Musik & Sound"],
    [2, "Danke-Post mit Fotos", "Social Media"], [3, "Kollekte abrechnen", "Finanzen"], [7, "Nachbesprechung und Protokoll", "Organisation"],
  ] },
  lobpreis: { name: "Lobpreisabend", steps: [
    [-28, "Ort und Termin fix machen", "Räume & Einladungen"], [-21, "Ankündigung auf Social Media", "Social Media"], [-14, "Setlist festlegen", "Musik & Sound"],
    [-14, "Leute persönlich einladen", "Räume & Einladungen"], [-7, "Probe", "Musik & Sound"], [-5, "Gebetspunkte vorbereiten", "Gebet"],
    [-2, "Folien vorbereiten", "Musik & Sound"], [-1, "Technik aufbauen", "Musik & Sound"], [2, "Danke-Post", "Social Media"],
  ] },
  schulung: { name: "Schulung", steps: [
    [-21, "Inhalte und Ziel der Schulung festlegen", "Schulungen & Ablauf"], [-14, "Teilnehmer einladen", "Schulungen & Ablauf"],
    [-10, "Raum / Online-Link organisieren", "Organisation"], [-3, "Unterlagen vorbereiten", "Schulungen & Ablauf"], [3, "Feedback einsammeln", "Schulungen & Ablauf"],
  ] },
};
// Welcher Bereich gehört standardmäßig zu wem (Benutzername)
export const AREA_OWNER = { "Social Media": "stephan", "Schulungen & Ablauf": "stephan", "Gebet": "hilary", "Finanzen": "hilary", "Organisation": "evelyn", "Musik & Sound": "emmanuel" };

export async function loadTeamItems(prefix) {
  const st = await store("team");
  return getMany(st, await listKeys(st, prefix));
}

// Geheimer Abo-Link für Handy-Kalender (Google, Apple, Outlook).
export async function icalKey(renew = false) {
  const st = await store("team");
  let k = renew ? "" : await st.get("icalKey", { type: "text" });
  if (!k) { k = rid(18); await st.set("icalKey", k); }
  return k;
}
export async function checkIcalKey(k) {
  const real = await (await store("team")).get("icalKey", { type: "text" });
  return !!real && typeof k === "string" && safeEq(k, real);
}

// Komplett-Sicherung aller Website-Daten (ohne Dateiinhalte, ohne Passwörter).
export async function buildBackup() {
  const events = await loadEvents();
  const pst = await store("prayers"); const prayers = await getMany(pst, await listKeys(pst, "p/"));
  const rst = await store("registrations"); const registrations = await getMany(rst, await listKeys(rst, "reg/"));
  const dst = await store("docs"); const docs = await getMany(dst, await listKeys(dst, "meta/"));
  const links = (await (await store("settings")).get("links", { type: "json" })) || DEFAULT_LINKS;
  const team = (await loadUsers()).map(publicUser);
  const tasks = await loadTeamItems("task/");
  const calendar = await loadTeamItems("cal/");
  const projects = await loadTeamItems("proj/");
  return { createdAt: new Date().toISOString(), site: "powerhouseministries.de", events, prayers, registrations, docs, links, team, tasks, calendar, projects };
}
