// Page timers survive an unpacked extension reload, but Chrome invalidates the
// old runtime. Only refresh a results page that actually received the update.
export function watchBuild(hasResults: () => boolean, paused: () => boolean) {
  let checkingUrl: string | undefined;
  let refreshing = false;
  let deferredUrl: string | undefined;
  const ready = () =>
    !document.hidden &&
    document.hasFocus() &&
    !document.activeElement?.matches('input,textarea,select,[contenteditable="true"]') &&
    !document.querySelector('dialog[open],[role="dialog"][aria-modal="true"]');

  // A table redraw can leave the page temporarily empty. Keep the original
  // results URL until a focus event or the next polling tick can refresh it.
  function resume() {
    if (!deferredUrl || location.href !== deferredUrl || !hasResults() || !ready()) return;
    deferredUrl = undefined;
    window.removeEventListener('focus', resume);
    location.reload();
  }

  function refresh(url: string) {
    if (refreshing) return;
    refreshing = true;
    setTimeout(() => {
      deferredUrl = url;
      window.addEventListener('focus', resume);
      resume();
    }, 1200);
  }

  async function check() {
    if (refreshing) return resume();
    if (checkingUrl || !hasResults() || paused() || !ready() || !chrome.runtime?.id) return;
    const url = location.href;
    checkingUrl = url;
    try {
      const result = await chrome.runtime.sendMessage({
        type: 'checkBuild',
        id: __POINTLENS_BUILD_ID__,
      });
      if (result?.reloading) refresh(url);
    } catch {
      // The worker may be restarting. An unavailable check is not a fare error.
    } finally {
      checkingUrl = undefined;
    }
  }

  setInterval(check, 4000);
  return {
    check,
    onChange(value: unknown) {
      if (
        typeof value !== 'string' ||
        (!value.startsWith(__POINTLENS_BUILD_ID__ + ':') &&
          !/^manual:[a-f0-9]{64}:\d+$/.test(value))
      )
        return;
      if (checkingUrl || hasResults()) refresh(checkingUrl ?? location.href);
    },
    refreshing: () => refreshing,
  };
}
