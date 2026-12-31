// Calls to outside services (ERP, Shopee): timed out, size limited, and errors that carry no URL, token or body.
export class SyncError extends Error {}

export async function callJson(url, { signal, timeout = 20_000, max = 8 * 1024 * 1024, ...init } = {}) {
  try {
    const response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.any([AbortSignal.timeout(timeout), signal].filter(Boolean)) });
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body ?? []) {
      size += chunk.length;
      if (size > max) throw new SyncError('too_large');
      chunks.push(chunk);
    }
    let data = null;
    try {
      data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      if (response.ok) throw new SyncError('bad_answer');
    }
    return { status: response.status, data };
  } catch (error) {
    if (error instanceof SyncError) throw error;
    throw new SyncError(error.name === 'TimeoutError' ? 'timeout' : 'unreachable');
  }
}

export const jakartaDate = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());

/** What may be stored and shown about a failed run. Anything unexpected is logged by type and place only. */
export function reason(error) {
  if (error instanceof SyncError) return error.message;
  console.error('sync', error.name, error.stack?.split('\n').filter((line) => line.startsWith('    at ')).join('\n'));
  return 'failed';
}

/** Calls made while one is running share its result. */
export function single(run) {
  let running = null;
  const start = (...args) => (running ??= run(...args).finally(() => { running = null; }));
  start.current = () => running;
  return start;
}
