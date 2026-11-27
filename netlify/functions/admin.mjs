// POST /api/admin – alles für die Admin-Seite (nur mit gültigem Login)
import {
  json, readBody, clean, oneOf, MODES, store, listKeys, getMany, rid,
  loadEvents, saveEvents, takenSeats, isPast, checkPassword, makeToken, checkToken,
  driveSend, driveConfigured, DOC_CATS, DEFAULT_LINKS, buildBackup,
} from "../lib/core.mjs";

const MAX_FILE = 4_200_000; // ca. 4 MB pro Datei (Grenze der Server-Funktion)
const safeName = (n) => clean(n, 140).replace(/[\\/:*?"<>|]+/g, "_") || "datei";

async function syncDoc(dst, meta) {
  const bytes = await dst.get("file/" + meta.id, { type: "arrayBuffer" });
  if (!bytes) return { ...meta, drive: { ok: false, error: "datei_fehlt" } };
  const r = await driveSend({ folder: meta.cat, name: meta.name, mimeType: meta.mime, base64: Buffer.from(bytes).toString("base64"),
    description: (meta.note ? meta.note + " · " : "") + "Hochgeladen über powerhouse-ministries.netlify.app am " + meta.createdAt.slice(0, 10) });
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
    if (!checkPassword(b.password)) { await sleep(900); return json({ error: "falsches_passwort" }, 401); }
    return json({ token: makeToken() });
  }
  if (!checkToken(b.token)) return json({ error: "login" }, 401);

  switch (b.action) {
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
