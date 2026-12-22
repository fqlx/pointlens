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
    let reason = "reason" in value && typeof value.reason == "string" && Object.hasOwn(causes, value.reason) ? value.reason : "unknown";
    return { until: value.until, reason };
  }
  function pauseMessage({ until, reason }) {
    let time = new Date(until).toLocaleTimeString([], {
      hour: "numeric",
      minute: "2-digit",
      second: "2-digit"
    });
    return causes[reason] + " Checks resume at " + time + ".";
  }

  // src/core.ts
  var cabins = Object.freeze({
    economy: "Economy",
    premium: "Premium economy",
    business: "Business",
    first: "First"
  }), months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");

  // src/popup.ts
  function control(id) {
    let element = document.getElementById(id);
    if (!element) throw new Error("Missing PointLens control " + id);
    return element;
  }
  var version = control("version"), statusLine = control("status"), notice = control("notice"), pauseTimer;
  function showPause(value) {
    clearTimeout(pauseTimer);
    let pause = activePause(value);
    notice.hidden = !pause, notice.textContent = pause ? pauseMessage(pause) : "", pause && (pauseTimer = setTimeout(
      () => showPause(value),
      Math.max(0, Math.min(pause.until - Date.now(), 2147e6))
    ));
  }
  chrome.storage.local.get("searchPause").then((data) => showPause(data.searchPause)).catch(() => {
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    area === "local" && changes.searchPause && showPause(changes.searchPause.newValue);
  });
  var clearButton = control("clear");
  version.textContent = "v" + chrome.runtime.getManifest().version;
  control("ttl").textContent = String(6e5 / 6e4);
  clearButton.addEventListener("click", async () => {
    if (!clearButton.disabled) {
      clearButton.disabled = !0, statusLine.textContent = "Clearing…";
      try {
        let response = await chrome.runtime.sendMessage({ type: "clear" });
        statusLine.textContent = response?.ok ? "Cleared" : "Unable to clear";
      } catch {
        statusLine.textContent = "Unable to clear";
      } finally {
        clearButton.disabled = !1;
      }
    }
  });
})();
