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
// Erst ab diesem Tag auf der Website sichtbar (leer = sofort)
export const isVisible = (e, now = berlinNow()) => e.published !== false && (!e.showFrom || now.slice(0, 10) >= e.showFrom);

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

/* ── Entwurf: Änderungen an Events gehen erst live, wenn ein Admin „Live schalten“ klickt ── */
// Entwurf = { events: [...], regDeletes: [eventId, ...], updatedAt, updatedBy }
export async function loadDraft() {
  const st = await store("events");
  const d = await st.get("draft", { type: "json" });
  return d && Array.isArray(d.events) ? d : null;
}
export async function loadDraftEvents() {
  const d = await loadDraft();
  return d ? d.events : await loadEvents();
}
export async function saveDraft(events, by = "", regDeletes) {
  const st = await store("events");
  const old = await loadDraft();
  await st.setJSON("draft", { events, regDeletes: regDeletes || old?.regDeletes || [], updatedAt: new Date().toISOString(), updatedBy: by });
}
export async function discardDraft() {
  const st = await store("events");
  await st.delete("draft");
}
// Was ist im Entwurf anders als live?
export function draftChanges(live, draft) {
  if (!draft) return [];
  const L = new Map(live.map((e) => [e.id, e])), out = [];
  const strip = (e) => JSON.stringify({ ...e, updatedAt: "", createdAt: "" });
  for (const e of draft.events) {
    const o = L.get(e.id);
    if (!o) out.push({ id: e.id, title: e.title, kind: "neu" });
    else if (strip(o) !== strip(e)) out.push({ id: e.id, title: e.title, kind: "geändert" });
  }
  const D = new Set(draft.events.map((e) => e.id));
  for (const e of live) if (!D.has(e.id)) out.push({ id: e.id, title: e.title, kind: "gelöscht" });
  return out;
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
  const deadlinePassed = !!e.regUntil && `${e.regUntil}T23:59` < berlinNow();
  let status = e.mode; // frei | anmeldung | geschlossen
  if (e.mode === "anmeldung" && (started || deadlinePassed || (cap != null && left <= 0))) status = cap != null && left <= 0 ? "ausgebucht" : "geschlossen";
  return {
    id: e.id, title: e.title, subtitle: e.subtitle, date: e.date, time: e.time, endTime: e.endTime,
    place: e.place, address: e.address, description: e.description, verse: e.verse, verseRef: e.verseRef,
    image: e.image, status, capacity: cap, left, regUntil: e.regUntil || "", info: e.info || "",
    who: e.who || "alle", ageMin: e.ageMin || null, ageMax: e.ageMax || null,
    price: e.price || 0, payNote: e.payNote || "", payPaypal: e.payPaypal !== false, payBank: e.payBank !== false,
  };
}

/* ── Admin-Login ──────────────────────────────────────────────── */
export const env = (k) => (globalThis.Netlify?.env?.get?.(k) ?? process.env[k] ?? "");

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
  { id: "l1", title: "Vision 2027–2036", cat: "Vision & Leitbild", desc: "Wo wir in 2, 4, 5 und 10 Jahren stehen wollen", url: "https://drive.google.com/file/d/1fegMce4n4GhZd5Ozr9RABOi2fO1qA-xY/view" },
  { id: "l2", title: "Glaubensgrundlagen", cat: "Glaubensgrundlagen", desc: "Was wir gemeinsam glauben", url: "https://drive.google.com/file/d/1-HgHa5-VdTXfvcb1bezmcox34hhQTYd1/view" },
  { id: "l3", title: "Finanzplan", cat: "Finanzen & Belege", desc: "Budget, Einzahlungen, Ausgaben, Kontostand", url: "https://drive.google.com/file/d/1NwsUFa0Px7pIwhpxyGPq92bx6RNKi7KL/view" },
  { id: "l4", title: "Ordnung & Transparenz", cat: "Ordnung & Protokolle", desc: "Leitung, Finanzregeln, Datenschutz, Beschlüsse", url: "https://drive.google.com/file/d/1f-IN98F5f3pnO5DI_-x3bQUVVUbFCNaT/view" },
  { id: "l5", title: "Google-Drive-Ordner", cat: "Sonstiges", desc: "Die komplette POWERHOUSE-Zentrale in Google Drive", url: "https://drive.google.com/drive/folders/1FN-V9kfcOioiw99FehU_qf8BG6wzq_my" },
];

