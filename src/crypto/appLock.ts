const APP_LOCK_KEY = 'vex-app-lock-v1';
const APP_LOCK_ITERATIONS = 150_000;
const APP_LOCK_DOMAIN = new TextEncoder().encode('vex::app-lock::v1\0');
const VAULT_WRAP_DOMAIN = new TextEncoder().encode('vex::vault-wrap::v2\0');
const VAULT_KEY_INFO = new TextEncoder().encode('vex::vault-master-key::v2');

interface StoredLock {
  salt: string; // base64 (auth verifier salt)
  hash: string; // base64 (auth verifier PBKDF2 hash)
  iterations: number;
  // v2 fields: random 256-bit AES-GCM vault master key wrapped by passcode-derived key
  wrapSalt?: string; // base64
  wrapIv?: string; // base64
  wrappedVaultKey?: string; // base64
}

// Memory-only active vault master key. Cleared immediately on lock / app switch.
let activeVaultKey: CryptoKey | null = null;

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

async function hashPasscode(
  passcode: string,
  salt: Uint8Array,
  iterations: number
): Promise<Uint8Array> {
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

async function deriveWrapKey(
  passcode: string,
  wrapSalt: Uint8Array,
  iterations: number,
  usages: KeyUsage[]
): Promise<CryptoKey> {
  const domainSalt = new Uint8Array(VAULT_WRAP_DOMAIN.length + wrapSalt.length);
  domainSalt.set(VAULT_WRAP_DOMAIN, 0);
  domainSalt.set(wrapSalt, VAULT_WRAP_DOMAIN.length);

  const baseKey = await crypto.subtle.importKey(
    'raw',
    toBuffer(new TextEncoder().encode(passcode)),
    'PBKDF2',
    false,
    ['deriveBits']
  );

  const ikmBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: toBuffer(domainSalt),
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    256
  );

  const hkdfKey = await crypto.subtle.importKey('raw', ikmBits, 'HKDF', false, ['deriveKey']);

  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: toBuffer(wrapSalt),
      info: toBuffer(VAULT_KEY_INFO),
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    usages
  );
}

async function generateVaultKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, [
    'encrypt',
    'decrypt',
  ]);
}

async function wrapVaultKey(
  vaultKey: CryptoKey,
  passcode: string,
  iterations: number
): Promise<{ wrapSalt: string; wrapIv: string; wrappedVaultKey: string }> {
  const wrapSalt = crypto.getRandomValues(new Uint8Array(16));
  const wrapIv = crypto.getRandomValues(new Uint8Array(12));
  const wrappingKey = await deriveWrapKey(passcode, wrapSalt, iterations, ['encrypt']);
  const rawVaultKey = new Uint8Array(await crypto.subtle.exportKey('raw', vaultKey));
  const wrapped = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toBuffer(wrapIv) },
    wrappingKey,
    toBuffer(rawVaultKey)
  );
  rawVaultKey.fill(0);

  return {
    wrapSalt: bytesToB64(wrapSalt),
    wrapIv: bytesToB64(wrapIv),
    wrappedVaultKey: bytesToB64(new Uint8Array(wrapped)),
  };
}

async function unwrapVaultKey(
  record: StoredLock,
  passcode: string
): Promise<CryptoKey> {
  if (!record.wrapSalt || !record.wrapIv || !record.wrappedVaultKey) {
    throw new Error('Missing wrapped vault key.');
  }
  const wrapSalt = b64ToBytes(record.wrapSalt);
  const wrapIv = b64ToBytes(record.wrapIv);
  const wrapped = b64ToBytes(record.wrappedVaultKey);
  const unwrappingKey = await deriveWrapKey(
    passcode,
    wrapSalt,
    record.iterations || APP_LOCK_ITERATIONS,
    ['decrypt']
  );

  const rawBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toBuffer(wrapIv) },
    unwrappingKey,
    toBuffer(wrapped)
  );
  const rawBytes = new Uint8Array(rawBuf);
  const vaultKey = await crypto.subtle.importKey(
    'raw',
    toBuffer(rawBytes),
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
  rawBytes.fill(0);
  return vaultKey;
}

export function hasAppPasscode(): boolean {
  try {
    return Boolean(localStorage.getItem(APP_LOCK_KEY));
  } catch {
    return false;
  }
}

export function getActiveVaultKey(): CryptoKey | null {
  return activeVaultKey;
}

export function lockVaultSession(): void {
  activeVaultKey = null;
}

export async function setAppPasscode(passcode: string, iterations = APP_LOCK_ITERATIONS): Promise<void> {
  if (passcode.length < 4) {
    throw new Error('Choose a passcode with at least 4 characters.');
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await hashPasscode(passcode, salt, iterations);
  const vaultKey = await generateVaultKey();
  const wrapped = await wrapVaultKey(vaultKey, passcode, iterations);

  const record: StoredLock = {
    salt: bytesToB64(salt),
    hash: bytesToB64(hash),
    iterations,
    ...wrapped,
  };
  localStorage.setItem(APP_LOCK_KEY, JSON.stringify(record));
  activeVaultKey = vaultKey;
}

export async function verifyAppPasscode(passcode: string): Promise<boolean> {
  try {
    const raw = localStorage.getItem(APP_LOCK_KEY);
    if (!raw) return false;
    const record = JSON.parse(raw) as StoredLock;
    const iterations = record.iterations || APP_LOCK_ITERATIONS;
    const salt = b64ToBytes(record.salt);
    const expected = b64ToBytes(record.hash);
    const actual = await hashPasscode(passcode, salt, iterations);
    if (!timingSafeEqual(actual, expected)) return false;

    // Seamless upgrade for legacy v1 passcode records that did not yet wrap a vault key
    if (!record.wrapSalt || !record.wrapIv || !record.wrappedVaultKey) {
      const vaultKey = await generateVaultKey();
      const wrapped = await wrapVaultKey(vaultKey, passcode, iterations);
      const upgraded: StoredLock = { ...record, ...wrapped };
      localStorage.setItem(APP_LOCK_KEY, JSON.stringify(upgraded));
      activeVaultKey = vaultKey;
    } else {
      activeVaultKey = await unwrapVaultKey(record, passcode);
    }
    return true;
  } catch {
    activeVaultKey = null;
    return false;
  }
}

export async function changeAppPasscode(
  currentPasscode: string,
  newPasscode: string,
  iterations = APP_LOCK_ITERATIONS
): Promise<void> {
  if (newPasscode.length < 4) {
    throw new Error('Choose a passcode with at least 4 characters.');
  }
  const ok = await verifyAppPasscode(currentPasscode);
  if (!ok || !activeVaultKey) {
    throw new Error('Current passcode is incorrect.');
  }

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await hashPasscode(newPasscode, salt, iterations);
  const wrapped = await wrapVaultKey(activeVaultKey, newPasscode, iterations);

  const record: StoredLock = {
    salt: bytesToB64(salt),
    hash: bytesToB64(hash),
    iterations,
    ...wrapped,
  };
  localStorage.setItem(APP_LOCK_KEY, JSON.stringify(record));
}

export function clearAppPasscode(): void {
  activeVaultKey = null;
  try {
    localStorage.removeItem(APP_LOCK_KEY);
  } catch {
    // Ignore storage failures
  }
}
