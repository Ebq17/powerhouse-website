/* POWERHOUSE · Schnell-Leiste unten auf dem Handy */
(() => {
  const p = location.pathname;
  const I = {
    home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
    event: '<rect x="3" y="5" width="18" height="16" rx="1"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    gebet: '<path d="M12 21s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 11c0 5.5-7 10-7 10z"/>',
    spenden: '<path d="M4 10h16v10H4zM2 6h20v4H2zM12 6v14M12 6c-2-3-6-3-6 0M12 6c2-3 6-3 6 0"/>',
  };
  const items = [["/", "Start", "home"], ["/#event", "Event", "event"], ["/gebet/", "Gebet", "gebet"], ["/spenden/", "Spenden", "spenden"]];
  const nav = document.createElement("nav"); nav.className = "mbar"; nav.setAttribute("aria-label", "Schnellzugriff");
  items.forEach(([href, label, icon]) => {
    const a = document.createElement("a"); a.href = href;
    a.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + I[icon] + "</svg>";
    const s = document.createElement("span"); s.textContent = label; a.appendChild(s);
    const cur = href === "/" ? p === "/" || p === "/index.html" : href !== "/#event" && p.startsWith(href);
    if (cur) a.setAttribute("aria-current", "page");
    nav.appendChild(a);
  });
  document.body.appendChild(nav);
})();
