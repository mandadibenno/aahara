// Layout audit run inside the page: visits each route and reports geometry problems.
window.__uiAudit = async function (routes) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const desc = (el) => {
    const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/).slice(0, 3).join(".") : "";
    const t = (el.innerText || el.value || el.getAttribute("aria-label") || "").trim().replace(/\s+/g, " ").slice(0, 40);
    return `${el.tagName.toLowerCase()}${cls ? "." + cls : ""}${t ? ` "${t}"` : ""}`;
  };
  const SCROLLERS = ".pill-row,.scroll-x,.ask-chips,.section-tabs,.segmented,.tabs-scroll,.table-wrap,.week-strip";
  const results = {};
  for (const route of routes) {
    history.pushState({}, "", route);
    dispatchEvent(new PopStateEvent("popstate"));
    await sleep(900);
    const vw = document.documentElement.clientWidth;
    const issues = new Set();
    if (document.documentElement.scrollWidth > vw + 1) issues.add(`PAGE scrolls sideways (${document.documentElement.scrollWidth}px > ${vw}px)`);
    const main = document.querySelector("main") || document.body;
    for (const el of main.querySelectorAll("*")) {
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || el.closest("svg") && el.tagName !== "svg") continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      if (el.closest(SCROLLERS) || el.closest(".sr-only")) continue;
      if (r.right > vw + 1 || r.left < -1) issues.add(`offscreen ${desc(el)} [${Math.round(r.left)}..${Math.round(r.right)}]`);
      const box = el.parentElement?.closest(".card,.tile,.stat,.list-card,.alert,.badge,.challenge,.play-tile,.field,.list-row,.check,.sticky-actions");
      if (box && !box.contains(el.closest(SCROLLERS) || document.body) ) {
        const b = box.getBoundingClientRect();
        if (r.right > b.right + 1.5 || r.left < b.left - 1.5) issues.add(`escapes ${desc(el)} from ${desc(box).slice(0, 50)}`);
      }
      if (!el.children.length && (el.textContent || "").trim() && el.scrollWidth > el.clientWidth + 1 && cs.overflowX !== "visible" && !el.closest(".clamp-1,.clamp-2") && cs.textOverflow !== "ellipsis")
        issues.add(`clipped text ${desc(el)}`);
      if (cs.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1) issues.add(`truncated… ${desc(el)}`);
    }
    const ctrls = [...main.querySelectorAll("input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=range]),select,textarea,button,a.btn,.pill,.pick")]
      .filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.height && !e.closest(SCROLLERS) && getComputedStyle(e).visibility !== "hidden"; });
    for (let i = 0; i < ctrls.length; i++) for (let j = i + 1; j < ctrls.length; j++) {
      const a = ctrls[i], b = ctrls[j];
      if (a.contains(b) || b.contains(a)) continue;
      const p = a.getBoundingClientRect(), q = b.getBoundingClientRect();
      const ox = Math.min(p.right, q.right) - Math.max(p.left, q.left), oy = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top);
      if (ox > 2 && oy > 2) issues.add(`overlap ${desc(a)} × ${desc(b)}`);
    }
    for (const e of ctrls) {
      const r = e.getBoundingClientRect();
      if ((r.height < 36 || r.width < 32) && !e.closest("p,li.small,.small p") && e.tagName !== "TEXTAREA") issues.add(`small target ${Math.round(r.width)}x${Math.round(r.height)} ${desc(e)}`);
      if (/INPUT|SELECT|TEXTAREA/.test(e.tagName) && parseFloat(getComputedStyle(e).fontSize) < 16) issues.add(`input <16px (iOS zooms) ${desc(e)}`);
    }
    // Last content must clear the floating tab bar.
    const nav = document.querySelector("nav.nav");
    if (nav && getComputedStyle(nav).position === "fixed") {
      window.scrollTo(0, document.documentElement.scrollHeight);
      await sleep(150);
      const n = nav.getBoundingClientRect();
      const kids = [...main.querySelectorAll(".page > *, .page > * > *")].filter((k) => k.getBoundingClientRect().height);
      const last = kids.sort((x, y) => y.getBoundingClientRect().bottom - x.getBoundingClientRect().bottom)[0];
      if (last && last.getBoundingClientRect().bottom > n.top + 1 && !last.matches(".sticky-actions,.composer")) issues.add(`hidden behind tab bar: ${desc(last)}`);
      window.scrollTo(0, 0);
    }
    results[route] = [...issues];
  }
  return results;
};
"loaded";
