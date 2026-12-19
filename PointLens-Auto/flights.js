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
  function stops(value) {
    const text = String(value).trim();
    if (/^(non[- ]?stop|direct)$/i.test(text)) return 0;
    const m = text.match(/^([0-5])\s*stops?$/i);
    return m ? Number(m[1]) : null;
  }
  function valid(value) {
    if (!value || typeof value !== "object") return false;
    const q = value;
    return iata(q.from) && iata(q.to) && q.from !== q.to && typeof q.date === "string" && day(q.date) === q.date && typeof q.cabin === "string" && Object.hasOwn(cabins, q.cabin) && typeof q.stops === "number" && Number.isInteger(q.stops) && q.stops >= 0 && q.stops <= 5;
  }

  // src/fares.ts
  var bookingSelector = 'button[aria-label^="Continue to book with "]';
  var unsupported = /self.transfer|separate tickets|mixed cabin/i;
  var flightLabel = /^From ([\d,]+(?:\.\d{1,2})?) US dollars?\. (Nonstop|[1-5][ -]stops?) flight with (.+?)\. Leaves .+? at (\d{1,2}:\d{2} [AP]M) on [A-Za-z]+, ([A-Za-z]+ \d{1,2}) and arrives .+?Select flight\.?$/i;
  var bookingLabel = /^Continue to book with (.+?) for ([\d,]+(?:\.\d{1,2})?) US dollars?$/i;
  function clean(value) {
    return (value ?? "").replace(/[\u200b-\u200f\u2060\ufeff]/g, "").replace(/\s+/g, " ").trim();
  }
  function label(node) {
    return clean(node?.getAttribute("aria-label"));
  }
  function rendered(node) {
    return node.getClientRects().length > 0 && !node.closest("[hidden],[inert]") && node.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) !== false;
  }
  function dollars(text) {
    const amount = Number(text.replaceAll(",", ""));
    return Number.isFinite(amount) && amount > 0 && amount < 1e6 ? amount : null;
  }
  function same(a, b) {
    return clean(a).toLowerCase() === clean(b).toLowerCase();
  }
  function hasCabin(text, cabin) {
    return same(clean(text).replace(/\s*\(.*$/, ""), cabins[cabin]);
  }
  var dayFormat = (month) => new Intl.DateTimeFormat("en-US", { month, day: "numeric", timeZone: "UTC" });
  var longDay = dayFormat("long");
  var shortDay = dayFormat("short");
  function matchesQuery(doc, q) {
    const first = (selector) => Array.from(doc.querySelectorAll(selector)).find(rendered);
    if (first(
      '[role="dialog"],[aria-modal="true"],[role="listbox"][aria-label="Select your preferred seating class."]'
    )) {
      return false;
    }
    const box = (name) => clean(
      doc.querySelector('[aria-label="' + name + '."]')?.closest('[role="combobox"]')?.innerText
    );
    const track = first('[aria-label^="Track prices from "][aria-label*=" departing "]');
    const departure = first('input[aria-label="Departure"]');
    return label(first('input[aria-label^="Where from?"]')).endsWith(" " + q.from) && label(first('input[aria-label^="Where to?"]')).endsWith(" " + q.to) && box("Change ticket type") === "One way" && hasCabin(box("Change seating class"), q.cabin) && !!first('button[aria-label="1 passenger"],button[aria-label^="1 passenger,"]') && clean(departure?.value).endsWith(shortDay.format(new Date(q.date))) && (!track || label(track).endsWith("departing " + q.date));
  }
  function parseChoice(text, q) {
    const description = clean(text);
    const [, price, stopLabel, airline, time, date] = description.match(flightLabel) ?? [];
    if (!price || !stopLabel || !airline || !time || date !== longDay.format(new Date(q.date)) || unsupported.test(description))
      return null;
    const rank = dollars(price);
    const stops2 = stopLabel.toLowerCase() === "nonstop" ? 0 : parseInt(stopLabel, 10);
    const carrier = airline.split(/\. Operated by /i, 1)[0]?.trim();
    if (rank === null || stops2 > q.stops || !carrier || carrier.length > 100) return null;
    const choice = { rank, stops: stops2, carrier, time };
    if (q.cabin === "business" && stops2 === 0 && /\bFirst Class\b/i.test(description)) {
      choice.firstClass = true;
    }
    return choice;
  }
  function choose(doc, q) {
    if (!matchesQuery(doc, q)) return null;
    let best = null;
    for (const node of doc.querySelectorAll('[role="link"][aria-label^="From "]')) {
      if (!rendered(node)) continue;
      const choice = parseChoice(label(node), q);
      if (!choice) continue;
      if (!best || choice.rank < best.choice.rank || choice.rank === best.choice.rank && choice.stops < best.choice.stops) {
        best = { node, choice };
      }
    }
    return best;
  }
  function parseOffer(text, section) {
    const [, sellerLabel, price] = clean(text).match(bookingLabel) ?? [];
    if (!sellerLabel || !price || unsupported.test(sellerLabel)) return null;
    const cash = dollars(price);
    const [raw, ...parts] = sellerLabel.split(", ");
    const seller = raw?.replace(/ airline$/i, "");
    const fare = parts.join(", ");
    if (cash === null || !seller || seller.length > 65 || fare.length > 80) return null;
    const heading = clean(section).replace(/\s/g, "").toLowerCase();
    if (!heading.startsWith("bookwith" + seller.replace(/\s/g, "").toLowerCase() + "airline"))
      return null;
    return { seller, fare, cash };
  }
  function selectedTrip(doc, q, choice) {
    const [prefix = "", selected = ""] = clean(doc.body.innerText).split("Selected flights");
    const trip = selected.split(/Book with points|Booking options|Book with /, 1)[0];
    const cabin = prefix.match(/One way\s*(Premium economy|Economy|Business|First)\b/i)?.[1];
    if (!trip || !cabin || !hasCabin(cabin, q.cabin) || !/\b1 passenger\b/.test(prefix) || unsupported.test(trip))
      return null;
    const [, day2, time] = trip.match(/\b([A-Za-z]{3} \d{1,2})\s+(\d{1,2}:\d{2} [AP]M)\b/) ?? [];
    const stops2 = trip.match(/\b(nonstop|[1-5] stops?)\b/i)?.[1];
    const route = new RegExp("\\b" + q.from + "\\s*[–—→-]\\s*" + q.to + "\\b");
    if (day2 !== shortDay.format(new Date(q.date)) || time !== choice.time || !route.test(trip) || !stops2 || stops(stops2) !== choice.stops)
      return null;
    return trip;
  }
  function sellerCard(button, body) {
    for (let node = button.parentElement; node && node !== body; node = node.parentElement) {
      if (/Book with /i.test(node.innerText)) return node;
    }
    return null;
  }
  function downgrade(button, card) {
    if (/continue anyway/i.test(button.innerText)) return true;
    for (let node = button.parentElement; node; node = node.parentElement) {
      if (node.querySelectorAll(bookingSelector).length > 1) break;
      if (/continue anyway|not included:\s*(?:business|first|premium economy)/i.test(node.innerText))
        return true;
      if (node === card) break;
    }
    return false;
  }
  function* airlineOffers(doc, choice) {
    const carriers = choice.carrier.split(/, | and | \/ /);
    for (const button of doc.querySelectorAll(bookingSelector)) {
      if (!rendered(button) || button.closest('[aria-hidden="true"]') || button.disabled) continue;
      const card = sellerCard(button, doc.body);
      if (!card || downgrade(button, card)) continue;
      const title = label(button);
      const offer = parseOffer(title, card.innerText.split("\n", 2).join(" "));
      if (!offer || !carriers.some((carrier) => same(carrier, offer.seller))) continue;
      const single = !offer.fare && / airline for /i.test(title) && card.querySelectorAll(bookingSelector).length === 1;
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
    const trip = selectedTrip(doc, q, choice);
    if (!trip) return [];
    const firstInBusiness = q.cabin === "business" && choice.stops === 0 && choice.firstClass === true && /\bFirst Class\b/i.test(trip) && !/\b(?:Economy|Premium)\b/i.test(trip);
    const found = [];
    for (const { offer, single } of airlineOffers(doc, choice)) {
      const cabin = fareCabin(offer);
      if (firstInBusiness && (cabin?.toLowerCase() === "first" || single)) {
        found.push({ ...offer, fare: offer.fare || "First Class", time: choice.time, stops: 0 });
      } else if (cabin ? hasCabin(cabin, q.cabin) : q.cabin === "economy") {
        found.push({ ...offer, time: choice.time, stops: choice.stops });
      }
    }
    return found.sort((a, b) => a.cash - b.cash);
  }
  function singleBusinessSeller(doc, choice) {
    const [seller, extra] = airlineOffers(doc, choice);
    if (!seller?.single || extra) return;
    const [amount, second] = clean(seller.card.innerText).match(/\$[\d,.]+/g) ?? [];
    if (!amount || second || dollars(amount.slice(1)) !== seller.offer.cash) return;
    return seller.offer;
  }
  function detailsCheck(doc, q, choice) {
    if (q.cabin !== "business" || choice.firstClass || !selectedTrip(doc, q, choice)) return;
    const seller = singleBusinessSeller(doc, choice);
    if (!seller) return;
    const controls = Array.from(
      doc.querySelectorAll(
        'button[aria-label^="Flight details. Departing flight"][aria-expanded="false"]'
      )
    ).filter(rendered);
    const [button] = controls;
    if (!button || controls.length !== 1 || button.disabled || button.closest('[aria-hidden="true"]'))
      return;
    const description = label(button);
    if (!description.includes("at " + choice.time + " on ") || !description.includes(", " + longDay.format(new Date(q.date)) + "."))
      return;
    return {
      button,
      description,
      offer: { ...seller, time: choice.time, stops: choice.stops, fare: "Business Class" }
    };
  }
  function expandedBusiness(doc, q, choice, check) {
    const { button, description, offer } = check;
    if (q.cabin !== "business" || button.ownerDocument !== doc) return;
    const expanded = Array.from(
      doc.querySelectorAll(
        'button[aria-label^="Flight details. Departing flight"][aria-expanded="true"]'
      )
    ).filter(rendered);
    if (expanded.length !== 1 || label(expanded[0]) !== description) return;
    const seller = singleBusinessSeller(doc, choice);
    if (!seller || seller.seller !== offer.seller || seller.cash !== offer.cash) return;
    const [prefix = "", selected, duplicate] = clean(doc.body.innerText).split("Selected flights");
    if (!selected || duplicate !== void 0 || !/One way\s*Business Class\s+1 passenger\b/i.test(prefix))
      return;
    const [trip, tail] = selected.split("Change flight");
    if (!trip || !tail || unsupported.test(trip) || /\b(?:Economy|First Class|Premium Select)\b/i.test(trip))
      return;
    const date = trip.match(/Departing flight [A-Za-z]{3}, ([A-Za-z]{3} \d{1,2})\b/)?.[1];
    if (date !== shortDay.format(new Date(q.date)) || trip.match(/\d{1,2}:\d\d [AP]M/)?.[0] !== choice.time)
      return;
    const legs = trip.split("Travel time:");
    if (legs.length !== choice.stops + 2) return;
    let origin = q.from;
    for (let i = 0; i <= choice.stops; i++) {
      const leg = legs[i + 1];
      if (!legs[i]?.trimEnd().endsWith("(" + origin + ")") || !leg) return;
      const destination = leg.match(/\(([A-Z]{3})\)/)?.[1];
      if (!destination || leg.match(/\bBusiness Class\b/gi)?.length !== 1) return;
      origin = destination;
    }
    if (origin !== q.to) return;
    return offer;
  }

  // src/flights.ts
  var startupGraceMs = 1800;
  var pollMs = 350;
  var choiceStableMs = 1300;
  var offerStableMs = 950;
  function isSearchJob(value) {
    if (!value || typeof value !== "object" || !("token" in value) || typeof value.token !== "string" || !value.token || !("until" in value) || typeof value.until !== "number" || !Number.isFinite(value.until) || !("q" in value) || !valid(value.q))
      return false;
    if (!("choice" in value)) return true;
    const choice = value.choice;
    return !!choice && typeof choice === "object" && "time" in choice && typeof choice.time === "string" && "carrier" in choice && typeof choice.carrier === "string" && "stops" in choice && typeof choice.stops === "number" && Number.isInteger(choice.stops) && choice.stops >= 0 && choice.stops <= value.q.stops && (!("firstClass" in choice) || typeof choice.firstClass === "boolean");
  }
  function changeCabin(state, q) {
    if (state === "closed" && matchesQuery(document, { ...q, cabin: "economy" })) {
      const picker = document.querySelector('[aria-label="Change seating class."]')?.closest('[role="combobox"]');
      if (picker) {
        picker.click();
        return "open";
      }
    } else if (state === "open") {
      const options = document.querySelectorAll(
        '[role="listbox"][aria-label="Select your preferred seating class."] [role="option"]'
      );
      for (const option of options) {
        if (option.getClientRects().length && option.innerText.trim() === cabins.premium) {
          option.click();
          return "selected";
        }
      }
    }
    return state;
  }
  async function compare(job) {
    const { token, q, until } = job;
    const startupUntil = Date.now() + startupGraceMs;
    let stopped = false;
    let observedHidden = false;
    let cabinMenu = "closed";
    let choice = job.choice;
    let details;
    let signature = "";
    let since = 0;
    function stable(next, duration) {
      if (signature !== next) {
        signature = next;
        since = Date.now();
        return false;
      }
      return Date.now() - since >= duration;
    }
    async function end(outcome) {
      if (stopped) return;
      stopped = true;
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("pointerdown", onInput, true);
      document.removeEventListener("keydown", onInput, true);
      await chrome.runtime.sendMessage({
        type: "result",
        token,
        ...outcome,
        page: globalThis.location?.href
      }).catch(() => void 0);
    }
    function onVisibility() {
      if (!document.hidden) void end({ error: "cancelled" });
    }
    function onInput(event) {
      if (event.isTrusted) void end({ error: "cancelled" });
    }
    function schedule(delay) {
      if (!stopped) setTimeout(() => step().catch(() => end({ error: "unknown" })), delay);
    }
    async function step() {
      if (stopped) return;
      if (Date.now() > until - 3e3) return end({ error: choice ? "unknown" : "timeout" });
      if (!document.hidden) {
        if (!observedHidden && !document.hasFocus?.() && Date.now() < startupUntil) {
          return schedule(150);
        }
        return end({ error: "cancelled" });
      }
      observedHidden = true;
      const text = document.body?.innerText ?? "";
      if (/unusual traffic|verify you are human|not a robot|before you continue to google/i.test(
        text
      ) || document.querySelector('iframe[src*="recaptcha"]')) {
        return end({ error: "blocked" });
      }
      if (choice) {
        const offer = details ? expandedBusiness(document, q, choice, details) : directOffers(document, q, choice)[0];
        if (offer) {
          if (stable(JSON.stringify(offer), offerStableMs)) return end({ error: null, offer });
        } else if (!details) {
          const check = detailsCheck(document, q, choice);
          if (!check) signature = "";
          else if (stable(JSON.stringify([check.description, check.offer]), offerStableMs)) {
            details = check;
            check.button.click();
            signature = "";
          }
        } else signature = "";
      } else if (q.cabin === "premium" && cabinMenu !== "selected" && !matchesQuery(document, q)) {
        cabinMenu = changeCabin(cabinMenu, q);
      } else {
        const candidate = choose(document, q);
        if (!candidate) signature = "";
        else if (stable(JSON.stringify(candidate.choice), choiceStableMs)) {
          const { node } = candidate;
          choice = candidate.choice;
          const answer = await chrome.runtime.sendMessage({
            type: "select",
            token,
            choice: candidate.choice,
            page: globalThis.location?.href
          });
          if (stopped || !document.hidden) return end({ error: "cancelled" });
          if (!answer || typeof answer !== "object" || !("ok" in answer) || answer.ok !== true || !node.isConnected || node.getAttribute("role") !== "link" || !matchesQuery(document, q) || JSON.stringify(parseChoice(node.getAttribute("aria-label"), q)) !== signature) {
            return end({ error: "unknown" });
          }
          node.click();
          signature = "";
        }
      }
      schedule(pollMs);
    }
    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("pointerdown", onInput, true);
    document.addEventListener("keydown", onInput, true);
    await step().catch(() => end({ error: "unknown" }));
  }
  async function start() {
    const job = await chrome.runtime.sendMessage({ type: "identify" }).catch(() => null);
    if (isSearchJob(job)) await compare(job);
  }
  void start();
})();
