// Only read our own build marker. No dev server or remote scripts are involved.
export const validId = (value: unknown): value is string =>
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
// The focused results page polls every four seconds. If it closes or loses
// focus, a pending build must not stall future lookups indefinitely.
let drainUntil = 0;
export function holdLookups(): boolean {
  return restarting || Date.now() < drainUntil;
}

// Only the decision to reload runs in the fare queue. The worker can wake up
// with newer code than the content scripts Chrome registered at installation.
export async function checkBuild(
  contentId: string,
  id: string | undefined,
  busy: boolean,
): Promise<boolean> {
  if (restarting) return true;
  drainUntil = 0;
  if (!id) return false;
  if (id === __POINTLENS_BUILD_ID__ && id === contentId) {
    // Once the new registration is running, allow a later rollback and rebuild.
    if (!acknowledged) {
      await chrome.storage.local.remove('pointLensReload');
      acknowledged = true;
    }
    return false;
  }

  // A failed reload must not repeatedly refresh a user's results. Storage.local
  // survives runtime.reload(), and its change also notifies other results tabs.
  const transition = contentId + ':' + id;
  const { pointLensReload } = await chrome.storage.local.get('pointLensReload');
  if (pointLensReload === transition) return false;
  const { pause } = await chrome.storage.session.get('pause');
  if (typeof pause === 'number' && pause > Date.now()) return false;
  if (busy) {
    // With two overlapping lookups the queue might never become idle.
    // Stop refilling free slots until the active checks finish.
    drainUntil = Date.now() + 6_000;
    return false;
  }
  await chrome.storage.local.set({ pointLensReload: transition });
  restarting = true;
  // Let Chrome deliver the reply and the storage change before invalidating us.
  setTimeout(() => chrome.runtime.reload(), 200);
  return true;
}
