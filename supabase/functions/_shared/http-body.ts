// Bounded request body reading, used by feedback-submit and client-errors.

/** True when the headers alone say the body must not be read. */
export function declaredLengthRefused(req: Request, max: number): boolean {
  const cl = req.headers.get('content-length');
  if (cl !== null) {
    if (!/^\d{1,12}$/u.test(cl.trim())) return true;
    return Number(cl) > max;
  }
  return !/\bchunked\b/iu.test(req.headers.get('transfer-encoding') ?? '');
}

const MAX_BODY_READS = 4096;
const INITIAL_BODY_BUFFER = 65_536;

const MIN_BYOB_READ = 4096;

/** Reads at most `max` bytes as text. Null on overrun, 'timeout' when the sender is too slow. */
export async function readBounded(req: Request, max: number, timeoutMs: number): Promise<string | null | 'timeout'> {
  const bytes = await readBodyBytes(req, max, timeoutMs);
  return bytes === null || bytes === 'timeout' ? bytes : new TextDecoder().decode(bytes);
}

/**
 * Reads at most `max` bytes within `timeoutMs`. Null on overrun (bytes or read count), 'timeout' when the sender is too slow.
 * Each chunk is copied into one buffer and the read view dropped at once: on Deno a 1-byte read is a view over a
 * 64 KB ArrayBuffer, so keeping views would pin 64 KB per read.
 * Exported for the integrity tests.
 */
export async function readBodyBytes(req: Request, max: number, timeoutMs: number): Promise<Uint8Array | null | 'timeout'> {
  if (!req.body) return new Uint8Array(0);
  // A BYOB reader lands bytes straight in our buffer, so a flood of tiny reads allocates nothing per read. Streams that
  // are not byte streams (tests, other runtimes) refuse it and use the default reader.
  let byob: ReadableStreamBYOBReader | null = null;
  let reader: ReadableStreamDefaultReader<Uint8Array> | ReadableStreamBYOBReader;
  try {
    byob = req.body.getReader({ mode: 'byob' });
    reader = byob;
  } catch {
    reader = req.body.getReader();
  }
  // Never size the buffer from the declared length: a sender can declare a large body and then stall.
  let buf = new Uint8Array(Math.min(INITIAL_BODY_BUFFER, max));
  // Deno.serve hangs a BYOB read into a view of 3 bytes or fewer on chunked bodies, so every BYOB read gets at least
  // MIN_BYOB_READ bytes of room: the main buffer when it has that much, this scratch view when it does not.
  let scratch: Uint8Array | null = null;
  let total = 0;
  let timedOut = false;
  const grow = (need: number) => {
    const grown = new Uint8Array(Math.min(max, Math.max(buf.length * 2, need)));
    grown.set(buf.subarray(0, total));
    buf = grown;
  };
  // One timer for the whole body. Cancelling resolves a pending read as done; it is not awaited, so a stalled sender cannot hold us.
  const timer = setTimeout(() => {
    timedOut = true;
    reader.cancel().catch(() => undefined);
  }, timeoutMs);
  try {
    for (let reads = 0; ; reads++) {
      if (reads >= MAX_BODY_READS) {
        reader.cancel().catch(() => undefined);
        return null;
      }
      if (byob) {
        // Grow before the room gets small, so the scratch path only runs once the buffer is at the cap.
        if (buf.length - total < MIN_BYOB_READ && buf.length < max) grow(total + MIN_BYOB_READ);
        const room = buf.length - total;
        const direct = room >= MIN_BYOB_READ;
        const view: Uint8Array = direct ? new Uint8Array(buf.buffer, total, room) : (scratch ??= new Uint8Array(MIN_BYOB_READ));
        // Reading transfers the underlying buffer, so the view that comes back replaces the one handed in.
        const next = await byob.read(view);
        if (timedOut) return 'timeout';
        const got = next.value;
        if (got) {
          if (direct) buf = new Uint8Array(got.buffer as ArrayBuffer);
          else scratch = new Uint8Array(got.buffer as ArrayBuffer);
        }
        if (next.done) break;
        const n = got ? got.byteLength : 0;
        if (direct) {
          total += n;
        } else {
          // Only the cap's last bytes fit; anything beyond them is over the limit.
          if (n > room) {
            reader.cancel().catch(() => undefined);
            return null;
          }
          buf.set((scratch as Uint8Array).subarray(0, n), total);
          total += n;
        }
        continue;
      }
      const next = await (reader as ReadableStreamDefaultReader<Uint8Array>).read();
      if (timedOut) return 'timeout';
      if (next.done) break;
      const chunk = next.value;
      if (total + chunk.length > max) {
        reader.cancel().catch(() => undefined);
        return null;
      }
      if (total + chunk.length > buf.length) grow(total + chunk.length);
      buf.set(chunk, total);
      total += chunk.length;
    }
  } finally {
    clearTimeout(timer);
  }
  return buf.slice(0, total);
}
