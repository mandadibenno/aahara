// Interaction audit, run inside the page (design preview): for each route, checks that every
// interactive control is actually reachable by a tap at its centre (nothing drawn on top of it),
// and toggles every switch/checkbox through a real hit-tested click to confirm its state changes.
window.__interactionAudit = async function (routes, { toggle = true } = {}) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const name = (el) => (el.getAttribute("aria-label") || el.closest("label")?.innerText || el.innerText || el.value || el.tagName).trim().replace(/\s+/g, " ").slice(0, 50);
  const results = {};
  for (const route of routes) {
    history.pushState({}, "", route);
    dispatchEvent(new PopStateEvent("popstate"));
    await sleep(1100);
    const issues = [];
    const main = document.querySelector("main") || document.body;
    const controls = [...main.querySelectorAll("button, a[href], input:not([type=hidden]), select, textarea, [role=switch], summary")]
      .filter((e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && !e.closest("[aria-hidden=true]"); });
    for (const el of controls) {
      el.scrollIntoView({ block: "center", inline: "nearest" });
      await sleep(15);
      const r = el.getBoundingClientRect();
      const x = Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)), y = Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2));
      const hit = document.elementFromPoint(x, y);
      const reaches = hit && (hit === el || el.contains(hit) || hit.closest("label")?.control === el || (el.tagName === "INPUT" && el.closest("label")?.contains(hit)));
      if (!reaches) issues.push(`blocked: ${el.tagName.toLowerCase()} "${name(el)}" covered by ${hit ? hit.tagName.toLowerCase() + "." + String(hit.className).split(" ")[0] : "nothing"}`);
    }
    if (toggle) {
      for (const el of main.querySelectorAll("input[type=checkbox]")) {
        if (el.disabled) continue;
        el.scrollIntoView({ block: "center" });
        await sleep(30);
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        const before = el.checked;
        hit?.click();
        await sleep(400);
        const now = main.contains(el) ? el.checked : null;
        if (now === before) issues.push(`toggle did not change: "${name(el)}"`);
        else if (now !== null) { hit?.click(); await sleep(400); }
      }
    }
    results[route] = issues;
  }
  return results;
};
"loaded";
