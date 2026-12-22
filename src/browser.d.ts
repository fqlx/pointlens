// Minimal MV3 surface for this extension. Keep the request payloads explicit.
import type { Query, Verification, Trigger, Offer, Quote, LookupResult } from './types.ts';
import type { PauseReason } from './pause.ts';
export interface BrowserTab {
  id?: number;
  active: boolean;
  windowId: number;
}
export interface Sender {
  id?: string;
  tab?: BrowserTab;
  frameId?: number;
  documentId?: string;
  url?: string;
}
interface EventSource<Args extends unknown[]> {
  addListener(listener: (...args: Args) => void): void;
}
interface StorageArea {
  get(keys: string | string[] | null): Promise<Record<string, unknown>>;
  set(data: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}
type Acknowledgement = { ok?: boolean; error?: string };
interface Messages {
  (m: {
    type: 'cached';
    queries: Query[];
  }): Promise<{ quotes: Record<string, Quote>; until?: number; reason?: PauseReason } | null>;
  (m: { type: 'checkBuild'; id: string }): Promise<{ reloading: boolean } | null>;
  (m: {
    type: 'lookup';
    trigger: Trigger;
    q: Query;
    requestId: number;
    group?: Query[];
  }): Promise<LookupResult>;
  (m: { type: 'supersede'; requestId: number }): Promise<null>;
  (m: { type: 'identify' }): Promise<Verification | null>;
  (m: { type: 'confirm'; token: string; offer: Offer }): Promise<Acknowledgement | null>;
  (m: { type: 'clear' }): Promise<{ ok?: boolean }>;
  (m: { type: 'openComparison'; q: Query; expires: number }): Promise<Acknowledgement>;
}
declare global {
  const __POINTLENS_DEV__: boolean;
  const __POINTLENS_BUILD_ID__: string;
  const chrome: {
    runtime: {
      id: string;
      getURL(path: string): string;
      getManifest(): { version: string; update_url?: string };
      reload(): void;
      sendMessage: Messages;
      onMessage: EventSource<[unknown, Sender, (response: unknown) => void]>;
    };
    storage: {
      local: StorageArea;
      session: StorageArea;
      onChanged: EventSource<[Record<string, { newValue?: unknown }>, string]>;
    };
    tabs: {
      sendMessage(
        tabId: number,
        message:
          | { type: 'confirmed'; q: Query; previous: number; quote: Quote }
          | { type: 'pricesReady'; keys: string[] },
        options: { documentId: string },
      ): Promise<unknown>;
      create(options: {
        url: string;
        windowId: number;
        openerTabId: number;
        active: boolean;
      }): Promise<BrowserTab>;
      get(id: number): Promise<BrowserTab>;
      onRemoved: EventSource<[number]>;
    };
  };
}
