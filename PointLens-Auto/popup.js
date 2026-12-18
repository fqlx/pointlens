// Generated from src/ with npm run build. Edit the TypeScript source.
"use strict";
(() => {
  // src/types.ts
  function isMode(value) {
    return value === "click" || value === "hover" || value === "visible" || value === "off";
  }

  // src/popup.ts
  var form = document.querySelector("form");
  var statusLine = document.querySelector("#status");
  var clearButton = document.querySelector("#clear");
  if (!form || !statusLine || !clearButton) throw new Error("Missing PointLens controls");
  var inputs = Array.from(form.querySelectorAll('input[name="mode"]'));
  var show = (message) => {
    statusLine.textContent = message;
  };
  var displayMode = (value) => {
    const selected = isMode(value) ? value : "click";
    for (const input of inputs) input.checked = input.value === selected;
  };
  async function restore() {
    try {
      const { mode } = await chrome.storage.local.get("mode");
      displayMode(mode);
    } catch {
      show("Unable to read settings");
    }
  }
  form.addEventListener("change", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement) || !isMode(target.value)) return;
    void chrome.storage.local.set({ mode: target.value }).then(
      () => show("Saved"),
      () => {
        show("Unable to save");
        void restore();
      }
    );
  });
  clearButton.addEventListener("click", () => {
    clearButton.disabled = true;
    void chrome.runtime.sendMessage({ type: "clear" }).then(
      (response) => show(response?.ok ? "Cleared" : "Unable to clear"),
      () => show("Unable to clear")
    ).finally(() => {
      clearButton.disabled = false;
    });
  });
  void restore();
})();
