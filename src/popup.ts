const version = document.querySelector<HTMLElement>('#version');
const statusLine = document.querySelector<HTMLElement>('#status');
const clearButton = document.querySelector<HTMLButtonElement>('#clear');
if (!version || !statusLine || !clearButton) throw new Error('Missing PointLens controls');

version.textContent = 'v' + chrome.runtime.getManifest().version;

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
