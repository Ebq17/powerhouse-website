/*!
 * Cookie-Hinweis / Einwilligung – Emmanuels Webdesign
 * Ohne externe Dienste, ohne Cookies. Merkt sich nur die Auswahl (localStorage, 12 Monate).
 *
 * Einbinden (vor </body>):
 *   <script>window.CookieHinweis = { datenschutz: "/datenschutz.html", kategorien: [] };</script>
 *   <script src="/cookie-hinweis.js" defer></script>
 *
 * Optionen:
 *   datenschutz : Link zur Datenschutzerklärung (datenschutzEn: englische Version, falls vorhanden)
 *   kategorien  : [] = reiner Info-Hinweis ("keine Cookies, kein Tracking")
 *                 [{ id: "statistik", name: "Statistik", text: "..." },
 *                  { id: "medien", name: "Externe Medien", text: "Google Maps, YouTube ..." }]
 *   titel, text : eigener Titel/Text für den Info-Hinweis (z. B. wenn die Seite eine cookielose Statistik hat)
 *   titelEn, textEn : dasselbe auf Englisch (wird genutzt, wenn <html lang="en…">)
 *   dunkel      : true = dunkle Karte (für dunkle Seiten)
 *   stil        : "karte" (Standard, kleine Karte) oder "leiste" (breite Leiste unten über die ganze Breite)
 *   logo, logoAlt, logoHoehe : Bild-Logo oben in der Leiste (nur stil "leiste")
 *   logoText    : Text-Logo (allein oder neben dem Bild, z. B. "Emmanuel.")
 *   impressum, impressumEn : Link zum Impressum (wird neben dem Datenschutz-Link gezeigt)
 *   farbe       : Akzentfarbe (Standard: currentColor der Seite / #1F66E0)
 *   version     : bei Änderung der Kategorien hochzählen -> Hinweis erscheint neu
 *
 * Skripte erst nach Einwilligung laden:
 *   <script type="text/plain" data-consent="statistik" data-src="/stats.js"></script>
 *   <script type="text/plain" data-consent="statistik"> Inline-Code </script>
 * Inhalte (z. B. iframe) erst nach Einwilligung:
 *   <iframe data-consent="medien" data-src="https://..."></iframe>
 * Link "Cookie-Einstellungen" (z. B. im Footer):  <a href="#" data-cookie-einstellungen>Cookie-Einstellungen</a>
 * Abfragen im eigenen Code: CookieHinweis.erlaubt("statistik")  |  Event: document "cookiehinweis:auswahl"
 */
