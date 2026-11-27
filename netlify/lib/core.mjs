// Gemeinsame Helfer für alle POWERHOUSE-Funktionen.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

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

export function makeToken(hours = 12) {
  const payload = String(Date.now() + hours * 3600_000);
  return payload + "." + sign(payload);
}
export function checkToken(token) {
  if (!env("ADMIN_PASSWORD") || typeof token !== "string") return false;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return false;
  const good = sign(payload);
  if (good.length !== sig.length || !timingSafeEqual(Buffer.from(good), Buffer.from(sig))) return false;
  return Number(payload) > Date.now();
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

// Komplett-Sicherung aller Website-Daten (ohne Dateiinhalte).
export async function buildBackup() {
  const events = await loadEvents();
  const pst = await store("prayers"); const prayers = await getMany(pst, await listKeys(pst, "p/"));
  const rst = await store("registrations"); const registrations = await getMany(rst, await listKeys(rst, "reg/"));
  const dst = await store("docs"); const docs = await getMany(dst, await listKeys(dst, "meta/"));
  const links = (await (await store("settings")).get("links", { type: "json" })) || DEFAULT_LINKS;
  return { createdAt: new Date().toISOString(), site: "powerhouse-ministries.netlify.app", events, prayers, registrations, docs, links };
}
