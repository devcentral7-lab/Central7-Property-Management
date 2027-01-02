type Thumbnail = { body: Buffer; contentType: string };
const MAX_BYTES = 32 * 1024 * 1024;
const MAX_ENTRIES = 200;
const TTL_MS = 60 * 60 * 1000;
const thumbnails = new Map<string, Thumbnail & { expires: number }>();
const inFlight = new Map<string, Promise<Thumbnail>>();
let bytes = 0;
function remove(key: string) {
  const entry = thumbnails.get(key);
  if (entry) { bytes -= entry.body.byteLength; thumbnails.delete(key); }
}

/** Call only AFTER fresh file/parent, application visibility and listing checks.
 * This caches image bytes, never authorization. File revisions invalidate keys.
 */
export async function cachedThumbnail(key: string | null, load: () => Promise<Thumbnail>): Promise<Thumbnail> {
  if (!key) return load();
  const now = Date.now();
  for (const [entryKey, entry] of thumbnails) if (entry.expires <= now) remove(entryKey);
  const cached = thumbnails.get(key);
  if (cached) { thumbnails.delete(key); thumbnails.set(key, cached); return cached; }
  const running = inFlight.get(key);
  if (running) return running;
  const promise = load().then(result => {
    if (result.body.byteLength <= MAX_BYTES) {
      remove(key);
      while (thumbnails.size && (bytes + result.body.byteLength > MAX_BYTES || thumbnails.size >= MAX_ENTRIES)) remove(thumbnails.keys().next().value!);
      thumbnails.set(key, { ...result, expires: Date.now() + TTL_MS }); bytes += result.body.byteLength;
    }
    return result;
  });
  inFlight.set(key, promise);
  try { return await promise; } finally { inFlight.delete(key); }
}
