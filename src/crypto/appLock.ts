const APP_LOCK_KEY = 'vex-app-lock-v1';
const APP_LOCK_ITERATIONS = 150_000;
const APP_LOCK_DOMAIN = new TextEncoder().encode('vex::app-lock::v1\0');

interface StoredLock {
  salt: string; // base64
  hash: string; // base64
  iterations: number;
}

function bytesToB64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function b64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function hashPasscode(passcode: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const domainSalt = new Uint8Array(APP_LOCK_DOMAIN.length + salt.length);
  domainSalt.set(APP_LOCK_DOMAIN, 0);
  domainSalt.set(salt, APP_LOCK_DOMAIN.length);

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    toBuffer(new TextEncoder().encode(passcode)),
    'PBKDF2',
    false,
    ['deriveBits']
  );

  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: toBuffer(domainSalt),
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );

  return new Uint8Array(bits);
}

export function hasAppPasscode(): boolean {
  try {
    return Boolean(localStorage.getItem(APP_LOCK_KEY));
  } catch {
    return false;
  }
}

export async function setAppPasscode(passcode: string): Promise<void> {
  if (passcode.length < 4) {
    throw new Error('Choose a passcode with at least 4 characters.');
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await hashPasscode(passcode, salt, APP_LOCK_ITERATIONS);
  const record: StoredLock = {
    salt: bytesToB64(salt),
    hash: bytesToB64(hash),
    iterations: APP_LOCK_ITERATIONS,
  };
  localStorage.setItem(APP_LOCK_KEY, JSON.stringify(record));
}

export async function verifyAppPasscode(passcode: string): Promise<boolean> {
  try {
    const raw = localStorage.getItem(APP_LOCK_KEY);
    if (!raw) return false;
    const record = JSON.parse(raw) as StoredLock;
    const salt = b64ToBytes(record.salt);
    const expected = b64ToBytes(record.hash);
    const actual = await hashPasscode(passcode, salt, record.iterations || APP_LOCK_ITERATIONS);
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function clearAppPasscode(): void {
  try {
    localStorage.removeItem(APP_LOCK_KEY);
  } catch {
    // Ignore storage failures
  }
}
