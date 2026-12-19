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
  function stops(value) {
    let text = String(value).trim();
    if (/^(non[- ]?stop|direct)$/i.test(text)) return 0;
    let m = text.match(/^([0-5])\s*stops?$/i);
    return m ? Number(m[1]) : null;
  }
  function valid(value) {
    if (!value || typeof value != "object") return !1;
    let q = value;
    return iata(q.from) && iata(q.to) && q.from !== q.to && typeof q.date == "string" && day(q.date) === q.date && typeof q.cabin == "string" && Object.hasOwn(cabins, q.cabin) && typeof q.stops == "number" && Number.isInteger(q.stops) && q.stops >= 0 && q.stops <= 5;
  }

  // src/fares.ts
  var bookingSelector = 'button[aria-label^="Continue to book with "]', unsupported = /self.transfer|separate tickets|mixed cabin/i, flightLabel = /^From ([\d,]+(?:\.\d{1,2})?) US dollars?\. (Nonstop|[1-5][ -]stops?) flight with (.+?)\. Leaves .+? at (\d{1,2}:\d{2} [AP]M) on [A-Za-z]+, ([A-Za-z]+ \d{1,2}) and arrives .+?Select flight\.?$/i, bookingLabel = /^Continue to book with (.+?) for ([\d,]+(?:\.\d{1,2})?) US dollars?$/i;
  function clean(value) {
    return (value ?? "").replace(/[\u200b-\u200f\u2060\ufeff]/g, "").replace(/\s+/g, " ").trim();
  }
  function label(node) {
    return clean(node?.getAttribute("aria-label"));
  }
  function rendered(node) {
    return node.getClientRects().length > 0 && !node.closest("[hidden],[inert]") && node.checkVisibility?.({ checkOpacity: !0, checkVisibilityCSS: !0 }) !== !1;
  }
  function dollars(text) {
    let amount = Number(text.replaceAll(",", ""));
    return Number.isFinite(amount) && amount > 0 && amount < 1e6 ? amount : null;
  }
  function same(a, b) {
    return clean(a).toLowerCase() === clean(b).toLowerCase();
  }
  function hasCabin(text, cabin) {
    return same(clean(text).replace(/\s*\(.*$/, ""), cabins[cabin]);
  }
  var dayFormat = (month) => new Intl.DateTimeFormat("en-US", { month, day: "numeric", timeZone: "UTC" }), longDay = dayFormat("long"), shortDay = dayFormat("short");
  function matchesQuery(doc, q) {
    let first = (selector) => Array.from(doc.querySelectorAll(selector)).find(rendered);
    if (first(
      '[role="dialog"],[aria-modal="true"],[role="listbox"][aria-label="Select your preferred seating class."]'
    ))
      return !1;
    let box = (name) => clean(
      doc.querySelector('[aria-label="' + name + '."]')?.closest('[role="combobox"]')?.innerText
    ), track = first('[aria-label^="Track prices from "][aria-label*=" departing "]'), departure = first('input[aria-label="Departure"]');
    return label(first('input[aria-label^="Where from?"]')).endsWith(" " + q.from) && label(first('input[aria-label^="Where to?"]')).endsWith(" " + q.to) && box("Change ticket type") === "One way" && hasCabin(box("Change seating class"), q.cabin) && !!first('button[aria-label="1 passenger"],button[aria-label^="1 passenger,"]') && clean(departure?.value).endsWith(shortDay.format(new Date(q.date))) && (!track || label(track).endsWith("departing " + q.date));
  }
  function parseChoice(text, q) {
    let description = clean(text), [, price, stopLabel, airline, time, date] = description.match(flightLabel) ?? [];
    if (!price || !stopLabel || !airline || !time || date !== longDay.format(new Date(q.date)) || unsupported.test(description))
      return null;
    let rank = dollars(price), stops2 = stopLabel.toLowerCase() === "nonstop" ? 0 : parseInt(stopLabel, 10), carrier = airline.split(/\. Operated by /i, 1)[0]?.trim();
    if (rank === null || stops2 > q.stops || !carrier || carrier.length > 100) return null;
    let choice = { rank, stops: stops2, carrier, time };
    return q.cabin === "business" && stops2 === 0 && /\bFirst Class\b/i.test(description) && (choice.firstClass = !0), choice;
  }
  function choose(doc, q) {
    if (!matchesQuery(doc, q)) return null;
    let best = null;
    for (let node of doc.querySelectorAll('[role="link"][aria-label^="From "]')) {
      if (!rendered(node)) continue;
      let choice = parseChoice(label(node), q);
      choice && (!best || choice.rank < best.choice.rank || choice.rank === best.choice.rank && choice.stops < best.choice.stops) && (best = { node, choice });
    }
    return best;
  }
  function parseOffer(text, section) {
    let [, sellerLabel, price] = clean(text).match(bookingLabel) ?? [];
    if (!sellerLabel || !price || unsupported.test(sellerLabel)) return null;
    let cash = dollars(price), [raw, ...parts] = sellerLabel.split(", "), seller = raw?.replace(/ airline$/i, ""), fare = parts.join(", ");
    return cash === null || !seller || seller.length > 65 || fare.length > 80 || !clean(section).replace(/\s/g, "").toLowerCase().startsWith("bookwith" + seller.replace(/\s/g, "").toLowerCase() + "airline") ? null : { seller, fare, cash };
  }
  function selectedTrip(doc, q, choice) {
    let [prefix = "", selected = ""] = clean(doc.body.innerText).split("Selected flights"), trip = selected.split(/Book with points|Booking options|Book with /, 1)[0], cabin = prefix.match(/One way\s*(Premium economy|Economy|Business|First)\b/i)?.[1];
    if (!trip || !cabin || !hasCabin(cabin, q.cabin) || !/\b1 passenger\b/.test(prefix) || unsupported.test(trip))
      return null;
    let [, day2, time] = trip.match(/\b([A-Za-z]{3} \d{1,2})\s+(\d{1,2}:\d{2} [AP]M)\b/) ?? [], stops2 = trip.match(/\b(nonstop|[1-5] stops?)\b/i)?.[1], route = new RegExp("\\b" + q.from + "\\s*[–—→-]\\s*" + q.to + "\\b");
    return day2 !== shortDay.format(new Date(q.date)) || time !== choice.time || !route.test(trip) || !stops2 || stops(stops2) !== choice.stops ? null : trip;
  }
  function sellerCard(button, body) {
    for (let node = button.parentElement; node && node !== body; node = node.parentElement)
      if (/Book with /i.test(node.innerText)) return node;
    return null;
  }
  function downgrade(button, card) {
    if (/continue anyway/i.test(button.innerText)) return !0;
    for (let node = button.parentElement; node && !(node.querySelectorAll(bookingSelector).length > 1); node = node.parentElement) {
      if (/continue anyway|not included:\s*(?:business|first|premium economy)/i.test(node.innerText))
        return !0;
      if (node === card) break;
    }
    return !1;
  }
  function* airlineOffers(doc, choice) {
    let carriers = choice.carrier.split(/, | and | \/ /);
    for (let button of doc.querySelectorAll(bookingSelector)) {
      if (!rendered(button) || button.closest('[aria-hidden="true"]') || button.disabled) continue;
      let card = sellerCard(button, doc.body);
      if (!card || downgrade(button, card)) continue;
      let title = label(button), offer = parseOffer(title, card.innerText.split(`
`, 2).join(" "));
      if (!offer || !carriers.some((carrier) => same(carrier, offer.seller))) continue;
      let single = !offer.fare && / airline for /i.test(title) && card.querySelectorAll(bookingSelector).length === 1;
      yield { offer, single, card };
    }
  }
  function fareCabin(offer) {
    if (same(offer.seller, "Delta")) {
      if (/^Delta One(?: Classic| Extra)?$/i.test(offer.fare)) return "Business";
      if (/^Delta Premium Select\b/i.test(offer.fare)) return "Premium economy";
    }
    return offer.fare.match(/\b(Premium Economy|Economy|Business|First)\b/i)?.[1];
  }
  function directOffers(doc, q, choice) {
    let trip = selectedTrip(doc, q, choice);
    if (!trip) return [];
    let firstInBusiness = q.cabin === "business" && choice.stops === 0 && choice.firstClass === !0 && /\bFirst Class\b/i.test(trip) && !/\b(?:Economy|Premium)\b/i.test(trip), found = [];
    for (let { offer, single } of airlineOffers(doc, choice)) {
      let cabin = fareCabin(offer);
      firstInBusiness && (cabin?.toLowerCase() === "first" || single) ? found.push({ ...offer, fare: offer.fare || "First Class", time: choice.time, stops: 0 }) : (cabin ? hasCabin(cabin, q.cabin) : q.cabin === "economy") && found.push({ ...offer, time: choice.time, stops: choice.stops });
    }
    return found.sort((a, b) => a.cash - b.cash);
  }
  function singleBusinessSeller(doc, choice) {
    let [seller, extra] = airlineOffers(doc, choice);
    if (!seller?.single || extra) return;
    let [amount, second] = clean(seller.card.innerText).match(/\$[\d,.]+/g) ?? [];
    if (!(!amount || second || dollars(amount.slice(1)) !== seller.offer.cash))
      return seller.offer;
  }
  function detailsCheck(doc, q, choice) {
    if (q.cabin !== "business" || choice.firstClass || !selectedTrip(doc, q, choice)) return;
    let seller = singleBusinessSeller(doc, choice);
    if (!seller) return;
    let controls = Array.from(
      doc.querySelectorAll(
        'button[aria-label^="Flight details. Departing flight"][aria-expanded="false"]'
      )
    ).filter(rendered), [button] = controls;
    if (!button || controls.length !== 1 || button.disabled || button.closest('[aria-hidden="true"]'))
      return;
    let description = label(button);
    if (!(!description.includes("at " + choice.time + " on ") || !description.includes(", " + longDay.format(new Date(q.date)) + ".")))
      return {
        button,
        description,
        offer: { ...seller, time: choice.time, stops: choice.stops, fare: "Business Class" }
      };
  }
  function expandedBusiness(doc, q, choice, check) {
    let { button, description, offer } = check;
    if (q.cabin !== "business" || button.ownerDocument !== doc) return;
    let expanded = Array.from(
      doc.querySelectorAll(
        'button[aria-label^="Flight details. Departing flight"][aria-expanded="true"]'
      )
    ).filter(rendered);
    if (expanded.length !== 1 || label(expanded[0]) !== description) return;
    let seller = singleBusinessSeller(doc, choice);
    if (!seller || seller.seller !== offer.seller || seller.cash !== offer.cash) return;
    let [prefix = "", selected, duplicate] = clean(doc.body.innerText).split("Selected flights");
    if (!selected || duplicate !== void 0 || !/One way\s*Business Class\s+1 passenger\b/i.test(prefix))
      return;
    let [trip, tail] = selected.split("Change flight");
    if (!trip || !tail || unsupported.test(trip) || /\b(?:Economy|First Class|Premium Select)\b/i.test(trip) || trip.match(/Departing flight [A-Za-z]{3}, ([A-Za-z]{3} \d{1,2})\b/)?.[1] !== shortDay.format(new Date(q.date)) || trip.match(/\d{1,2}:\d\d [AP]M/)?.[0] !== choice.time)
      return;
    let legs = trip.split("Travel time:");
    if (legs.length !== choice.stops + 2) return;
    let origin = q.from;
    for (let i = 0; i <= choice.stops; i++) {
      let leg = legs[i + 1];
      if (!legs[i]?.trimEnd().endsWith("(" + origin + ")") || !leg) return;
      let destination = leg.match(/\(([A-Z]{3})\)/)?.[1];
      if (!destination || leg.match(/\bBusiness Class\b/gi)?.length !== 1) return;
      origin = destination;
    }
    if (origin === q.to)
      return offer;
  }

  // src/flights.ts
  var startupGraceMs = 1800, pollMs = 350, choiceStableMs = 1300, offerStableMs = 950;
  function isSearchJob(value) {
    if (!value || typeof value != "object" || !("token" in value) || typeof value.token != "string" || !value.token || !("until" in value) || typeof value.until != "number" || !Number.isFinite(value.until) || !("q" in value) || !valid(value.q))
      return !1;
    if (!("choice" in value)) return !0;
    let choice = value.choice;
    return !!choice && typeof choice == "object" && "time" in choice && typeof choice.time == "string" && "carrier" in choice && typeof choice.carrier == "string" && "stops" in choice && typeof choice.stops == "number" && Number.isInteger(choice.stops) && choice.stops >= 0 && choice.stops <= value.q.stops && (!("firstClass" in choice) || typeof choice.firstClass == "boolean");
  }
  function changeCabin(state, q) {
    if (state === "closed" && matchesQuery(document, { ...q, cabin: "economy" })) {
      let picker = document.querySelector('[aria-label="Change seating class."]')?.closest('[role="combobox"]');
      if (picker)
        return picker.click(), "open";
    } else if (state === "open") {
      let options = document.querySelectorAll(
        '[role="listbox"][aria-label="Select your preferred seating class."] [role="option"]'
      );
      for (let option of options)
        if (option.getClientRects().length && option.innerText.trim() === cabins.premium)
          return option.click(), "selected";
    }
    return state;
  }
  async function compare(job) {
    let { token, q, until } = job, startupUntil = Date.now() + startupGraceMs, stopped = !1, observedHidden = !1, cabinMenu = "closed", choice = job.choice, details, signature = "", since = 0;
    function stable(next, duration) {
      return signature !== next ? (signature = next, since = Date.now(), !1) : Date.now() - since >= duration;
    }
    async function end(outcome) {
      stopped || (stopped = !0, document.removeEventListener("visibilitychange", onVisibility), document.removeEventListener("pointerdown", onInput, !0), document.removeEventListener("keydown", onInput, !0), await chrome.runtime.sendMessage({
        type: "result",
        token,
        ...outcome,
        page: globalThis.location?.href
      }).catch(() => {
      }));
    }
    function onVisibility() {
      document.hidden || end({ error: "cancelled" });
    }
    function onInput(event) {
      event.isTrusted && end({ error: "cancelled" });
    }
    function schedule(delay) {
      stopped || setTimeout(() => step().catch(() => end({ error: "unknown" })), delay);
    }
    async function step() {
      if (stopped) return;
      if (Date.now() > until - 3e3) return end({ error: choice ? "unknown" : "timeout" });
      if (!document.hidden)
        return !observedHidden && !document.hasFocus?.() && Date.now() < startupUntil ? schedule(150) : end({ error: "cancelled" });
      observedHidden = !0;
      let text = document.body?.innerText ?? "";
      if (/unusual traffic|verify you are human|not a robot|before you continue to google/i.test(
        text
      ) || document.querySelector('iframe[src*="recaptcha"]'))
        return end({ error: "blocked" });
      if (choice) {
        let offer = details ? expandedBusiness(document, q, choice, details) : directOffers(document, q, choice)[0];
        if (offer) {
          if (stable(JSON.stringify(offer), offerStableMs)) return end({ error: null, offer });
        } else if (details)
          signature = "";
        else {
          let check = detailsCheck(document, q, choice);
          check ? stable(JSON.stringify([check.description, check.offer]), offerStableMs) && (details = check, check.button.click(), signature = "") : signature = "";
        }
      } else if (q.cabin === "premium" && cabinMenu !== "selected" && !matchesQuery(document, q))
        cabinMenu = changeCabin(cabinMenu, q);
      else {
        let candidate = choose(document, q);
        if (!candidate) signature = "";
        else if (stable(JSON.stringify(candidate.choice), choiceStableMs)) {
          let { node } = candidate;
          choice = candidate.choice;
          let answer = await chrome.runtime.sendMessage({
            type: "select",
            token,
            choice: candidate.choice,
            page: globalThis.location?.href
          });
          if (stopped || !document.hidden) return end({ error: "cancelled" });
          if (!answer || typeof answer != "object" || !("ok" in answer) || answer.ok !== !0 || !node.isConnected || node.getAttribute("role") !== "link" || !matchesQuery(document, q) || JSON.stringify(parseChoice(node.getAttribute("aria-label"), q)) !== signature)
            return end({ error: "unknown" });
          node.click(), signature = "";
        }
      }
      schedule(pollMs);
    }
    document.addEventListener("visibilitychange", onVisibility), document.addEventListener("pointerdown", onInput, !0), document.addEventListener("keydown", onInput, !0), await step().catch(() => end({ error: "unknown" }));
  }
  async function start() {
    let job = await chrome.runtime.sendMessage({ type: "identify" }).catch(() => null);
    isSearchJob(job) && await compare(job);
  }
  start();
})();
