import { MAX_SAVED_CHARS } from './protocol.js';

type Entry = { revision: number; value: unknown; expires?: number };
type Store = { arcadyRecords: 1; next: number; entries: Record<string, Entry> };
type Memory = { readonly kept: unknown; keep(value: unknown): void };
export interface RecordChange {
  key: string;
  revision: number;
  value: unknown;
  /** Days from this write. Omit for durable progress. */
  days?: number;
}

function validKey(key: string) {
  if (!/^[a-z][a-z0-9_.-]{0,47}$/.test(key)) throw Error('Invalid record key');
}

// One bounded snapshot. The host still checks the enclosing revision remotely.
export function records(memory: Memory, now = Date.now) {
  function read(): Store {
    const raw = memory.kept;
    if (raw == null) return { arcadyRecords: 1, next: 1, entries: {} };
    const store = JSON.parse(JSON.stringify(raw)) as Store;
    if (store.arcadyRecords !== 1 || !Number.isSafeInteger(store.next) || store.next < 1 ||
        !store.entries || typeof store.entries !== 'object' || Array.isArray(store.entries))
      throw Error('Migrate existing memory before opening records');
    for (const [key, entry] of Object.entries(store.entries)) {
      validKey(key);
      if (!Number.isSafeInteger(entry?.revision) || entry.revision < 1 || entry.revision >= store.next)
        throw Error('Invalid record revision');
      if (entry.expires !== undefined && entry.expires <= now()) delete store.entries[key];
    }
    return store;
  }

  return {
    load(key: string) {
      validKey(key);
      const { entries } = read();
      return Object.hasOwn(entries, key) ? entries[key]! : { revision: 0, value: undefined };
    },
    /** All changes are sent together. True means staged locally. */
    commit(changes: readonly RecordChange[]): boolean {
      if (!changes.length || changes.length > 16) throw Error('Commit 1 to 16 records');
      const store = read();
      const seen = new Set<string>();
      for (const { key, revision, value, days } of changes) {
        validKey(key);
        if (seen.has(key)) throw Error('Duplicate record');
        seen.add(key);
        const current = Object.hasOwn(store.entries, key) ? store.entries[key]!.revision : 0;
        if (revision !== current) return false;
        if (days !== undefined && (!Number.isInteger(days) || days < 1 || days > 30))
          throw Error('Temporary records last 1 to 30 days');
        if (value === undefined) delete store.entries[key];
        else store.entries[key] = { value, revision: store.next++, ...(days ? { expires: now() + days * 86400000 } : {}) };
      }
      const text = JSON.stringify(store);
      if (text.length > MAX_SAVED_CHARS || Object.keys(store.entries).length > 32)
        throw Error('Keep at most 32 records and 4000 JSON characters including metadata');
      memory.keep(JSON.parse(text));
      return true;
    },
  };
}

/** An independent temporary bookmark. Finishing one outing never clears another. */
export function activity(memory: Memory, id: string, days = 7) {
  const store = records(memory);
  const key = 'activity.' + id;
  let current = store.load(key);
  let settled = false;
  function write(value: unknown, changes: readonly RecordChange[]) {
    if (settled) return false;
    const ok = store.commit([{ key, revision: current.revision, value, days }, ...changes]);
    if (ok) current = store.load(key);
    return ok;
  }
  return {
    get saved() { return current.value; },
    checkpoint(value: unknown) { return write(value, []); },
    complete(changes: readonly RecordChange[] = []) { return settled ? false : (settled = write(undefined, changes)); },
  };
}
