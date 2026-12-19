import { localBuild } from './reload.ts';
import packaged from '../PointLens-Auto/manifest.json' with { type: 'json' };

const version = document.querySelector<HTMLElement>('#version');
const statusLine = document.querySelector<HTMLElement>('#status');
const clearButton = document.querySelector<HTMLButtonElement>('#clear');
if (!version || !statusLine || !clearButton) throw new Error('Missing PointLens controls');

const running = chrome.runtime.getManifest();
version.textContent = 'v' + running.version;

// The popup can be newer than the registered worker on an unpacked install.
// Only offer an explicit user action, and only for a newer local release.
function showLocalUpdate() {
  const panel = document.querySelector<HTMLElement>('#update');
  const available = document.querySelector<HTMLElement>('#available');
  const instructions = document.querySelector<HTMLElement>('#instructions');
  const apply = document.querySelector<HTMLButtonElement>('#apply');
  if (!panel || !available || !instructions || !apply || running.update_url) return;
  const previous = running.version.split('.').map(Number);
  const delta = packaged.version.split('.').map((v, i) => Number(v) - (previous[i] ?? 0));
  if ((delta.find((n) => n !== 0) ?? 0) <= 0) return;
  available.textContent = 'PointLens v' + packaged.version + ' is ready to install';
  panel.hidden = false;
  apply.addEventListener('click', async (event) => {
    if (!event.isTrusted || apply.disabled) return;
    apply.disabled = true;
    try {
      if ((await localBuild()) !== __POINTLENS_BUILD_ID__) {
        instructions.textContent = 'Files changed. Reopen PointLens when the build finishes.';
        return;
      }
      const { job, pause } = await chrome.storage.session.get(['job', 'pause']);
      if (typeof pause === 'number' && pause > Date.now()) {
        instructions.textContent = 'Wait until the Google Flights verification pause ends.';
      } else if (job) {
        instructions.textContent = 'A fare check is running. Try again when it finishes.';
      } else {
        chrome.runtime.reload();
        return;
      }
    } catch {
      instructions.textContent = 'Could not apply the update. Reopen PointLens to retry.';
    }
    apply.disabled = false;
  });
}
showLocalUpdate();

const show = (message: string) => {
  statusLine.textContent = message;
};
clearButton.addEventListener('click', () => {
  clearButton.disabled = true;
  void chrome.runtime
    .sendMessage({ type: 'clear' })
    .then(
      (response: { ok?: boolean } | undefined) =>
        show(response?.ok ? 'Cleared' : 'Unable to clear'),
      () => show('Unable to clear'),
    )
    .finally(() => {
      clearButton.disabled = false;
    });
});
