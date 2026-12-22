import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { setImmediate as settle } from 'node:timers/promises';
import type { Sender } from '../src/browser.d.ts';
import type { Query, Trigger } from '../src/types.ts';
import { page, route } from './fixtures.ts';

export const extension = join(import.meta.dirname, '../PointLens-Auto');
export const development = join(import.meta.dirname, '../PointLens-Dev');
export const read = (file: string, folder = extension) => readFileSync(join(folder, file), 'utf8');
export const owner = {
  id: 'ext',
  url: 'https://seats.aero/search',
  documentId: 'original',
  frameId: 0,
  tab: { id: 12, active: true, windowId: 8 },
};
export const inactive = { ...owner, tab: { ...owner.tab, active: false } };
export const popup = { id: 'ext', url: 'chrome-extension://ext/popup.html' };
export function booking(url: string, id = 45) {
  return { ...owner, url, documentId: 'booking', tab: { ...owner.tab, id } };
}
export function record(value: unknown) {
  assert.ok(
    value && typeof value === 'object' && !Array.isArray(value),
    'Expected a message object',
  );
  return value as Record<string, unknown>;
}
type Tab = { url: string; windowId: number; openerTabId: number; active: boolean };
type Listener = (data: unknown, sender: Sender, reply: (response: unknown) => void) => boolean;
type Removed = (id: number) => Promise<void>;
type Data = Record<string, unknown>;
export function setup(folder = extension, session: Data = {}, local: Data = {}) {
  let receive: Listener | undefined,
    removed: Removed | undefined,
    sequence = 0;
  const created: Tab[] = [],
    notices: unknown[] = [];
  const requests: {
    url: string;
    options: RequestInit;
    resolve: (response: Response) => void;
    reject: (e: Error) => void;
  }[] = [];
  const build = {
    reads: 0,
    reloads: 0,
    id: '',
    update_url: '',
    delay: undefined as Promise<void> | undefined,
  };
  const state = {
    now: Date.now(),
    active: true,
    windowId: 8,
    closed: false,
    failSave: false,
    reads: 0,
  };
  const timers = new Map<number, { fn: () => void; time: number }>();
  let timerId = 0;
  function storage(values: Data) {
    return {
      async get(keys: string | string[] | null) {
        state.reads++;
        if (keys === null) return structuredClone(values);
        return Object.fromEntries(
          [keys]
            .flat()
            .filter((k) => k in values)
            .map((k) => [k, structuredClone(values[k])]),
        );
      },
      async set(data: Data) {
        if (state.failSave) throw new Error('Storage full');
        Object.assign(values, structuredClone(data));
      },
      async remove(keys: string | string[]) {
        for (const k of [keys].flat()) delete values[k];
      },
    };
  }
  const chrome = {
    storage: { local: storage(local), session: storage(session) },
    runtime: {
      id: 'ext',
      getURL: (s: string) => 'chrome-extension://ext/' + s,
      getManifest: () => ({ update_url: build.update_url }),
      reload() {
        build.reloads++;
      },
      onMessage: {
        addListener(fn: Listener) {
          receive = fn;
        },
      },
    },
    tabs: {
      async get(id: number) {
        if (state.closed) throw Error('Tab closed');
        return { id, active: state.active, windowId: state.windowId };
      },
      async create(tab: Tab) {
        created.push(structuredClone(tab));
        return { id: 44 + created.length, ...tab };
      },
      async sendMessage(id: number, message: unknown, options: unknown) {
        notices.push(structuredClone({ id, message, options }));
      },
      onRemoved: {
        addListener(fn: Removed) {
          removed = fn;
        },
      },
    },
  };
  runInNewContext(
    read('worker.js', folder),
    {
      chrome,
      URL,
      TextEncoder,
      TextDecoder,
      AbortController,
      AbortSignal,
      crypto,
      atob,
      btoa,
      Date: class extends Date {
        static override now() {
          return state.now;
        }
      },
      async fetch(url: string, options: RequestInit) {
        if (url === 'chrome-extension://ext/build.json') {
          assert.equal(options.redirect, 'error');
          build.reads++;
          if (build.delay) await build.delay;
          return Response.json({ id: build.id });
        }
        return new Promise<Response>((resolve, reject) => {
          requests.push({ url, options, resolve, reject });
          options.signal?.addEventListener('abort', () => reject(Error('aborted')));
        });
      },
      setTimeout(fn: () => void, ms: number) {
        const id = ++timerId;
        timers.set(id, { fn, time: state.now + ms });
        return id;
      },
      clearTimeout(id: number) {
        timers.delete(id);
      },
    },
    { filename: 'worker.js' },
  );
  function call(message: unknown, sender: Sender = owner) {
    return new Promise<unknown>((resolve) => {
      assert.ok(receive);
      if (
        !receive(structuredClone(message), structuredClone(sender), (value) =>
          resolve(structuredClone(value)),
        )
      )
        resolve(false);
    });
  }
  const start = (q: Query = route, trigger: Trigger = 'visible', sender: Sender = owner) =>
    call({ type: 'lookup', trigger, q, requestId: ++sequence }, sender).then(record);
  async function advance(ms = 0) {
    await settle();
    state.now += ms;
    for (const [id, item] of timers)
      if (item.time <= state.now) {
        timers.delete(id);
        item.fn();
      }
    await settle();
  }
  async function quote(q = route, response = page()) {
    const index = requests.length;
    const result = start(q);
    await advance();
    const request = requests[index];
    assert.ok(request, 'expected a new request');
    request.resolve(response);
    // Only the fare is cached. Timing hints apply to the live queue.
    const { nextStart, ...quote } = await result;
    if (quote.offer) assert.equal(typeof nextStart, 'number');
    return quote;
  }
  async function close(id: number) {
    assert.ok(removed);
    await removed(id);
  }
  const open = (expires: unknown, q = route, sender: Sender = owner) =>
    call({ type: 'openComparison', q, expires }, sender);
  return {
    created,
    notices,
    requests,
    build,
    state,
    session,
    local,
    call,
    start,
    advance,
    quote,
    close,
    open,
  };
}