/* ── Aufgaben & Team-Kalender ─────────────────────────────────── */
export const TASK_STATUS = ["offen", "in_arbeit", "erledigt"];
export const TASK_AREAS = ["Social Media", "Schulungen & Ablauf", "Gebet", "Finanzen", "Organisation", "Musik & Sound", "Räume & Einladungen", "Sonstiges"];
export const CAL_TYPES = ["Gebet", "Lehre", "Event", "Treffen", "Planung", "Schulung", "Probe", "Deadline", "Entfällt", "Sonstiges", "Extern"];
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

/* ── Ticket per E-Mail (Brevo) ────────────────────────────────── */
export const SITE = "https://powerhouseministries.de";
export const mailConfigured = () => !!env("BREVO_API_KEY");
// Kopie jeder verschickten Mail an das POWERHOUSE-Postfach (abschaltbar mit MAIL_BCC=aus)
const mailBcc = (to) => { const b = (env("MAIL_BCC") || "powerrhouseministries@gmail.com").trim().toLowerCase(); return b === "aus" || b === (to || "").toLowerCase() ? "" : b; };
const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const WDL = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
const MON = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
export function longDate(d) {
  const [y, m, da] = d.split("-").map(Number);
  return `${WDL[new Date(Date.UTC(y, m - 1, da)).getUTCDay()]}, ${da}. ${MON[m - 1]} ${y}`;
}
export const ticketUrl = (code) => `${SITE}/ticket/?c=${encodeURIComponent(code)}`;
function gcalUrl(ev) {
  const d = ev.date.replace(/-/g, ""), t = (ev.time || "00:00").replace(":", "") + "00";
  const end = ev.endTime ? ev.endTime.replace(":", "") + "00" : String(Math.min(23, parseInt(t.slice(0, 2), 10) + 3)).padStart(2, "0") + t.slice(2);
  const q = new URLSearchParams({ action: "TEMPLATE", text: `POWERHOUSE · ${ev.title}`, dates: `${d}T${t}/${d}T${end}`, ctz: "Europe/Berlin",
    location: [ev.place, ev.address].filter(Boolean).join(", "), details: `Dein Ticket findest du in deiner E-Mail und auf ${SITE}` });
  return "https://calendar.google.com/calendar/render?" + q.toString();
}

