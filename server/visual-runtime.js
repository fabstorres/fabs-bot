(function () {
  const rootEl = document.documentElement;
  const isFragment = rootEl?.dataset.fabsFragment === "1";
  let theme = rootEl?.dataset.theme === "dark" ? "dark" : "light";
  let widgetState = null;

  if (new URLSearchParams(location.search).has("preview")) keepStill();

  function keepStill() {
    rootEl.inert = true;
    window.focus = () => {};
    HTMLDialogElement.prototype.show = HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
  }

  const openai = {
    get theme() {
      return theme;
    },
    get widgetState() {
      return widgetState;
    },
    setWidgetState(next) {
      try {
        if (next === null || next === undefined) {
          widgetState = null;
        } else {
          const raw = JSON.stringify(next);
          if (raw && raw.length <= 16384) widgetState = JSON.parse(raw);
        }
      } catch {}
      return Promise.resolve();
    },
    sendFollowUpMessage() {
      return Promise.resolve();
    },
    openExternal() {
      return Promise.resolve();
    },
    callTool() {
      return Promise.resolve(null);
    },
    requestDisplayMode() {
      return Promise.resolve();
    },
  };

  try {
    Object.defineProperty(window, "openai", { value: openai, configurable: true, writable: true });
  } catch {
    window.openai = openai;
  }

  let cachedIcons = null;
  function readIcons() {
    if (cachedIcons) return cachedIcons;
    cachedIcons = {};
    const el = document.getElementById("__fabs_icons");
    if (el) {
      try {
        cachedIcons = JSON.parse(el.textContent || "{}") || {};
      } catch {}
    }
    return cachedIcons;
  }

  function renderIcons(opts) {
    const icons = readIcons();
    const attrs = opts && typeof opts === "object" && opts.attrs && typeof opts.attrs === "object" ? opts.attrs : {};
    const nodes = document.querySelectorAll("[data-lucide]");
    for (const placeholder of nodes) {
      const name = (placeholder.getAttribute("data-lucide") || "").trim().toLowerCase();
      const shapes = icons[name];
      if (!Array.isArray(shapes)) continue;
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      svg.setAttribute("width", String(attrs.width ?? 16));
      svg.setAttribute("height", String(attrs.height ?? 16));
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.setAttribute("fill", "none");
      svg.setAttribute("stroke", "currentColor");
      svg.setAttribute("stroke-width", String(attrs["stroke-width"] ?? attrs.strokeWidth ?? 2));
      svg.setAttribute("stroke-linecap", "round");
      svg.setAttribute("stroke-linejoin", "round");
      for (const [k, v] of Object.entries(attrs)) {
        if (k === "width" || k === "height" || k === "stroke-width" || k === "strokeWidth") continue;
        svg.setAttribute(k, String(v));
      }
      for (const attr of Array.from(placeholder.attributes)) {
        if (attr.name === "data-lucide") continue;
        if (attr.name === "class") {
          const existing = svg.getAttribute("class");
          svg.setAttribute("class", existing ? `${existing} ${attr.value}` : attr.value);
        } else {
          svg.setAttribute(attr.name, attr.value);
        }
      }
      svg.setAttribute("data-lucide-rendered", name);
      for (const entry of shapes) {
        if (!Array.isArray(entry) || typeof entry[0] !== "string") continue;
        const child = document.createElementNS("http://www.w3.org/2000/svg", entry[0]);
        const childAttrs = entry[1] && typeof entry[1] === "object" ? entry[1] : {};
        for (const [k, v] of Object.entries(childAttrs)) {
          child.setAttribute(k, String(v));
        }
        svg.appendChild(child);
      }
      placeholder.replaceWith(svg);
    }
  }

  if (!window.lucide) {
    window.lucide = { createIcons: renderIcons };
  }

  function applyTheme(next) {
    const resolved = next === "dark" ? "dark" : "light";
    theme = resolved;
    const root = document.documentElement;
    if (root) {
      root.classList.toggle("dark", resolved === "dark");
      root.dataset.theme = resolved;
      if (isFragment) root.style.colorScheme = resolved;
    }
    window.dispatchEvent(new CustomEvent("openai:set_globals", { detail: { globals: { theme: resolved, widgetState } } }));
    window.dispatchEvent(new CustomEvent("fabs:theme", { detail: { theme: resolved } }));
  }

  applyTheme(theme);

  window.addEventListener("message", (ev) => {
    if (ev.source !== window.parent || !ev.data || typeof ev.data !== "object") return;
    if (ev.data.type === "fabs-visual-theme") applyTheme(ev.data.theme);
    if (ev.data.type === "fabs-visual-room") leaveRoom(Number(ev.data.height) || 0);
  });

  const room = document.createElement("style");
  function leaveRoom(height) {
    room.textContent = height ? `body::after { content: ""; display: block; flex: none; height: ${height}px; }` : "";
    document.head.append(room);
    schedule();
  }

  function blockNavigation(e) {
    const link = e.target && e.target.closest ? e.target.closest("a[href], area[href]") : null;
    if (!link) return;
    const href = (link.getAttribute("href") || "").trim();
    if (!href.startsWith("#")) e.preventDefault();
  }
  document.addEventListener("click", blockNavigation, true);
  document.addEventListener("auxclick", blockNavigation, true);

  let lastSent = 0;
  let baseline = 0;
  let sentGap = 0;
  let trackHits = 0;
  let lastHeight = window.innerHeight;
  let lastWidth = window.innerWidth;
  let raf = 0;
  let settleTimer = 0;

  function measure() {
    const el = document.documentElement;
    if (!el) return 0;
    el.style.overflowY = "hidden";
    const rectH = el.getBoundingClientRect().height;
    const sbH = Math.max(0, window.innerHeight - el.clientHeight);
    const scrollH = el.scrollHeight > el.clientHeight ? el.scrollHeight + sbH : 0;
    const h = Math.ceil(Math.max(rectH + sbH, scrollH));
    el.style.overflowY = h > window.innerHeight ? "" : "hidden";
    return h;
  }

  function postHeight(h, winH) {
    baseline = h;
    if (h === lastSent) return;
    sentGap = Math.max(0, h - winH);
    lastSent = h;
    try {
      window.parent.postMessage({ type: "fabs-visual-height", height: h }, "*");
    } catch {}
  }

  function checkSettled() {
    settleTimer = 0;
    const winH = window.innerHeight;
    const winW = window.innerWidth;
    if (winW !== lastWidth || winH !== lastHeight) {
      schedule();
      return;
    }
    const h = measure();
    if (!Number.isFinite(h) || h <= 0 || h === lastSent) return;
    postHeight(h, winH);
  }

  function sendHeight() {
    raf = 0;
    const winH = window.innerHeight;
    const winW = window.innerWidth;
    if (winW !== lastWidth) {
      lastWidth = winW;
      lastHeight = winH;
      trackHits = 0;
      sentGap = 0;
      clearTimeout(settleTimer);
      settleTimer = 0;
    } else if (winH !== lastHeight) {
      const delta = winH - lastHeight;
      lastHeight = winH;
      const h = measure();
      baseline = h;
      const gap = h - winH;
      if (delta > 0 && gap > 0 && sentGap > 0 && gap >= sentGap - 2) {
        trackHits++;
      } else {
        trackHits = 0;
      }
      clearTimeout(settleTimer);
      settleTimer = 0;
      if (h > 0 && h !== lastSent && trackHits < 2) {
        settleTimer = setTimeout(checkSettled, 80);
      }
      return;
    }
    const h = measure();
    if (!Number.isFinite(h) || h <= 0 || h === baseline) return;
    trackHits = 0;
    clearTimeout(settleTimer);
    settleTimer = 0;
    postHeight(h, winH);
  }

  function schedule() {
    if (!raf) raf = requestAnimationFrame(sendHeight);
  }

  function activateTab(tab) {
    const list = tab.closest('[role="tablist"]');
    if (!list) return;
    const tabs = Array.from(list.querySelectorAll('[role="tab"]'));
    for (const t of tabs) {
      t.classList.remove("active");
      t.setAttribute("aria-selected", "false");
      const cid = t.getAttribute("aria-controls");
      const panel = cid ? document.getElementById(cid) : null;
      if (panel) panel.hidden = true;
    }
    tab.classList.add("active");
    tab.setAttribute("aria-selected", "true");
    const activeId = tab.getAttribute("aria-controls");
    const activePanel = activeId ? document.getElementById(activeId) : null;
    if (activePanel) activePanel.hidden = false;
    schedule();
  }

  function initInteractive() {
    document.addEventListener("click", (e) => {
      const tab = e.target && e.target.closest ? e.target.closest('[role="tab"]') : null;
      if (tab && !tab.disabled && tab.getAttribute("aria-disabled") !== "true") activateTab(tab);
    });
    document.addEventListener("keydown", (e) => {
      const tab = e.target && e.target.closest ? e.target.closest('[role="tab"]') : null;
      if (!tab) return;
      const list = tab.closest('[role="tablist"]');
      if (!list) return;
      const tabs = Array.from(list.querySelectorAll('[role="tab"]')).filter(
        (t) => !t.disabled && t.getAttribute("aria-disabled") !== "true",
      );
      const idx = tabs.indexOf(tab);
      if (idx < 0) return;
      let next = -1;
      if (e.key === "ArrowRight") next = (idx + 1) % tabs.length;
      else if (e.key === "ArrowLeft") next = (idx - 1 + tabs.length) % tabs.length;
      else if (e.key === "Home") next = 0;
      else if (e.key === "End") next = tabs.length - 1;
      if (next >= 0) {
        e.preventDefault();
        tabs[next].focus();
        activateTab(tabs[next]);
      }
    });

    let tip = null;
    let tipTarget = null;
    function hideTip() {
      if (tip) tip.dataset.open = "false";
      tipTarget = null;
    }
    function showTip(el) {
      const text = el.getAttribute("data-tooltip");
      if (!text) return hideTip();
      if (!tip) {
        tip = document.createElement("div");
        tip.id = "__fabs_tip";
        tip.className = "tooltip";
        tip.setAttribute("role", "tooltip");
        document.body.appendChild(tip);
      }
      tipTarget = el;
      tip.textContent = text;
      tip.dataset.open = "true";
      const rect = el.getBoundingClientRect();
      const tRect = tip.getBoundingClientRect();
      const place = el.getAttribute("data-tooltip-placement") || "top";
      let left = rect.left + (rect.width - tRect.width) / 2;
      let top = place === "bottom" ? rect.bottom + 6 : rect.top - tRect.height - 6;
      if (place === "left") {
        left = rect.left - tRect.width - 6;
        top = rect.top + (rect.height - tRect.height) / 2;
      } else if (place === "right") {
        left = rect.right + 6;
        top = rect.top + (rect.height - tRect.height) / 2;
      }
      if (top < 4) top = rect.bottom + 6;
      if (top + tRect.height > window.innerHeight - 4) top = Math.max(4, rect.top - tRect.height - 6);
      left = Math.max(4, Math.min(window.innerWidth - tRect.width - 4, left));
      tip.style.left = `${Math.round(left)}px`;
      tip.style.top = `${Math.round(top)}px`;
    }
    document.addEventListener(
      "pointerenter",
      (e) => {
        const el = e.target && e.target.closest ? e.target.closest("[data-tooltip]") : null;
        if (el) showTip(el);
      },
      true,
    );
    document.addEventListener(
      "pointerleave",
      (e) => {
        if (tipTarget && e.target === tipTarget) hideTip();
      },
      true,
    );
    document.addEventListener("focusin", (e) => {
      const el = e.target && e.target.closest ? e.target.closest("[data-tooltip]") : null;
      if (el) showTip(el);
    });
    document.addEventListener("focusout", hideTip);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && tip && tip.dataset.open === "true") {
        hideTip();
        e.preventDefault();
      }
    });
    window.addEventListener("scroll", hideTip, true);
  }

  function startObserving() {
    initInteractive();
    renderIcons();
    window.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      setTimeout(() => {
        if (e.defaultPrevented) return;
        try {
          window.parent.postMessage({ type: "fabs-visual-escape" }, "*");
        } catch {}
      }, 0);
    });
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(schedule);
      if (document.documentElement) ro.observe(document.documentElement);
      if (document.body) ro.observe(document.body);
    }
    if (document.body && typeof MutationObserver !== "undefined") {
      new MutationObserver((records) => {
        for (const r of records) {
          const target = r.target;
          if (target instanceof Element && target.id === "__fabs_tip") continue;
          schedule();
          return;
        }
      }).observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
    }
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(schedule);
    window.addEventListener("resize", schedule);
    window.addEventListener("load", schedule);
    try {
      window.parent.postMessage({ type: "fabs-visual-ready" }, "*");
    } catch {}
    schedule();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", startObserving, { once: true });
  } else {
    startObserving();
  }
})();
