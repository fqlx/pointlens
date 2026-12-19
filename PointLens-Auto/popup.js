// Generated from src/ with npm run build. Edit the TypeScript source.
"use strict";
(() => {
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

  // PointLens-Auto/manifest.json
  var manifest_default = {
    manifest_version: 3,
    name: "PointLens Auto for Seats.aero",
    description: "See cents per point after known USD award fees on Seats.aero. Click a price to open Google Flights.",
    version: "1.9.0",
    minimum_chrome_version: "109",
    permissions: ["storage", "alarms"],
    background: {
      service_worker: "worker.js"
    },
    action: {
      default_title: "PointLens Auto",
      default_popup: "popup.html"
    },
    icons: {
      "16": "icon16.png",
      "48": "icon48.png",
      "128": "icon128.png"
    },
    content_scripts: [
      {
        matches: ["https://seats.aero/*", "https://www.seats.aero/*"],
        js: ["content.js"],
        css: ["content.css"]
      },
      {
        matches: [
          "https://www.google.com/travel/flights",
          "https://www.google.com/travel/flights?*",
          "https://www.google.com/travel/flights/*"
        ],
        js: ["flights.js"]
      }
    ]
  };

  // src/popup.ts
  var version = document.querySelector("#version");
  var statusLine = document.querySelector("#status");
  var clearButton = document.querySelector("#clear");
  if (!version || !statusLine || !clearButton) throw new Error("Missing PointLens controls");
  var running = chrome.runtime.getManifest();
  version.textContent = "v" + running.version;
  function showLocalUpdate() {
    const panel = document.querySelector("#update");
    const available = document.querySelector("#available");
    const instructions = document.querySelector("#instructions");
    const apply = document.querySelector("#apply");
    if (!panel || !available || !instructions || !apply || running.update_url) return;
    const previous = running.version.split(".").map(Number);
    const delta = manifest_default.version.split(".").map((v, i) => Number(v) - (previous[i] ?? 0));
    if ((delta.find((n) => n !== 0) ?? 0) <= 0) return;
    available.textContent = "PointLens v" + manifest_default.version + " is ready to install";
    panel.hidden = false;
    apply.addEventListener("click", async (event) => {
      if (!event.isTrusted || apply.disabled) return;
      apply.disabled = true;
      try {
        if (await localBuild() !== "9e7e926042268e0498d3d87a35440740ca8cdd5288cb3bdce0e7fe534250ac86") {
          instructions.textContent = "Files changed. Reopen PointLens when the build finishes.";
          return;
        }
        const { job, pause } = await chrome.storage.session.get(["job", "pause"]);
        if (typeof pause === "number" && pause > Date.now()) {
          instructions.textContent = "Wait until the Google Flights verification pause ends.";
        } else if (job) {
          instructions.textContent = "A fare check is running. Try again when it finishes.";
        } else {
          chrome.runtime.reload();
          return;
        }
      } catch {
        instructions.textContent = "Could not apply the update. Reopen PointLens to retry.";
      }
      apply.disabled = false;
    });
  }
  showLocalUpdate();
  var show = (message) => {
    statusLine.textContent = message;
  };
  clearButton.addEventListener("click", () => {
    clearButton.disabled = true;
    void chrome.runtime.sendMessage({ type: "clear" }).then(
      (response) => show(response?.ok ? "Cleared" : "Unable to clear"),
      () => show("Unable to clear")
    ).finally(() => {
      clearButton.disabled = false;
    });
  });
})();
