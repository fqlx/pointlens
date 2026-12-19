// Generated from src/. Edit the TypeScript source.
"use strict";
(() => {
  // src/core.ts
  var cabins = Object.freeze({
    economy: "Economy",
    premium: "Premium economy",
    business: "Business",
    first: "First"
  }), months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" "), iata = (s) => typeof s == "string" && /^[A-Z]{3}$/.test(s) && s !== "ANY";
  function day(value) {
    let text = String(value || "").trim().replace(/\s+/g, " "), iso = text;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
      let m = text.match(/^(?:[a-z]+,? )?([a-z]+) (\d{1,2}),? (\d{4})$/i);
      if (!m?.[1] || !m[2] || !m[3]) return null;
      let month = months.indexOf(m[1].slice(0, 3).toLowerCase()) + 1;
      if (!month) return null;
      iso = [m[3], String(month).padStart(2, "0"), m[2].padStart(2, "0")].join("-");
    }
    let date = /* @__PURE__ */ new Date(iso + "T00:00:00Z");
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : null;
  }
  function points(value) {
    let match = String(value).trim().match(/^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?\s*([km])?(?:\s*(?:pts?\.?|points|miles))?$/i);
    if (!match?.[1]) return null;
    let n = +(match[1].replaceAll(",", "") + "." + (match[2] || "0")) * (match[3] ? match[3].toLowerCase() === "k" ? 1e3 : 1e6 : 1);
    return n >= 1 && n <= 1e8 ? Math.round(n) : null;
  }
  function stops(value) {
    let text = String(value).trim();
    if (/^(non[- ]?stop|direct)$/i.test(text)) return 0;
    let m = text.match(/^([0-5])\s*stops?$/i);
    return m ? Number(m[1]) : null;
  }
  function fee(value) {
    let m = String(value).replace(/\s+/g, " ").trim().replace(/^\+\s*/, "").match(
      /^(?:US\$\s*|USD\s*\$?\s*|\$?\s*(?=[\d,.]+\s*USD$))(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?:\s*USD)?$/i
    );
    if (!m?.[1]) return null;
    let n = +(m[1].replaceAll(",", "") + "." + (m[2] || "0"));
    return n < 1e6 ? n : null;
  }
  function valid(value) {
    if (!value || typeof value != "object") return !1;
    let q = value;
    return iata(q.from) && iata(q.to) && q.from !== q.to && typeof q.date == "string" && day(q.date) === q.date && typeof q.cabin == "string" && Object.hasOwn(cabins, q.cabin) && typeof q.stops == "number" && Number.isInteger(q.stops) && q.stops >= 0 && q.stops <= 5;
  }
  function key(q) {
    return [q.from, q.to, q.date, q.cabin, q.stops].join("/");
  }
  var money = (n) => n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2
  }), cpp = (cash, fees, pts) => (Math.round(cash * 100) - Math.round((fees ?? 0) * 100)) / pts;

  // src/content/awards.ts
  var badgeSelector = '[data-slot="cabin-price-badge"]';
  function queryFor(badge) {
    let row = badge.closest("tr");
    if (!row) return;
    let cell = (name) => row.querySelector(`td[data-col-id="${name}"]`), airport = (name) => cell(name)?.querySelector('[data-slot="airport-code-badge"]')?.textContent?.trim(), q = {
      from: airport("departs"),
      to: airport("arrives"),
      date: day(cell("date")?.textContent),
      cabin: badge.closest("td")?.getAttribute("data-col-id"),
      stops: stops(badge.children[0]?.textContent)
    }, amount = points(badge.children[1]?.textContent);
    if (!valid(q) || !amount) return;
    let program = cell("source")?.textContent?.trim() ?? "", route = key(q);
    return { q, points: amount, key: route, id: JSON.stringify([route, program, amount]) };
  }
  var wrapper = "[data-reka-popper-content-wrapper]";
  function tooltipRow(badge) {
    let ids = (badge.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean), root = badge.closest("button")?.querySelector(wrapper) ?? ids.map((id) => document.getElementById(id)).map((node) => node?.closest(wrapper) ?? node).find((node) => node?.querySelector(".simple-tooltip__row,[data-dismissable-layer]"));
    if (root)
      return root.querySelector(".simple-tooltip__row") ?? Array.from(root.querySelectorAll("[data-dismissable-layer] > span")).find(
        (node) => !node.classList.contains("pl-summary") && /[0-9]\s*(?:pts?\.?|points|miles)$/i.test(
          node.firstElementChild?.textContent?.trim() ?? ""
        )
      );
  }
  function confirmedFee(row) {
    let raw = row.children[1]?.textContent ?? "", missing = /unknown|unavailable|not (?:available|provided|reported|included)/i, siblingWarning = Array.from(row.parentElement?.children ?? []).some(
      (node) => !node.classList.contains("pl-summary") && /(?:taxes|fees).{0,16}(?:unknown|unavailable|not (?:available|provided|reported|included))/i.test(
        node.textContent ?? ""
      )
    );
    if (missing.test(row.textContent ?? "") || siblingWarning) return null;
    if (/^\+?\s*(?:no (?:award |additional )?(?:fees|taxes (?:or|and) fees)|fees waived)\s*$/i.test(raw))
      return 0;
    let amount = fee(raw);
    return amount !== null && amount > 0 ? amount : null;
  }
  function readTooltip(award) {
    let { badge } = award;
    if (badge.getAttribute("data-state") === "closed") return null;
    let row = tooltipRow(badge);
    if (!row || queryFor(badge)?.id !== award.id) return null;
    let exact = points(row.children[0]?.textContent), compact = badge.children[1]?.textContent?.trim().match(/(?:\.(\d+))?([km])$/i), unit = compact ? (/m/i.test(compact[2] ?? "") ? 1e6 : 1e3) / 10 ** (compact[1]?.length ?? 0) : 1;
    return !exact || Math.abs(exact - award.points) > unit / 2 ? null : (award.details = { points: exact, fee: confirmedFee(row) }, row);
  }

  // src/content/presentation.ts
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
    let { entry, pending: pending2, attempted: attempted2, paused } = state;
    if (entry && "offer" in entry) {
      let { offer } = entry, fee2 = award.details?.fee ?? null, points2 = award.details?.points ?? award.points, cents = cpp(offer.cash, fee2, points2).toFixed(2) + "¢/pt", feeText = fee2 == null ? "before fees · USD fee unavailable" : `after ${money(fee2)} in award fees`, stops2 = offer.stops === 0 ? "Nonstop" : `${offer.stops} ${offer.stops === 1 ? "stop" : "stops"}`;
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
    return pending2 ? {
      label: "…",
      status: "loading",
      lines: ["Checking Google Flights", "Looking for an airline seller in USD"]
    } : paused ? { label: "Pause", status: "empty", lines: [problems.blocked] } : entry ? {
      label: entry.error === "blocked" ? "Pause" : "Retry",
      status: "empty",
      lines: [problems[entry.error] ?? problems.failed, "No price used."]
    } : attempted2 ? { label: "Retry", status: "empty", lines: [problems.expired] } : state.next ? {
      label: "Next",
      status: "next",
      lines: ["Next in line", "Finishing the current fare first"]
    } : {
      label: "",
      status: "queued",
      lines: ["Queued for Google Flights", "Click Check to move this fare up"]
    };
  }

  // src/content/priority.ts
  function tableView(table) {
    let sort = table.querySelector('th[aria-sort="ascending"], th[aria-sort="descending"]'), bottom = (table.querySelector("thead") ?? sort)?.getBoundingClientRect().bottom ?? 0;
    return { sortedBy: sort?.getAttribute("data-col-id"), top: Math.max(0, bottom) };
  }
  function comparePriority(a, b) {
    let manual = a.requested - b.requested;
    if (manual) return manual;
    let row = a.top - b.top;
    if (row) return row;
    let selected = +(b.sortedBy === b.record.q.cabin) - +(a.sortedBy === a.record.q.cabin);
    return selected || a.record.points - b.record.points || a.left - b.left;
  }

  // src/content.ts
  var records = /* @__PURE__ */ new Map(), answers = /* @__PURE__ */ new Map(), pending, cacheChecked = /* @__PURE__ */ new Set(), attempted = /* @__PURE__ */ new Set(), requests = /* @__PURE__ */ new Map(), requestOrder = 0, epoch = 0, probe, active, floating, queueTimer, scanTimer, hoverTimer, leaveTimer, settleUntil = 0, waitUntil = 0, pausedUntil = 0, lastKeyboard = 0;
  function current(record) {
    return record.badge.isConnected && record.chip.isConnected && records.get(record.badge) === record && queryFor(record.badge)?.id === record.id;
  }
  function cached(record) {
    let entry = answers.get(record.key);
    return entry && entry.expires > Date.now() ? entry : void 0;
  }
  function priced(record) {
    let entry = cached(record);
    return !!entry && "offer" in entry;
  }
  var viewport = typeof IntersectionObserver == "function" ? new IntersectionObserver(
    (entries) => {
      for (let entry of entries) {
        let record = records.get(entry.target);
        record && (record.inView = entry.isIntersecting && entry.intersectionRatio >= 0.5);
      }
      schedule();
    },
    { threshold: [0, 0.5] }
  ) : null;
  function canStart() {
    return !document.hidden && document.hasFocus();
  }
  function schedule(settle = !1) {
    settle && (settleUntil = Date.now() + 250), !(!canStart() || queueTimer) && (queueTimer = setTimeout(nextVisible, Math.max(70, settleUntil - Date.now())));
  }
  async function restorePrices(queries) {
    let generation = epoch, result = await chrome.runtime.sendMessage({ type: "cached", queries: [...queries.values()] }).catch(() => null);
    if (generation !== epoch || !result?.quotes) return;
    let changed = !1;
    for (let key2 of queries.keys()) {
      let quote = result.quotes[key2];
      !quote || quote.expires <= Date.now() || pending?.key === key2 || attempted.has(key2) || (answers.set(key2, quote), requests.delete(key2), changed = !0);
    }
    changed && repaint();
  }
  function position(record, headerBottom = 0) {
    if (viewport && !record.inView || !current(record)) return;
    let rect = record.badge.getBoundingClientRect();
    if (!(rect.width <= 0 || rect.height <= 0 || Math.min(rect.bottom, innerHeight) - Math.max(rect.top, headerBottom) < rect.height / 2 || Math.min(rect.right, innerWidth) - Math.max(rect.left, 0) < rect.width / 2) && record.badge.checkVisibility?.({ checkOpacity: !0, checkVisibilityCSS: !0 }) !== !1)
      return rect;
  }
  function nextVisible() {
    if (queueTimer = void 0, !canStart()) return;
    if (Date.now() < settleUntil) return schedule();
    let rows = [], tables = /* @__PURE__ */ new Map();
    for (let record of records.values()) {
      if (viewport && !record.inView) continue;
      let { badge } = record, wantCash = !attempted.has(record.key) && !cached(record), wantFee = !record.feeChecked && record.details?.fee == null && (badge.hasAttribute("data-grace-area-trigger") || !!badge.closest("button.st-cabin-badge-host"));
      if (!wantCash && !wantFee) continue;
      let table = badge.closest("table");
      if (!table) continue;
      let view = tables.get(table);
      view || (view = tableView(table), tables.set(table, view));
      let rect = position(record, view.top);
      rect && rows.push({
        record,
        top: badge.closest("tr")?.getBoundingClientRect().top ?? rect.top,
        left: rect.left,
        wantCash,
        wantFee,
        sortedBy: view.sortedBy,
        requested: requests.get(record.key) ?? Number.MAX_SAFE_INTEGER
      });
    }
    rows.sort(comparePriority);
    let cash = rows.find((item) => item.wantCash);
    cash && !pending && pausedUntil <= Date.now() && (Date.now() >= waitUntil ? lookup(cash.record, requests.has(cash.record.key) ? "click" : "visible") : queueTimer || (queueTimer = setTimeout(nextVisible, waitUntil - Date.now())));
    let fresh = /* @__PURE__ */ new Map();
    for (let { record, wantCash } of rows)
      if (!(!wantCash || cacheChecked.has(record.key)) && (cacheChecked.add(record.key), record.key !== pending?.key && fresh.set(record.key, record.q), fresh.size === 64))
        break;
    if (fresh.size && restorePrices(fresh), probe || active) return;
    let fee2 = rows.find(
      ({ wantFee, record: { badge } }) => wantFee && badge.getAttribute("data-state") === "closed" && !badge.closest("button")?.contains(document.activeElement)
    );
    fee2 && !document.querySelector(
      '[data-grace-area-trigger][data-state$="open"],[role="dialog"][aria-modal="true"]'
    ) && readVisibleFee(fee2.record);
  }
  async function lookup(record, trigger) {
    let { key: key2, q } = record;
    if (pending?.key === key2 || document.hidden || !current(record) || priced(record)) return;
    if (trigger === "click") {
      if (pausedUntil > Date.now()) return;
      if (requests.has(key2) || requests.set(key2, ++requestOrder), attempted.delete(key2), answers.delete(key2), pending || Date.now() < waitUntil) {
        repaint(), schedule();
        return;
      }
    }
    let generation = epoch;
    pending = record, repaint();
    let result;
    try {
      result = await chrome.runtime.sendMessage({ type: "lookup", trigger, q }) ?? {
        error: "unknown"
      };
    } catch {
      result = { error: "failed" };
    }
    generation === epoch && (pending = void 0, result.error === "busy" ? waitUntil = Date.now() + (result.waitMs || 1200) : result.error !== "cleared" && (requests.delete(key2), result.offer ? answers.set(key2, result) : (attempted.add(key2), result.error === "blocked" && (pausedUntil = result.until || Date.now() + 9e5), answers.set(key2, {
      error: result.error,
      expires: result.error === "blocked" ? pausedUntil : 1 / 0
    }))), repaint(), schedule());
  }
  function endProbe(completed = !1, keepOpen = !1) {
    if (!probe) return;
    let { record, host, timer, moved } = probe;
    probe = void 0, clearTimeout(timer), record.feeChecked = completed, !keepOpen && record.badge.isConnected && (moved && record.badge.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" })), record.badge.dispatchEvent(new FocusEvent("blur")));
    let restore = () => {
      probe?.host !== host && host.removeAttribute("data-pl-reading");
    };
    keepOpen ? restore() : setTimeout(restore, 180), schedule();
  }
  function readVisibleFee(record) {
    let { badge } = record, host = badge.closest("button");
    if (!host || typeof FocusEvent != "function") return;
    let job = { record, host, start: Date.now(), moved: !1 };
    probe = job, host.setAttribute("data-pl-reading", ""), badge.dispatchEvent(new FocusEvent("focus"));
    function check() {
      if (probe !== job) return;
      if (!canStart() || active || !position(record)) return endProbe(!1, active === record);
      let row = readTooltip(record), age = Date.now() - job.start;
      if (record.details?.fee != null || row && age >= 250 || age >= 1100) {
        endProbe(!0), paint(record);
        return;
      }
      if (!row && !job.moved && age >= 100 && typeof PointerEvent == "function") {
        job.moved = !0;
        let rect = badge.getBoundingClientRect();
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
    let entry = cached(record);
    if (!entry || !("offer" in entry)) return lookup(record, "click");
    record.opening = !0;
    try {
      let response = await chrome.runtime.sendMessage(
        { type: "openComparison", q: record.q, expires: entry.expires }
      );
      if (response?.error === "expired" && answers.get(record.key) === entry)
        return answers.delete(record.key), lookup(record, "click");
      record.linkError = !response?.ok;
    } catch {
      record.linkError = !0;
    } finally {
      record.opening = !1, paint(record);
    }
  }
  function priceTarget(node, record) {
    node.addEventListener("pointerdown", (event) => {
      event.stopPropagation(), event.button === 0 && event.preventDefault();
    }), node.addEventListener("click", (event) => {
      event.preventDefault(), event.stopPropagation(), event.isTrusted && activatePrice(record);
    });
  }
  function summary(container, display, record) {
    let { lines } = display, signature = lines.join(`
`);
    if (container.dataset.summary === signature) return;
    container.dataset.summary = signature;
    let first = document.createElement("strong");
    first.textContent = lines[0], display.status === "priced" && (first.className = "pl-price", first.setAttribute("role", "link"), first.setAttribute("aria-label", lines[0] + ". Open Google Flights in a new tab."), first.tabIndex = 0, priceTarget(first, record), first.addEventListener("keydown", (event) => {
      event.key !== "Enter" || !event.isTrusted || (event.preventDefault(), event.stopPropagation(), event.repeat || activatePrice(record));
    }));
    let rest = lines.slice(1).map((line) => {
      let span = document.createElement("span");
      return span.textContent = line, span;
    });
    container.replaceChildren(first, ...rest);
  }
  function showFloating(record, display) {
    floating || (floating = document.createElement("div"), floating.className = "pl-float pl-summary", floating.setAttribute("role", "tooltip"), floating.addEventListener("pointerenter", () => clearTimeout(leaveTimer)), floating.addEventListener("pointerleave", () => leave(record)), floating.addEventListener("focusin", () => clearTimeout(leaveTimer)), floating.addEventListener("focusout", () => leave(record)), floating.addEventListener("keydown", (event) => {
      event.key === "Escape" && dismiss();
    }), document.body.append(floating)), summary(floating, display, record), floating.classList.toggle("pl-interactive", display.status === "priced");
    let a = record.badge.getBoundingClientRect(), b = floating.getBoundingClientRect();
    floating.style.left = Math.max(6, Math.min(innerWidth - b.width - 6, a.left + (a.width - b.width) / 2)) + "px", floating.style.top = (a.top > b.height + 12 ? a.top - b.height - 7 : a.bottom + 7) + "px";
  }
  function paint(record) {
    let { badge, chip, key: key2 } = record;
    if (!badge.isConnected || !chip.isConnected) return;
    let row = probe?.record === record ? null : readTooltip(record), display = displayFor(record, {
      entry: cached(record),
      pending: pending === record,
      next: pending?.key !== key2 && requests.keys().next().value === key2,
      paused: pausedUntil > Date.now(),
      attempted: attempted.has(key2)
    });
    if (chip.textContent !== display.label) {
      let split = display.label.indexOf("/pt");
      if (split < 0) chip.textContent = display.label;
      else {
        let unit = document.createElement("span");
        unit.className = "pl-unit", unit.textContent = display.label.slice(split), chip.replaceChildren(display.label.slice(0, split), unit);
      }
    }
    chip.dataset.status !== display.status && (chip.dataset.status = display.status);
    let hint = display.status === "priced" ? ". Shift Enter opens Google Flights in a new tab." : ". Shift Enter to check.", description = display.lines.map((line) => line.replace(/\.$/, "")).join(". ") + hint;
    if (chip.getAttribute("aria-label") !== description && chip.setAttribute("aria-label", description), row ? ((!record.tip || record.tip.parentNode !== row.parentNode) && (record.tip?.remove(), record.tip = document.createElement("span"), record.tip.className = "pl-summary", row.after(record.tip)), summary(record.tip, display, record)) : record.tip && (record.tip.remove(), delete record.tip), active === record) {
      if (row || !record.showFloat) {
        floating?.remove(), floating = void 0;
        return;
      }
      showFloating(record, display);
    }
  }
  function repaint() {
    records.forEach(paint);
  }
  function dismiss() {
    clearTimeout(hoverTimer), clearTimeout(leaveTimer), active && (active.showFloat = !1), active = void 0, floating?.remove(), floating = void 0;
  }
  function enter(record) {
    clearTimeout(leaveTimer), active !== record && (probe && endProbe(!1, probe.record === record), record.badge.closest("button")?.removeAttribute("data-pl-reading"), dismiss(), active = record, paint(record), hoverTimer = setTimeout(() => {
      active === record && (record.showFloat = !0, paint(record));
    }, 350));
  }
  function leave(record) {
    if (active !== record) return;
    clearTimeout(hoverTimer), clearTimeout(leaveTimer);
    let close = () => {
      active === record && (dismiss(), schedule(!0));
    };
    (floating || record.tip) && priced(record) ? leaveTimer = setTimeout(close, 250) : close();
  }
  function decorate(badge, info) {
    let chip = document.createElement("span");
    chip.className = "pl-rate";
    let host = badge.closest("button") ?? badge, controller = new AbortController(), options = { signal: controller.signal }, record = { ...info, badge, chip, controller, details: null };
    records.set(badge, record), badge.classList.add("pl-fare"), badge.append(chip), viewport?.observe(badge), host.addEventListener(
      "pointerenter",
      (event) => {
        event.isTrusted && enter(record);
      },
      options
    ), host.addEventListener("pointerleave", () => leave(record), options), host.addEventListener(
      "focus",
      (event) => {
        event.isTrusted && document.hasFocus() && host.matches(":focus-visible") && Date.now() - lastKeyboard < 1500 && enter(record);
      },
      options
    ), host.addEventListener("blur", () => leave(record), options), host.addEventListener(
      "keydown",
      (event) => {
        event.isTrusted && (event.key === "Escape" && dismiss(), event.shiftKey && event.key === "Enter" && (event.preventDefault(), event.stopPropagation(), event.repeat || activatePrice(record)));
      },
      { ...options, capture: !0 }
    ), priceTarget(chip, record);
  }
  function remove(record) {
    probe?.record === record && endProbe(), active === record && dismiss(), viewport?.unobserve(record.badge), record.controller.abort(), record.chip.remove(), record.tip?.remove(), record.badge.classList.remove("pl-fare"), records.delete(record.badge);
  }
  function scan() {
    for (let record of records.values())
      current(record) || remove(record);
    for (let badge of document.querySelectorAll(badgeSelector)) {
      if (records.has(badge)) continue;
      let info = queryFor(badge);
      info && decorate(badge, info);
    }
    repaint(), schedule();
  }
  function element(node) {
    return node.nodeType === 1;
  }
  var owned = ".pl-summary,.pl-rate";
  function ownMutation(change) {
    let { target } = change;
    return (element(target) ? target : target.parentElement)?.closest(owned) ? !0 : change.type === "childList" && [...change.addedNodes, ...change.removedNodes].every(
      (node) => element(node) && node.matches(owned)
    );
  }
  var watch = new MutationObserver((changes) => {
    changes.every(ownMutation) || (changes.some((change) => change.attributeName === "aria-sort") && schedule(!0), active && paint(active), scanTimer || (scanTimer = setTimeout(() => {
      scanTimer = void 0, scan();
    }, 100)));
  });
  document.addEventListener(
    "keydown",
    (event) => {
      event.isTrusted && event.key === "Tab" && (lastKeyboard = Date.now());
    },
    !0
  );
  document.addEventListener("visibilitychange", () => {
    document.hidden ? (endProbe(), dismiss()) : scan();
  });
  window.addEventListener("blur", () => endProbe());
  window.addEventListener(
    "scroll",
    () => {
      endProbe(), floating && dismiss(), schedule(!0);
    },
    { capture: !0, passive: !0 }
  );
  window.addEventListener("resize", () => schedule(!0));
  window.addEventListener("focus", () => schedule(!0));
  chrome.storage.onChanged.addListener((changes, area) => {
    area === "local" && changes.cleared && (endProbe(), epoch++, answers.clear(), pending = void 0, cacheChecked.clear(), attempted.clear(), requests.clear(), dismiss(), records.forEach((record) => {
      record.details = null, record.feeChecked = !1;
    }), repaint(), schedule(!0));
  });
  watch.observe(document.body, {
    subtree: !0,
    childList: !0,
    characterData: !0,
    attributes: !0,
    attributeFilter: ["data-col-id", "aria-sort", "aria-describedby", "data-state"]
  });
  schedule(!0);
  scan();
  setInterval(() => {
    document.hidden || (repaint(), pausedUntil && pausedUntil <= Date.now() && (pausedUntil = 0, schedule()));
  }, 3e4);
})();
