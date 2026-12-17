// POST /api/admin – alles für die Admin-Seite (nur mit gültigem Login)
import {
  json, readBody, clean, oneOf, MODES, store, listKeys, getMany, rid,
  loadEvents, saveEvents, takenSeats, isPast, checkPassword, makeToken, session,
  driveSend, driveConfigured, DOC_CATS, DEFAULT_LINKS, buildBackup,
  ROLES, hashPw, verifyPw, loadUsers, saveUsers, publicUser,
  TASK_STATUS, TASK_AREAS, CAL_TYPES, loadTeamItems, icalKey,
} from "../lib/core.mjs";

// Nur für Admins (Emmanuel / Haupt-Passwort): Konten, Spendendaten, Sicherungen.
const ADMIN_ONLY = new Set(["users", "saveUser", "deleteUser", "saveDonate", "backup", "backupToDrive", "renewIcal"]);

const MAX_FILE = 4_200_000; // ca. 4 MB pro Datei (Grenze der Server-Funktion)
const safeName = (n) => clean(n, 140).replace(/[\\/:*?"<>|]+/g, "_") || "datei";

async function syncDoc(dst, meta) {
  const bytes = await dst.get("file/" + meta.id, { type: "arrayBuffer" });
  if (!bytes) return { ...meta, drive: { ok: false, error: "datei_fehlt" } };
  const r = await driveSend({ folder: meta.cat, name: meta.name, mimeType: meta.mime, base64: Buffer.from(bytes).toString("base64"),
    description: (meta.note ? meta.note + " · " : "") + "Hochgeladen über powerhouseministries.de am " + meta.createdAt.slice(0, 10) });
  const next = { ...meta, drive: r.ok ? { ok: true, url: r.url, id: r.id, at: new Date().toISOString() } : { ok: false, error: r.error, at: new Date().toISOString() } };
  await dst.setJSON("meta/" + meta.id, next);
  return next;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const slug = (s) => clean(s, 60).toLowerCase()
  .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
  .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "event";
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v);
const isTime = (v) => /^\d{2}:\d{2}$/.test(v);

export default async (req) => {
  if (req.method !== "POST") return json({ error: "method" }, 405);
  let b; try { b = await readBody(req); } catch { return json({ error: "bad_request" }, 400); }

  if (b.action === "login") {
    const name = clean(b.username, 60).toLowerCase();
    if (!name) {
      if (!checkPassword(b.password)) { await sleep(900); return json({ error: "falsches_passwort" }, 401); }
      return json({ token: makeToken(), me: { id: "root", name: "Admin", role: "admin", root: true } });
    }
    const u = (await loadUsers()).find((x) => x.username === name);
    if (!u || !u.active || !verifyPw(b.password, u.pw)) { await sleep(900); return json({ error: "falsches_passwort" }, 401); }
    return json({ token: makeToken({ uid: u.id, role: u.role, ver: u.ver || 0 }, 24 * 7),
      me: { id: u.id, name: u.name, role: u.role, mustChange: !!u.mustChange } });
  }
  const me = await session(b.token);
  if (!me) return json({ error: "login" }, 401);
  if (ADMIN_ONLY.has(b.action) && me.role !== "admin") return json({ error: "keine_berechtigung" }, 403);

  switch (b.action) {
    case "me":
      return json(me);

    /* ── Team-Konten ── */
    case "team": {
      const users = (await loadUsers()).filter((u) => u.active).map(publicUser);
      return json({ users, areas: TASK_AREAS, calTypes: CAL_TYPES });
    }

    case "users":
      return json({ users: (await loadUsers()).map((u) => ({ ...publicUser(u), mustChange: !!u.mustChange, createdAt: u.createdAt })) });

    case "saveUser": {
      const x = b.user || {};
      const list = await loadUsers();
      const old = list.find((u) => u.id === x.id);
      const username = clean(x.username, 40).toLowerCase();
      if (!clean(x.name) || !/^[a-z0-9._-]{2,40}$/.test(username)) return json({ error: "name" }, 400);
      if (list.some((u) => u.username === username && u.id !== old?.id)) return json({ error: "vergeben" }, 409);
      const pw = String(x.password || "");
      if (!old && pw.length < 8) return json({ error: "passwort_kurz" }, 400);
      if (pw && pw.length < 8) return json({ error: "passwort_kurz" }, 400);
      const u = {
        ...(old || {}),
        id: old?.id || "u-" + rid(5),
        name: clean(x.name, 60), username, bereich: clean(x.bereich, 300), color: clean(x.color, 20),
        role: oneOf(x.role, ROLES, "team"), active: x.active !== false,
        createdAt: old?.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString(),
      };
      if (pw) { u.pw = hashPw(pw); u.mustChange = true; }
      // Gesperrt, Rolle geändert oder neues Passwort → alte Anmeldungen ungültig
      if (old && (pw || old.role !== u.role || old.active !== u.active)) u.ver = (old.ver || 0) + 1;
      await saveUsers(old ? list.map((y) => (y.id === u.id ? u : y)) : [...list, u]);
      return json({ ok: true, user: publicUser(u) });
    }

    case "deleteUser": {
      const list = await loadUsers();
      await saveUsers(list.filter((u) => u.id !== b.id));
      return json({ ok: true });
    }

    case "changePassword": {
      if (me.root) return json({ error: "root" }, 400);
      const list = await loadUsers();
      const u = list.find((x) => x.id === me.id);
      if (!u || !verifyPw(b.old, u.pw)) { await sleep(600); return json({ error: "altes_passwort" }, 400); }
      if (String(b.password || "").length < 8) return json({ error: "passwort_kurz" }, 400);
      u.pw = hashPw(b.password); u.mustChange = false; u.ver = (u.ver || 0) + 1; u.updatedAt = new Date().toISOString();
      await saveUsers(list);
      return json({ ok: true, token: makeToken({ uid: u.id, role: u.role, ver: u.ver }, 24 * 7) });
    }

    /* ── Aufgaben ── */
    case "tasks":
      return json({ tasks: await loadTeamItems("task/") });

    case "saveTask": {
      const t = b.task || {};
      if (!clean(t.title)) return json({ error: "pflichtfelder" }, 400);
      const st = await store("team");
      const old = t.id ? await st.get("task/" + clean(t.id, 40), { type: "json" }) : null;
      const now = new Date().toISOString();
      const status = oneOf(t.status, TASK_STATUS, "offen");
      const task = {
        ...(old || {}),
        id: old?.id || "t-" + Date.now().toString(36) + rid(2),
        title: clean(t.title, 140), note: clean(t.note, 3000),
        assignee: clean(t.assignee, 40) || "alle", area: oneOf(t.area, TASK_AREAS, "Sonstiges"),
        due: isDate(t.due) ? t.due : "", prio: t.prio === "hoch" ? "hoch" : "normal", status,
        comments: old?.comments || [],
        createdBy: old?.createdBy || me.name, createdAt: old?.createdAt || now, updatedAt: now, updatedBy: me.name,
        doneAt: status === "erledigt" ? (old?.doneAt || now) : "",
      };
      await st.setJSON("task/" + task.id, task);
      return json({ ok: true, task });
    }

    case "commentTask": {
      const st = await store("team");
      const task = await st.get("task/" + clean(b.id, 40), { type: "json" });
      if (!task) return json({ error: "nicht_gefunden" }, 404);
      const text = clean(b.text, 1500);
      if (!text) return json({ error: "leer" }, 400);
      task.comments = [...(task.comments || []), { by: me.name, text, at: new Date().toISOString() }].slice(-200);
      task.updatedAt = new Date().toISOString();
      await st.setJSON("task/" + task.id, task);
      return json({ ok: true, task });
    }

    case "deleteTask":
      await (await store("team")).delete("task/" + clean(b.id, 40));
      return json({ ok: true });

    /* ── Team-Kalender ── */
    case "calendar": {
      const entries = await loadTeamItems("cal/");
      const events = (await loadEvents()).map((e) => ({ id: e.id, title: e.title, date: e.date, time: e.time, endTime: e.endTime, place: e.place, published: e.published }));
      return json({ entries, events, icalKey: await icalKey() });
    }

    case "saveCal": {
      const c = b.entry || {};
      if (!clean(c.title) || !isDate(c.date)) return json({ error: "pflichtfelder" }, 400);
      const st = await store("team");
      const old = c.id ? await st.get("cal/" + clean(c.id, 40), { type: "json" }) : null;
      const allDay = !!c.allDay || !isTime(c.time);
      const entry = {
        ...(old || {}),
        id: old?.id || "c-" + Date.now().toString(36) + rid(2),
        title: clean(c.title, 120), type: oneOf(c.type, CAL_TYPES, "Treffen"),
        date: c.date, endDate: isDate(c.endDate) && c.endDate > c.date ? c.endDate : "",
        allDay, time: allDay ? "" : c.time, endTime: !allDay && isTime(c.endTime) ? c.endTime : "",
        place: clean(c.place, 140), who: clean(c.who, 40) || "alle", note: clean(c.note, 2000),
        createdBy: old?.createdBy || me.name, createdAt: old?.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString(),
      };
      await st.setJSON("cal/" + entry.id, entry);
      return json({ ok: true, entry });
    }

    case "deleteCal":
      await (await store("team")).delete("cal/" + clean(b.id, 40));
      return json({ ok: true });

    case "renewIcal":
      return json({ icalKey: await icalKey(true) });
    case "data": {
      const events = await loadEvents();
      const withSeats = await Promise.all(events.map(async (e) => ({ ...e, taken: await takenSeats(e.id), past: isPast(e) })));
      const pst = await store("prayers");
      const prayers = await getMany(pst, await listKeys(pst, "p/"));
      const rst = await store("registrations");
      const registrations = await getMany(rst, await listKeys(rst, "reg/"));
      return json({ events: withSeats, prayers, registrations });
    }

    case "saveEvent": {
      const e = b.event || {};
      if (!clean(e.title) || !isDate(e.date) || !isTime(e.time)) return json({ error: "pflichtfelder" }, 400);
      const list = await loadEvents();
      const old = list.find((x) => x.id === e.id);
      const cap = parseInt(e.capacity, 10);
      const ev = {
        ...(old || {}),
        id: old ? old.id : `${slug(e.title)}-${e.date}-${rid(2)}`,
        title: clean(e.title, 80), subtitle: clean(e.subtitle, 120),
        date: e.date, time: e.time, endTime: isTime(e.endTime) ? e.endTime : "",
        place: clean(e.place, 100), address: clean(e.address, 160),
        description: clean(e.description, 1500), verse: clean(e.verse, 400), verseRef: clean(e.verseRef, 60),
        mode: oneOf(e.mode, MODES, "frei"),
        capacity: Number.isFinite(cap) && cap > 0 ? cap : null,
        published: e.published !== false,
        image: old?.image || "",
        createdAt: old?.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      if (e.removeImage) ev.image = "";
      if (typeof b.imageData === "string" && b.imageData.startsWith("data:image/")) {
        const m = b.imageData.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
        if (!m) return json({ error: "bildformat" }, 400);
        const bytes = Buffer.from(m[2], "base64");
        if (bytes.length > 4_000_000) return json({ error: "bild_zu_gross" }, 400);
        const imgId = `img-${Date.now()}-${rid(3)}`;
        const ist = await store("images");
        await ist.set(imgId, bytes, { metadata: { type: m[1] } });
        ev.image = `/api/image/${imgId}`;
      }
      const next = old ? list.map((x) => (x.id === ev.id ? ev : x)) : [...list, ev];
      await saveEvents(next);
      return json({ ok: true, event: ev });
    }

    case "deleteEvent": {
      const list = await loadEvents();
      await saveEvents(list.filter((x) => x.id !== b.id));
      if (b.withRegistrations) {
        const rst = await store("registrations");
        for (const k of await listKeys(rst, `reg/${b.id}/`)) await rst.delete(k);
      }
      return json({ ok: true });
    }

    case "deletePrayer": {
      if (!String(b.key).startsWith("p/")) return json({ error: "key" }, 400);
      await (await store("prayers")).delete(b.key);
      return json({ ok: true });
    }

    case "deleteRegistration": {
      if (!String(b.key).startsWith("reg/")) return json({ error: "key" }, 400);
      await (await store("registrations")).delete(b.key);
      return json({ ok: true });
    }

    case "docs": {
      const dst = await store("docs");
      const files = await getMany(dst, await listKeys(dst, "meta/"));
      const sst = await store("settings");
      const links = (await sst.get("links", { type: "json" })) || DEFAULT_LINKS;
      const lastBackup = await sst.get("lastBackup", { type: "json" });
      return json({ files, links, cats: DOC_CATS, driveConfigured: driveConfigured(), lastBackup });
    }

    case "uploadDoc": {
      const m = String(b.data || "");
      if (!m) return json({ error: "keine_datei" }, 400);
      const bytes = Buffer.from(m, "base64");
      if (!bytes.length) return json({ error: "keine_datei" }, 400);
      if (bytes.length > MAX_FILE) return json({ error: "zu_gross" }, 413);
      const id = `${Date.now()}-${rid(4)}`;
      const meta = {
        id, name: safeName(b.name), mime: clean(b.mime, 100) || "application/octet-stream", size: bytes.length,
        cat: oneOf(b.cat, DOC_CATS, "Sonstiges"), note: clean(b.note, 300), createdAt: new Date().toISOString(), drive: { ok: false, error: "ausstehend" },
      };
      const dst = await store("docs");
      await dst.set("file/" + id, bytes);
      await dst.setJSON("meta/" + id, meta);
      const saved = await syncDoc(dst, meta);
      return json({ ok: true, file: saved });
    }

    case "retryDrive": {
      const dst = await store("docs");
      const meta = await dst.get("meta/" + String(b.id), { type: "json" });
      if (!meta) return json({ error: "nicht_gefunden" }, 404);
      return json({ ok: true, file: await syncDoc(dst, meta) });
    }

    case "getDoc": {
      const dst = await store("docs");
      const meta = await dst.get("meta/" + String(b.id), { type: "json" });
      const bytes = meta && await dst.get("file/" + meta.id, { type: "arrayBuffer" });
      if (!bytes) return json({ error: "nicht_gefunden" }, 404);
      return json({ name: meta.name, mime: meta.mime, data: Buffer.from(bytes).toString("base64") });
    }

    case "deleteDoc": {
      const dst = await store("docs");
      await dst.delete("file/" + String(b.id)); await dst.delete("meta/" + String(b.id));
      return json({ ok: true });
    }

    case "saveLinks": {
      const links = (Array.isArray(b.links) ? b.links : []).slice(0, 60).map((l) => ({
        id: clean(l.id, 20) || rid(3), title: clean(l.title, 80), desc: clean(l.desc, 160),
        cat: oneOf(l.cat, DOC_CATS, "Sonstiges"), url: /^https:\/\//.test(String(l.url)) ? clean(l.url, 500) : "",
      })).filter((l) => l.title && l.url);
      await (await store("settings")).setJSON("links", links);
      return json({ ok: true, links });
    }

    case "getDonate":
      return json((await (await store("settings")).get("donate", { type: "json" })) || {});

    case "saveDonate": {
      const d = b.donate || {};
      const iban = clean(d.iban, 40).toUpperCase().replace(/[^A-Z0-9]/g, "");
      if (iban && !/^[A-Z]{2}[0-9]{2}[A-Z0-9]{10,30}$/.test(iban)) return json({ error: "iban" }, 400);
      const paypal = clean(d.paypal, 200);
      if (paypal && !/^https:\/\/(www\.)?paypal\.(me|com)\//i.test(paypal)) return json({ error: "paypal" }, 400);
      const out = { holder: clean(d.holder, 80), iban, bic: clean(d.bic, 20).toUpperCase(), bank: clean(d.bank, 80), paypal,
        purpose: clean(d.purpose, 80) || "Spende POWERHOUSE", note: clean(d.note, 300), updatedAt: new Date().toISOString() };
      await (await store("settings")).setJSON("donate", out);
      return json({ ok: true, donate: out });
    }

    case "backup":
      return json(await buildBackup());

    case "backupToDrive": {
      const data = await buildBackup();
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
      const r = await driveSend({ kind: "backup", folder: "Backups", name: `powerhouse-backup-${stamp}.json`, mimeType: "application/json",
        base64: Buffer.from(JSON.stringify(data, null, 2)).toString("base64"), description: "Manuelle Sicherung aus dem Admin" });
      const info = { at: new Date().toISOString(), ok: r.ok, error: r.error || "", url: r.url || "", auto: false };
      await (await store("settings")).setJSON("lastBackup", info);
      return json(info, r.ok ? 200 : 502);
    }

    default:
      return json({ error: "action" }, 400);
  }
};
export const config = { path: "/api/admin" };
