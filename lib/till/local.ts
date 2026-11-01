// The till's local storage (spec section 6 and 12): catalogue and staff caches and the queue of operations
// waiting to sync, in IndexedDB, encrypted with a non-extractable AES-GCM key that never leaves the device.
// A revoked device wipes all of it.

const DB = 'mrloriku-till';
const STORE = 'kv';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function raw<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    req.onsuccess = () => resolve(req.result as T);
    req.onerror = () => reject(req.error);
  });
}

let keyPromise: Promise<CryptoKey> | null = null;
function key(): Promise<CryptoKey> {
  return (keyPromise ??= (async () => {
    const existing = await raw<CryptoKey | undefined>('readonly', (s) => s.get('__key'));
    if (existing) return existing;
    const k = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    await raw('readwrite', (s) => s.put(k, '__key'));
    return k;
  })());
}

export async function get<T>(name: string): Promise<T | undefined> {
  const box = await raw<{ iv: Uint8Array; data: ArrayBuffer } | undefined>('readonly', (s) => s.get(name));
  if (!box) return undefined;
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.iv as BufferSource }, await key(), box.data);
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}

export async function set(name: string, value: unknown): Promise<void> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(), new TextEncoder().encode(JSON.stringify(value)));
  await raw('readwrite', (s) => s.put({ iv, data }, name));
}

/** Everything goes: caches, queue, key, device key. */
export async function wipe(): Promise<void> {
  keyPromise = null;
  await new Promise<void>((resolve) => {
    const r = indexedDB.deleteDatabase(DB);
    r.onsuccess = r.onerror = r.onblocked = () => resolve();
  });
  try { localStorage.removeItem('till-device-key'); } catch {}
}

const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Checks a PIN against the PBKDF2 copy from the server, for offline unlock and offline approval. */
export async function pinMatches(pin: string, stored: { salt: string; iterations: number; hash: string }): Promise<boolean> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: b64(stored.salt) as BufferSource, iterations: stored.iterations, hash: 'SHA-256' }, base, 256));
  const want = b64(stored.hash);
  return bits.length === want.length && bits.every((b, i) => b === want[i]);
}
