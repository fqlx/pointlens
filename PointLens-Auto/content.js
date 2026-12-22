// Generated from src/. Edit the TypeScript source.
"use strict";
(() => {
  // src/pause.ts
  var causes = {
    rate: "Google limited the number of searches.",
    redirect: "Google redirected the search.",
    denied: "Google declined the search.",
    consent: "Google requested consent.",
    challenge: "Google requested verification.",
    unknown: "Google Flights is unavailable."
  };
  function activePause(value) {
    if (!value || typeof value != "object" || !("until" in value) || typeof value.until != "number" || !Number.isFinite(value.until) || value.until <= Date.now())
      return;
    let reason2 = "reason" in value && typeof value.reason == "string" && Object.hasOwn(causes, value.reason) ? value.reason : "unknown";
    return { until: value.until, reason: reason2 };
  }
  function pauseMessage({ until, reason: reason2 }) {
    let time = new Date(until).toLocaleTimeString([], {
      hour: "numeric",
      minute: "2-digit",
      second: "2-digit"
    });
    return causes[reason2] + " Checks resume at " + time + ".";
  }

  // src/core.ts
  function sameMarket(a, b) {
    return a.from === b.from && a.to === b.to && a.date === b.date && a.cabin === b.cabin;
  }
  var lookupWindowMs = /* @__PURE__ */ Object.freeze({
    visible: 15e3,
    click: 26e3
  }), cabins = Object.freeze({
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
  var currencies = /* @__PURE__ */ [0, 2].map(
    (minimumFractionDigits) => new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      minimumFractionDigits,
      maximumFractionDigits: 2
    })
  ), money = (n) => currencies[Number.isInteger(n) ? 0 : 1].format(n), cpp = (cash, fees, pts) => (Math.round(cash * 100) - Math.round((fees ?? 0) * 100)) / pts;

  // src/group.ts
  var maxExtras = 2;
  function groupWith(first, candidates) {
    let from = /* @__PURE__ */ new Map(), to = /* @__PURE__ */ new Map();
    for (let q of candidates) {
      if (q.date !== first.date || q.cabin !== first.cabin) continue;
      let sameFrom = q.from === first.from;
      if (sameFrom === (q.to === first.to)) continue;
      let options = sameFrom ? to : from, code = sameFrom ? q.to : q.from;
      (options.get(code)?.stops ?? -1) < q.stops && options.set(code, q);
    }
    return [...(from.size >= to.size ? from : to).values()].slice(0, maxExtras);
  }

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
  var tooltipSelector = "[data-reka-popper-content-wrapper]";
  function tooltipRow(badge) {
    let ids = (badge.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean), root = badge.closest("button")?.querySelector(tooltipSelector) ?? ids.map((id) => document.getElementById(id)).map((node) => node?.closest(tooltipSelector) ?? node).find((node) => node?.querySelector(".simple-tooltip__row,[data-dismissable-layer]"));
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
  var openTooltips = /* @__PURE__ */ new WeakMap();
  function readTooltip(award) {
    let { badge } = award;
    if (badge.getAttribute("data-state") === "closed")
      return openTooltips.delete(badge), null;
    let row = tooltipRow(badge);
    if (!row || queryFor(badge)?.id !== award.id) return null;
    let previous = openTooltips.get(badge);
    if (previous?.row === row && previous.id !== award.id) return null;
    previous?.row !== row && openTooltips.set(badge, { row, id: award.id });
    let exact = points(row.children[0]?.textContent), compact = badge.children[1]?.textContent?.trim().match(/(?:\.(\d+))?([km])$/i), unit = compact ? (/m/i.test(compact[2] ?? "") ? 1e6 : 1e3) / 10 ** (compact[1]?.length ?? 0) : 1;
    return !exact || Math.abs(exact - award.points) > unit / 2 ? null : (award.details = { points: exact, fee: confirmedFee(row) }, row);
  }

  // src/content/presentation.ts
  var problems = {
    "no-match": "No comparable USD fare matched the cabin, airports and stop limit.",
    unavailable: "Google Flights returned an incomplete search page.",
    timeout: "No matching fare confirmed in time.",
    "no-results": "No matching flights found.",
    blocked: "Google requested verification, consent or a slower search rate. Searches paused for 15 minutes.",
    invalid: "Check the airports and date.",
    failed: "Search unavailable. Check Google Flights site access."
  };
  function displayFor(award, state) {
    let { entry, pending: pending2, paused } = state;
    if (entry?.offer) {
      let { offer } = entry, price = money(offer.cash) + " USD · " + offer.seller, heading = offer.estimated ? price + " · Estimate" : price;
      if (state.checkingFee)
        return {
          label: "…",
          status: "loading",
          lines: [heading, "Checking award fees"]
        };
      let fee2 = award.details?.fee ?? null, points2 = award.details?.points ?? award.points, cents = cpp(offer.cash, fee2, points2).toFixed(2) + "¢/pt", exact = points2 === award.points ? "" : ` · ${points2.toLocaleString("en-US")} points`, feeText = fee2 == null ? "before fees · USD fee unavailable" : `after ${money(fee2)} in award fees`, stops2 = offer.stops === 0 ? "Nonstop" : `${offer.stops} ${offer.stops === 1 ? "stop" : "stops"}`;
      return {
        label: (offer.estimated ? "≈" : "") + cents + (fee2 == null ? "*" : ""),
        status: "priced",
        lines: [
          heading,
          `${cents}${exact} · ${feeText}`,
          [
            offer.time,
            state.comparison ? stops2 + " comparison" : stops2,
            offer.fare || cabins[award.q.cabin]
          ].join(" · "),
          ...state.comparison && award.q.stops > 0 ? [
            state.comparison === "checking" ? "Checking for a cheaper connecting fare." : "Connecting fare unavailable. It may cost less."
          ] : [],
          offer.estimated ? "Open to check the airline price when available" : "Airline price confirmed",
          award.linkError ? award.inactive ? "Return to this tab and click again." : "Could not open Google Flights. Try again." : "Open Google Flights · flight may differ"
        ]
      };
    }
    if (pending2)
      return {
        label: "…",
        status: pending2,
        lines: ["Checking Google Flights", "Looking for a comparable USD fare"]
      };
    if (paused) return { label: "", status: "waiting", lines: [""] };
    if (entry) {
      let message = problems[entry.error];
      return entry.error === "no-results" || entry.error === "no-match" ? { label: "No fare", status: "empty", lines: [message, "No price used."] } : entry.error === "invalid" ? { label: "No fare", status: "empty", lines: [message] } : {
        label: "Retry",
        status: "empty",
        lines: ["No price after 3 attempts", message, "Click to retry."]
      };
    }
    let automatic = "Automatic checks continue for this page when you switch tabs.";
    return state.next ? {
      label: "…",
      status: "next",
      lines: ["Queued for Google Flights", automatic]
    } : state.retry ? {
      label: "…",
      status: "queued",
      lines: [
        "Trying again automatically",
        problems[state.retry.error],
        `Attempt ${state.retry.failures + 1} of 3 for this row.`
      ]
    } : {
      label: "…",
      status: "queued",
      lines: ["Queued for Google Flights", automatic, "Click to move this fare up."]
    };
  }

  // src/content/priority.ts
  function tableView(table) {
    let sort = table.querySelector('th[aria-sort="ascending"], th[aria-sort="descending"]'), bottom = (table.querySelector("thead") ?? sort)?.getBoundingClientRect().bottom ?? 0, box = table.getBoundingClientRect(), onPage = box.width > 0 && box.height > 0 && box.top < innerHeight && box.bottom > 0 && box.left < innerWidth && box.right > 0;
    return { sortedBy: sort?.getAttribute("data-col-id"), top: Math.max(0, bottom), onPage };
  }
  function cabinPriority({ record, row: { economyPoints } }) {
    return record.q.cabin === "economy" ? 1 : economyPoints && record.points <= economyPoints * 1.25 ? 0 : 2;
  }
  function comparePriority(a, b) {
    let order = a.requested - b.requested || Number(b.onScreen) - Number(a.onScreen) || a.due - b.due || a.row.top - b.row.top;
    if (order) return order;
    let cabin = cabinPriority(a) - cabinPriority(b);
    if (cabin) return cabin;
    let selected = +(b.row.sortedBy === b.record.q.cabin) - +(a.row.sortedBy === a.record.q.cabin);
    return selected || a.record.points - b.record.points || a.left - b.left;
  }
  function nextCash(ordered, selectedColumn2) {
    let first = ordered.find((item) => item.wantCash);
    if (!first || first.requested !== Number.MAX_SAFE_INTEGER) return first;
    let routes = /* @__PURE__ */ new Map(), seen = /* @__PURE__ */ new Set(), preferred, fallback;
    for (let item of ordered) {
      let { q } = item.record, route = [q.from, q.to, q.date].join("/");
      if (first.onScreen && !item.onScreen && !(item.wantCash && routes.get(route)?.get(q.cabin)?.widest))
        continue;
      let cabins2 = routes.get(route) ?? /* @__PURE__ */ new Map();
      routes.set(route, cabins2);
      let turn = cabins2.get(q.cabin) ?? { served: !1 };
      if (cabins2.set(q.cabin, turn), !item.wantCash) {
        turn.served = !0, seen.add(q.cabin);
        continue;
      }
      item.row.sortedBy === q.cabin && q.cabin === selectedColumn2 && (preferred ??= turn), fallback ??= turn, (!turn.widest || q.stops > turn.widest.record.q.stops) && (turn.widest = item);
    }
    if (preferred) return preferred.widest;
    let rows = Array.from(routes.values(), (route) => [...route.values()]);
    for (let i = 0; i < rows.length; i += 2) {
      let pair = rows.slice(i, i + 2);
      for (let row of pair)
        if (!row.some((turn) => turn.served)) return row[0]?.widest;
      let choices = pair.sort((a, b) => served(a) - served(b)).flat().filter((turn) => !turn.served);
      if (choices.length)
        return (choices.find((turn) => !seen.has(turn.widest.record.q.cabin)) ?? choices[0])?.widest;
    }
    return fallback?.widest;
  }
  function served(row) {
    return row.filter((turn) => turn.served).length;
  }

  // src/content.ts
  var records = /* @__PURE__ */ new Map(), answers = /* @__PURE__ */ new Map(), pending = /* @__PURE__ */ new Map(), cacheChecked = /* @__PURE__ */ new Set(), individual = /* @__PURE__ */ new Set(), retryDelays = [3e3, 1e4], incompleteDelays = [1250, 3e3], retries = /* @__PURE__ */ new Map(), requests = /* @__PURE__ */ new Map(), nextRequest, requestOrder = 0, lookupId = 0, epoch = 0, probe, feeTimer, active, floating, queueTimer, retryTimer, scanTimer, scanFrame, hoverTimer, leaveTimer, settleUntil = 0, waitUntil = 0, marketWait, pausedUntil = 0, reason = "unknown", lastKeyboard = 0, selectedColumn = "premium";
  function current(record) {
    return record.badge.isConnected && record.chip.isConnected && records.get(record.badge) === record && queryFor(record.badge)?.id === record.id;
  }
  function cached(key2) {
    let entry = answers.get(key2);
    return entry && entry.expires > Date.now() ? entry : void 0;
  }
  function comparison(record) {
    let entry = cached(record.key), retry = retries.get(record.key), miss = entry?.error ?? retry?.error, limit = record.q.stops;
    if (entry?.offer || requests.has(record.key) || miss && miss !== "timeout" && miss !== "unavailable" || !miss && (pausedUntil > Date.now() || !cacheChecked.has(record.key)) || !limit && !entry)
      return { entry, q: record.q };
    let best;
    for (let stops2 = limit ? 0 : 1; stops2 < (limit || 6); stops2++) {
      let q = { ...record.q, stops: stops2 }, quote = cached(key(q));
      quote?.offer && quote.offer.stops <= limit && (!best || quote.offer.cash < best.entry.offer.cash) && (best = { entry: quote, q });
    }
    return best ?? { entry, q: record.q };
  }
  function priced(record) {
    return !!comparison(record).entry?.offer;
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
  function foreground() {
    return !document.hidden && document.hasFocus();
  }
  var visited = foreground();
  function canStart() {
    return visited && !0;
  }
  function schedule(settle = !1) {
    settle && (settleUntil = Date.now() + 160), !(!canStart() || queueTimer) && (queueTimer = setTimeout(nextVisible, 60));
  }
  function waitForDispatch(until) {
    clearTimeout(retryTimer), retryTimer = setTimeout(
      () => {
        clearTimeout(queueTimer), nextVisible();
      },
      Math.max(0, Math.min(2147e6, until - Date.now()))
    );
  }
  function hasSlot() {
    return pending.size < 2;
  }
  function dispatchAt() {
    let at = waitUntil;
    for (let { started } of pending.values()) at = Math.max(at, started + 500);
    return at;
  }
  function coveredByPending({ q }) {
    for (let { record, group } of pending.values())
      if (sameMarket(record.q, q) || group.some((other) => sameMarket(other, q))) return !0;
    return !1;
  }
  function marketWaitUntil(q, now) {
    return marketWait && marketWait.until > now && sameMarket(marketWait.q, q) ? marketWait.until : 0;
  }
  function yieldRemovedLookup(now, replacementAt) {
    let latest = [...pending.values()].at(-1);
    if (!latest || latest.superseded || requests.has(latest.record.key)) return;
    if (!Number.isFinite(replacementAt) || records.get(latest.record.badge) === latest.record || [...records.values()].some(
      (row) => sameMarket(row.q, latest.record.q) || latest.group.some((q) => sameMarket(row.q, q))
    )) {
      delete latest.missingSince;
      return;
    }
    latest.missingSince ??= now;
    let due = Math.max(latest.missingSince + 350, dispatchAt(), replacementAt);
    if (now < due) return waitForDispatch(due);
    latest.superseded = !0, chrome.runtime.sendMessage({ type: "supersede", requestId: latest.requestId }).catch(() => {
    });
  }
  async function restorePrices(queries) {
    let generation = epoch, previous = new Map([...queries.keys()].map((key2) => [key2, answers.get(key2)]));
    if (!chrome.runtime?.sendMessage) return;
    let result = await chrome.runtime.sendMessage({ type: "cached", queries: [...queries.values()] }).catch(() => null);
    if (generation !== epoch || !result?.quotes) return;
    let changed = !1;
    result.until && result.until > pausedUntil && result.until > Date.now() && (pausedUntil = result.until, reason = result.reason ?? "unknown", changed = !0, waitForDispatch(pausedUntil));
    for (let key2 of queries.keys()) {
      let quote = result.quotes[key2];
      if (!quote || quote.expires <= Date.now() || pending.has(key2)) continue;
      let entry = answers.get(key2);
      entry?.offer && entry.expires >= quote.expires || entry?.error && entry !== previous.get(key2) || (retries.delete(key2), answers.set(key2, quote), requests.delete(key2), changed = !0);
    }
    changed && repaint();
  }
  function inViewport(rect, headerBottom = 0) {
    return Math.min(rect.bottom, innerHeight) - Math.max(rect.top, headerBottom) >= rect.height / 2 && Math.min(rect.right, innerWidth) - Math.max(rect.left, 0) >= rect.width / 2;
  }
  function position(record) {
    let { badge } = record, rect = badge.getBoundingClientRect();
    if (!(rect.width <= 0 || rect.height <= 0 || badge.closest("[hidden]")) && badge.checkVisibility?.({ checkOpacity: !0, checkVisibilityCSS: !0 }) !== !1)
      return current(record) ? rect : void 0;
  }
  function needsFee({ badge, feeChecked, details, inView }) {
    return (feeChecked === "offscreen" ? !!inView : !feeChecked) && details?.fee == null && (badge.hasAttribute("data-grace-area-trigger") || !!badge.closest("button.st-cabin-badge-host"));
  }
  function nextVisible() {
    if (queueTimer = void 0, !canStart()) return;
    let now = Date.now(), settling = now < settleUntil;
    pausedUntil && pausedUntil <= now && (pausedUntil = 0, repaint());
    let focused = foreground();
    if (!pending.size && !requests.size && !active && !pausedUntil && ![...records.values()].some((record) => {
      let entry = cached(record.key);
      return !cacheChecked.has(record.key) || !entry && (focused || !answers.has(record.key)) || focused && !probe && !feeTimer && needsFee(record);
    }))
      return;
    let picking = hasSlot() && !settling && !pausedUntil, retryAt = 1 / 0, visible = [], rows = /* @__PURE__ */ new Map(), tables = /* @__PURE__ */ new Map();
    for (let record of records.values()) {
      let { badge } = record, entry = cached(record.key), wantCash = (!(!focused && answers.has(record.key) && !entry) || requests.has(record.key)) && !entry && !coveredByPending(record) && !(retries.get(record.key)?.repeatedMiss && priced(record)), wantCache = !cacheChecked.has(record.key) && (!entry?.offer || !!entry.offer.estimated), wantFee = focused && needsFee(record);
      if (!picking && !wantCash && !wantCache && !wantFee && !pending.has(record.key)) continue;
      let table = badge.closest("table");
      if (!table) continue;
      let view = tables.get(table);
      view || (view = tableView(table), tables.set(table, view));
      let rect = position(record);
      if (rect) {
        let onScreen = inViewport(rect, view.top);
        if (!onScreen && !view.onPage) continue;
        let tr = badge.closest("tr") ?? badge, row = rows.get(tr);
        row || (row = { top: tr.getBoundingClientRect().top, sortedBy: view.sortedBy }, rows.set(tr, row)), record.q.cabin === "economy" && (row.economyPoints = record.points);
        let request = requests.get(record.key), retry = !request && wantCash ? retries.get(record.key) : void 0, due = wantCash ? Math.max(retry?.due ?? 0, marketWaitUntil(record.q, now)) : 0;
        due > now && (retryAt = Math.min(retryAt, due)), visible.push({
          record,
          onScreen,
          row,
          left: rect.left,
          wantCash: wantCash && due <= now,
          due,
          wantCache,
          wantFee,
          // Keep click order, preferring the clicked program over other visible
          // awards for the same fare. Fall back to a duplicate if it scrolls away.
          requested: request ? request.order * 2 + +(request.id !== record.id) : Number.MAX_SAFE_INTEGER
        });
      }
    }
    let ordered = visible.sort(comparePriority);
    for (let [key2, lookup2] of pending) {
      if (ordered.some(({ record }) => record === lookup2.record)) continue;
      let replacement = ordered.find(({ record }) => record.key === key2);
      if (replacement) {
        let previous = lookup2.record;
        lookup2.record = replacement.record, paint(previous), paint(lookup2.record);
      }
    }
    let cash = picking && nextCash(ordered, selectedColumn);
    if (pausedUntil) waitForDispatch(pausedUntil);
    else if (settling) waitForDispatch(settleUntil);
    else if (pending.size === 2)
      yieldRemovedLookup(now, ordered.some((item) => item.wantCash) ? now : retryAt);
    else if (cash) {
      let at = dispatchAt();
      if (Date.now() < at) waitForDispatch(at);
      else {
        let { record } = cash, manual = requests.has(record.key), retrying = retries.has(record.key), canGroup = ({ key: key2 }) => {
          if (individual.has(key2) || requests.has(key2)) return !1;
          let retry = retries.get(key2);
          return retrying ? retry?.failures === 1 && retry.error === "unavailable" : !retry;
        }, others = canGroup(record) ? ordered.filter((item) => item.wantCash && canGroup(item.record)).map((item) => item.record.q) : [];
        lookup(record, manual ? "click" : "visible", groupWith(record.q, others));
      }
    } else picking && Number.isFinite(retryAt) && waitForDispatch(retryAt);
    let next = ordered.find(
      ({ record }) => requests.has(record.key) && (!pending.has(record.key) || pending.get(record.key)?.indicator)
    )?.record;
    if (next !== nextRequest) {
      let previous = nextRequest;
      nextRequest = next, previous && paint(previous), next && paint(next);
    }
    let fresh = /* @__PURE__ */ new Map();
    for (let { record, wantCache } of ordered)
      if (wantCache && (cacheChecked.add(record.key), pending.has(record.key) || fresh.set(record.key, record.q), fresh.size === 64)) {
        schedule();
        break;
      }
    if (fresh.size && restorePrices(fresh), !!focused) {
      if (active?.inView !== void 0) {
        let table = active.badge.closest("table"), top = table ? (tables.get(table) ?? tableView(table)).top : 0, rect = position(active);
        (!rect || !inViewport(rect, top)) && dismiss();
      }
      !settling && !probe && !active && !feeTimer && nextFee(ordered.filter((item) => item.wantFee).map((item) => item.record));
    }
  }
  function nextFee(remaining) {
    if (feeTimer = void 0, probe || active || !foreground() || !canStart() || Date.now() < settleUntil) return;
    let fee2;
    for (; fee2 = remaining.shift(); ) {
      if (!fee2.chip.isConnected) return schedule();
      if (needsFee(fee2) && fee2.badge.getAttribute("data-state") === "closed" && !fee2.badge.closest("button")?.contains(document.activeElement) && position(fee2))
        break;
    }
    if (!(!fee2 || document.querySelector('[role="dialog"][aria-modal="true"]'))) {
      for (let trigger of document.querySelectorAll(
        '[data-grace-area-trigger][data-state$="open"]'
      )) {
        if (records.get(trigger)?.inView !== !1) return;
        let rect = trigger.getBoundingClientRect();
        if (rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth)
          return;
      }
      readFee(fee2, remaining);
    }
  }
  function recoverGroup(routes, generation) {
    if (generation !== epoch || !chrome.runtime?.id) return;
    let keys = /* @__PURE__ */ new Map();
    for (let { key: key2, q } of records.values())
      pending.has(key2) || cached(key2)?.offer || routes.some((r) => sameMarket(r, q) && q.stops <= r.stops) && keys.set(key2, q);
    keys.size && restorePrices(keys);
  }
  function retryable(error) {
    return error === "timeout" || error === "failed" || error === "unavailable";
  }
  function recordFailure(key2, error) {
    error === "failed" && cacheChecked.delete(key2);
    let previous = retries.get(key2), failures = previous?.failures ?? 0, delay = (error === "unavailable" ? incompleteDelays : retryDelays)[failures];
    retryable(error) && delay !== void 0 ? retries.set(key2, {
      failures: failures + 1,
      due: Date.now() + delay,
      error,
      repeatedMiss: previous?.error === "timeout" && error === "timeout"
    }) : (retries.delete(key2), answers.set(key2, { error, expires: Date.now() + 6e5 }));
  }
  async function lookup(record, trigger, group = []) {
    let { key: key2, q } = record;
    if (pending.has(key2) || !current(record) || cached(key2)?.offer) return;
    if (trigger === "click") {
      if (pausedUntil > Date.now()) return;
      let queuedBehindAnother = requests.size > 0 && !requests.has(key2);
      if (requests.has(key2) || (requests.set(key2, { order: ++requestOrder, id: record.id }), queuedBehindAnother || (waitUntil = 0, clearTimeout(retryTimer))), answers.delete(key2), queuedBehindAnother || !hasSlot() || coveredByPending(record) || marketWaitUntil(q, Date.now()) > 0 || Date.now() < dispatchAt()) {
        repaint(), schedule();
        return;
      }
    }
    let generation = epoch, orderAtDispatch = requestOrder, job = { record, group, started: Date.now(), requestId: ++lookupId };
    pending.set(key2, job), hasSlot() && waitForDispatch(dispatchAt()), waitUntil ? (waitUntil = 0, job.indicator = setTimeout(() => {
      delete job.indicator, records.forEach((item) => {
        item.key === key2 && paint(item);
      }), requests.size > 1 && schedule();
    }, 120)) : repaint();
    let deadline, result, overdue = !1;
    try {
      let lost = new Promise((resolve) => {
        let maxWait = lookupWindowMs[trigger];
        deadline = setTimeout(() => {
          overdue = !0, resolve({ error: "failed" });
        }, maxWait + 2e3);
      }), reply = chrome.runtime.sendMessage({
        type: "lookup",
        trigger,
        q,
        requestId: job.requestId,
        ...group.length ? { group } : {}
      });
      reply.then((value) => {
        overdue && (value?.offer || value?.quotes) && recoverGroup([q, ...group], generation);
      }).catch(() => {
      }), result = await Promise.race([reply, lost]) ?? { error: "failed" };
    } catch {
      result = { error: "failed" };
    } finally {
      clearTimeout(deadline);
    }
    if (generation === epoch) {
      if (clearTimeout(job.indicator), pending.delete(key2), clearTimeout(retryTimer), result.nextStart && (result.offer || result.error === "individual") && orderAtDispatch === requestOrder && result.nextStart > Date.now() && (waitUntil = Math.max(waitUntil, result.nextStart)), result.quotes)
        for (let other of group) {
          for (let stops2 = 0; stops2 <= other.stops; stops2++) {
            let id2 = key({ ...other, stops: stops2 }), quote = result.quotes[id2];
            !quote || quote.expires <= Date.now() || pending.has(id2) || cached(id2)?.offer || (retries.delete(id2), requests.delete(id2), answers.set(id2, quote));
          }
          let id = key(other);
          cached(id)?.offer || individual.add(id);
        }
      if (result.error === "individual")
        individual.add(key2);
      else if (result.error === "busy" && result.marketBusy)
        marketWait = { q, until: Date.now() + (result.waitMs || 1200) };
      else if (result.error === "busy")
        waitUntil = trigger === "visible" && orderAtDispatch !== requestOrder ? 0 : result.nextStart ?? Date.now() + (result.waitMs || 1200), requests.has(key2) && (nextRequest = record);
      else if (result.error !== "cleared") {
        if (requests.delete(key2), result.error === "blocked")
          pausedUntil = Math.max(pausedUntil, result.until || Date.now() + 9e5), reason = result.reason ?? "unknown";
        else if (result.offer) {
          retries.delete(key2), answers.set(key2, { offer: result.offer, expires: result.expires }), individual.delete(key2);
          let related = /* @__PURE__ */ new Map();
          for (let stops2 = result.offer.estimated ? 0 : result.offer.stops; stops2 <= q.stops; stops2++) {
            if (stops2 === q.stops) continue;
            let query = { ...q, stops: stops2 }, id = key(query);
            cacheChecked.has(id) && !cached(id)?.offer && related.set(id, query);
          }
          related.size && restorePrices(related);
        } else if (recordFailure(key2, result.error), retryable(result.error))
          for (let other of group) {
            let id = key(other);
            !cached(id) && !pending.has(id) && recordFailure(id, result.error);
          }
      }
      (result.error === "failed" || result.error === "timeout" || result.offer && group.length && !result.quotes) && recoverGroup([q, ...group], generation), repaint(), canStart() && waitForDispatch(Date.now());
    }
  }
  function endProbe(completed = !1, keepOpen = !1) {
    if (clearTimeout(feeTimer), feeTimer = void 0, !probe) return;
    let { record, host, timer, moved } = probe;
    probe = void 0, clearTimeout(timer), record.feeChecked = completed, !keepOpen && record.badge.isConnected && (moved && record.badge.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" })), record.badge.dispatchEvent(new FocusEvent("blur")));
    let restore = () => {
      probe?.host !== host && host.removeAttribute("data-pl-reading");
    };
    keepOpen ? restore() : setTimeout(restore, 180), completed || schedule();
  }
  function readFee(record, remaining) {
    let { badge } = record, host = badge.closest("button");
    if (!host || typeof FocusEvent != "function") return;
    let job = { record, host, start: Date.now(), moved: !1 };
    probe = job, host.setAttribute("data-pl-reading", ""), badge.dispatchEvent(new FocusEvent("focus"));
    function check() {
      if (probe !== job) return;
      let rect = foreground() && canStart() && position(record);
      if (!rect) return endProbe();
      let row = readTooltip(record), age = Date.now() - job.start, offscreen = !row && age >= 150 && record.inView === !1 && !inViewport(rect);
      if (record.details?.fee != null || row && age >= 250 || offscreen || age >= 1100) {
        endProbe(offscreen ? "offscreen" : !0), paint(record), remaining.length ? feeTimer = setTimeout(() => nextFee(remaining), 16) : schedule();
        return;
      }
      !row && !job.moved && age >= 100 && inViewport(rect) && typeof PointerEvent == "function" && (job.moved = !0, badge.dispatchEvent(
        new PointerEvent("pointermove", {
          pointerType: "mouse",
          clientX: rect.left + rect.width / 2,
          clientY: rect.top + rect.height / 2
        })
      )), job.timer = setTimeout(check, age < 100 ? 16 : 40);
    }
    job.timer = setTimeout(check, 8);
  }
  async function activatePrice(record) {
    if (document.hidden || record.opening || !current(record)) return;
    let { entry, q } = comparison(record);
    if (!entry?.offer) return lookup(record, "click");
    record.opening = !0;
    try {
      let response = await chrome.runtime.sendMessage({
        type: "openComparison",
        q,
        expires: entry.expires
      });
      if (response?.error === "expired" && answers.get(key(q)) === entry)
        return answers.delete(key(q)), repaint(), lookup(record, "click");
      record.inactive = response?.error === "inactive", record.linkError = !response?.ok;
    } catch {
      record.inactive = !1, record.linkError = !0;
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
  function checkingFee(record) {
    return record.feeWait === null || !needsFee(record) || active === record || typeof FocusEvent != "function" || !foreground() || !canStart() ? !1 : (record.feeWait === void 0 && (record.feeWait = setTimeout(() => {
      record.feeWait = null, current(record) && needsFee(record) && paint(record);
    }, 450)), !0);
  }
  function paint(record) {
    let { badge, chip, key: key2 } = record;
    if (!badge.isConnected || !chip.isConnected) return;
    let row = probe?.record === record ? null : readTooltip(record), { entry, q } = comparison(record), paused = pausedUntil > Date.now(), job = paused ? void 0 : pending.get(key2) ?? [...pending.values()].find((item) => item.group.some((q2) => sameMarket(q2, record.q))), display = displayFor(record, {
      entry,
      checkingFee: !!entry?.offer && checkingFee(record),
      comparison: record.q.stops === q.stops ? void 0 : cached(key2) || retries.get(key2)?.repeatedMiss || paused ? "finished" : "checking",
      retry: retries.get(key2),
      pending: job && !job.indicator ? job.record === record ? "loading" : "shared" : void 0,
      next: nextRequest === record && requests.has(key2),
      paused
    });
    if (chip.textContent !== display.label) {
      let split = display.label.indexOf("/pt");
      if (split < 0) chip.textContent = display.label;
      else {
        let unit = document.createElement("span");
        unit.className = "pl-unit", unit.textContent = display.label.slice(split), chip.replaceChildren(display.label.slice(0, split), unit);
      }
    }
    let kind = entry?.offer ? entry.offer.estimated ? "estimate" : "airline" : "";
    if (chip.dataset.kind !== kind && (chip.dataset.kind = kind), chip.dataset.status !== display.status && (chip.dataset.status = display.status), display.status === "waiting") {
      chip.removeAttribute("aria-label"), record.tip?.remove(), delete record.tip, active === record && dismiss();
      return;
    }
    let hint = display.status === "priced" ? ". Shift Enter opens Google Flights in a new tab." : display.status === "queued" || display.status === "empty" ? ". Shift Enter to check." : ".", description = display.lines.map((line) => line.replace(/\.$/, "")).join(". ") + hint;
    if (chip.getAttribute("aria-label") !== description && chip.setAttribute("aria-label", description), row ? ((!record.tip || record.tip.parentNode !== row.parentNode) && (record.tip?.remove(), record.tip = document.createElement("span"), record.tip.className = "pl-summary", row.after(record.tip)), summary(record.tip, display, record)) : record.tip && (record.tip.remove(), delete record.tip), active === record) {
      if (row || !record.showFloat) {
        floating?.remove(), floating = void 0;
        return;
      }
      showFloating(record, display);
    }
  }
  var notice, dismissedUntil = 0;
  function showStatus() {
    if (pausedUntil <= Date.now() || dismissedUntil === pausedUntil || !records.size || ![...records.values()].some((item) => item.chip.dataset.status === "waiting")) {
      notice?.remove(), notice = void 0;
      return;
    }
    let text = pauseMessage({ until: pausedUntil, reason });
    if (notice?.isConnected && notice.dataset.message === text) return;
    notice?.remove(), notice = document.createElement("div"), notice.className = "pl-notice", notice.dataset.message = text;
    let title = document.createElement("strong");
    title.textContent = "PointLens";
    let status = document.createElement("span");
    status.setAttribute("role", "status"), status.textContent = text;
    let dismissButton = document.createElement("button");
    dismissButton.type = "button", dismissButton.textContent = "×", dismissButton.setAttribute("aria-label", "Dismiss PointLens notice"), dismissButton.addEventListener("click", () => {
      dismissedUntil = pausedUntil, notice?.remove(), notice = void 0;
    }), notice.append(title, status, dismissButton), document.body.append(notice);
  }
  function repaint() {
    records.forEach(paint), showStatus();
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
    record.feeWait != null && clearTimeout(record.feeWait), probe?.record === record && endProbe(), active === record && dismiss(), viewport?.unobserve(record.badge), record.controller.abort(), record.chip.remove(), record.tip?.remove(), record.badge.classList.remove("pl-fare"), records.delete(record.badge);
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
  var owned = ".pl-summary,.pl-rate,.pl-notice";
  function ownMutation(change) {
    let { target } = change;
    return (element(target) ? target : target.parentElement)?.closest(owned) ? !0 : element(target) && records.get(target)?.chip.isConnected === !1 ? !1 : change.type === "childList" && [...change.addedNodes, ...change.removedNodes].every(
      (node) => element(node) && node.matches(owned) || !!node.parentElement?.closest(owned)
    );
  }
  function tooltipHost(change) {
    let target = element(change.target) ? change.target : change.target.parentElement;
    if (!target) return null;
    if (change.type === "attributes")
      return change.attributeName !== "data-state" && change.attributeName !== "aria-describedby" ? null : target.closest("button");
    if (target.closest(tooltipSelector)) return target.closest("button") ?? target;
    if (change.type !== "childList") return null;
    let added = change.addedNodes[0]?.parentElement?.closest(tooltipSelector);
    if (added && Array.from(change.addedNodes).every((node) => added.contains(node)))
      return added.closest("button") ?? added;
    let nodes = [...change.addedNodes, ...change.removedNodes];
    return !nodes.length || !nodes.every((node) => element(node) && node.matches(tooltipSelector)) ? null : target.closest("button") ?? nodes[0]?.parentElement?.closest("button") ?? target;
  }
  function tableChanged(change) {
    if (change.type === "attributes")
      return change.attributeName === "aria-sort" || change.attributeName === "data-col-id";
    if ((element(change.target) ? change.target : change.target.parentElement)?.closest("tbody,tr")) return !0;
    for (let node of change.addedNodes) {
      let parent = node.parentElement;
      if (parent?.closest("tbody,tr") && !parent.closest(owned)) return !0;
    }
    return [...change.addedNodes, ...change.removedNodes].some(
      (node) => element(node) && (node.matches("table,tbody,tr") || node.querySelector("tbody,tr"))
    );
  }
  var watch = new MutationObserver((changes) => {
    let touched = /* @__PURE__ */ new Set(), tooltip = !1;
    if (changes = changes.filter((change) => {
      if (ownMutation(change)) return !1;
      let host = tooltipHost(change);
      if (!host) return !0;
      tooltip = !0;
      let badge = host.matches("button") && host.querySelector(badgeSelector), record = badge && records.get(badge);
      return record && record !== probe?.record && touched.add(record), !1;
    }), !(!changes.length && !tooltip)) {
      if (active && touched.add(active), touched.forEach(paint), !changes.length) {
        !probe && !active && !feeTimer && schedule();
        return;
      }
      if (changes.some((change) => change.attributeName === "aria-sort") && schedule(!0), scanFrame === void 0) {
        if (!changes.some(tableChanged)) {
          changes.some((change) => change.type === "attributes" || change.type === "childList") && schedule();
          return;
        }
        !document.hidden && typeof requestAnimationFrame == "function" ? (clearTimeout(scanTimer), scanTimer = void 0, scanFrame = requestAnimationFrame(() => {
          scanFrame = void 0, scan();
        })) : scanTimer || (scanTimer = setTimeout(() => {
          scanTimer = void 0, scan();
        }, 100));
      }
    }
  });
  document.addEventListener(
    "click",
    (event) => {
      if (!event.isTrusted) return;
      let header = event.target?.closest?.("th[data-col-id]");
      header && (selectedColumn = header.getAttribute("data-col-id"), schedule(!0));
    },
    !0
  );
  document.addEventListener(
    "keydown",
    (event) => {
      event.isTrusted && event.key === "Tab" && (lastKeyboard = Date.now());
    },
    !0
  );
  function resume() {
    foreground() && (visited = !0), cacheChecked.clear(), schedule(!0);
  }
  document.addEventListener("visibilitychange", () => {
    document.hidden ? (endProbe(), dismiss(), scanFrame !== void 0 ? (typeof cancelAnimationFrame == "function" && cancelAnimationFrame(scanFrame), scanFrame = void 0, scan()) : schedule()) : (resume(), scan());
  });
  window.addEventListener("blur", () => {
    endProbe(), dismiss();
  });
  window.addEventListener(
    "scroll",
    (event) => {
      endProbe();
      let scroller = event.target;
      floating && active && (!scroller?.nodeType || scroller.contains(active.badge)) && dismiss(), schedule(!0);
    },
    { capture: !0, passive: !0 }
  );
  window.addEventListener("resize", () => schedule(!0));
  window.addEventListener("focus", resume);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    let pause = activePause(changes.searchPause?.newValue);
    if (pause && (pausedUntil = pause.until, reason = pause.reason, repaint(), waitForDispatch(pausedUntil)), !!changes.cleared) {
      visited = foreground(), endProbe(), clearTimeout(retryTimer);
      for (let job of pending.values()) clearTimeout(job.indicator);
      pending.clear(), waitUntil = 0, marketWait = void 0, epoch++, answers.clear(), individual.clear(), cacheChecked.clear(), retries.clear(), requests.clear(), nextRequest = void 0, dismiss(), records.forEach((record) => {
        record.details = null, record.feeChecked = !1;
      }), repaint(), schedule(!0);
    }
  });
  chrome.runtime.onMessage?.addListener((message, sender) => {
    if (sender.id !== chrome.runtime.id || sender.tab || !message || typeof message != "object" || !("type" in message))
      return;
    if (message.type === "pricesReady" && "keys" in message && Array.isArray(message.keys)) {
      let keys = new Set(message.keys), queries = /* @__PURE__ */ new Map();
      for (let { key: key2, q } of records.values())
        keys.has(key2) && !pending.has(key2) && queries.set(key2, q);
      queries.size && restorePrices(queries);
      return;
    }
    if (message.type !== "confirmed" || !("q" in message) || !valid(message.q) || !("previous" in message) || typeof message.previous != "number")
      return;
    let related = /* @__PURE__ */ new Map();
    for (let stops2 = 0; stops2 <= 5; stops2++) {
      let q = { ...message.q, stops: stops2 }, id = key(q), entry = cached(id);
      entry?.offer?.estimated && entry.expires === message.previous && related.set(id, q);
    }
    related.size && restorePrices(related);
  });
  watch.observe(document.body, {
    subtree: !0,
    childList: !0,
    characterData: !0,
    attributes: !0,
    attributeFilter: ["data-col-id", "aria-sort", "aria-describedby", "data-state"]
  });
  scan();
  setInterval(() => {
    document.hidden || (repaint(), schedule());
  }, 3e4);
})();
