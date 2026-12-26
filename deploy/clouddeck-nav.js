// Load after the service card. Navigation works even if the mode hint fails.
(() => {
  const card = document.getElementById("clouddeck-entry");
  const label = document.getElementById("clouddeck-mode");
  if (!card || !label) return;
  const entry = new URL(card.href);
  const mode = new URL("/entry-mode", entry);
  let pending;

  function freshLink() {
    // Never navigate using a mode remembered by a previously opened tab.
    entry.searchParams.set("at", String(Date.now()));
    card.href = entry.href;
  }

  function render(value) {
    const via = value === "PUBLIC" ? "公网 HTTPS" : value === "SSH" ? "SSH 隧道" : "自动选择";
    label.textContent = via;
    card.title = value === "SSH"
      ? "通过本机 SSH 隧道访问，请先开启隧道"
      : value === "PUBLIC" ? "通过公网 HTTPS 访问 CloudDeck" : "按当前访问模式打开 CloudDeck";
  }

  async function refresh() {
    if (document.hidden || !card.getClientRects().length) return;
    if (pending) pending.abort();
    const request = new AbortController();
    pending = request;
    const timer = setTimeout(() => request.abort(), 4000);
    try {
      mode.searchParams.set("at", String(Date.now()));
      const response = await fetch(mode, {
        cache: "no-store", credentials: "omit", redirect: "error",
        referrerPolicy: "no-referrer", signal: request.signal,
      });
      const value = response.ok ? (await response.text()).trim() : "";
      if (pending === request) render(value);
    } catch {
      if (pending === request) render("");
    } finally {
      clearTimeout(timer);
      if (pending === request) pending = null;
    }
  }

  for (const event of ["click", "auxclick", "contextmenu"]) {
    card.addEventListener(event, freshLink);
  }
  // The portal switches sections using replaceState, without a hashchange.
  const section = card.closest(".page-section");
  if (section) new MutationObserver(refresh).observe(section, {
    attributes: true, attributeFilter: ["class"],
  });
  window.addEventListener("pageshow", refresh);
  window.addEventListener("focus", refresh);
  document.addEventListener("visibilitychange", refresh);
  card.addEventListener("pointerenter", refresh);
  freshLink();
  refresh();
})();
