// Minimal MV3 surface for this extension. Keep the request payloads explicit.
import type { Query, Choice, SearchJob, Trigger, Offer, Quote, LookupResult } from './types.ts';
export interface BrowserTab {
  id?: number;
  active: boolean;
  pinned: boolean;
  windowId: number;
  url?: string;
}
export interface Sender {
  id?: string;
  tab?: BrowserTab;
  frameId?: number;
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
  (m: { type: 'cached'; queries: Query[] }): Promise<{ quotes: Record<string, Quote> } | null>;
  (m: { type: 'checkBuild'; id: string }): Promise<{ reloading: boolean } | null>;
  (m: { type: 'lookup'; trigger: Trigger; q: Query }): Promise<LookupResult>;
  (m: { type: 'identify' }): Promise<SearchJob | null>;
  (m: { type: 'clear' }): Promise<{ ok?: boolean }>;
  (m: { type: 'openComparison'; q: Query; expires: number }): Promise<Acknowledgement>;
  (m: {
    type: 'select';
    token: string;
    choice: Choice;
    page?: string;
  }): Promise<Acknowledgement | null>;
  (m: {
    type: 'result';
    token: string;
    error: string | null;
    offer?: Offer;
    page?: string;
  }): Promise<Acknowledgement | null>;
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
      onChanged: EventSource<[Record<string, { oldValue?: unknown; newValue?: unknown }>, string]>;
    };
    tabs: {
      create(options: {
        url: string;
        windowId: number;
        openerTabId: number;
        active: boolean;
      }): Promise<BrowserTab>;
      get(id: number): Promise<BrowserTab>;
      remove(id: number): Promise<void>;
      onActivated: EventSource<[{ tabId: number }]>;
      onRemoved: EventSource<[number]>;
    };
    alarms: {
      create(name: string, details: { when: number }): void;
      clear(name: string): Promise<boolean>;
      onAlarm: EventSource<[{ name: string }]>;
    };
  };
}