export function ticketMail(entry, ev, pay = null) {
  const first = esc(entry.name.split(" ")[0]);
  const place = [ev.place, ev.address].filter(Boolean).join(", ") || "wird rechtzeitig bekannt gegeben";
  const img = ev.image && ev.image.startsWith("/") ? SITE + ev.image : "";
  const deadline = ev.regUntil ? ev.regUntil.split("-").reverse().join(".") : "";
  const row = (k, v) => `<tr><td style="padding:14px 0;border-bottom:1px solid #ECEAE6;font:500 11px/1.4 Arial,sans-serif;letter-spacing:.16em;text-transform:uppercase;color:#8A867F;width:38%;vertical-align:top">${k}</td><td style="padding:14px 0;border-bottom:1px solid #ECEAE6;font:400 15px/1.5 Arial,sans-serif;color:#161616;vertical-align:top">${v}</td></tr>`;
  const btn = (href, label, dark) => `<a href="${esc(href)}" style="display:inline-block;padding:14px 22px;margin:4px;background:${dark ? "#161616" : "#FFFFFF"};color:${dark ? "#FFFFFF" : "#161616"};border:1px solid #161616;font:500 12px/1 Arial,sans-serif;letter-spacing:.16em;text-transform:uppercase;text-decoration:none">${label}</a>`;
  const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>Dein Ticket · ${esc(ev.title)}</title></head>
<body style="margin:0;padding:0;background:#F2F1EF">
<div style="display:none;max-height:0;overflow:hidden">Dein Platz ist gesichert: ${esc(ev.title)} am ${esc(longDate(ev.date))}. Dein Ticket-Code: ${esc(entry.code)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F2F1EF"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#FFFFFF">
  <tr><td style="background:#0B0B0B;padding:22px 32px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
      <td><img src="${SITE}/images/logo.png" width="40" height="40" alt="" style="display:block;border:0"></td>
      <td align="right" style="font:500 12px/1 Arial,sans-serif;letter-spacing:.3em;color:#FFFFFF">POWERHOUSE</td>
    </tr></table></td></tr>
  ${img ? `<tr><td><img src="${esc(img)}" width="600" alt="${esc(ev.title)}" style="display:block;width:100%;height:auto;border:0"></td></tr>` : ""}
  <tr><td style="padding:40px 32px 8px">
    <p style="margin:0 0 10px;font:500 11px/1.4 Arial,sans-serif;letter-spacing:.24em;text-transform:uppercase;color:#1F7A4D">&#10003;&nbsp; Anmeldung bestätigt</p>
    <h1 style="margin:0 0 16px;font:300 30px/1.2 Arial,sans-serif;letter-spacing:.06em;text-transform:uppercase;color:#161616">Hallo ${first}, du bist dabei!</h1>
    <p style="margin:0;font:400 16px/1.7 Arial,sans-serif;color:#4A4743">Schön, dass du kommst. Dein Platz für <b style="color:#161616">${esc(ev.title)}</b> ist gesichert. Zeig dieses Ticket einfach am Eingang, auf dem Handy reicht völlig.</p>
  </td></tr>
  <tr><td style="padding:28px 32px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #161616">
      <tr><td style="padding:20px 24px;border-bottom:1px dashed #161616">
        <p style="margin:0;font:500 11px/1.4 Arial,sans-serif;letter-spacing:.24em;text-transform:uppercase;color:#C8102E">Ticket</p>
        <p style="margin:6px 0 0;font:300 22px/1.3 Arial,sans-serif;letter-spacing:.06em;text-transform:uppercase;color:#161616">${esc(ev.title)}</p>
        ${ev.subtitle ? `<p style="margin:4px 0 0;font:400 14px/1.5 Arial,sans-serif;color:#6E6B66">${esc(ev.subtitle)}</p>` : ""}
      </td></tr>
      <tr><td style="padding:4px 24px 8px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        ${row("Name", esc(entry.name))}${row("Personen", String(entry.persons))}${row("Datum", esc(longDate(ev.date)))}${row("Beginn", esc(ev.time) + " Uhr")}${row("Ort", esc(place))}
        ${ev.info ? row("Wichtig", esc(ev.info)) : ""}
      </table></td></tr>
      <tr><td align="center" style="padding:20px 24px 26px;background:#FAF9F7;border-top:1px dashed #161616">
        <img src="${SITE}/api/qr?c=${encodeURIComponent(entry.code)}" width="148" height="148" alt="QR-Code ${esc(entry.code)}" style="display:block;border:0;margin:0 auto 12px">
        <p style="margin:0;font:500 11px/1.4 Arial,sans-serif;letter-spacing:.24em;text-transform:uppercase;color:#8A867F">Ticket-Code</p>
        <p style="margin:4px 0 0;font:500 26px/1.2 'Courier New',monospace;letter-spacing:.12em;color:#161616">${esc(entry.code)}</p>
      </td></tr>
    </table>
  </td></tr>
  ${pay ? payMailBlock(pay, entry) : ""}
  <tr><td align="center" style="padding:0 28px 32px">${btn(ticketUrl(entry.code), "Ticket online ansehen", true)}${btn(gcalUrl(ev), "In den Kalender", false)}</td></tr>
  <tr><td style="padding:0 32px 36px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F2F1EF"><tr><td style="padding:20px 22px;font:400 14px/1.7 Arial,sans-serif;color:#4A4743">
    <b style="color:#161616">Gut zu wissen</b><br>
    ${ev.address ? "" : "Die genaue Adresse schicken wir dir rechtzeitig vor dem Event per E-Mail.<br>"}
    Du kannst doch nicht? Antworte einfach auf diese E-Mail, dann geben wir deinen Platz weiter.${deadline ? `<br>Freunde mitbringen? Anmeldung noch bis ${esc(deadline)} auf powerhouseministries.de.` : ""}
  </td></tr></table></td></tr>
  <tr><td style="background:#0B0B0B;padding:28px 32px" align="center">
    <p style="margin:0 0 10px;font:400 14px/1.6 Georgia,serif;font-style:italic;color:#FFFFFF">„Ich habe dich je und je geliebt.“ <span style="font-style:normal;color:#9A968F">Jeremia 31,3</span></p>
    <p style="margin:0;font:400 12px/1.8 Arial,sans-serif;color:#9A968F"><a href="https://www.instagram.com/__powerhousee/" style="color:#FFFFFF;text-decoration:none">Instagram @__powerhousee</a> &nbsp;·&nbsp; <a href="${SITE}" style="color:#FFFFFF;text-decoration:none">powerhouseministries.de</a><br>
    POWERHOUSE · Mainz · Du bekommst diese E-Mail, weil du dich zu diesem Event angemeldet hast.</p>
  </td></tr>
</table></td></tr></table></body></html>`;
  const text = `Hallo ${entry.name.split(" ")[0]}, du bist dabei!\n\n${ev.title}\n${longDate(ev.date)}, ${ev.time} Uhr\nOrt: ${place}\nPersonen: ${entry.persons}\nTicket-Code: ${entry.code}\n\nTicket online: ${ticketUrl(entry.code)}\n\nPOWERHOUSE · powerhouseministries.de`;
  return { subject: `Dein Ticket: ${ev.title} · ${ev.date.split("-").reverse().join(".")}`, html, text };
}

export async function sendTicketMail(entry, ev) {
  const key = env("BREVO_API_KEY");
  if (!key || !entry.email) return false;
  const m = ticketMail(entry, ev, payInfo(ev, entry, await loadDonate()));
  const entryMail = entry.email;
  const r = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": key, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      sender: { name: "POWERHOUSE", email: env("MAIL_FROM") || "tickets@powerhouseministries.de" },
      replyTo: { email: env("MAIL_REPLY_TO") || "powerrhouseministries@gmail.com", name: "POWERHOUSE Team" },
      ...(mailBcc(entryMail) ? { bcc: [{ email: mailBcc(entryMail), name: "POWERHOUSE Kopie" }] } : {}),
      to: [{ email: entry.email, name: entry.name }],
      subject: m.subject, htmlContent: m.html, textContent: m.text, tags: ["ticket"],
    }),
  });
  if (!r.ok) { console.error("brevo", r.status, (await r.text()).slice(0, 300)); return false; }
  return true;
}

export async function findTicket(code) {
  if (!/^PH-[A-Z0-9]{5}$/.test(code || "")) return null;
  const st = await store("registrations");
  const keys = await listKeys(st, "reg/");
  const k = keys.find((x) => x.includes(`-${code}_`));
  if (!k) return null;
  const entry = await st.get(k, { type: "json" });
  return entry ? { key: k, entry } : null;
}

/* ── Allgemeiner Mailversand + Willkommens-Mail ───────────────── */
export async function sendMail({ to, name, subject, html, text, tag = "team", bcc = true, replyTo = null }) {
  // Team-Mails (Einladungen, Registrierung, Freigabe) kommen von team@ – tickets@ ist nur für Tickets
  const fromEmail = env("MAIL_FROM_TEAM") || "team@powerhouseministries.de";
  const key = env("BREVO_API_KEY");
  if (!key || !to) return false;
  const entryMail = to;
  let r;
  try { r = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": key, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      sender: { name: "POWERHOUSE Team", email: fromEmail },
      replyTo: replyTo || { email: env("MAIL_REPLY_TO") || "powerrhouseministries@gmail.com", name: "POWERHOUSE Team" },
      ...(bcc && mailBcc(entryMail) ? { bcc: [{ email: mailBcc(entryMail), name: "POWERHOUSE Kopie" }] } : {}),
      to: [{ email: to, name: name || to }], subject, htmlContent: html, textContent: text, tags: [tag],
    }),
  }); } catch (err) { console.error("brevo", err?.message); return false; }
  if (!r.ok) { console.error("brevo", r.status, (await r.text()).slice(0, 300)); return false; }
  return true;
}

export function welcomeMail({ name, email, link, roleLabel, bereich }) {
  const first = esc(String(name).split(" ")[0]);
  const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Willkommen im POWERHOUSE-Team</title></head>
<body style="margin:0;padding:0;background:#F2F1EF">
<div style="display:none;max-height:0;overflow:hidden">Dein Zugang zum POWERHOUSE-Team-Bereich ist fertig. Leg jetzt dein Passwort fest.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F2F1EF"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#FFFFFF">
  <tr><td style="background:#0B0B0B;padding:22px 32px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
    <td><img src="${SITE}/images/logo.png" width="40" height="40" alt="" style="display:block;border:0"></td>
    <td align="right" style="font:500 12px/1 Arial,sans-serif;letter-spacing:.3em;color:#FFFFFF">POWERHOUSE <span style="color:#C8102E">TEAM</span></td></tr></table></td></tr>
  <tr><td style="padding:40px 32px 10px">
    <p style="margin:0 0 10px;font:500 11px/1.4 Arial,sans-serif;letter-spacing:.24em;text-transform:uppercase;color:#C8102E">Dein Zugang ist fertig</p>
    <h1 style="margin:0 0 16px;font:300 30px/1.2 Arial,sans-serif;letter-spacing:.06em;text-transform:uppercase;color:#161616">Willkommen im Team, ${first}!</h1>
    <p style="margin:0;font:400 16px/1.7 Arial,sans-serif;color:#4A4743">Für dich wurde ein Konto im POWERHOUSE-Team-Bereich angelegt. Dort planen wir gemeinsam: Aufgaben, Kalender, Events, Dokumente und unsere Vision, alles an einem Ort.</p>
  </td></tr>
  <tr><td style="padding:24px 32px 8px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #161616">
    <tr><td style="padding:16px 22px;border-bottom:1px solid #ECEAE6;font:500 11px/1.4 Arial,sans-serif;letter-spacing:.16em;text-transform:uppercase;color:#8A867F;width:38%">Anmelden mit</td><td style="padding:16px 22px;border-bottom:1px solid #ECEAE6;font:400 15px/1.5 Arial,sans-serif;color:#161616">${esc(email)}</td></tr>
    <tr><td style="padding:16px 22px;${bereich ? "border-bottom:1px solid #ECEAE6;" : ""}font:500 11px/1.4 Arial,sans-serif;letter-spacing:.16em;text-transform:uppercase;color:#8A867F">Rechte</td><td style="padding:16px 22px;${bereich ? "border-bottom:1px solid #ECEAE6;" : ""}font:400 15px/1.5 Arial,sans-serif;color:#161616">${esc(roleLabel)}</td></tr>
    ${bereich ? `<tr><td style="padding:16px 22px;font:500 11px/1.4 Arial,sans-serif;letter-spacing:.16em;text-transform:uppercase;color:#8A867F;vertical-align:top">Dein Bereich</td><td style="padding:16px 22px;font:400 15px/1.5 Arial,sans-serif;color:#161616">${esc(bereich)}</td></tr>` : ""}
  </table></td></tr>
  <tr><td align="center" style="padding:28px 32px 10px">
    <a href="${esc(link)}" style="display:inline-block;padding:16px 28px;background:#161616;color:#FFFFFF;font:500 13px/1 Arial,sans-serif;letter-spacing:.16em;text-transform:uppercase;text-decoration:none">Passwort festlegen &amp; loslegen</a>
    <p style="margin:14px 0 0;font:400 13px/1.6 Arial,sans-serif;color:#8A867F">Der Link gilt 7 Tage und funktioniert nur einmal.</p>
  </td></tr>
  <tr><td style="padding:20px 32px 36px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F2F1EF"><tr><td style="padding:20px 22px;font:400 14px/1.7 Arial,sans-serif;color:#4A4743">
    <b style="color:#161616">So geht's</b><br>
    1. Auf den Knopf tippen und dein eigenes Passwort wählen.<br>
    2. Danach meldest du dich immer auf <a href="${SITE}/admin/" style="color:#161616">powerhouseministries.de/admin</a> mit deiner E-Mail-Adresse und deinem Passwort an.<br>
    3. Tipp fürs Handy: Seite öffnen, „Zum Home-Bildschirm“ wählen, dann hast du den Team-Bereich wie eine App.<br><br>
    Passwort vergessen? Einfach auf der Anmeldeseite „Passwort vergessen“ antippen.
  </td></tr></table></td></tr>
  <tr><td style="background:#0B0B0B;padding:26px 32px" align="center">
    <p style="margin:0;font:400 12px/1.8 Arial,sans-serif;color:#9A968F">POWERHOUSE · Mainz · <a href="${SITE}" style="color:#FFFFFF;text-decoration:none">powerhouseministries.de</a><br>Du bekommst diese E-Mail, weil du ins POWERHOUSE-Team eingeladen wurdest.</p>
  </td></tr>
</table></td></tr></table></body></html>`;
  const text = `Willkommen im Team, ${String(name).split(" ")[0]}!\n\nFür dich wurde ein Konto im POWERHOUSE-Team-Bereich angelegt.\nAnmelden mit: ${email}\n\nPasswort festlegen (Link gilt 7 Tage): ${link}\n\nDanach: ${SITE}/admin/`;
  return { subject: "Willkommen im POWERHOUSE-Team – dein Zugang ist fertig", html, text };
}

/* ── Kurze Team-Mails im gleichen Design (Registrierung, Freigabe) ── */
export function simpleMail({ kicker, title, paragraphs = [], button, buttonUrl, footer, team = true }) {
  const ps = paragraphs.map((p) => `<p style="margin:0 0 14px;font:400 16px/1.7 Arial,sans-serif;color:#4A4743">${p}</p>`).join("");
  const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:#F2F1EF"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F2F1EF"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#FFFFFF">
  <tr><td style="background:#0B0B0B;padding:22px 32px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
    <td><img src="${SITE}/images/logo.png" width="40" height="40" alt="" style="display:block;border:0"></td>
    <td align="right" style="font:500 12px/1 Arial,sans-serif;letter-spacing:.3em;color:#FFFFFF">POWERHOUSE${team ? ' <span style="color:#C8102E">TEAM</span>' : ""}</td></tr></table></td></tr>
  <tr><td style="padding:40px 32px 16px">
    <p style="margin:0 0 10px;font:500 11px/1.4 Arial,sans-serif;letter-spacing:.24em;text-transform:uppercase;color:#C8102E">${esc(kicker)}</p>
    <h1 style="margin:0 0 18px;font:300 28px/1.25 Arial,sans-serif;letter-spacing:.06em;text-transform:uppercase;color:#161616">${esc(title)}</h1>
    ${ps}
  </td></tr>
  ${button ? `<tr><td align="center" style="padding:8px 32px 36px"><a href="${esc(buttonUrl)}" style="display:inline-block;padding:16px 28px;background:#161616;color:#FFFFFF;font:500 13px/1 Arial,sans-serif;letter-spacing:.16em;text-transform:uppercase;text-decoration:none">${esc(button)}</a></td></tr>` : ""}
  <tr><td style="background:#0B0B0B;padding:24px 32px" align="center"><p style="margin:0;font:400 12px/1.8 Arial,sans-serif;color:#9A968F">POWERHOUSE · Mainz · <a href="${SITE}" style="color:#FFFFFF;text-decoration:none">powerhouseministries.de</a>${footer ? "<br>" + esc(footer) : ""}</p></td></tr>
</table></td></tr></table></body></html>`;
  const text = [title, "", ...paragraphs.map((p) => p.replace(/<[^>]+>/g, "")), button ? `${button}: ${buttonUrl}` : ""].join("\n");
  return { html, text };
}
export const adminInbox = () => env("ADMIN_NOTIFY_EMAIL") || "powerrhouseministries@gmail.com";

/* ── Teilnahmebeitrag: PayPal & Überweisung mit Verwendungszweck ── */
export async function loadDonate() {
  return (await (await store("settings")).get("donate", { type: "json" })) || {};
}
const DEFAULT_PAYPAL_LINK = "https://www.paypal.com/qrcodes/p2pqrc/3P5CPM2BR7JDU";
export const euro = (n) => Number(n).toFixed(2).replace(".", ",") + " €";
export function payInfo(ev, entry, donate = {}) {
  const price = Number(ev.price) || 0;
  if (price <= 0) return null;
  const persons = Math.max(1, parseInt(entry?.persons, 10) || 1);
  const amount = Math.round(price * persons * 100) / 100;
  const purpose = `${ev.title} ${entry?.code || ""} ${entry?.name || ""}`.replace(/[^\p{L}\p{N} .,\-+/]/gu, "").replace(/\s+/g, " ").trim().slice(0, 140);
  let paypal = "";
  if (ev.payPaypal !== false) {
    const base = (ev.paypalLink || donate.paypal || DEFAULT_PAYPAL_LINK).replace(/\/+$/, "");
    paypal = /paypal\.me\//i.test(base) ? `${base}/${amount.toFixed(2)}EUR` : base;
  }
  const bank = ev.payBank !== false && donate.iban ? { holder: donate.holder || "POWERHOUSE", iban: donate.iban, ibanFmt: donate.iban.replace(/(.{4})/g, "$1 ").trim(), bic: donate.bic || "", bank: donate.bank || "" } : null;
  if (!paypal && !bank) return null;
  return { price, persons, amount, amountFmt: euro(amount), purpose, paypal, paypalAmountInLink: /paypal\.me\//i.test(paypal), bank, note: ev.payNote || "", paid: !!entry?.paidAt };
}
// EPC-QR („GiroCode“) für Banking-Apps
export function epcPayload(pay) {
  if (!pay?.bank) return "";
  return ["BCD", "002", "1", "SCT", pay.bank.bic || "", pay.bank.holder.slice(0, 70), pay.bank.iban, "EUR" + pay.amount.toFixed(2), "", "", pay.purpose.slice(0, 140)].join("\n");
}
function payMailBlock(pay, entry) {
  const e = (t) => esc(t);
  const r = (k, v) => `<tr><td style="padding:8px 0;font:500 11px/1.4 Arial,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:#8A867F;width:38%;vertical-align:top">${k}</td><td style="padding:8px 0;font:400 15px/1.5 Arial,sans-serif;color:#161616">${v}</td></tr>`;
  return `<tr><td style="padding:0 32px 28px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:2px solid #C8102E">
    <tr><td style="padding:18px 22px 6px">
      <p style="margin:0;font:500 11px/1.4 Arial,sans-serif;letter-spacing:.24em;text-transform:uppercase;color:#C8102E">Teilnahmebeitrag</p>
      <p style="margin:6px 0 4px;font:300 26px/1.2 Arial,sans-serif;color:#161616">${e(pay.amountFmt)}${pay.persons > 1 ? ` <span style="font-size:14px;color:#6E6B66">(${pay.persons} × ${e(euro(pay.price))})</span>` : ""}</p>
      ${pay.note ? `<p style="margin:0 0 6px;font:400 14px/1.6 Arial,sans-serif;color:#4A4743">${e(pay.note)}</p>` : ""}
    </td></tr>
    ${pay.paypal ? `<tr><td style="padding:10px 22px 4px"><a href="${e(pay.paypal)}" style="display:inline-block;padding:14px 22px;background:#0070BA;color:#FFFFFF;font:600 14px/1 Arial,sans-serif;text-decoration:none;border-radius:4px">Mit PayPal bezahlen</a>
      <p style="margin:8px 0 0;font:400 13px/1.6 Arial,sans-serif;color:#6E6B66">${pay.paypalAmountInLink ? "" : `Betrag: <b>${e(pay.amountFmt)}</b> · `}Als Nachricht bitte angeben: <b>${e(pay.purpose)}</b></p></td></tr>` : ""}
    ${pay.bank ? `<tr><td style="padding:14px 22px 18px"><p style="margin:0 0 4px;font:600 14px/1.5 Arial,sans-serif;color:#161616">${pay.paypal ? "Oder per Überweisung" : "Per Überweisung"}</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${r("Empfänger", e(pay.bank.holder))}${r("IBAN", `<span style="font-family:'Courier New',monospace">${e(pay.bank.ibanFmt)}</span>`)}${pay.bank.bic ? r("BIC", e(pay.bank.bic)) : ""}${r("Betrag", e(pay.amountFmt))}${r("Verwendungszweck", `<b>${e(pay.purpose)}</b>`)}</table>
      <img src="${SITE}/api/girocode?c=${encodeURIComponent(entry.code)}" width="130" height="130" alt="GiroCode" style="display:block;border:0;margin:10px 0 4px">
      <p style="margin:0;font:400 12px/1.5 Arial,sans-serif;color:#8A867F">Mit der Banking-App scannen, dann ist alles schon ausgefüllt.</p></td></tr>` : ""}
  </table></td></tr>`;
}

/* ── Zahlungsbestätigung (Beleg) nach „Bezahlt“ ───────────────── */
export async function sendPaymentReceipt(entry, ev) {
  const key = env("BREVO_API_KEY");
  if (!key || !entry.email) return false;
  const price = Number(ev.price) || 0, persons = Math.max(1, parseInt(entry.persons, 10) || 1), amount = price * persons;
  const via = { paypal: "PayPal", bank: "Überweisung", bar: "Bar", karte: "Karte / Apple Pay" }[entry.paidVia] || "";
  const d = new Date(entry.paidAt || Date.now()).toLocaleDateString("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric" });
  const beleg = "B-" + entry.code.replace("PH-", "") + "-" + (entry.paidAt || "").slice(0, 10).replace(/-/g, "");
  const r = (k, v) => `<tr><td style="padding:10px 0;border-bottom:1px solid #ECEAE6;font:500 11px/1.4 Arial,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:#8A867F;width:42%">${k}</td><td style="padding:10px 0;border-bottom:1px solid #ECEAE6;font:400 15px/1.5 Arial,sans-serif;color:#161616">${v}</td></tr>`;
  const m = simpleMail({
    kicker: "Zahlung erhalten", title: `Danke, ${entry.name.split(" ")[0]}!`,
    paragraphs: [
      `Wir haben deinen Teilnahmebeitrag für <b>${esc(ev.title)}</b> erhalten. Vielen Dank, wir freuen uns auf dich!`,
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:2px solid #161616">${r("Beleg-Nr.", esc(beleg))}${r("Datum", d)}${r("Ticket", esc(entry.code))}${r("Name", esc(entry.name))}${r("Leistung", `Teilnahmebeitrag ${esc(ev.title)}, ${esc(longDate(ev.date))}`)}${r("Personen", `${persons} × ${euro(price)}`)}${via ? r("Bezahlt per", via) : ""}${r("Betrag", `<b>${euro(amount)}</b>`)}</table>`,
      `<span style="font-size:13px;color:#8A867F">Diese E-Mail ist deine Zahlungsbestätigung. Bitte bewahre sie auf. Dein Ticket bleibt gleich: Zeig einfach den QR-Code aus deiner Ticket-Mail am Eingang.</span>`,
    ],
    button: "Mein Ticket ansehen", buttonUrl: ticketUrl(entry.code),
    footer: "Du bekommst diese E-Mail, weil du einen Teilnahmebeitrag an POWERHOUSE bezahlt hast.", team: false,
  });
  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST", headers: { "api-key": key, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      sender: { name: "POWERHOUSE", email: env("MAIL_FROM") || "tickets@powerhouseministries.de" },
      replyTo: { email: env("MAIL_REPLY_TO") || "powerrhouseministries@gmail.com", name: "POWERHOUSE Team" },
      ...(mailBcc(entry.email) ? { bcc: [{ email: mailBcc(entry.email), name: "POWERHOUSE Kopie" }] } : {}),
      to: [{ email: entry.email, name: entry.name }], subject: `Zahlung erhalten – ${ev.title} (${euro(amount)})`,
      htmlContent: m.html, textContent: m.text, tags: ["zahlung"],
    }),
  }).catch(() => null);
  return !!(res && res.ok);
}
