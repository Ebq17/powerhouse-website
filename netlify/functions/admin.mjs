// POST /api/admin – alles für die Admin-Seite (nur mit gültigem Login)
import { createHash } from "node:crypto";
import { loadExtCals, saveExtCals, extEvents } from "../lib/extcal.mjs";
import {
  json, readBody, clean, oneOf, MODES, store, listKeys, getMany, rid,
  loadEvents, saveEvents, takenSeats, isPast, checkPassword, makeToken, session, mailConfigured, sendTicketMail, sendPaymentReceipt, sendMail, welcomeMail, simpleMail, adminInbox, SITE,
  driveSend, driveConfigured, loadDraft, loadDraftEvents, saveDraft, discardDraft, draftChanges, DOC_CATS, DEFAULT_LINKS, buildBackup,
  ROLES, loadContent, hashPw, verifyPw, loadUsers, saveUsers, publicUser,
  TASK_STATUS, TASK_AREAS, CAL_TYPES, loadTeamItems, icalKey,
  normPhone, vapidKeys, savePushSub, removePushSub, pushCount, sendPush, recipients,
  TASK_REMIND, CAL_REMIND, TEMPLATES, AREA_OWNER,
} from "../lib/core.mjs";

const ADMIN_URL = "/admin/";
const isEmail = (v) => /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i.test(v);
const findLogin = (list, v) => { const k = String(v || "").trim().toLowerCase(); return k ? list.find((x) => x.username === k || (x.email && x.email === k)) : null; };
// Benutzername aus Name ableiten, eindeutig machen (stephan, stephan2 …)
function makeUsername(list, name) {
  const base = clean(name, 40).toLowerCase().split(/\s+/)[0].replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/[^a-z0-9._-]/g, "") || "person";
  let u = base, i = 2; while (list.some((x) => x.username === u)) u = base + i++;
  return u;
}
// Benachrichtigung verschicken, ohne dass ein Fehler das Speichern blockiert
const notify = async (uids, payload) => { try { await sendPush(uids, payload); } catch {} };

// Nur für Admins (Emmanuel / Haupt-Passwort): Konten, Spendendaten, Sicherungen.
// „Nur ansehen“: darf lesen, kommentieren, eigene Aufgaben abhaken, eigenes Konto pflegen
const READ_OK = new Set(["me", "team", "tasks", "calendar", "projects", "data", "docs", "getDoc", "content", "commentTask", "saveTask",
  "changePassword", "saveMyPhone", "pushInfo", "pushSubscribe", "pushUnsubscribe", "pushTest"]);
