/* POWERHOUSE · Bewegung & Bestätigung */
(() => {
  const root = document.documentElement;
  root.classList.add("js");
  const reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* Hero: Lichtschein, aufsteigende Funken, gestaffelter Einstieg */
  const hero = document.querySelector(".hero");
  if (hero) {
    const g = document.createElement("div");
    g.className = "glow"; g.setAttribute("aria-hidden", "true");
    if (!reduce) for (let i = 0; i < 22; i++) {
      const s = document.createElement("i");
      s.style.left = (Math.random() * 100).toFixed(1) + "%";
      s.style.animationDuration = (9 + Math.random() * 12).toFixed(1) + "s";
      s.style.animationDelay = (-Math.random() * 18).toFixed(1) + "s";
      g.appendChild(s);
    }
    hero.prepend(g);
    hero.querySelectorAll(".logo, .eyebrow, h1, .sub, .btns, .jump").forEach((el, i) => {
      el.classList.add("h-in"); el.style.setProperty("--d", (0.15 + i * 0.17).toFixed(2) + "s");
    });
  }

  /* Einblenden beim Scrollen */
  const SEL = [
    "main section .eyebrow", "main section h2", "main section .prose", "main section .lead", ".event figure", ".ev-text > *",
    ".pillar", ".belief", ".more article", ".promise > div", ".group", ".form-card", ".send", ".seats", ".band .eyebrow", ".band .big",
    ".band .btns", ".follow .handle", ".follow .btns", ".foot > div", ".rule",
  ].join(",");
  const io = "IntersectionObserver" in window && !reduce
    ? new IntersectionObserver((entries) => entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }),
        { threshold: 0.12, rootMargin: "0px 0px -6% 0px" })
    : null;
  window.phReveal = (scope = document) => {
    if (!io) return;
    scope.querySelectorAll(SEL).forEach((el) => {
      if (el.dataset.rv || el.closest(".hero") || el.closest(".ph-ok")) return;
      el.dataset.rv = "1"; el.classList.add("rv");
      if (el.matches(".event figure")) el.classList.add("rv-left");
      if (el.matches(".form-card,.send")) el.classList.add("rv-zoom");
      const sibs = [...el.parentElement.children].filter((c) => c.dataset.rv);
      el.style.setProperty("--d", (Math.min(sibs.indexOf(el), 6) * 0.09).toFixed(2) + "s");
      io.observe(el);
    });
  };
  window.phReveal();

  /* Bestätigung mit Haken, Funken und „Gott liebt dich“ */
  const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  window.phCelebrate = (o = {}) => new Promise((resolve) => {
    const last = document.activeElement;
    const ov = mk("div", "ph-ok");
    ov.setAttribute("role", "dialog"); ov.setAttribute("aria-modal", "true"); ov.setAttribute("aria-label", (o.title || "Danke") + ". Gott liebt dich.");
    const box = mk("div", "box");
    const svgWrap = mk("div");
    svgWrap.innerHTML = '<svg class="check" viewBox="0 0 104 104" aria-hidden="true"><circle class="ring" cx="52" cy="52" r="48"/><circle class="arc" cx="52" cy="52" r="48"/><path class="tick" d="M33 53 l13 13 l25 -27"/></svg>';
    box.appendChild(svgWrap);
    let n = 0; const step = (el) => { el.classList.add("st"); el.style.setProperty("--d", (1.15 + n++ * 0.14).toFixed(2) + "s"); box.appendChild(el); return el; };
    if (o.kicker) step(mk("p", "k", o.kicker));
    step(mk("h2", null, o.title || "Danke"));
    const love = mk("p", "love"); const b = mk("b", null, "Gott liebt dich"); love.append(b, " "); love.appendChild(mk("span", "heart", "♥")); step(love);
    if (o.text) step(mk("p", "t", o.text));
    if (o.code) step(mk("div", "code", o.code));
    if (o.verse) { const v = mk("p", "verse", "„" + o.verse + "“"); if (o.ref) v.appendChild(mk("span", null, o.ref)); step(v); }
    const acts = mk("div", "acts"); step(acts);
    const close = (after) => {
      ov.classList.remove("show"); ov.classList.add("hide");
      document.removeEventListener("keydown", onKey);
      setTimeout(() => { ov.remove(); document.body.style.overflow = ""; if (last && last.focus) try { last.focus({ preventScroll: true }); } catch {} if (after) after(); resolve(); }, 450);
    };
    const list = o.actions && o.actions.length ? o.actions : [{ label: "Schließen" }];
    list.forEach((a) => { const bt = mk("button", "btn" + (a.ghost ? " ghost" : ""), a.label); bt.type = "button"; bt.onclick = () => close(a.onClick); acts.appendChild(bt); });
    const onKey = (e) => { if (e.key === "Escape") close(list[list.length - 1].onClick); };
    document.addEventListener("keydown", onKey);
    if (!reduce) {
      const cols = ["#fff", "#C8102E", "#ff6b7d", "#fff"];
      for (let i = 0; i < 34; i++) {
        const s = mk("span", "spark");
        const ang = Math.random() * Math.PI * 2, dist = 120 + Math.random() * 260;
        s.style.setProperty("--x", (Math.cos(ang) * dist).toFixed(0) + "px");
        s.style.setProperty("--y", (Math.sin(ang) * dist - 60).toFixed(0) + "px");
        s.style.setProperty("--sd", (1.05 + Math.random() * 0.35).toFixed(2) + "s");
        s.style.background = cols[i % cols.length];
        const sz = 3 + Math.random() * 6; s.style.width = s.style.height = sz.toFixed(1) + "px";
        ov.appendChild(s);
      }
    }
    ov.appendChild(box);
    document.body.appendChild(ov); document.body.style.overflow = "hidden";
    requestAnimationFrame(() => requestAnimationFrame(() => ov.classList.add("show")));
    setTimeout(() => { const f = acts.querySelector("button"); if (f) f.focus({ preventScroll: true }); }, 1300);
  });
})();
