// Only read our own build marker. No dev server or remote scripts are involved.
const validId = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

export async function localBuild(): Promise<string | undefined> {
  try {
    const response = await fetch(chrome.runtime.getURL('build.json'), {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(1500),
    });
    if (!response.ok) return;
    const data: unknown = await response.json();
    if (data && typeof data === 'object' && 'id' in data && validId(data.id)) return data.id;
  } catch {
    // An interrupted copy or absent marker must leave the running build alone.
  }
  return undefined;
}

let restarting = false;
let acknowledged = false;
export function restartingExtension(): boolean {
  return restarting;
}

// Called from the same serial queue as lookups. A worker can wake from disk
// with newer code than the content scripts Chrome registered at installation.
export async function checkBuild(contentId: unknown): Promise<boolean> {
  if (!validId(contentId) || chrome.runtime.getManifest().update_url) return false;
  if (restarting) return true;
  const id = await localBuild();
  if (!id) return false;
  if (id === __POINTLENS_BUILD_ID__ && id === contentId) {
    // Once the new registration is running, allow a later rollback and rebuild.
    if (!acknowledged) {
      await chrome.storage.local.remove('pointLensReload');
      acknowledged = true;
    }
    return false;
  }
  const { job, pause } = await chrome.storage.session.get(['job', 'pause']);
  if (job || (typeof pause === 'number' && pause > Date.now())) return false;

  // A failed reload must not repeatedly refresh a user's results. Storage.local
  // survives runtime.reload(), and its change also notifies other results tabs.
  const transition = contentId + ':' + id;
  const { pointLensReload } = await chrome.storage.local.get('pointLensReload');
  if (pointLensReload === transition) return false;
  await chrome.storage.local.set({ pointLensReload: transition });
  restarting = true;
  // Let Chrome deliver the reply and the storage change before invalidating us.
  setTimeout(() => chrome.runtime.reload(), 200);
  return true;
}