const ADMIN_ONLY = new Set(["publishDraft", "discardDraft", "inviteUser", "saveContent", "approveUser", "rejectUser", "makeResetLink", "users", "saveUser", "deleteUser", "saveDonate", "backup", "backupToDrive", "renewIcal"]);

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
    const u = findLogin(await loadUsers(), name);
    if (!u || !verifyPw(b.password, u.pw)) { await sleep(900); return json({ error: "falsches_passwort" }, 401); }
    if (u.pending) return json({ error: "wartet" }, 403);
    if (!u.active) { await sleep(900); return json({ error: "gesperrt" }, 403); }
    return json({ token: makeToken({ uid: u.id, role: u.role, ver: u.ver || 0 }, 24 * 7),
      me: { id: u.id, name: u.name, role: u.role, mustChange: !!u.mustChange } });
  }
  /* ── Passwort vergessen (ohne Anmeldung) ── */
  const sha = (t) => createHash("sha256").update(String(t)).digest("hex");
  if (b.action === "register") {
    if (b.website) { await sleep(800); return json({ ok: true }); } // Spam-Falle
    const name = clean(b.name, 60), email = clean(b.email, 200).toLowerCase(), pw = String(b.password || "");
    if (name.length < 2 || !isEmail(email)) return json({ error: "angaben" }, 400);
    if (pw.length < 8) return json({ error: "passwort_kurz" }, 400);
    const list = await loadUsers();
    if (list.some((x) => x.email === email)) { await sleep(600); return json({ error: "email_vergeben" }, 409); }
    if (list.filter((x) => x.pending).length >= 25) return json({ error: "zu_viele" }, 429);
    const u = { id: "u-" + rid(5), name, username: makeUsername(list, name), email, phone: normPhone(b.phone), bereich: "", note: clean(b.note, 300),
      role: "team", active: false, pending: true, pw: hashPw(pw), mustChange: false, ver: 0, color: "", createdAt: new Date().toISOString() };
    await saveUsers([...list, u]);
    const admins = [...list.filter((x) => x.active && x.role === "admin").map((x) => x.id), "root"];
    await notify(admins, { title: "👤 Neue Registrierung: " + name, body: email + (u.note ? " · " + u.note.slice(0, 80) : "") + " – bitte bestätigen", url: ADMIN_URL + "#approve-user=" + u.id, tag: "reg-" + u.id });
    // E-Mails: Bestätigung an die Person, Hinweis ans POWERHOUSE-Postfach
    try {
      const esc2 = (t) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
      const m1 = simpleMail({ kicker: "Anfrage erhalten", title: `Danke, ${name.split(" ")[0]}!`, paragraphs: ["Deine Registrierung für den POWERHOUSE-Team-Bereich ist bei uns angekommen.", "Ein Admin schaut sie sich an und schaltet dich frei. Sobald das passiert ist, bekommst du eine E-Mail und kannst dich mit deiner E-Mail-Adresse und deinem Passwort anmelden."], footer: "Du bekommst diese E-Mail, weil du dich im POWERHOUSE-Team-Bereich registriert hast." });
      await sendMail({ to: email, name, subject: "Deine Registrierung bei POWERHOUSE ist eingegangen", html: m1.html, text: m1.text, tag: "registrierung" });
      const m2 = simpleMail({ kicker: "Neue Registrierung", title: `${name} möchte ins Team`, paragraphs: [`<b>E-Mail:</b> ${esc2(email)}`, u.note ? `<b>Nachricht:</b> ${esc2(u.note)}` : "", "Öffne den Team-Bereich, um die Person freizugeben und die Rechte festzulegen, oder um die Anfrage abzulehnen."].filter(Boolean), button: "Jetzt prüfen", buttonUrl: SITE + ADMIN_URL + "#approve-user=" + u.id });
      await sendMail({ to: adminInbox(), name: "POWERHOUSE Admin", subject: `Neue Registrierung: ${name} – bitte freigeben`, html: m2.html, text: m2.text, tag: "registrierung-admin" });
    } catch (err) { console.error("reg-mail", err); }
    return json({ ok: true, username: u.username });
  }

  if (b.action === "forgot") {
    const list = await loadUsers();
    const f = findLogin(list, clean(b.username, 200)); const u = f && f.active ? f : null;
    const last = u?.resetRequestAt ? Date.parse(u.resetRequestAt) : 0;
    if (u && Date.now() - last > 10 * 60_000) {
      u.resetRequestAt = new Date().toISOString(); await saveUsers(list);
      const admins = [...list.filter((x) => x.active && x.role === "admin" && x.id !== u.id).map((x) => x.id), "root"];
      await notify(admins, { title: "🔑 " + u.name + " hat das Passwort vergessen", body: "Tippen, um einen Link zum Zurücksetzen per WhatsApp zu schicken.", url: ADMIN_URL + "#reset-user=" + u.id, tag: "reset-" + u.id });
    }
    await sleep(700);
    return json({ ok: true }); // immer gleiche Antwort – verrät nicht, ob es den Namen gibt
  }
  if (b.action === "checkReset" || b.action === "resetPassword") {
    const list = await loadUsers();
    const u = typeof b.reset === "string" && b.reset.length > 20 ? list.find((x) => x.resetHash && x.resetHash === sha(b.reset) && x.active) : null;
    if (!u || !(Date.parse(u.resetExp) > Date.now())) { await sleep(600); return json({ error: "link_ungueltig" }, 400); }
    if (b.action === "checkReset") return json({ name: u.name, username: u.username });
    if (String(b.password || "").length < 8) return json({ error: "passwort_kurz" }, 400);
    u.pw = hashPw(b.password); u.mustChange = false; u.ver = (u.ver || 0) + 1;
    delete u.resetHash; delete u.resetExp; u.resetRequestAt = ""; u.updatedAt = new Date().toISOString();
    await saveUsers(list);
    return json({ token: makeToken({ uid: u.id, role: u.role, ver: u.ver }, 24 * 7), me: { id: u.id, name: u.name, role: u.role } });
  }

  const me = await session(b.token);
  if (!me) return json({ error: "login" }, 401);
  if (ADMIN_ONLY.has(b.action) && me.role !== "admin") return json({ error: "keine_berechtigung" }, 403);
  if (me.role === "lesen" && !READ_OK.has(b.action)) return json({ error: "nur_ansehen" }, 403);
  if (me.role === "lesen" && b.action === "saveTask") {
    const t = b.task || {};
    const old = t.id ? await (await store("team")).get("task/" + clean(t.id, 40), { type: "json" }) : null;
    if (!old || !(old.assignee === me.id || old.assignee === "alle")) return json({ error: "nur_ansehen" }, 403);
    b.task = { ...old, status: t.status }; // nur den Status der eigenen Aufgabe ändern
  }

  switch (b.action) {
    case "me":
      return json(me);

    case "content":
      return json(await loadContent());

    case "saveContent": {
      const c = b.content || {}, v = c.vision || {};
      const content = {
        vision: { was: clean(v.was, 1500), geschichte: clean(v.geschichte, 1500), satz: clean(v.satz, 600), reflexion: clean(v.reflexion, 1500) },
        leads: (Array.isArray(c.leads) ? c.leads : []).slice(0, 12).map((l) => ({ name: clean(l.name, 60), titel: clean(l.titel, 120), aufgaben: clean(l.aufgaben, 1200), color: clean(l.color, 20) })).filter((l) => l.name),
        gemeinsam: clean(c.gemeinsam, 1500),
      };
      await (await store("team")).setJSON("content", content);
      return json({ ok: true, content });
    }

    /* ── Team-Konten ── */
    case "team": {
      const users = (await loadUsers()).filter((u) => u.active).map(publicUser);
      return json({ users, areas: TASK_AREAS, calTypes: CAL_TYPES, templates: Object.fromEntries(Object.entries(TEMPLATES).map(([k, v]) => [k, v.name])) });
    }

    case "users":
      return json({ users: (await loadUsers()).map((u) => ({ ...publicUser(u), email: u.email || "", pending: !!u.pending, note: u.note || "", mustChange: !!u.mustChange, createdAt: u.createdAt, resetRequestAt: u.resetRequestAt || "", invitedAt: u.invitedAt || "" })) });

    case "approveUser": {
      const list = await loadUsers();
      const u = list.find((x) => x.id === b.id && x.pending);
      if (!u) return json({ error: "nicht_gefunden" }, 404);
      u.pending = false; u.active = true; u.role = oneOf(b.role, ROLES, "team"); u.bereich = clean(b.bereich, 300) || u.bereich || "";
      u.ver = (u.ver || 0) + 1; u.approvedBy = me.name; u.updatedAt = new Date().toISOString();
      await saveUsers(list);
      await notify([u.id], { title: "✅ Willkommen im POWERHOUSE-Team!", body: "Dein Konto ist freigeschaltet. Du kannst dich jetzt anmelden.", url: ADMIN_URL, tag: "welcome" });
      let mailed = false;
      if (u.email) try {
        const rl = { admin: "Admin", team: "Bearbeiten", lesen: "Nur ansehen" }[u.role];
        const m = simpleMail({ kicker: "Du bist freigeschaltet", title: `Willkommen im Team, ${u.name.split(" ")[0]}!`, paragraphs: ["Dein Konto im POWERHOUSE-Team-Bereich ist jetzt freigegeben.", `Melde dich mit <b>${u.email}</b> und deinem Passwort an. Deine Rechte: <b>${rl}</b>${u.bereich ? ` · Dein Bereich: <b>${u.bereich.replace(/[<>&]/g, "")}</b>` : ""}.`, "Tipp fürs Handy: Seite öffnen und „Zum Home-Bildschirm“ wählen, dann hast du den Team-Bereich wie eine App."], button: "Jetzt anmelden", buttonUrl: SITE + ADMIN_URL, footer: "Du bekommst diese E-Mail, weil deine Registrierung freigegeben wurde." });
        mailed = await sendMail({ to: u.email, name: u.name, subject: "Du bist im POWERHOUSE-Team freigeschaltet", html: m.html, text: m.text, tag: "freigabe" });
      } catch (err) { console.error("approve-mail", err); }
      return json({ ok: true, mailed, user: publicUser(u) });
    }

    case "rejectUser": {
      const list = await loadUsers();
      await saveUsers(list.filter((x) => !(x.id === b.id && x.pending)));
      return json({ ok: true });
    }

    case "inviteUser": {
      // Konto mit E-Mail anlegen (oder vorhandenes nehmen) und Willkommens-Mail mit „Passwort festlegen“-Link schicken
      if (!mailConfigured()) return json({ error: "mail_nicht_eingerichtet" }, 400);
      const list = await loadUsers();
      const email = clean(b.email, 200).toLowerCase();
      if (!isEmail(email)) return json({ error: "email" }, 400);
      let u = list.find((x) => x.email === email);
      if (!u) {
        if (!clean(b.name)) return json({ error: "name" }, 400);
        let base = email.split("@")[0].toLowerCase().replace(/[^a-z0-9._-]/g, "").slice(0, 30) || "person", username = base, i = 2;
        while (list.some((x) => x.username === username)) username = base + i++;
        u = { id: "u-" + rid(5), name: clean(b.name, 60), username, email, bereich: clean(b.bereich, 300), color: "", phone: normPhone(b.phone),
          role: oneOf(b.role, ROLES, "team"), active: true, pending: false, pw: hashPw(rid(24)), mustChange: false,
          createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
        list.push(u);
      }
      const tok = rid(24);
      u.resetHash = sha(tok); u.resetExp = new Date(Date.now() + 7 * 24 * 3600_000).toISOString(); u.resetRequestAt = ""; u.invitedAt = new Date().toISOString();
      await saveUsers(list);
      const m = welcomeMail({ name: u.name, email: u.email, link: `${SITE}/admin/#reset=${tok}`, roleLabel: { admin: "Admin", team: "Bearbeiten", lesen: "Nur ansehen" }[u.role] || u.role, bereich: u.bereich });
      const ok = await sendMail({ to: u.email, name: u.name, subject: m.subject, html: m.html, text: m.text, tag: "einladung" });
      return json({ ok, user: publicUser(u) });
    }

    case "makeResetLink": {
      const list = await loadUsers();
      const u = list.find((x) => x.id === b.id);
      if (!u) return json({ error: "nicht_gefunden" }, 404);
      const tok = rid(24);
      u.resetHash = sha(tok); u.resetExp = new Date(Date.now() + 48 * 3600_000).toISOString(); u.resetRequestAt = "";
      await saveUsers(list);
      return json({ reset: tok, name: u.name, phone: u.phone || "", expires: u.resetExp });
    }

    case "saveUser": {
      const x = b.user || {};
      const list = await loadUsers();
      const old = list.find((u) => u.id === x.id);
      const username = clean(x.username, 40).toLowerCase();
      if (!clean(x.name) || !/^[a-z0-9._-]{2,40}$/.test(username)) return json({ error: "name" }, 400);
      if (list.some((u) => u.username === username && u.id !== old?.id)) return json({ error: "vergeben" }, 409);
      const email = clean(x.email, 200).toLowerCase();
      if (email && !isEmail(email)) return json({ error: "email" }, 400);
      if (email && list.some((u) => u.email === email && u.id !== old?.id)) return json({ error: "email_vergeben" }, 409);
      const pw = String(x.password || "");
      if (!old && pw.length < 8) return json({ error: "passwort_kurz" }, 400);
      if (pw && pw.length < 8) return json({ error: "passwort_kurz" }, 400);
      const u = {
        ...(old || {}),
        id: old?.id || "u-" + rid(5),
        name: clean(x.name, 60), username, email, bereich: clean(x.bereich, 300), color: clean(x.color, 20), phone: normPhone(x.phone),
        role: oneOf(x.role, ROLES, "team"), active: x.active !== false, pending: old?.pending && x.active === false ? true : false,
        createdAt: old?.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString(),
      };
      if (pw) { u.pw = hashPw(pw); u.mustChange = true; u.resetRequestAt = ""; delete u.resetHash; delete u.resetExp; }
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

    case "saveMyPhone": {
      if (me.root) return json({ error: "root" }, 400);
      const list = await loadUsers();
      const u = list.find((x) => x.id === me.id);
      if (!u) return json({ error: "nicht_gefunden" }, 404);
      u.phone = normPhone(b.phone); u.updatedAt = new Date().toISOString();
      await saveUsers(list);
      return json({ ok: true, phone: u.phone });
    }

    /* ── Push ── */
    case "pushInfo":
      return json({ publicKey: (await vapidKeys()).publicKey, devices: await pushCount(me.id) });
    case "pushSubscribe":
      if (!(await savePushSub(me.id, b.sub, req.headers.get("user-agent")))) return json({ error: "sub" }, 400);
      return json({ ok: true, devices: await pushCount(me.id) });
    case "pushUnsubscribe":
      await removePushSub(me.id, b.endpoint);
      return json({ ok: true, devices: await pushCount(me.id) });
    case "pushTest": {
      const n = await sendPush([me.id], { title: "POWERHOUSE", body: "Benachrichtigungen funktionieren. 🙌", url: ADMIN_URL, tag: "test" });
      return json({ ok: n > 0, sent: n });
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
        remind: oneOf(String(t.remind ?? "1"), TASK_REMIND, "1"), project: clean(t.project, 40),
        comments: old?.comments || [],
        createdBy: old?.createdBy || me.name, createdAt: old?.createdAt || now, updatedAt: now, updatedBy: me.name,
        doneAt: status === "erledigt" ? (old?.doneAt || now) : "",
      };
      await st.setJSON("task/" + task.id, task);
      // Neue Zuständigkeit → Person sofort benachrichtigen
      if (!old || old.assignee !== task.assignee) {
        const to = await recipients(task.assignee, me.id);
        await notify(to, { title: "Neue Aufgabe für " + (task.assignee === "alle" ? "alle" : "dich"), body: task.title + (task.due ? " · bis " + task.due.split("-").reverse().join(".") : "") + " (von " + me.name + ")", url: ADMIN_URL + "#task=" + task.id, tag: "task-" + task.id });
      } else if (old.status !== "erledigt" && task.status === "erledigt" && old.createdBy !== me.name) {
        const creator = (await loadUsers()).find((u) => u.name === old.createdBy);
        if (creator) await notify([creator.id], { title: "Erledigt ✓", body: me.name + ": " + task.title, url: ADMIN_URL + "#task=" + task.id, tag: "task-" + task.id });
      }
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
      // Zuständige + Ersteller + alle, die schon kommentiert haben, informieren
      const users = await loadUsers();
      const involved = new Set(await recipients(task.assignee, me.id));
      [task.createdBy, ...task.comments.map((c) => c.by)].forEach((n) => { const u = users.find((x) => x.name === n); if (u && u.id !== me.id) involved.add(u.id); });
      await notify([...involved], { title: "💬 " + me.name + " zu „" + task.title.slice(0, 50) + "“", body: text.slice(0, 140), url: ADMIN_URL + "#task=" + task.id, tag: "task-" + task.id });
      return json({ ok: true, task });
    }

    case "deleteTask":
      await (await store("team")).delete("task/" + clean(b.id, 40));
      return json({ ok: true });

    /* ── Team-Kalender ── */
    case "calendar": {
      const entries = await loadTeamItems("cal/");
      const events = (await loadEvents()).map((e) => ({ id: e.id, title: e.title, date: e.date, time: e.time, endTime: e.endTime, place: e.place, published: e.published }));
      const ext = await extEvents(!!b.refresh);
      return json({ entries, events, icalKey: await icalKey(), extCals: await loadExtCals(), ext: ext.events, extStatus: ext.status });
    }

    case "saveExtCal": {
      const c = b.cal || {};
      const url = clean(c.url, 600).replace(/^webcal:/i, "https:");
      if (!clean(c.name) || !/^https:\/\//.test(url)) return json({ error: "pflichtfelder" }, 400);
      const list = await loadExtCals();
      const color = /^#[0-9a-f]{6}$/i.test(c.color || "") ? c.color : "#7A5BA6";
      const id = c.id && list.some((x) => x.id === c.id) ? c.id : "x-" + Date.now().toString(36) + rid(2);
      const item = { id, name: clean(c.name, 60), url, color, by: me.name, at: new Date().toISOString() };
      await saveExtCals(list.some((x) => x.id === id) ? list.map((x) => (x.id === id ? item : x)) : [...list, item]);
      const ext = await extEvents(true);
      return json({ ok: true, extCals: await loadExtCals(), ext: ext.events, extStatus: ext.status });
    }

    case "deleteExtCal": {
      const list = await loadExtCals();
      await saveExtCals(list.filter((x) => x.id !== b.id));
      try { await (await store("settings")).delete("extcache/" + clean(b.id, 40)); } catch {}
      const ext = await extEvents();
      return json({ ok: true, extCals: await loadExtCals(), ext: ext.events, extStatus: ext.status });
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
        remind: oneOf(String(c.remind ?? "1d"), CAL_REMIND, "1d"), project: clean(c.project, 40),
        // Planung des Abends
        thema: clean(c.thema, 200), team: clean(c.team, 1500), marketing: clean(c.marketing, 1500), ziel: clean(c.ziel, 1500),
        org: clean(c.org, 60), link: /^https?:\/\//.test(c.link || "") ? clean(c.link, 300) : "",
        reflexion: old?.reflexion || null,
        createdBy: old?.createdBy || me.name, createdAt: old?.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString(),
      };
      await st.setJSON("cal/" + entry.id, entry);
      if (!old && b.announce !== false) {
        const d = entry.date.split("-").reverse().join(".");
        await notify(await recipients(entry.who, me.id), { title: "📅 Neuer Termin: " + entry.title, body: d + (entry.time ? ", " + entry.time + " Uhr" : "") + (entry.place ? " · " + entry.place : "") + " (eingetragen von " + me.name + ")", url: ADMIN_URL + "#cal=" + entry.id, tag: "cal-" + entry.id });
      }
      return json({ ok: true, entry });
    }

    case "saveReflexion": {
      const st = await store("team");
      const entry = await st.get("cal/" + clean(b.id, 40), { type: "json" });
      if (!entry) return json({ error: "nicht_gefunden" }, 404);
      const r = b.reflexion || {};
      entry.reflexion = { gott: clean(r.gott, 2000), gut: clean(r.gut, 2000), besser: clean(r.besser, 2000), dank: clean(r.dank, 2000),
        teilnehmer: Math.max(0, Math.min(5000, parseInt(r.teilnehmer, 10) || 0)), notizen: clean(r.notizen, 3000), by: me.name, at: new Date().toISOString() };
      await st.setJSON("cal/" + entry.id, entry);
      return json({ ok: true, entry });
    }

    case "deleteCal":
      await (await store("team")).delete("cal/" + clean(b.id, 40));
      return json({ ok: true });

    case "deleteCalMany": {
      const ids = (Array.isArray(b.ids) ? b.ids : []).slice(0, 500).map((x) => clean(x, 40)).filter(Boolean);
      const st = await store("team");
      for (let i = 0; i < ids.length; i += 20) await Promise.all(ids.slice(i, i + 20).map((id) => st.delete("cal/" + id)));
      return json({ ok: true, deleted: ids.length });
    }

    /* ── Planung: Projekte & Mindmap ── */
    case "projects":
      return json({ projects: await loadTeamItems("proj/") });

    case "saveProject": {
      const x = b.project || {};
      if (!clean(x.title)) return json({ error: "pflichtfelder" }, 400);
      const st = await store("team");
      const old = x.id ? await st.get("proj/" + clean(x.id, 40), { type: "json" }) : null;
      const now = new Date().toISOString();
      const p = {
        ...(old || {}),
        id: old?.id || "p-" + Date.now().toString(36) + rid(2),
        title: clean(x.title, 120), goal: clean(x.goal, 1500), date: isDate(x.date) ? x.date : "", owner: clean(x.owner, 40) || "alle",
        status: oneOf(x.status, ["aktiv", "pausiert", "abgeschlossen"], "aktiv"), color: clean(x.color, 20),
        nodes: old?.nodes || [{ id: "root", parent: null, text: clean(x.title, 120), x: 0, y: 0 }],
        createdBy: old?.createdBy || me.name, createdAt: old?.createdAt || now, updatedAt: now,
      };
      if (old) p.nodes = p.nodes.map((n) => (n.id === "root" ? { ...n, text: p.title } : n));
      let created = [];
      // Vorlage: Aufgaben + Mindmap-Äste automatisch anlegen
      const tpl = !old && TEMPLATES[x.template];
      if (tpl && p.date) {
        const users = (await loadUsers()).filter((u) => u.active);
        const ownerOf = (area) => users.find((u) => u.username === AREA_OWNER[area])?.id || "alle";
        const areas = [...new Set(tpl.steps.map((s) => s[2]))];
        const R = 260;
        areas.forEach((a, i) => { const ang = (i / areas.length) * Math.PI * 2 - Math.PI / 2;
          p.nodes.push({ id: "a" + i, parent: "root", text: a, x: Math.round(Math.cos(ang) * R * 1.35), y: Math.round(Math.sin(ang) * R) }); });
        for (const [off, title, area] of tpl.steps) {
          const d = new Date(p.date + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + off);
          const task = { id: "t-" + Date.now().toString(36) + rid(3), title, note: "", assignee: ownerOf(area), area, due: d.toISOString().slice(0, 10),
            prio: "normal", status: "offen", remind: "1", project: p.id, comments: [], createdBy: me.name, createdAt: now, updatedAt: now, updatedBy: me.name, doneAt: "" };
          await st.setJSON("task/" + task.id, task); created.push(task);
          const ai = areas.indexOf(area), an = p.nodes.find((n) => n.id === "a" + ai);
          const kids = p.nodes.filter((n) => n.parent === an.id).length;
          p.nodes.push({ id: "n" + rid(3), parent: an.id, text: title, taskId: task.id, x: an.x + (an.x >= 0 ? 230 : -230), y: an.y + kids * 46 - 60 });
        }
        const entry = { id: "c-" + Date.now().toString(36) + rid(2), title: p.title, type: "Event", date: p.date, endDate: "", allDay: true, time: "", endTime: "", place: "", who: "alle", note: "Projekt: " + p.title, remind: "1d", project: p.id, createdBy: me.name, createdAt: now, updatedAt: now };
        await st.setJSON("cal/" + entry.id, entry); created.push(entry);
        p.needsLayout = true;
      }
      await st.setJSON("proj/" + p.id, p);
      if (!old) await notify(await recipients("alle", me.id), { title: "🗺️ Neues Projekt: " + p.title, body: (p.date ? "Ziel: " + p.date.split("-").reverse().join(".") + " · " : "") + (tpl ? created.length - 1 + " Aufgaben verteilt" : "von " + me.name), url: ADMIN_URL + "#proj=" + p.id, tag: "proj-" + p.id });
      return json({ ok: true, project: p, created: created.length });
    }

    case "saveMindmap": {
      const st = await store("team");
      const p = await st.get("proj/" + clean(b.id, 40), { type: "json" });
      if (!p) return json({ error: "nicht_gefunden" }, 404);
      const nodes = (Array.isArray(b.nodes) ? b.nodes : []).slice(0, 400).map((n) => ({
        id: clean(n.id, 30), parent: n.parent == null ? null : clean(n.parent, 30), text: clean(n.text, 160),
        x: Math.round(Number(n.x) || 0), y: Math.round(Number(n.y) || 0), color: clean(n.color, 20), taskId: clean(n.taskId, 40), note: clean(n.note, 600),
      })).filter((n) => n.id);
      if (!nodes.some((n) => n.id === "root")) return json({ error: "root" }, 400);
      p.nodes = nodes; p.needsLayout = false; p.updatedAt = new Date().toISOString();
      await st.setJSON("proj/" + p.id, p);
      return json({ ok: true, updatedAt: p.updatedAt });
    }

    case "deleteProject": {
      const st = await store("team");
      const id = clean(b.id, 40);
      if (b.withTasks) for (const t of await loadTeamItems("task/")) if (t.project === id) await st.delete("task/" + t.id);
      await st.delete("proj/" + id);
      return json({ ok: true });
    }

    case "renewIcal":
      return json({ icalKey: await icalKey(true) });
    case "data": {
      const live = await loadEvents();
      const draft = await loadDraft();
      const events = draft ? draft.events : live;
      const changes = draftChanges(live, draft);
      const draftInfo = changes.length ? { changes, updatedAt: draft.updatedAt, updatedBy: draft.updatedBy } : null;
      const withSeats = await Promise.all(events.map(async (e) => ({ ...e, taken: await takenSeats(e.id), past: isPast(e) })));
      // Gebetsanliegen und Anmeldungen (persönliche Daten) nur für Leute mit Bearbeiten-Recht
      if (me.role === "lesen") return json({ events: withSeats, draft: draftInfo, prayers: [], registrations: [], restricted: true });
      const pst = await store("prayers");
      const prayers = await getMany(pst, await listKeys(pst, "p/"));
      const rst = await store("registrations");
      const registrations = await getMany(rst, await listKeys(rst, "reg/"));
      return json({ events: withSeats, draft: draftInfo, prayers, registrations });
    }

    case "saveEvent": {
      const e = b.event || {};
      if (!clean(e.title) || !isDate(e.date) || !isTime(e.time)) return json({ error: "pflichtfelder" }, 400);
      const list = await loadDraftEvents();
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
        regUntil: isDate(e.regUntil) ? e.regUntil : "",
        info: clean(e.info, 300),
        who: oneOf(e.who, ["alle", "Frau", "Mann"], "alle"),
        ageMin: (() => { const n = parseInt(e.ageMin, 10); return n > 0 && n < 120 ? n : null; })(),
        ageMax: (() => { const n = parseInt(e.ageMax, 10); return n > 0 && n < 120 ? n : null; })(),
        price: (() => { const n = Math.round(parseFloat(String(e.price || "").replace(",", ".")) * 100) / 100; return n > 0 && n <= 1000 ? n : 0; })(),
        payPaypal: e.payPaypal !== false, payBank: e.payBank !== false, payNote: clean(e.payNote, 200),
        paypalLink: /^https:\/\/(www\.)?paypal\.(me|com)\//i.test(clean(e.paypalLink, 200)) ? clean(e.paypalLink, 200) : "",
        capacity: Number.isFinite(cap) && cap > 0 ? cap : null,
        published: e.published !== false,
        showFrom: isDate(e.showFrom) ? e.showFrom : "",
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
      await saveDraft(next, me.name);
      return json({ ok: true, event: ev, draft: true });
    }

    case "setPaid": {
      const rst = await store("registrations");
      const entry = await rst.get(clean(b.key, 300), { type: "json" });
      if (!entry) return json({ error: "nicht_gefunden" }, 404);
      const next = { ...entry, paidAt: b.paid ? new Date().toISOString() : "", paidBy: b.paid ? me.name : "", paidVia: b.paid ? clean(b.via, 20) : "" };
      let receipt = false;
      if (b.paid && b.notify !== false && !entry.receiptAt && next.email) {
        const ev = (await loadEvents()).find((x) => x.id === next.eventId);
        if (ev) try { receipt = await sendPaymentReceipt(next, ev); } catch (err) { console.error("receipt", err); }
        if (receipt) next.receiptAt = new Date().toISOString();
      }
      await rst.setJSON(b.key, next);
      return json({ ok: true, receipt, entry: { ...next, key: b.key } });
    }

    case "resendTicket": {
      if (!mailConfigured()) return json({ error: "mail_nicht_eingerichtet" }, 400);
      const rst = await store("registrations");
      const entry = await rst.get(b.key, { type: "json" });
      if (!entry || !entry.email) return json({ error: "keine_email" }, 400);
      const ev = (await loadEvents()).find((x) => x.id === entry.eventId);
      if (!ev) return json({ error: "event" }, 404);
      const ok = await sendTicketMail(entry, ev);
      if (ok) await rst.setJSON(b.key, { ...entry, mailedAt: new Date().toISOString() });
      return json({ ok });
    }

    case "publishDraft": {
      const d = await loadDraft();
      if (!d) return json({ ok: true, nothing: true });
      const liveIds = new Set(d.events.map((e) => e.id));
      await saveEvents(d.events);
      const rst = await store("registrations");
      for (const id of d.regDeletes || []) if (!liveIds.has(id)) for (const k of await listKeys(rst, `reg/${id}/`)) await rst.delete(k);
      await discardDraft();
      return json({ ok: true });
    }

    case "discardDraft": {
      await discardDraft();
      return json({ ok: true });
    }

    case "deleteEvent": {
      const list = await loadDraftEvents();
      const d = await loadDraft();
      const regDeletes = [...(d?.regDeletes || [])];
      if (b.withRegistrations && !regDeletes.includes(b.id)) regDeletes.push(String(b.id));
      // Anmeldungen werden erst beim Live-Schalten gelöscht
      await saveDraft(list.filter((x) => x.id !== b.id), me.name, regDeletes);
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
