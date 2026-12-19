// Generated from src/ with npm run build. Edit the TypeScript source.
"use strict";
(() => {
  // src/core.ts
  var cabins = Object.freeze({
    economy: "Economy",
    premium: "Premium economy",
    business: "Business",
    first: "First"
  });
  var months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
  var iata = (s) => typeof s === "string" && /^[A-Z]{3}$/.test(s) && s !== "ANY";
  function day(value) {
    const text = String(value || "").trim().replace(/\s+/g, " ");
    let iso = text;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
      const m = text.match(/^(?:[a-z]+,? )?([a-z]+) (\d{1,2}),? (\d{4})$/i);
      if (!m?.[1] || !m[2] || !m[3]) return null;
      const month = months.indexOf(m[1].slice(0, 3).toLowerCase()) + 1;
      if (!month) return null;
      iso = [m[3], String(month).padStart(2, "0"), m[2].padStart(2, "0")].join("-");
    }
    const date = /* @__PURE__ */ new Date(iso + "T00:00:00Z");
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : null;
  }
  function points(value) {
    const match = String(value).trim().match(/^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?\s*([km])?(?:\s*(?:pts?\.?|points|miles))?$/i);
    if (!match?.[1]) return null;
    const n = Number(match[1].replaceAll(",", "") + "." + (match[2] || "0")) * (match[3] ? match[3].toLowerCase() === "k" ? 1e3 : 1e6 : 1);
    return n >= 1 && n <= 1e8 ? Math.round(n) : null;
  }
  function stops(value) {
    const text = String(value).trim();
    if (/^(non[- ]?stop|direct)$/i.test(text)) return 0;
    const m = text.match(/^([0-5])\s*stops?$/i);
    return m ? Number(m[1]) : null;
  }
  function fee(value) {
    const s = String(value).replace(/\s+/g, " ").trim().replace(/^\+\s*/, "");
    const m = s.match(
      /^(?:US\$\s*|USD\s*\$?\s*|\$?\s*(?=[\d,.]+\s*USD$))(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?:\s*USD)?$/i
    );
    if (!m?.[1]) return null;
    const n = Number(m[1].replaceAll(",", "") + "." + (m[2] || "0"));
    return n < 1e6 ? n : null;
  }
  function valid(value) {
    if (!value || typeof value !== "object") return false;
    const q = value;
    return iata(q.from) && iata(q.to) && q.from !== q.to && typeof q.date === "string" && day(q.date) === q.date && typeof q.cabin === "string" && Object.hasOwn(cabins, q.cabin) && typeof q.stops === "number" && Number.isInteger(q.stops) && q.stops >= 0 && q.stops <= 5;
  }
  function key(q) {
    return [q.from, q.to, q.date, q.cabin, q.stops].join("/");
  }
  var money = (n) => n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2
  });
  var cpp = (cash, fees, pts) => (Math.round(cash * 100) - Math.round((fees ?? 0) * 100)) / pts;

  // src/content/awards.ts
  var badgeSelector = '[data-slot="cabin-price-badge"]';
  function queryFor(badge) {
    const row = badge.closest("tr");
    if (!row) return;
    const cell = (name) => row.querySelector(`td[data-col-id="${name}"]`);
    const airport = (name) => cell(name)?.querySelector('[data-slot="airport-code-badge"]')?.textContent?.trim();
    const q = {
      from: airport("departs"),
      to: airport("arrives"),
      date: day(cell("date")?.textContent),
      cabin: badge.closest("td")?.getAttribute("data-col-id"),
      stops: stops(badge.children[0]?.textContent)
    };
    const amount = points(badge.children[1]?.textContent);
    if (!valid(q) || !amount) return;
    const program = cell("source")?.textContent?.trim() ?? "";
    const route = key(q);
    return { q, points: amount, key: route, id: JSON.stringify([route, program, amount]) };
  }
  var wrapper = "[data-reka-popper-content-wrapper]";
  function tooltipRow(badge) {
    const ids = (badge.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
    const root = badge.closest("button")?.querySelector(wrapper) ?? ids.map((id) => document.getElementById(id)).map((node) => node?.closest(wrapper) ?? node).find((node) => node?.querySelector(".simple-tooltip__row,[data-dismissable-layer]"));
    if (!root) return;
    return root.querySelector(".simple-tooltip__row") ?? Array.from(root.querySelectorAll("[data-dismissable-layer] > span")).find(
      (node) => !node.classList.contains("pl-summary") && /[0-9]\s*(?:pts?\.?|points|miles)$/i.test(
        node.firstElementChild?.textContent?.trim() ?? ""
      )
    );
  }
  function confirmedFee(row) {
    const raw = row.children[1]?.textContent ?? "";
    const missing = /unknown|unavailable|not (?:available|provided|reported|included)/i;
    const siblingWarning = Array.from(row.parentElement?.children ?? []).some(
      (node) => !node.classList.contains("pl-summary") && /(?:taxes|fees).{0,16}(?:unknown|unavailable|not (?:available|provided|reported|included))/i.test(
        node.textContent ?? ""
      )
    );
    if (missing.test(row.textContent ?? "") || siblingWarning) return null;
    if (/^\+?\s*(?:no (?:award |additional )?(?:fees|taxes (?:or|and) fees)|fees waived)\s*$/i.test(raw)) {
      return 0;
    }
    const amount = fee(raw);
    return amount !== null && amount > 0 ? amount : null;
  }
  function readTooltip(award) {
    const { badge } = award;
    if (badge.getAttribute("data-state") === "closed") return null;
    const row = tooltipRow(badge);
    if (!row || queryFor(badge)?.id !== award.id) return null;
    const exact = points(row.children[0]?.textContent);
    const compact = badge.children[1]?.textContent?.trim().match(/(?:\.(\d+))?([km])$/i);
    const unit = compact ? (/m/i.test(compact[2] ?? "") ? 1e6 : 1e3) / 10 ** (compact[1]?.length ?? 0) : 1;
    if (!exact || Math.abs(exact - award.points) > unit / 2) return null;
    award.details = { points: exact, fee: confirmedFee(row) };
    return row;
  }

  // src/content/presentation.ts
  function loading(checking) {
    return {
      label: "…",
      status: "loading",
      lines: checking ? ["Checking Google Flights", "Looking for an airline seller in USD"] : ["Queued for Google Flights", "Visible awards are checked one at a time"]
    };
  }
  var problems = {
    unknown: "No matching airline seller confirmed.",
    timeout: "No matching fare confirmed in time.",
    blocked: "Google Flights unavailable or needs verification. Searches paused for 15 minutes.",
    cancelled: "The comparison tab became active. Leave it in the background and retry.",
    closed: "The comparison tab closed before a fare was confirmed. Click Retry to check again.",
    inactive: "Return to this Seats.aero tab and click Retry.",
    busy: "Another lookup just started. Try again shortly.",
    invalid: "Check the airports and date.",
    failed: "Search unavailable. Check Google Flights site access.",
    cleared: "Prices cleared.",
    missing: "The Google Flights comparison link is unavailable.",
    expired: "Click Retry for a fresh comparison."
  };
  function displayFor(award, state) {
    const { entry, pending: pending2, attempted: attempted2, paused } = state;
    if (entry && "offer" in entry) {
      const { offer } = entry;
      const fee2 = award.details?.fee ?? null;
      const points2 = award.details?.points ?? award.points;
      const cents = cpp(offer.cash, fee2, points2).toFixed(2) + "¢/pt";
      const feeText = fee2 == null ? "before fees · USD fee unavailable" : `after ${money(fee2)} in award fees`;
      const stops2 = offer.stops === 0 ? "Nonstop" : `${offer.stops} ${offer.stops === 1 ? "stop" : "stops"}`;
      return {
        label: fee2 == null ? cents + "*" : cents,
        status: "priced",
        lines: [
          `${money(offer.cash)} USD · ${offer.seller}`,
          `${cents} · ${feeText}`,
          [offer.time, stops2, offer.fare || cabins[award.q.cabin]].join(" · "),
          award.linkError ? "Could not open Google Flights. Try again." : "Open Google Flights · flight may differ"
        ]
      };
    }
    if (pending2) return loading(true);
    if (paused) {
      return { label: "Pause", status: "empty", lines: [problems.blocked] };
    }
    if (entry) {
      return {
        label: entry.error === "blocked" ? "Pause" : "Retry",
        status: "empty",
        lines: [problems[entry.error] ?? problems.failed, "No price used."]
      };
    }
    if (attempted2) return { label: "Retry", status: "empty", lines: [problems.expired] };
    return loading(false);
  }

  // src/content/priority.ts
  function tableView(table) {
    const sort = table.querySelector('th[aria-sort="ascending"], th[aria-sort="descending"]');
    const head = table.querySelector("thead") ?? sort;
    const bottom = head?.getBoundingClientRect().bottom ?? 0;
    return { sortedBy: sort?.getAttribute("data-col-id"), top: Math.max(0, bottom) };
  }
  function comparePriority(a, b) {
    const manual = a.requested - b.requested;
    if (manual) return manual;
    const selected = Number(b.sortedBy === b.record.q.cabin) - Number(a.sortedBy === a.record.q.cabin);
    if (selected) return selected;
    if (!a.sortedBy && !b.sortedBy) {
      const date = a.record.q.date.localeCompare(b.record.q.date);
      if (date) return date;
      const points2 = a.record.points - b.record.points;
      if (points2) return points2;
    }
    return a.top - b.top || a.left - b.left;
  }

  // src/content/reload.ts
  function watchBuild(hasResults, busy) {
    let checkingUrl;
    let refreshing = false;
    let deferredUrl;
    const ready = () => !document.hidden && document.hasFocus() && !document.activeElement?.matches('input,textarea,select,[contenteditable="true"]') && !document.querySelector('dialog[open],[role="dialog"][aria-modal="true"]');
    function resume() {
      if (!deferredUrl || location.href !== deferredUrl || !hasResults() || !ready()) return;
      deferredUrl = void 0;
      window.removeEventListener("focus", resume);
      location.reload();
    }
    function refresh(url) {
      if (refreshing) return;
      refreshing = true;
      setTimeout(() => {
        deferredUrl = url;
        window.addEventListener("focus", resume);
        resume();
      }, 1200);
    }
    async function check() {
      if (refreshing) return resume();
      if (checkingUrl || !hasResults() || busy() || !ready() || !chrome.runtime?.id) return;
      const url = location.href;
      checkingUrl = url;
      try {
        const result = await chrome.runtime.sendMessage({
          type: "checkBuild",
          id: "9e7e926042268e0498d3d87a35440740ca8cdd5288cb3bdce0e7fe534250ac86"
        });
        if (result?.reloading) refresh(url);
      } catch {
      } finally {
        checkingUrl = void 0;
      }
    }
    setInterval(check, 4e3);
    return {
      check,
      onChange(value) {
        if (typeof value !== "string" || !value.startsWith("9e7e926042268e0498d3d87a35440740ca8cdd5288cb3bdce0e7fe534250ac86:")) return;
        if (checkingUrl || hasResults()) refresh(checkingUrl ?? location.href);
      },
      refreshing: () => refreshing
    };
  }

  // src/content.ts
  var records = /* @__PURE__ */ new Map();
  var answers = /* @__PURE__ */ new Map();
  var pending = /* @__PURE__ */ new Set();
  var attempted = /* @__PURE__ */ new Set();
  var requests = /* @__PURE__ */ new Map();
  var requestOrder = 0;
  var epoch = 0;
  var probe;
  var active;
  var floating;
  var queueTimer;
  var scanTimer;
  var hoverTimer;
  var leaveTimer;
  var settleUntil = 0;
  var waitUntil = 0;
  var pausedUntil = 0;
  var lastKeyboard = 0;
  var build = watchBuild(
    () => records.size > 0,
    () => pending.size > 0 || pausedUntil > Date.now()
  );
  function current(record) {
    return record.badge.isConnected && record.chip.isConnected && records.get(record.badge) === record && queryFor(record.badge)?.id === record.id;
  }
  function cached(record) {
    const entry = answers.get(record.key);
    return entry && entry.expires > Date.now() ? entry : void 0;
  }
  function priced(record) {
    const entry = cached(record);
    return !!entry && "offer" in entry;
  }
  var viewport = typeof IntersectionObserver === "function" ? new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const record = records.get(entry.target);
        if (record) record.inView = entry.isIntersecting && entry.intersectionRatio >= 0.5;
      }
      schedule();
    },
    { threshold: [0, 0.5] }
  ) : null;
  function canStart() {
    return !build.refreshing() && !document.hidden && document.hasFocus();
  }
  function schedule(settle = false) {
    if (settle) settleUntil = Date.now() + 400;
    if (!canStart() || queueTimer) return;
    queueTimer = setTimeout(nextVisible, Math.max(70, settleUntil - Date.now()));
  }
  function position(record, headerBottom = 0) {
    if (viewport && !record.inView || !current(record)) return;
    const rect = record.badge.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0 || Math.min(rect.bottom, innerHeight) - Math.max(rect.top, headerBottom) < rect.height / 2 || Math.min(rect.right, innerWidth) - Math.max(rect.left, 0) < rect.width / 2)
      return;
    if (record.badge.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) === false)
      return;
    return rect;
  }
  function nextVisible() {
    queueTimer = void 0;
    if (!canStart()) return;
    if (Date.now() < settleUntil) return schedule();
    const rows = [];
    const tables = /* @__PURE__ */ new Map();
    for (const record of records.values()) {
      if (viewport && !record.inView) continue;
      const { badge } = record;
      const wantCash = !attempted.has(record.key) && !cached(record);
      const wantFee = !record.feeChecked && record.details?.fee == null && (badge.hasAttribute("data-grace-area-trigger") || !!badge.closest("button.st-cabin-badge-host"));
      if (!wantCash && !wantFee) continue;
      const table = badge.closest("table");
      if (!table) continue;
      let view = tables.get(table);
      if (!view) {
        view = tableView(table);
        tables.set(table, view);
      }
      const rect = position(record, view.top);
      if (rect)
        rows.push({
          record,
          top: rect.top,
          left: rect.left,
          wantCash,
          wantFee,
          sortedBy: view.sortedBy,
          requested: requests.get(record.key) ?? Number.MAX_SAFE_INTEGER
        });
    }
    rows.sort(comparePriority);
    const cash = rows.find((item) => item.wantCash);
    if (cash && !pending.size && pausedUntil <= Date.now()) {
      if (Date.now() >= waitUntil) {
        void lookup(cash.record, requests.has(cash.record.key) ? "click" : "visible");
      } else if (!queueTimer) queueTimer = setTimeout(nextVisible, waitUntil - Date.now());
    }
    if (probe || active) return;
    const fee2 = rows.find(
      ({ wantFee, record: { badge } }) => wantFee && badge.getAttribute("data-state") === "closed" && !badge.closest("button")?.contains(document.activeElement)
    );
    if (fee2 && !document.querySelector(
      '[data-grace-area-trigger][data-state$="open"],[role="dialog"][aria-modal="true"]'
    )) {
      readVisibleFee(fee2.record);
    }
  }
  async function lookup(record, trigger) {
    if (build.refreshing()) return;
    const { key: key2, q } = record;
    if (pending.has(key2) || document.hidden || !current(record) || priced(record)) return;
    if (trigger === "click") {
      if (pausedUntil > Date.now()) return;
      if (!requests.has(key2)) requests.set(key2, ++requestOrder);
      attempted.delete(key2);
      answers.delete(key2);
      if (pending.size || Date.now() < waitUntil) {
        repaint();
        schedule();
        return;
      }
    }
    const generation = epoch;
    pending.add(key2);
    repaint();
    let result;
    try {
      result = await chrome.runtime.sendMessage({ type: "lookup", trigger, q }) ?? {
        error: "unknown"
      };
    } catch {
      result = { error: "failed" };
    }
    if (generation !== epoch) return;
    pending.delete(key2);
    if (result.error === "busy") {
      waitUntil = Date.now() + (result.waitMs || 1200);
    } else if (result.error !== "cleared") {
      requests.delete(key2);
      attempted.add(key2);
      if (result.offer) {
        answers.set(key2, result);
      } else {
        if (result.error === "blocked") pausedUntil = result.until || Date.now() + 9e5;
        answers.set(key2, {
          error: result.error,
          expires: result.error === "blocked" ? pausedUntil : Infinity
        });
      }
    }
    repaint();
    if (result.error !== "busy") void build.check();
    schedule();
  }
  function endProbe(completed = false, keepOpen = false) {
    if (!probe) return;
    const { record, host, timer, moved } = probe;
    probe = void 0;
    clearTimeout(timer);
    record.feeChecked = completed;
    if (!keepOpen && record.badge.isConnected) {
      if (moved)
        record.badge.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" }));
      record.badge.dispatchEvent(new FocusEvent("blur"));
    }
    const restore = () => {
      if (probe?.host !== host) host.removeAttribute("data-pl-reading");
    };
    if (keepOpen) restore();
    else setTimeout(restore, 180);
    schedule();
  }
  function readVisibleFee(record) {
    const { badge } = record;
    const host = badge.closest("button");
    if (!host || typeof FocusEvent !== "function") return;
    const job = { record, host, start: Date.now(), moved: false };
    probe = job;
    host.setAttribute("data-pl-reading", "");
    badge.dispatchEvent(new FocusEvent("focus"));
    function check() {
      if (probe !== job) return;
      if (!canStart() || active || !position(record)) return endProbe(false, active === record);
      const row = readTooltip(record);
      const age = Date.now() - job.start;
      if (record.details?.fee != null || row && age >= 250 || age >= 1100) {
        endProbe(true);
        paint(record);
        return;
      }
      if (!row && !job.moved && age >= 100 && typeof PointerEvent === "function") {
        job.moved = true;
        const rect = badge.getBoundingClientRect();
        badge.dispatchEvent(
          new PointerEvent("pointermove", {
            pointerType: "mouse",
            clientX: rect.left + rect.width / 2,
            clientY: rect.top + rect.height / 2
          })
        );
      }
      job.timer = setTimeout(check, 40);
    }
    job.timer = setTimeout(check, 35);
  }
  async function activatePrice(record) {
    if (document.hidden || record.opening || !current(record)) return;
    const entry = cached(record);
    if (!entry || !("offer" in entry)) return lookup(record, "click");
    record.opening = true;
    try {
      const response = await chrome.runtime.sendMessage(
        { type: "openComparison", q: record.q, expires: entry.expires }
      );
      if (response?.error === "expired" && answers.get(record.key) === entry) {
        answers.delete(record.key);
        return lookup(record, "click");
      }
      record.linkError = !response?.ok;
    } catch {
      record.linkError = true;
    } finally {
      record.opening = false;
      paint(record);
    }
  }
  function priceTarget(node, record) {
    node.addEventListener("pointerdown", (event) => {
      event.stopPropagation();
      if (event.button === 0) event.preventDefault();
    });
    node.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.isTrusted) void activatePrice(record);
    });
  }
  function summary(container, display, record) {
    const { lines } = display;
    const signature = lines.join("\n");
    if (container.dataset.summary === signature) return;
    container.dataset.summary = signature;
    const first = document.createElement("strong");
    first.textContent = lines[0];
    if (display.status === "priced") {
      first.className = "pl-price";
      first.setAttribute("role", "link");
      first.setAttribute("aria-label", lines[0] + ". Open Google Flights in a new tab.");
      first.tabIndex = 0;
      priceTarget(first, record);
      first.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" || !event.isTrusted) return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) void activatePrice(record);
      });
    }
    const rest = lines.slice(1).map((line) => {
      const span = document.createElement("span");
      span.textContent = line;
      return span;
    });
    container.replaceChildren(first, ...rest);
  }
  function showFloating(record, display) {
    if (!floating) {
      floating = document.createElement("div");
      floating.className = "pl-float pl-summary";
      floating.setAttribute("role", "tooltip");
      floating.addEventListener("pointerenter", () => clearTimeout(leaveTimer));
      floating.addEventListener("pointerleave", () => leave(record));
      floating.addEventListener("focusin", () => clearTimeout(leaveTimer));
      floating.addEventListener("focusout", () => leave(record));
      floating.addEventListener("keydown", (event) => {
        if (event.key === "Escape") dismiss();
      });
      document.body.append(floating);
    }
    summary(floating, display, record);
    floating.classList.toggle("pl-interactive", display.status === "priced");
    const a = record.badge.getBoundingClientRect();
    const b = floating.getBoundingClientRect();
    floating.style.left = Math.max(6, Math.min(innerWidth - b.width - 6, a.left + (a.width - b.width) / 2)) + "px";
    floating.style.top = (a.top > b.height + 12 ? a.top - b.height - 7 : a.bottom + 7) + "px";
  }
  function paint(record) {
    const { badge, chip, key: key2 } = record;
    if (!badge.isConnected || !chip.isConnected) return;
    const row = probe?.record === record ? null : readTooltip(record);
    const display = displayFor(record, {
      entry: cached(record),
      pending: pending.has(key2),
      paused: pausedUntil > Date.now(),
      attempted: attempted.has(key2)
    });
    if (chip.textContent !== display.label) {
      const split = display.label.indexOf("/pt");
      if (split < 0) chip.textContent = display.label;
      else {
        const unit = document.createElement("span");
        unit.className = "pl-unit";
        unit.textContent = display.label.slice(split);
        chip.replaceChildren(display.label.slice(0, split), unit);
      }
    }
    if (chip.dataset.status !== display.status) chip.dataset.status = display.status;
    const hint = display.status === "priced" ? ". Shift Enter opens Google Flights in a new tab." : ". Shift Enter to check.";
    const description = display.lines.map((line) => line.replace(/\.$/, "")).join(". ") + hint;
    if (chip.getAttribute("aria-label") !== description) chip.setAttribute("aria-label", description);
    if (row) {
      if (!record.tip || record.tip.parentNode !== row.parentNode) {
        record.tip?.remove();
        record.tip = document.createElement("span");
        record.tip.className = "pl-summary";
        row.after(record.tip);
      }
      summary(record.tip, display, record);
    } else if (record.tip) {
      record.tip.remove();
      delete record.tip;
    }
    if (active !== record) return;
    if (row || !record.showFloat) {
      floating?.remove();
      floating = void 0;
      return;
    }
    showFloating(record, display);
  }
  function repaint() {
    records.forEach(paint);
  }
  function dismiss() {
    clearTimeout(hoverTimer);
    clearTimeout(leaveTimer);
    if (active) active.showFloat = false;
    active = void 0;
    floating?.remove();
    floating = void 0;
  }
  function enter(record) {
    clearTimeout(leaveTimer);
    if (active === record) return;
    if (probe) endProbe(false, probe.record === record);
    record.badge.closest("button")?.removeAttribute("data-pl-reading");
    dismiss();
    active = record;
    paint(record);
    hoverTimer = setTimeout(() => {
      if (active === record) {
        record.showFloat = true;
        paint(record);
      }
    }, 350);
  }
  function leave(record) {
    if (active !== record) return;
    clearTimeout(hoverTimer);
    clearTimeout(leaveTimer);
    const close = () => {
      if (active === record) {
        dismiss();
        schedule(true);
      }
    };
    if ((floating || record.tip) && priced(record)) leaveTimer = setTimeout(close, 250);
    else close();
  }
  function decorate(badge, info) {
    const chip = document.createElement("span");
    chip.className = "pl-rate";
    const host = badge.closest("button") ?? badge;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const record = { ...info, badge, chip, controller, details: null };
    records.set(badge, record);
    badge.classList.add("pl-fare");
    badge.append(chip);
    viewport?.observe(badge);
    host.addEventListener(
      "pointerenter",
      (event) => {
        if (event.isTrusted) enter(record);
      },
      options
    );
    host.addEventListener("pointerleave", () => leave(record), options);
    host.addEventListener(
      "focus",
      (event) => {
        if (event.isTrusted && document.hasFocus() && host.matches(":focus-visible") && Date.now() - lastKeyboard < 1500) {
          enter(record);
        }
      },
      options
    );
    host.addEventListener("blur", () => leave(record), options);
    host.addEventListener(
      "keydown",
      (event) => {
        if (!event.isTrusted) return;
        if (event.key === "Escape") dismiss();
        if (event.shiftKey && event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) void activatePrice(record);
        }
      },
      { ...options, capture: true }
    );
    priceTarget(chip, record);
  }
  function remove(record) {
    if (probe?.record === record) endProbe();
    if (active === record) dismiss();
    viewport?.unobserve(record.badge);
    record.controller.abort();
    record.chip.remove();
    record.tip?.remove();
    record.badge.classList.remove("pl-fare");
    records.delete(record.badge);
  }
  function scan() {
    for (const record of records.values()) {
      if (!current(record)) remove(record);
    }
    for (const badge of document.querySelectorAll(badgeSelector)) {
      if (records.has(badge)) continue;
      const info = queryFor(badge);
      if (info) decorate(badge, info);
    }
    repaint();
    schedule();
  }
  function element(node) {
    return node.nodeType === 1;
  }
  var owned = ".pl-summary,.pl-rate";
  function ownMutation(change) {
    const { target } = change;
    if ((element(target) ? target : target.parentElement)?.closest(owned)) return true;
    return change.type === "childList" && [...change.addedNodes, ...change.removedNodes].every(
      (node) => element(node) && node.matches(owned)
    );
  }
  var watch = new MutationObserver((changes) => {
    if (changes.every(ownMutation)) return;
    if (changes.some((change) => change.attributeName === "aria-sort")) schedule(true);
    if (active) paint(active);
    if (!scanTimer) {
      scanTimer = setTimeout(() => {
        scanTimer = void 0;
        scan();
      }, 100);
    }
  });
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.isTrusted && event.key === "Tab") lastKeyboard = Date.now();
    },
    true
  );
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      endProbe();
      dismiss();
    } else scan();
  });
  window.addEventListener("blur", () => endProbe());
  window.addEventListener(
    "scroll",
    () => {
      endProbe();
      if (floating) dismiss();
      schedule(true);
    },
    { capture: true, passive: true }
  );
  window.addEventListener("resize", () => schedule(true));
  window.addEventListener("focus", () => schedule(true));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.pointLensReload) build.onChange(changes.pointLensReload.newValue);
    if (!changes.cleared) return;
    endProbe();
    epoch++;
    answers.clear();
    pending.clear();
    attempted.clear();
    requests.clear();
    dismiss();
    records.forEach((record) => {
      record.details = null;
      record.feeChecked = false;
    });
    repaint();
    schedule(true);
  });
  watch.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["data-col-id", "aria-sort", "aria-describedby", "data-state"]
  });
  schedule(true);
  scan();
  setInterval(() => {
    if (document.hidden) return;
    repaint();
    if (pausedUntil && pausedUntil <= Date.now()) {
      pausedUntil = 0;
      schedule();
    }
  }, 3e4);
})();
