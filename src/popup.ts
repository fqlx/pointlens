import { isMode } from './types.ts';

const form = document.querySelector('form');
const statusLine = document.querySelector<HTMLElement>('#status');
const clearButton = document.querySelector<HTMLButtonElement>('#clear');
if (!form || !statusLine || !clearButton) throw new Error('Missing PointLens controls');

const inputs = Array.from(form.querySelectorAll<HTMLInputElement>('input[name="mode"]'));
const show = (message: string) => {
  statusLine.textContent = message;
};
const displayMode = (value: unknown) => {
  const selected = isMode(value) ? value : 'click';
  for (const input of inputs) input.checked = input.value === selected;
};

async function restore() {
  try {
    const { mode } = await chrome.storage.local.get('mode');
    displayMode(mode);
  } catch {
    show('Unable to read settings');
  }
}

form.addEventListener('change', (event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement) || !isMode(target.value)) return;
  void chrome.storage.local.set({ mode: target.value }).then(
    () => show('Saved'),
    () => {
      show('Unable to save');
      void restore();
    },
  );
});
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
void restore();
