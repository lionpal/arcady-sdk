/** The game supplies destinations in priority order. Use the current location
 * and likely exits on a branching map, or a distance window on a road. */
export function regions<T>(options: {
  load(id: string, signal: AbortSignal): Promise<T>;
  release(id: string, value: T): void;
  error(id: string, error: unknown): void;
  limit?: number;
}) {
  const limit = options.limit ?? 3;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 32) throw Error('Invalid region limit');
  const pending = new Map<string, AbortController>();
  const loaded = new Map<string, T>();
  const failed = new Set<string>();
  let wanted = new Set<string>();
  let active = 0;

  async function load(id: string, controller: AbortController) {
    try {
      const value = await options.load(id, controller.signal);
      if (controller.signal.aborted) options.release(id, value);
      else loaded.set(id, value);
    } catch (error) {
      if (!controller.signal.aborted) {
        failed.add(id);
        options.error(id, error);
      }
    } finally {
      if (pending.get(id) === controller) pending.delete(id);
      active--;
      pump();
    }
  }
  function pump() {
    for (const id of wanted) {
      if (active >= limit) break;
      if (pending.has(id) || loaded.has(id) || failed.has(id)) continue;
      const controller = new AbortController();
      pending.set(id, controller);
      active++;
      void load(id, controller);
    }
  }
  function update(ids: readonly string[]) {
    wanted = new Set(ids.slice(0, limit));
    for (const [id, request] of pending) if (!wanted.has(id)) {
      pending.delete(id);
      request.abort();
    }
    for (const [id, value] of loaded) if (!wanted.has(id)) {
      loaded.delete(id);
      options.release(id, value);
    }
    for (const id of failed) if (!wanted.has(id)) failed.delete(id);
    pump();
  }
  return {
    update,
    get: (id: string) => loaded.get(id),
    retry(id: string) { failed.delete(id); pump(); },
    clear() { update([]); },
  };
}
