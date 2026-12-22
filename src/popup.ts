import { activePause, pauseMessage } from './pause.ts';
import { localBuild } from './reload.ts';
import { priceLifetimeMs } from './core.ts';

function control<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error('Missing PointLens control ' + id);
  return element as T;
}
const version = control('version');
const statusLine = control('status');
const notice = control('notice');
let pauseTimer: ReturnType<typeof setTimeout> | undefined;
function showPause(value: unknown) {
  clearTimeout(pauseTimer);
  const pause = activePause(value);
  notice.hidden = !pause;
  notice.textContent = pause ? pauseMessage(pause) : '';
  if (pause)
    pauseTimer = setTimeout(
      () => showPause(value),
      Math.max(0, Math.min(pause.until - Date.now(), 2_147_000_000)),
    );
}
void chrome.storage.local
  .get('searchPause')
  .then((data) => showPause(data.searchPause))
  .catch(() => {});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.searchPause) showPause(changes.searchPause.newValue);
});
const clearButton = control<HTMLButtonElement>('clear');
version.textContent = 'v' + chrome.runtime.getManifest().version;
control('ttl').textContent = String(priceLifetimeMs / 60_000);
clearButton.addEventListener('click', async () => {
  if (clearButton.disabled) return;
  clearButton.disabled = true;
  statusLine.textContent = 'Clearing…';
  try {
    const response = await chrome.runtime.sendMessage({ type: 'clear' });
    statusLine.textContent = response?.ok ? 'Cleared' : 'Unable to clear';
  } catch {
    statusLine.textContent = 'Unable to clear';
  } finally {
    clearButton.disabled = false;
  }
});

// Unpacked development copies may have an old worker, a suspended results
// tab or no open search at all. An explicit reload is independent of polling.
if (__POINTLENS_DEV__ && !chrome.runtime.getManifest().update_url) {
  const reload = document.createElement('button');
  reload.type = 'button';
  reload.textContent = 'Reload Dev';
  reload.title = 'Apply the local build. This may clear session prices.';
  reload.id = 'reload-dev';
  statusLine.after(reload);
  reload.addEventListener('click', async () => {
    if (clearButton.disabled || reload.disabled) return;
    clearButton.disabled = reload.disabled = true;
    statusLine.textContent = 'Checking build…';
    try {
      const id = await localBuild();
      if (!id || id !== __POINTLENS_BUILD_ID__) throw Error('Incomplete build');
      const [{ pause }, { searchPause }] = await Promise.all([
        chrome.storage.session.get('pause'),
        chrome.storage.local.get('searchPause'),
      ]);
      // Preserve a legacy session-only wait, too. Reloading must never
      // advance the next allowed provider request.
      const legacy = activePause({ until: pause });
      const saved = activePause(searchPause);
      await chrome.storage.local.set({
        ...(legacy && legacy.until > (saved?.until ?? 0) ? { searchPause: legacy } : {}),
        pointLensReload: 'manual:' + id + ':' + Date.now(),
      });
      statusLine.textContent = 'Reloading…';
      chrome.runtime.reload();
    } catch {
      statusLine.textContent = 'Build unavailable';
      clearButton.disabled = reload.disabled = false;
    }
  });
}
