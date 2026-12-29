// Shared by the dashboard, arcady-upload and Arcady MCP.
const partSize = 1024 * 1024;
type Grant = { id: string; part: number; url: string; headers: Record<string, string> };
type Options = {
  token?: string;
  request?: typeof fetch;
  progress?: (sent: number, total: number) => void;
  sleep?: (ms: number) => Promise<void>;
};
export class UploadError extends Error {}

async function fingerprint(file: Blob) {
  // A digest of ordered chunk digests avoids a second gigabyte-sized allocation.
  const hashes = new Uint8Array(Math.ceil(file.size / partSize) * 32);
  for (let start = 0; start < file.size; start += partSize) {
    const bytes = await file.slice(start, start + partSize).arrayBuffer();
    hashes.set(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (start / partSize) * 32);
  }
  const sum = await crypto.subtle.digest('SHA-256', hashes);
  return Array.from(new Uint8Array(sum), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function uploadBuild(world: string, version: string, file: Blob, options: Options = {}) {
  const {
    token,
    request = fetch,
    progress,
    sleep = (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  } = options;
  if (
    !/^[a-z0-9][a-z0-9-]{1,47}$/.test(world) ||
    !/^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,63}$/.test(version) ||
    !file.size ||
    file.size > 1e9
  )
    throw new UploadError('Check the world ID, version and file size.');
  const base = token ? 'https://arcady.app/api/dev/' : '/api/dev/';
  const path = '/' + world + '/' + version;
  async function retry<T>(fn: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await fn();
      } catch (e) {
        if (e instanceof UploadError) throw e;
        if (attempt >= 4)
          throw new UploadError('Upload interrupted. Retry the same file and version to resume.');
        await sleep(500 * 2 ** attempt + Math.random() * 250);
      }
    }
  }
  async function post<T>(route: string, body: object): Promise<T> {
    return retry(async () => {
      const res = await request(base + route + path, {
        method: 'POST',
        redirect: 'error',
        cache: 'no-store',
        credentials: token ? 'omit' : 'same-origin',
        signal: AbortSignal.timeout(30000),
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
        body: JSON.stringify(body),
      });
      if (res.status >= 500 || res.status === 408 || res.status === 429) throw Error();
      if (!res.ok) {
        const messages: Record<number, string> = {
          401: 'Check your sign-in or upload token.',
          403: 'Check your account and turn on Developer Mode.',
          428: 'Accept the upload terms at https://arcady.app/develop/dashboard first.',
          409: 'This version is already saved or the upload changed. Check My Worlds.',
          413: 'Delete a version to free up storage.',
          422: 'Upload interrupted. Retry the same file and version to resume.',
        };
        throw new UploadError(
          messages[res.status] ?? 'Arcady could not save the upload (HTTP ' + res.status + ').',
        );
      }
      return (await res.json()) as T;
    });
  }
  const spec = { bytes: file.size, chunks: await fingerprint(file) };
  let grant = await post<Grant>('versions', spec);
  const id = grant.id;
  const count = Math.ceil(file.size / partSize);
  for (let prev = -1; ;) {
    const { part, url, headers } = grant;
    if (!id || grant.id !== id || !Number.isInteger(part) || part <= prev || part >= count)
      throw new UploadError('Invalid part grant. Refresh and retry the upload.');
    const target = new URL(url);
    if (
      target.protocol !== 'https:' ||
      target.port ||
      target.username ||
      target.password ||
      !target.hostname.endsWith('.r2.cloudflarestorage.com')
    )
      throw new UploadError('Unexpected storage destination.');
    const chunk = file.slice(part * partSize, (part + 1) * partSize);
    progress?.(part * partSize, file.size);
    await retry(async () => {
      const res = await request(target.href, {
        method: 'PUT',
        redirect: 'error',
        headers,
        body: chunk,
        credentials: 'omit',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(140000),
      });
      // A lost response can leave an immutable chunk at this exact key.
      // The server checks the entire ordered digest before publication.
      if (res.ok || res.status === 412) return;
      if (res.status >= 500 || res.status === 408 || res.status === 429) throw Error();
      throw new UploadError('Storage refused the part. Retry the same file and version.');
    });
    if (part + 1 === count) break;
    prev = part;
    grant = await post<Grant>('versions', { ...spec, id, part: part + 1 });
  }
  progress?.(file.size, file.size);
  for (let poll = 0; poll < 180; poll++) {
    const result = await post<{ saved?: boolean; pending?: boolean }>('complete', { id });
    if (result.saved) return;
    if (!result.pending) throw new UploadError('Check My Worlds to confirm this version.');
    await sleep(Math.min(3000, 500 + poll * 250));
  }
  throw new UploadError('Still processing. Check My Worlds before retrying.');
}