(function () {
  "use strict";
  var cfg = window.CookieHinweis || {};
  var KEY = "ew_cookie_auswahl";
  var kats = Array.isArray(cfg.kategorien) ? cfg.kategorien : [];
  var infoModus = kats.length === 0;
  var version = String(cfg.version || 1);
  var ds = cfg.datenschutz || "/datenschutz.html";
  var akzent = cfg.farbe || "#1F66E0";
  var MAX_ALTER = 365 * 24 * 3600 * 1000;

  function lesen() {
    try {
      var a = JSON.parse(localStorage.getItem(KEY) || "null");
      if (!a || a.v !== version || Date.now() - a.t > MAX_ALTER) return null;
      return a;
    } catch (e) { return null; }
  }
  function speichern(erlaubt) {
    var a = { v: version, t: Date.now(), ok: erlaubt };
    try { localStorage.setItem(KEY, JSON.stringify(a)); } catch (e) {}
    return a;
  }
  var auswahl = lesen();

  function erlaubt(id) { return !!(auswahl && auswahl.ok && auswahl.ok.indexOf(id) !== -1); }

  function aktivieren() {
    var els = document.querySelectorAll("[data-consent]");
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (el.getAttribute("data-consent-aktiv") || !erlaubt(el.getAttribute("data-consent"))) continue;
      el.setAttribute("data-consent-aktiv", "1");
      if (el.tagName === "SCRIPT") {
        var s = document.createElement("script");
        if (el.getAttribute("data-src")) s.src = el.getAttribute("data-src"); else s.text = el.text;
        el.parentNode.insertBefore(s, el.nextSibling);
      } else if (el.getAttribute("data-src")) {
        el.src = el.getAttribute("data-src");
      }
    }
    try { document.dispatchEvent(new CustomEvent("cookiehinweis:auswahl", { detail: { erlaubt: auswahl ? auswahl.ok.slice() : [] } })); } catch (e) {}
  }

  var css =
    ".ewch{position:fixed;z-index:2147483000;left:16px;right:16px;bottom:16px;max-width:560px;margin:0 auto;" +
    "background:#fff;color:#1a1a1a;border:1px solid rgba(0,0,0,.12);border-radius:14px;box-shadow:0 10px 40px rgba(0,0,0,.18);" +
    "padding:18px 20px;font:inherit;font-size:15px;line-height:1.5}" +
    ".ewch *{box-sizing:border-box;font:inherit}" +
    ".ewch .ewch-t{all:revert;display:block;margin:0 0 6px;padding:0;border:0;background:none;font:inherit;font-size:16px;font-weight:700;" +
    "line-height:1.35;color:inherit;text-transform:none;letter-spacing:normal;text-align:left}" +
    ".ewch .ewch-t::before,.ewch .ewch-t::after{content:none;display:none}" +
    ".ewch p{margin:0 0 12px;padding:0;text-align:left;text-transform:none;letter-spacing:normal;color:inherit;font-size:15px}" +
    ".ewch button{text-transform:none;letter-spacing:normal}" +
    ".ewch a{color:" + akzent + ";text-decoration:underline}" +
    ".ewch-btns{display:flex;flex-wrap:wrap;gap:8px}" +
    ".ewch button{cursor:pointer;flex:1 1 auto;min-height:44px;padding:10px 16px;border-radius:10px;font-weight:600;font-size:15px;" +
    "border:2px solid " + akzent + ";background:#fff;color:" + akzent + "}" +
    ".ewch button.ewch-voll{background:" + akzent + ";color:#fff}" +
    ".ewch button:focus-visible{outline:3px solid #111;outline-offset:2px}" +
    ".ewch-kat{display:flex;gap:10px;align-items:flex-start;padding:10px 0;border-top:1px solid rgba(0,0,0,.08)}" +
    ".ewch-kat input{width:20px;height:20px;margin-top:2px;accent-color:" + akzent + ";flex:none}" +
    ".ewch-kat small{display:block;opacity:.75}" +
    ".ewch-liste{margin:0 0 12px}" +
    "@media (prefers-color-scheme:dark){.ewch.ewch-auto{background:#1c1c1e;color:#f2f2f2;border-color:rgba(255,255,255,.15)}" +
    ".ewch.ewch-auto button{background:transparent}.ewch.ewch-auto button.ewch-voll{background:" + akzent + "}}" +
    ".ewch.ewch-dunkel{background:#111418;color:#f2f4f7;border-color:rgba(255,255,255,.16);box-shadow:0 10px 40px rgba(0,0,0,.6)}" +
    ".ewch.ewch-dunkel button{background:transparent}.ewch.ewch-dunkel button.ewch-voll{background:" + akzent + ";color:#fff}" +
    ".ewch.ewch-dunkel button:focus-visible{outline-color:#fff}" +
    ".ewch.ewch-leiste{left:0;right:0;bottom:0;max-width:none;margin:0;border-radius:16px 16px 0 0;border-width:1px 0 0;" +
    "padding:24px max(20px,calc((100% - 1240px)/2)) calc(20px + env(safe-area-inset-bottom,0px));box-shadow:0 -8px 40px rgba(0,0,0,.22)}" +
    ".ewch-logo{display:flex;align-items:center;gap:12px;margin:0 0 14px;line-height:0}" +
    ".ewch-logo img{display:block;height:var(--ewch-logo,44px);width:auto;max-width:220px;object-fit:contain}" +
    ".ewch-logo span{display:inline-block;line-height:1.1;font-size:22px;font-weight:800;letter-spacing:-.02em}" +
    ".ewch-leiste .ewch-t{font-size:18px}" +
    ".ewch-leiste p{max-width:900px}" +
    ".ewch-fuss{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px 24px;margin-top:4px}" +
    ".ewch-links{display:flex;flex-wrap:wrap;gap:6px 20px;font-size:14px}" +
    ".ewch .ewch-links a{color:inherit;opacity:.8}" +
    ".ewch-leiste .ewch-btns{flex:0 1 320px}" +
    "@media (max-width:640px){.ewch.ewch-leiste{padding:20px 18px calc(16px + env(safe-area-inset-bottom,0px))}" +
    ".ewch-fuss{flex-direction:column-reverse;align-items:stretch}.ewch-leiste .ewch-btns{flex:none}.ewch-links{justify-content:center}" +
    ".ewch-logo img{height:calc(var(--ewch-logo,44px)*.85)}}" +
    "@media print{.ewch{display:none}}";

  var box = null, letzterFokus = null;

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }

  function schliessen() {
    if (box) { box.parentNode.removeChild(box); box = null; }
    if (letzterFokus && letzterFokus.focus) letzterFokus.focus();
  }

  function entscheiden(liste) { auswahl = speichern(liste); schliessen(); aktivieren(); }

  function zeigen(mitDetails) {
    var warOffen = !!box;
    if (box) { box.parentNode.removeChild(box); box = null; }
    if (!warOffen) letzterFokus = document.activeElement;
    offenDetails = mitDetails;
    if (!document.getElementById("ewch-css")) {
      var st = document.createElement("style"); st.id = "ewch-css"; st.textContent = css; document.head.appendChild(st);
    }
    box = document.createElement("div");
    box.className = "ewch" + (cfg.stil === "leiste" ? " ewch-leiste" : "") + (cfg.dunkel ? " ewch-dunkel" : cfg.dunkelAuto ? " ewch-auto" : "");
    if (cfg.logoHoehe) box.style.setProperty("--ewch-logo", cfg.logoHoehe + "px");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "false");
    box.setAttribute("aria-labelledby", "ewch-titel");
    var html;
    if (infoModus) {
      var en = /^en/i.test(document.documentElement.lang || "");
      var titel = en ? (cfg.titelEn || "No cookies, no tracking") : (cfg.titel || "Keine Cookies, kein Tracking");
      var text = en ? (cfg.textEn || "This website sets no cookies and uses no analytics or advertising services.")
                    : (cfg.text || "Diese Website setzt keine Cookies und nutzt keine Analyse- oder Werbedienste.");
      var dsLink = esc(en && cfg.datenschutzEn ? cfg.datenschutzEn : ds);
      var knopf = '<div class="ewch-btns"><button type="button" class="ewch-voll" data-a="ok">' + (en ? "Got it" : "Verstanden") + "</button></div>";
      if (cfg.stil === "leiste") {
        var logo = (cfg.logo || cfg.logoText) ? '<div class="ewch-logo">' +
          (cfg.logo ? '<img src="' + esc(cfg.logo) + '" alt="' + esc(cfg.logoText ? "" : (cfg.logoAlt || "")) + '">' : "") +
          (cfg.logoText ? "<span>" + esc(cfg.logoText) + "</span>" : "") + "</div>" : "";
        var imp = en && cfg.impressumEn ? cfg.impressumEn : cfg.impressum;
        html = logo + '<h2 class="ewch-t" id="ewch-titel">' + esc(titel) + "</h2><p>" + esc(text) + "</p>" +
          '<div class="ewch-fuss"><div class="ewch-links"><a href="' + dsLink + '">' + (en ? "Privacy policy" : "Datenschutzerklärung") + "</a>" +
          (imp ? '<a href="' + esc(imp) + '">' + (en ? "Legal notice" : "Impressum") + "</a>" : "") + "</div>" + knopf + "</div>";
      } else {
        html = '<h2 class="ewch-t" id="ewch-titel">' + esc(titel) + "</h2>" +
          "<p>" + esc(text) + " " + (en ? "More in the " : "Mehr dazu in der ") +
          '<a href="' + dsLink + '">' + (en ? "privacy policy" : "Datenschutzerklärung") + "</a>.</p>" + knopf;
      }
    } else if (mitDetails) {
      html = '<h2 class="ewch-t" id="ewch-titel">Cookie-Einstellungen</h2><div class="ewch-liste">' +
        '<label class="ewch-kat"><input type="checkbox" checked disabled><span><strong>Notwendig</strong>' +
        "<small>Für den Betrieb der Seite nötig, z. B. um diese Auswahl zu speichern. Immer aktiv.</small></span></label>";
      for (var i = 0; i < kats.length; i++) {
        html += '<label class="ewch-kat"><input type="checkbox" data-kat="' + esc(kats[i].id) + '"' + (erlaubt(kats[i].id) ? " checked" : "") +
          "><span><strong>" + esc(kats[i].name) + "</strong><small>" + esc(kats[i].text || "") + "</small></span></label>";
      }
      html += '</div><div class="ewch-btns"><button type="button" data-a="nein">Nur notwendige</button>' +
        '<button type="button" data-a="wahl">Auswahl speichern</button>' +
        '<button type="button" class="ewch-voll" data-a="alle">Alle akzeptieren</button></div>';
    } else {
      var namen = kats.map(function (k) { return k.name; }).join(", ");
      html = '<h2 class="ewch-t" id="ewch-titel">Ihre Privatsphäre</h2>' +
        "<p>Wir möchten optionale Dienste nutzen (" + esc(namen) + "). Diese laden wir nur mit Ihrer Einwilligung. " +
        "Sie können Ihre Auswahl jederzeit über „Cookie-Einstellungen“ im Fußbereich ändern. " +
        'Mehr in der <a href="' + esc(ds) + '">Datenschutzerklärung</a>.</p>' +
        '<div class="ewch-btns"><button type="button" data-a="nein">Nur notwendige</button>' +
        '<button type="button" data-a="details">Einstellungen</button>' +
        '<button type="button" class="ewch-voll" data-a="alle">Alle akzeptieren</button></div>';
    }
    box.innerHTML = html;
    box.addEventListener("click", function (ev) {
      var b = ev.target.closest ? ev.target.closest("button[data-a]") : null;
      if (!b) return;
      var a = b.getAttribute("data-a");
      if (a === "ok") entscheiden([]);
      else if (a === "nein") entscheiden([]);
      else if (a === "alle") entscheiden(kats.map(function (k) { return k.id; }));
      else if (a === "details") zeigen(true);
      else if (a === "wahl") {
        var c = box.querySelectorAll("input[data-kat]"), l = [];
        for (var j = 0; j < c.length; j++) if (c[j].checked) l.push(c[j].getAttribute("data-kat"));
        entscheiden(l);
      }
    });
    box.addEventListener("keydown", function (ev) { if (ev.key === "Escape" && auswahl) schliessen(); });
    document.body.appendChild(box);
    var erster = box.querySelector("button");
    if (erster && (mitDetails || letzterFokus !== document.body)) erster.focus({ preventScroll: true });
  }

  var offenDetails = false;
  try {
    new MutationObserver(function () { if (box && infoModus) zeigen(offenDetails); })
      .observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
  } catch (e) {}

  function start() {
    document.addEventListener("click", function (ev) {
      var t = ev.target.closest ? ev.target.closest("[data-cookie-einstellungen]") : null;
      if (t) { ev.preventDefault(); zeigen(!infoModus); }
    });
    if (auswahl) aktivieren(); else zeigen(false);
  }

  window.CookieHinweis = {
    erlaubt: erlaubt,
    oeffnen: function () { zeigen(!infoModus); },
    zuruecksetzen: function () { try { localStorage.removeItem(KEY); } catch (e) {} auswahl = null; zeigen(false); }
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
