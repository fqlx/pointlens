// Generated from src/. Edit the TypeScript source.
"use strict";
(() => {
  // src/core.ts
  var cabins = Object.freeze({
    economy: "Economy",
    premium: "Premium economy",
    business: "Business",
    first: "First"
  }), months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
  function stops(value) {
    let text = String(value).trim();
    if (/^(non[- ]?stop|direct)$/i.test(text)) return 0;
    let m = text.match(/^([0-5])\s*stops?$/i);
    return m ? Number(m[1]) : null;
  }

  // src/fares.ts
  var bookingSelector = 'button[aria-label^="Continue to book with "]', unsupported = /self.transfer|separate tickets|mixed cabin|change of airport|transfer here from .+ airport to /i, bookingLabel = /^Continue to book with (.+?) for ([\d,]+(?:\.\d{1,2})?) US dollars?$/i;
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
  function incompatibleLegs(text, cabin) {
    let legs = text.match(
      /\b(?:Premium Economy|Economy|Business|First)(?: Class)?(?:\s*\+\s*(?:Premium Economy|Economy|Business|First)(?: Class)?)+\b/i
    )?.[0];
    return legs ? legs.replace(/ Class/gi, "").split(/\s*\+\s*/).some((leg) => !hasCabin(leg, cabin) && !(cabin === "business" && same(leg, "First"))) : !1;
  }
  var dayFormat = (month) => new Intl.DateTimeFormat("en-US", { month, day: "numeric", timeZone: "UTC" }), longDay = dayFormat("long"), shortDay = dayFormat("short"), statusSelector = 'h1,h2,h3,h4,[role="heading"],[role="alert"],[role="status"],p';
  function visibleIndicator(node) {
    if (!rendered(node) || node.closest('[aria-hidden="true"]')) return !1;
    let rect = node.getClientRects()[0];
    return !!rect && rect.width > 1 && rect.height > 1;
  }
  function visibleStatus(doc, pattern) {
    for (let node of doc.querySelectorAll(statusSelector)) {
      if (!pattern.test(clean(node.textContent)) || !visibleIndicator(node)) continue;
      let text = clean(node.innerText);
      if (pattern.test(text)) return text;
    }
  }
  function blocked(doc) {
    return /unusual traffic|too many requests|rate limit exceeded|verify you are human|not a robot|before you continue to google/i.test(
      doc.body?.innerText ?? ""
    ) ? !0 : Array.from(doc.querySelectorAll('iframe[src*="recaptcha"]')).some(visibleIndicator);
  }
  function loading(doc) {
    if (doc.readyState === "loading") return !0;
    for (let node of doc.querySelectorAll('[role="progressbar"],[aria-busy="true"]'))
      if (visibleIndicator(node)) return !0;
    return !!visibleStatus(
      doc,
      /^(?:Loading(?: (?:results|flights|prices|booking options))?|Searching for flights)[.…]*$/i
    );
  }
  function matchesPair(text, q) {
    let [pair, extra] = clean(text).matchAll(/\b([A-Z]{3})\s*[–—→-]\s*([A-Z]{3})\b/g);
    return pair ? !extra && pair[1] === q.from && pair[2] === q.to : !1;
  }
  function parseOffer(text, section) {
    let [, sellerLabel, price] = clean(text).match(bookingLabel) ?? [];
    if (!sellerLabel || !price || unsupported.test(sellerLabel)) return null;
    let cash = dollars(price), [raw, ...parts] = sellerLabel.split(", "), seller = raw?.replace(/ airline$/i, ""), fare = parts.join(", ");
    return cash === null || !seller || seller.length > 65 || fare.length > 80 || !clean(section).replace(/\s/g, "").toLowerCase().startsWith("bookwith" + seller.replace(/\s/g, "").toLowerCase() + "airline") ? null : { seller, fare, cash };
  }
  function selectedSection(doc, q) {
    let [prefix = "", selected, duplicate] = clean(doc.body.innerText).split("Selected flights"), cabin = prefix.match(/One way\s*(Premium economy|Economy|Business|First)\b/i)?.[1];
    if (!(!selected || duplicate !== void 0 || !cabin || !hasCabin(cabin, q.cabin) || prefix.match(/One way/gi)?.length !== 1 || !/\b1 passenger\b/.test(prefix) || prefix.match(/\b\d+ passengers?\b/gi)?.length !== 1))
      return selected;
  }
  function selectedTrip(doc, q, choice) {
    let trip = selectedSection(doc, q)?.split(/Book with points|Booking options|Book with /, 1)[0];
    if (!trip || unsupported.test(trip) || incompatibleLegs(trip, q.cabin)) return null;
    let [, day, time] = trip.match(/\b([A-Za-z]{3} \d{1,2})\s+(\d{1,2}:\d{2} [AP]M)\b/) ?? [], [stops2, extra] = trip.match(/\b(?:nonstop|[1-5] stops?)\b/gi) ?? [];
    return day !== shortDay.format(new Date(q.date)) || time !== choice.time || !matchesPair(trip, q) || extra || !stops2 || stops(stops2) !== choice.stops ? null : trip;
  }
  function sellerCard(button, body) {
    for (let node = button.parentElement; node && node !== body; node = node.parentElement)
      if (/Book with /i.test(node.innerText)) return node;
    return null;
  }
  function fareStatus(button, card) {
    let matches = !1;
    if (/continue anyway/i.test(button.innerText)) return "downgrade";
    for (let node = button.parentElement; node && !(node.querySelectorAll(bookingSelector).length > 1); node = node.parentElement) {
      let text = node.innerText;
      if (/continue anyway|not included:\s*(?:business|first|premium economy)/i.test(text))
        return "downgrade";
      if (text.includes("Cheapest option matching your search") && (matches = !0), node === card) break;
    }
    return matches ? "match" : "unmarked";
  }
  function* airlineOffers(doc, choice) {
    let carriers = choice.carrier.split(/, | and | \/ /);
    for (let button of doc.querySelectorAll(bookingSelector)) {
      if (!rendered(button) || button.disabled || button.closest('[aria-hidden="true"],[aria-disabled="true"]'))
        continue;
      let card = sellerCard(button, doc.body);
      if (!card) continue;
      let status = fareStatus(button, card);
      if (status === "downgrade") continue;
      let title = label(button), offer = parseOffer(title, card.innerText.split(`
`, 2).join(" "));
      if (!offer || !carriers.some((carrier) => same(carrier, offer.seller))) continue;
      let single = !offer.fare && / airline for /i.test(title) && card.querySelectorAll(bookingSelector).length === 1;
      yield { offer, single, card, status };
    }
  }
  function fareCabin(offer) {
    if (same(offer.seller, "Icelandair") && /^Saga Premium(?: Flex)?$/i.test(offer.fare) || same(offer.seller, "JetBlue") && /^Mint(?: Base| Flex)?$/i.test(offer.fare))
      return "Business";
    if (same(offer.seller, "Virgin Atlantic")) {
      if (/^Premium(?: Flex)?$/i.test(offer.fare)) return "Premium economy";
      if (/^Upper Class(?: Flex)?$/i.test(offer.fare)) return "Business";
    }
    if (same(offer.seller, "British Airways")) {
      if (/^Club World(?: Flex)?$/i.test(offer.fare)) return "Business";
      if (/^World Traveller Plus(?: Flex)?$/i.test(offer.fare)) return "Premium economy";
    }
    if (same(offer.seller, "Korean Air") && /^Prestige(?: Class| Standard| Flex)?$/i.test(offer.fare))
      return "Business";
    if (same(offer.seller, "United")) {
      if (/^(?:United )?Polaris$/i.test(offer.fare)) return "Business";
      if (/^(?:United )?Premium Plus$/i.test(offer.fare)) return "Premium economy";
    }
    if (same(offer.seller, "Aeromexico") && /^Premier (?:B[aá]sica|Cl[aá]sica|Flex)$/i.test(offer.fare))
      return "Business";
    if (same(offer.seller, "Delta")) {
      if (/^Delta One(?: Classic| Extra)?$/i.test(offer.fare)) return "Business";
      if (/^Delta Premium Select\b/i.test(offer.fare)) return "Premium economy";
    }
    return offer.fare.match(/\b(Premium Economy|Economy|Business|First)\b/i)?.[1];
  }
  function directOffer(doc, q, choice) {
    let trip = selectedTrip(doc, q, choice);
    if (!trip) return;
    let firstInBusiness = q.cabin === "business" && !/\b(?:Economy|Premium)\b/i.test(trip), firstOnly = firstInBusiness && /\bFirst Class\b/i.test(trip) && !/\bBusiness\b/i.test(trip), connection = firstInBusiness && choice.stops === 1 && trip.match(/\b(?:First Class\s*\+\s*Business Class|Business Class\s*\+\s*First Class)\b/i)?.[0], best;
    for (let { offer, status } of airlineOffers(doc, choice)) {
      if (best && offer.cash >= best.cash) continue;
      let cabin = fareCabin(offer);
      if (choice.domesticFirst)
        firstOnly && cabin?.toLowerCase() === "first" && (!choice.stops || status === "match") && (best = { ...offer, fare: "Domestic First", time: choice.time, stops: choice.stops });
      else if (connection && status === "match" && cabin?.toLowerCase() === "first") {
        let fare = offer.fare + " · " + connection.replace(/ Class/gi, "");
        best = { ...offer, fare, time: choice.time, stops: choice.stops };
      } else firstOnly && choice.stops === 0 && cabin?.toLowerCase() === "first" ? best = { ...offer, fare: offer.fare || "First Class", time: choice.time, stops: 0 } : (cabin ? hasCabin(cabin, q.cabin) : q.cabin === "economy" && !/\b(?:Premium|Polaris|Mint|Flagship|Delta One|Prestige|Club World|World Traveller Plus|Upper Class)\b/i.test(
        offer.fare
      )) && (best = { ...offer, time: choice.time, stops: choice.stops });
    }
    return best;
  }
  function singleUnnamedSeller(doc, choice) {
    let [seller, extra] = airlineOffers(doc, choice);
    if (!seller?.single || extra) return;
    let [amount, second] = clean(seller.card.innerText).match(/\$[\d,.]+/g) ?? [];
    if (!(!amount || second || dollars(amount.slice(1)) !== seller.offer.cash))
      return seller.offer;
  }
  function departingDetails(doc, q, choice) {
    let controls = Array.from(
      doc.querySelectorAll(
        'button[aria-label^="Flight details. Departing flight"]'
      )
    ).filter(rendered), [button] = controls;
    if (!button || controls.length !== 1 || button.getAttribute("aria-expanded") !== "false" || button.disabled || button.closest('[aria-hidden="true"],[aria-disabled="true"]'))
      return;
    let description = label(button);
    if (!(description.match(/ at (\d{1,2}:\d{2} [AP]M) on /)?.[1] !== choice.time || description.match(/^Flight details\. Departing flight on \w+, ([A-Za-z]+ \d{1,2})\./)?.[1] !== longDay.format(new Date(q.date))))
      return { button, description };
  }
  var legCabins = {
    premium: "Premium Economy",
    business: "Business Class",
    first: "First Class"
  };
  function detailsCheck(doc, q, choice) {
    if (q.cabin === "economy" || choice.domesticFirst || !selectedTrip(doc, q, choice)) return;
    let seller = singleUnnamedSeller(doc, choice);
    if (!seller) return;
    let control = departingDetails(doc, q, choice);
    if (control)
      return {
        ...control,
        offer: { ...seller, time: choice.time, stops: choice.stops, fare: legCabins[q.cabin] }
      };
  }
  function expandedOffer(doc, q, choice, check) {
    let { button, description, offer } = check;
    if (q.cabin === "economy" || offer.fare !== legCabins[q.cabin] || button.ownerDocument !== doc)
      return;
    let expanded = Array.from(
      doc.querySelectorAll(
        'button[aria-label^="Flight details. Departing flight"][aria-expanded="true"]'
      )
    ).filter(rendered);
    if (!expanded.length) return directOffer(doc, q, choice);
    if (expanded.length !== 1 || label(expanded[0]) !== description) return;
    let seller = singleUnnamedSeller(doc, choice);
    if (!seller || seller.seller !== offer.seller || seller.cash !== offer.cash) return;
    let selected = selectedSection(doc, q);
    if (!selected) return;
    let [trip, tail] = selected.split("Change flight");
    if (!trip || !tail || unsupported.test(trip) || trip.match(/Departing flight [A-Za-z]{3}, ([A-Za-z]{3} \d{1,2})\b/)?.[1] !== shortDay.format(new Date(q.date)) || trip.match(/\d{1,2}:\d\d [AP]M/)?.[0] !== choice.time)
      return;
    let legs = trip.split("Travel time:");
    if (legs.length !== choice.stops + 2) return;
    let origin = q.from;
    for (let i = 0; i <= choice.stops; i++) {
      let leg = legs[i + 1];
      if (!legs[i]?.trimEnd().endsWith("(" + origin + ")") || !leg) return;
      let destination = leg.match(/\(([A-Z]{3})\)/)?.[1], cabins2 = leg.match(
        /\b(?:Premium Economy|Economy|Business Class|First Class|Premium Select)\b/gi
      );
      if (!destination || cabins2?.length !== 1 || !same(cabins2[0], offer.fare)) return;
      origin = destination;
    }
    if (origin === q.to)
      return offer;
  }

  // src/flights.ts
  function observe({ q, choice, until, token }) {
    let page = location.href, check, previous = "", since = 0, timer;
    function stop() {
      clearTimeout(timer), window.removeEventListener("pagehide", stop);
    }
    function inspect() {
      let now = Date.now();
      if (now >= until || page !== location.href || !chrome.runtime?.id || blocked(document))
        return stop();
      let ready = !loading(document), offer = ready && (directOffer(document, q, choice) ?? (check && expandedOffer(document, q, choice, check)));
      ready && !offer && (check = detailsCheck(document, q, choice) ?? check);
      let signature = offer ? JSON.stringify(offer) : "";
      if (signature !== previous && (previous = signature, since = now), offer && now - since >= 750) {
        stop(), chrome.runtime.sendMessage({ type: "confirm", token, offer }).catch(() => {
        });
        return;
      }
      timer = setTimeout(inspect, offer ? 400 : 650);
    }
    window.addEventListener("pagehide", stop), inspect();
  }
  chrome.runtime.sendMessage({ type: "identify" }).then((job) => {
    job?.token && job.choice && job.until > Date.now() && observe(job);
  }).catch(() => {
  });
})();
