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
  function valid(value) {
    if (!value || typeof value !== "object") return false;
    const q = value;
    return iata(q.from) && iata(q.to) && q.from !== q.to && typeof q.date === "string" && day(q.date) === q.date && typeof q.cabin === "string" && Object.hasOwn(cabins, q.cabin) && typeof q.stops === "number" && Number.isInteger(q.stops) && q.stops >= 0 && q.stops <= 5;
  }
  function key(q) {
    return [q.from, q.to, q.date, q.cabin, q.stops].join("/");
  }
  function googleURL(q, usePicker = true) {
    if (!valid(q)) throw new Error("Missing flight details");
    const url = new URL("https://www.google.com/travel/flights");
    const limit = q.stops === 0 ? " nonstop" : "";
    const cabin = usePicker && q.cabin === "premium" ? cabins.economy : cabins[q.cabin];
    url.searchParams.set(
      "q",
      "One way flights from " + q.from + " to " + q.to + " on " + q.date + " " + cabin + limit
    );
    url.searchParams.set("curr", "USD");
    url.searchParams.set("gl", "US");
    url.searchParams.set("hl", "en");
    return url.href;
  }

  // src/reload.ts
  var validId = (value) => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
  async function localBuild() {
    try {
      const response = await fetch(chrome.runtime.getURL("build.json"), {
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(1500)
      });
      if (!response.ok) return;
      const data = await response.json();
      if (data && typeof data === "object" && "id" in data && validId(data.id)) return data.id;
    } catch {
    }
    return void 0;
  }
  var restarting = false;
  var acknowledged = false;
  function restartingExtension() {
    return restarting;
  }
  async function checkBuild(contentId) {
    if (!validId(contentId) || chrome.runtime.getManifest().update_url) return false;
    if (restarting) return true;
    const id = await localBuild();
    if (!id) return false;
    if (id === "9e7e926042268e0498d3d87a35440740ca8cdd5288cb3bdce0e7fe534250ac86" && id === contentId) {
      if (!acknowledged) {
        await chrome.storage.local.remove("pointLensReload");
        acknowledged = true;
      }
      return false;
    }
    const { job, pause } = await chrome.storage.session.get(["job", "pause"]);
    if (job || typeof pause === "number" && pause > Date.now()) return false;
    const transition = contentId + ":" + id;
    const { pointLensReload } = await chrome.storage.local.get("pointLensReload");
    if (pointLensReload === transition) return false;
    await chrome.storage.local.set({ pointLensReload: transition });
    restarting = true;
    setTimeout(() => chrome.runtime.reload(), 200);
    return true;
  }

  // src/worker.ts
  var session = chrome.storage.session;
  var readSession = (keys) => session.get(keys);
  var current = async () => (await readSession("job")).job;
  var priceKey = (q) => `price:${key(q)}`;
  var seats = (url) => /^https:\/\/(?:www\.)?seats\.aero\//.test(url ?? "");
  var flight = (url) => typeof url === "string" && /^https:\/\/www\.google\.com\/travel\/flights(?:\/|[?#]|$)/.test(url);
  var record = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
  var isTrigger = (value) => value === "visible" || value === "click";
  var lock = Promise.resolve();
  var timer;
  function ordered(fn) {
    const run = lock.then(fn);
    lock = run.catch(() => {
    });
    return run;
  }
  var managed;
  function release(tab, error) {
    if (managed?.tab === tab) managed.interrupted = error;
  }
  function itinerary(url) {
    if (!flight(url)) return;
    try {
      const page = new URL(url);
      if (!/^\/travel\/flights\/(booking|search)\/?$/.test(page.pathname) || !page.searchParams.get("tfs"))
        return;
      const link = new URL(page.origin + page.pathname);
      for (const key2 of ["tfs", "tfu", "tft"]) {
        const value = page.searchParams.get(key2);
        if (value) link.searchParams.set(key2, value);
      }
      link.searchParams.set("curr", "USD");
      link.searchParams.set("gl", "US");
      link.searchParams.set("hl", "en");
      return link.href;
    } catch {
      return;
    }
  }
  var publicQuote = ({ offer, expires }) => ({ offer, expires });
  async function openComparison(q, expires, tab, reply) {
    if (!tab.active || tab.id === void 0) return reply({ error: "invalid" });
    const key2 = priceKey(q);
    const cached = (await readSession(key2))[key2];
    if (!cached?.offer || cached.expires !== expires || !(cached.expires > Date.now()))
      return reply({ error: "expired" });
    const url = cached.link ? itinerary(cached.link) : googleURL(q, false);
    if (!url) return reply({ error: "missing" });
    await chrome.tabs.create({ active: true, windowId: tab.windowId, openerTabId: tab.id, url });
    reply({ ok: true });
  }
  async function finish(job, result, leaveOpen = false) {
    if ((await current())?.token !== job.token) return;
    clearTimeout(timer);
    await session.remove("job");
    chrome.alarms.clear("lookup-timeout").catch(() => {
    });
    const owner = managed?.token === job.token && managed.tab === job.tab ? managed : void 0;
    const tab = !leaveOpen && owner && !owner.interrupted && job.tab !== job.owner ? await chrome.tabs.get(job.tab).catch(() => null) : null;
    if (owner) managed = void 0;
    if (owner?.interrupted) result = { error: owner.interrupted };
    else if (tab?.active || tab?.pinned) result = { error: "cancelled" };
    else if (tab && (flight(tab.url) || !tab.url && result.error !== "blocked"))
      await chrome.tabs.remove(job.tab).catch(() => {
      });
    if (result.offer) {
      await session.set({ [job.key]: result });
      owner?.reply(publicQuote(result));
    } else {
      if (result.error === "blocked") {
        result.until = Date.now() + 15 * 6e4;
        await session.set({ pause: result.until });
      }
      owner?.reply(result);
    }
  }
  var silentTimeout = (job) => finish(job, { error: job.trigger === "visible" ? "blocked" : "timeout" });
  async function lookup(q, trigger, sourceId, reply) {
    if (restartingExtension()) return reply({ error: "busy", waitMs: 1500 });
    const key2 = priceKey(q);
    const data = await readSession([key2, "pause", "lastOpen"]);
    const cached = data[key2];
    if (cached && cached.expires > Date.now()) return reply(publicQuote(cached));
    if (data.pause && data.pause > Date.now()) return reply({ error: "blocked", until: data.pause });
    if (await current()) return reply({ error: "busy", waitMs: 1200 });
    const waitMs = (data.lastOpen ?? 0) + 2500 - Date.now();
    if (waitMs > 0) return reply({ error: "busy", waitMs });
    const owner = await chrome.tabs.get(sourceId);
    if (!owner.active)
      return reply(trigger === "visible" ? { error: "busy", waitMs: 400 } : { error: "inactive" });
    const tab = await chrome.tabs.create({
      active: false,
      windowId: owner.windowId,
      openerTabId: sourceId,
      url: googleURL(q)
    });
    if (tab.id === void 0) return reply({ error: "failed" });
    if (tab.active || tab.pinned || tab.id === sourceId) return reply({ error: "cancelled" });
    const job = {
      q,
      key: key2,
      trigger,
      tab: tab.id,
      owner: sourceId,
      until: Date.now() + 26e3,
      token: crypto.randomUUID()
    };
    managed = { tab: job.tab, token: job.token, reply };
    try {
      await session.set({ job, lastOpen: Date.now() });
      if (managed.interrupted) return finish(job, { error: managed.interrupted }, true);
      timer = setTimeout(() => ordered(() => silentTimeout(job)), 26500);
      chrome.alarms.create("lookup-timeout", { when: job.until + 1e3 });
    } catch {
      if ((await current().catch(() => null))?.token === job.token)
        return finish(job, { error: "failed" });
      managed = void 0;
      reply({ error: "failed" });
    }
  }
  function selection(value, q) {
    if (!record(value)) return;
    const { time, stops, carrier } = value;
    if (typeof time !== "string" || !/^\d{1,2}:\d\d [AP]M$/.test(time) || typeof stops !== "number" || !Number.isInteger(stops) || stops < 0 || stops > q.stops || typeof carrier !== "string" || carrier.length > 100)
      return;
    return { time, stops, carrier, firstClass: q.cabin === "business" && value.firstClass === true };
  }
  function selectedOffer(value, choice) {
    if (!choice || !record(value)) return;
    const { time, stops, cash, seller, fare } = value;
    if (time !== choice.time || stops !== choice.stops || typeof cash !== "number" || !Number.isFinite(cash) || cash <= 0 || cash >= 1e6 || typeof seller !== "string" || !seller || seller.length > 65 || typeof fare !== "string" || fare.length > 80)
      return;
    return { cash, seller, fare, time: choice.time, stops: choice.stops };
  }
  async function handle(msg, sender, reply) {
    if (msg.type === "checkBuild") {
      if (!seats(sender.url) || !sender.tab?.active || sender.tab.id === void 0)
        return reply(null);
      return reply({ reloading: await checkBuild(msg.id) });
    }
    if (seats(sender.url) && sender.tab && (msg.type === "lookup" || msg.type === "openComparison")) {
      if (!valid(msg.q) || sender.tab.id === void 0) return reply({ error: "invalid" });
      const { from, to, date, cabin, stops } = msg.q;
      const q = { from, to, date, cabin, stops };
      if (msg.type === "openComparison") return openComparison(q, msg.expires, sender.tab, reply);
      if (!isTrigger(msg.trigger)) return reply({ error: "invalid" });
      return lookup(q, msg.trigger, sender.tab.id, reply);
    }
    const job = await current();
    if (sender.url === chrome.runtime.getURL("popup.html") && msg.type === "clear") {
      if (job) await finish(job, { error: "cleared" });
      const keys = Object.keys(await session.get(null)).filter((k) => k.startsWith("price:"));
      await session.remove(keys);
      await chrome.storage.local.set({ cleared: Date.now() });
      return reply({ ok: true });
    }
    if (!job || !flight(sender.url) || sender.tab?.id !== job.tab || job.until < Date.now())
      return reply(null);
    if (sender.tab.active) {
      await finish(job, { error: "cancelled" }, true);
      return reply(null);
    }
    if (msg.type === "identify") return reply(job);
    if (msg.token !== job.token) return reply(null);
    if (msg.type === "select" && !job.choice) {
      const choice = selection(msg.choice, job.q);
      if (!choice) return reply(null);
      const search = itinerary(msg.page) ?? itinerary(sender.url);
      await session.set({ job: { ...job, search, choice } });
      return reply({ ok: true });
    }
    if (msg.type === "result") {
      const offer = selectedOffer(msg.offer, job.choice);
      const error = msg.error === "blocked" || msg.error === "timeout" || msg.error === "cancelled" ? msg.error : "unknown";
      const link = itinerary(msg.page) ?? itinerary(sender.url) ?? job.search;
      await finish(
        job,
        offer ? { offer, link, expires: Date.now() + 9e5 } : { error },
        error === "cancelled"
      );
      return reply({ ok: true });
    }
    reply(null);
  }
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (sender.id !== chrome.runtime.id || (sender.frameId ?? 0) > 0 || !record(msg)) return false;
    if (flight(sender.url) && sender.tab?.id !== void 0 && (sender.tab.active || msg.type === "result" && msg.error === "cancelled" && msg.token === managed?.token))
      release(sender.tab.id, "cancelled");
    ordered(() => handle(msg, sender, reply)).catch(() => reply({ error: "failed" }));
    return true;
  });
  chrome.tabs.onActivated.addListener(({ tabId }) => {
    release(tabId, "cancelled");
    return ordered(async () => {
      const job = await current();
      if (job?.tab === tabId) await finish(job, { error: "cancelled" }, true);
    });
  });
  chrome.tabs.onRemoved.addListener((id) => {
    release(id, "closed");
    return ordered(async () => {
      const job = await current();
      if (job?.tab === id) await finish(job, { error: "closed" }, true);
      else if (job?.owner === id) await finish(job, { error: "cleared" });
    });
  });
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name !== "lookup-timeout") return;
    ordered(async () => {
      const job = await current();
      if (job && job.until <= Date.now()) await silentTimeout(job);
    });
  });
})();
