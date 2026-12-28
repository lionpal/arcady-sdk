import type { WorldTransport } from './transport.js';

export interface Assets {
  /** Pull chunks only as the consumer reads. The end offset is exclusive. */
  stream(
    path: string,
    options?: { start?: number; end?: number; signal?: AbortSignal },
  ): ReadableStream<Uint8Array>;
  bytes(path: string, signal?: AbortSignal): Promise<ArrayBuffer>;
  /** A local blob URL for an image, model or media element. Revoke it when finished. */
  url(path: string, signal?: AbortSignal): Promise<string>;
}

const types: Record<string, string> = {
  glb: 'model/gltf-binary',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  avif: 'image/avif',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  mp4: 'video/mp4',
  webm: 'video/webm',
  json: 'application/json',
};
type Block = { bytes: Uint8Array; done: boolean };

export function createAssets(transport: WorldTransport, teardown: (fn: () => void) => unknown): Assets {
  let sequence = 0,
    closed = false;
  const pending = new Map<number, (block?: Block) => void>();
  const urls = new Set<string>();
  const unsubscribe = transport.onMessage((raw) => {
    const msg = raw as { v: number; from: string; type: string; id: number; data: unknown; done: boolean };
    if (msg?.v !== 1 || msg.from !== 'host' || msg.type !== 'asset-chunk') return;
    const finish = pending.get(msg.id);
    if (!finish) return;
    try {
      const bytes =
        msg.data instanceof ArrayBuffer
          ? new Uint8Array(msg.data)
          : typeof msg.data === 'string'
            ? Uint8Array.from(atob(msg.data), (c) => c.charCodeAt(0))
            : null;
      if (!bytes?.length) return finish();
      finish({ bytes, done: msg.done });
    } catch {
      finish();
    }
  });
  teardown(() => {
    closed = true;
    unsubscribe();
    for (const finish of pending.values()) finish();
    for (const url of urls) URL.revokeObjectURL(url);
    urls.clear();
  });

  function read(path: string, offset: number, length: number, signal: AbortSignal) {
    return new Promise<Block>((resolve, reject) => {
      if (closed || signal.aborted) return reject(new DOMException('Asset read cancelled', 'AbortError'));
      const id = ++sequence;
      const abort = () => finish();
      const timer = setTimeout(abort, 30000);
      function finish(block?: Block) {
        pending.delete(id);
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        if (block) resolve(block);
        else reject(signal.aborted ? signal.reason : Error('Could not read asset: ' + path));
      }
      pending.set(id, finish);
      signal.addEventListener('abort', abort, { once: true });
      try {
        transport.send({ v: 1, from: 'world', type: 'asset-read', id, path, offset, length });
      } catch {
        finish();
      }
    });
  }

  const stream: Assets['stream'] = (path, { start = 0, end = Number.MAX_SAFE_INTEGER, signal } = {}) => {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start)
      throw RangeError('Invalid asset range.');
    const cancel = new AbortController();
    const abort = () => cancel.abort();
    let offset = start;
    return new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          signal?.addEventListener('abort', abort, { once: true });
          try {
            if (signal?.aborted) throw signal.reason;
            const { bytes, done } = await read(path, offset, Math.min(524288, end - offset), cancel.signal);
            offset += bytes.length;
            controller.enqueue(bytes);
            if (done || offset >= end) controller.close();
          } finally {
            signal?.removeEventListener('abort', abort);
          }
        },
        cancel: abort,
      },
      { highWaterMark: 0 },
    );
  };
  return {
    stream,
    bytes: (path, signal) => new Response(stream(path, { signal })).arrayBuffer(),
    async url(path, signal) {
      const extension = path.split('.').pop()?.toLowerCase() ?? '';
      const type = types[extension] ?? 'application/octet-stream';
      const blob = await new Response(stream(path, { signal }), { headers: { 'Content-Type': type } }).blob();
      if (closed) throw Error('Ride ended.');
      const url = URL.createObjectURL(blob);
      urls.add(url);
      return url;
    },
  };
}
