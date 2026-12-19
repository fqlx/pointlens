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
  function valid(value) {
    if (!value || typeof value != "object") return !1;
    let q = value;
    return iata(q.from) && iata(q.to) && q.from !== q.to && typeof q.date == "string" && day(q.date) === q.date && typeof q.cabin == "string" && Object.hasOwn(cabins, q.cabin) && typeof q.stops == "number" && Number.isInteger(q.stops) && q.stops >= 0 && q.stops <= 5;
  }
  function key(q) {
    return [q.from, q.to, q.date, q.cabin, q.stops].join("/");
  }
  function googleURL(q, usePicker = !0) {
    if (!valid(q)) throw new Error("Missing flight details");
    let url = new URL("https://www.google.com/travel/flights"), limit = q.stops === 0 ? " nonstop" : "", cabin = usePicker && q.cabin === "premium" ? cabins.economy : cabins[q.cabin];
    return url.searchParams.set(
      "q",
      "One way flights from " + q.from + " to " + q.to + " on " + q.date + " " + cabin + limit
    ), url.searchParams.set("curr", "USD"), url.searchParams.set("gl", "US"), url.searchParams.set("hl", "en"), url.href;
  }

  // src/worker.ts
  var session = chrome.storage.session, readSession = (keys) => session.get(keys), current = async () => (await readSession("job")).job, priceKey = (q) => `price:${key(q)}`, seats = (url) => /^https:\/\/(?:www\.)?seats\.aero\//.test(url ?? ""), flight = (url) => typeof url == "string" && /^https:\/\/www\.google\.com\/travel\/flights(?:\/|[?#]|$)/.test(url), record = (value) => typeof value == "object" && value !== null && !Array.isArray(value), isTrigger = (value) => value === "visible" || value === "click", lock = Promise.resolve(), timer;
  function ordered(fn) {
    let run = lock.then(fn);
    return lock = run.catch(() => {
    }), run;
  }
  var managed;
  function release(tab, error) {
    managed?.tab === tab && (managed.interrupted = error);
  }
  function itinerary(url) {
    if (flight(url))
      try {
        let page = new URL(url);
        if (!/^\/travel\/flights\/(booking|search)\/?$/.test(page.pathname) || !page.searchParams.get("tfs"))
          return;
        let link = new URL(page.origin + page.pathname);
        for (let key2 of ["tfs", "tfu", "tft"]) {
          let value = page.searchParams.get(key2);
          value && link.searchParams.set(key2, value);
        }
        return link.searchParams.set("curr", "USD"), link.searchParams.set("gl", "US"), link.searchParams.set("hl", "en"), link.href;
      } catch {
        return;
      }
  }
  var publicQuote = ({ offer, expires }) => ({ offer, expires });
  function fresh(quote) {
    return quote?.offer && quote.expires > Date.now() ? quote : void 0;
  }
  async function readQuotes(queries, extra = []) {
    let requests = queries.map((q) => {
      let key2 = priceKey(q), wider = [];
      if (q.stops > 0)
        for (let stops = q.stops + 1; stops <= 5; stops++) wider.push(priceKey({ ...q, stops }));
      return { key: key2, wider, limit: q.stops };
    }), keys = new Set(requests.flatMap(({ key: key2, wider }) => [key2, ...wider])), data = await readSession([...keys, ...extra]), aliases = {};
    for (let { key: key2, wider, limit } of requests)
      if (!fresh(data[key2]))
        for (let candidate of wider) {
          let quote = fresh(data[candidate]);
          quote && quote.offer.stops <= limit && quote.expires > (aliases[key2]?.expires ?? 0) && (aliases[key2] = quote);
        }
    return Object.keys(aliases).length && await session.set(aliases), { ...data, ...aliases };
  }
  async function openComparison(q, expires, tab, reply) {
    if (!tab.active || tab.id === void 0) return reply({ error: "invalid" });
    let key2 = priceKey(q), cached = (await readSession(key2))[key2];
    if (!cached?.offer || cached.expires !== expires || !(cached.expires > Date.now()))
      return reply({ error: "expired" });
    let url = cached.link ? itinerary(cached.link) : googleURL(q, !1);
    if (!url) return reply({ error: "missing" });
    await chrome.tabs.create({ active: !0, windowId: tab.windowId, openerTabId: tab.id, url }), reply({ ok: !0 });
  }
  async function finish(job, result, leaveOpen = !1) {
    if ((await current())?.token !== job.token) return;
    clearTimeout(timer), await session.remove("job"), chrome.alarms.clear("lookup-timeout").catch(() => {
    });
    let owner = managed?.token === job.token && managed.tab === job.tab ? managed : void 0, tab = !leaveOpen && owner && !owner.interrupted && job.tab !== job.owner ? await chrome.tabs.get(job.tab).catch(() => null) : null;
    owner && (managed = void 0), owner?.interrupted ? result = { error: owner.interrupted } : tab?.active || tab?.pinned ? result = { error: "cancelled" } : tab && (flight(tab.url) || !tab.url && result.error !== "blocked") && await chrome.tabs.remove(job.tab).catch(() => {
    }), result.offer ? (await session.set({ [job.key]: result }), owner?.reply(publicQuote(result))) : (result.error === "blocked" && (result.until = Date.now() + 15 * 6e4, await session.set({ pause: result.until })), owner?.reply(result));
  }
  var silentTimeout = (job) => finish(job, { error: job.trigger === "visible" ? "blocked" : "timeout" });
  async function lookup(q, trigger, sourceId, reply) {
    let key2 = priceKey(q), data = await readQuotes([q], ["pause", "lastOpen", "job"]), cached = fresh(data[key2]);
    if (cached) return reply(publicQuote(cached));
    if (data.pause && data.pause > Date.now()) return reply({ error: "blocked", until: data.pause });
    if (data.job) return reply({ error: "busy", waitMs: 1200 });
    let waitMs = (data.lastOpen ?? 0) + 2500 - Date.now();
    if (waitMs > 0) return reply({ error: "busy", waitMs });
    let owner = await chrome.tabs.get(sourceId);
    if (!owner.active)
      return reply(trigger === "visible" ? { error: "busy", waitMs: 400 } : { error: "inactive" });
    let tab = await chrome.tabs.create({
      active: !1,
      windowId: owner.windowId,
      openerTabId: sourceId,
      url: googleURL(q)
    });
    if (tab.id === void 0) return reply({ error: "failed" });
    if (tab.active || tab.pinned || tab.id === sourceId) return reply({ error: "cancelled" });
    let job = {
      q,
      key: key2,
      trigger,
      tab: tab.id,
      owner: sourceId,
      until: Date.now() + (trigger === "visible" ? 15e3 : 26e3),
      token: crypto.randomUUID()
    };
    managed = { tab: job.tab, token: job.token, reply };
    try {
      if (await session.set({ job, lastOpen: Date.now() }), managed.interrupted) return finish(job, { error: managed.interrupted }, !0);
      timer = setTimeout(
        () => ordered(() => silentTimeout(job)),
        Math.max(0, job.until - Date.now())
      ), chrome.alarms.create("lookup-timeout", { when: job.until });
    } catch {
      if ((await current().catch(() => null))?.token === job.token)
        return finish(job, { error: "failed" });
      managed = void 0, reply({ error: "failed" });
    }
  }
  function selection(value, q) {
    if (!record(value)) return;
    let { time, stops, carrier } = value;
    if (!(typeof time != "string" || !/^\d{1,2}:\d\d [AP]M$/.test(time) || typeof stops != "number" || !Number.isInteger(stops) || stops < 0 || stops > q.stops || typeof carrier != "string" || carrier.length > 100))
      return { time, stops, carrier, firstClass: q.cabin === "business" && value.firstClass === !0 };
  }
  function selectedOffer(value, choice) {
    if (!choice || !record(value)) return;
    let { time, stops, cash, seller, fare } = value;
    if (!(time !== choice.time || stops !== choice.stops || typeof cash != "number" || !Number.isFinite(cash) || cash <= 0 || cash >= 1e6 || typeof seller != "string" || !seller || seller.length > 65 || typeof fare != "string" || fare.length > 80))
      return { cash, seller, fare, time: choice.time, stops: choice.stops };
  }
  async function handle(msg, sender, reply) {
    if (msg.type === "cached") {
      if (!seats(sender.url) || !sender.tab?.active || sender.tab.id === void 0 || !Array.isArray(msg.queries) || msg.queries.length > 64)
        return reply(null);
      let queries = [...msg.queries];
      if (!queries.every(valid)) return reply(null);
      let quotes = {};
      if (queries.length) {
        let data = await readQuotes(queries);
        for (let q of queries) {
          let cached = fresh(data[priceKey(q)]);
          cached && (quotes[key(q)] = publicQuote(cached));
        }
      }
      return reply({ quotes });
    }
    if (seats(sender.url) && sender.tab && (msg.type === "lookup" || msg.type === "openComparison")) {
      if (!valid(msg.q) || sender.tab.id === void 0) return reply({ error: "invalid" });
      let { from, to, date, cabin, stops } = msg.q, q = { from, to, date, cabin, stops };
      return msg.type === "openComparison" ? openComparison(q, msg.expires, sender.tab, reply) : isTrigger(msg.trigger) ? lookup(q, msg.trigger, sender.tab.id, reply) : reply({ error: "invalid" });
    }
    let job = await current();
    if (sender.url === chrome.runtime.getURL("popup.html") && msg.type === "clear") {
      job && await finish(job, { error: "cleared" });
      let keys = Object.keys(await session.get(null)).filter((k) => k.startsWith("price:"));
      return await session.remove(keys), await chrome.storage.local.set({ cleared: Date.now() }), reply({ ok: !0 });
    }
    if (!job || !flight(sender.url) || sender.tab?.id !== job.tab || job.until < Date.now())
      return reply(null);
    if (sender.tab.active)
      return await finish(job, { error: "cancelled" }, !0), reply(null);
    if (msg.type === "identify") return reply(job);
    if (msg.token !== job.token) return reply(null);
    if (msg.type === "select" && !job.choice) {
      let choice = selection(msg.choice, job.q);
      if (!choice) return reply(null);
      let search = itinerary(msg.page) ?? itinerary(sender.url);
      return await session.set({ job: { ...job, search, choice } }), reply({ ok: !0 });
    }
    if (msg.type === "result") {
      let offer = selectedOffer(msg.offer, job.choice), error = msg.error === "blocked" || msg.error === "timeout" || msg.error === "cancelled" ? msg.error : "unknown", link = itinerary(msg.page) ?? itinerary(sender.url) ?? job.search;
      return await finish(
        job,
        offer ? { offer, link, expires: Date.now() + 9e5 } : { error },
        error === "cancelled"
      ), reply({ ok: !0 });
    }
    reply(null);
  }
  chrome.runtime.onMessage.addListener((msg, sender, reply) => sender.id !== chrome.runtime.id || (sender.frameId ?? 0) > 0 || !record(msg) ? !1 : (flight(sender.url) && sender.tab?.id !== void 0 && (sender.tab.active || msg.type === "result" && msg.error === "cancelled" && msg.token === managed?.token) && release(sender.tab.id, "cancelled"), ordered(() => handle(msg, sender, reply)).catch(() => reply({ error: "failed" })), !0));
  chrome.tabs.onActivated.addListener(({ tabId }) => (release(tabId, "cancelled"), ordered(async () => {
    let job = await current();
    job?.tab === tabId && await finish(job, { error: "cancelled" }, !0);
  })));
  chrome.tabs.onRemoved.addListener((id) => (release(id, "closed"), ordered(async () => {
    let job = await current();
    job?.tab === id ? await finish(job, { error: "closed" }, !0) : job?.owner === id && await finish(job, { error: "cleared" });
  })));
  chrome.alarms.onAlarm.addListener((alarm) => {
    alarm.name === "lookup-timeout" && ordered(async () => {
      let job = await current();
      job && job.until <= Date.now() && await silentTimeout(job);
    });
  });
})();
