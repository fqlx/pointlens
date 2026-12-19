// Generated from src/. Edit the TypeScript source.
"use strict";
(() => {
  // src/popup.ts
  var version = document.querySelector("#version"), statusLine = document.querySelector("#status"), clearButton = document.querySelector("#clear");
  if (!version || !statusLine || !clearButton) throw new Error("Missing PointLens controls");
  version.textContent = "v" + chrome.runtime.getManifest().version;
  var show = (message) => {
    statusLine.textContent = message;
  };
  clearButton.addEventListener("click", () => {
    clearButton.disabled = !0, chrome.runtime.sendMessage({ type: "clear" }).then(
      (response) => show(response?.ok ? "Cleared" : "Unable to clear"),
      () => show("Unable to clear")
    ).finally(() => {
      clearButton.disabled = !1;
    });
  });
})();
