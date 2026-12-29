import {
  DEFAULT_ITERATIONS,
  DecryptionFailedError,
  FORMAT_VERSION,
  IV_LENGTH,
  KDF_VEX_PBKDF2_HKDF,
  SALT_LENGTH,
  VEX_KEY_INFO,
  VEX_SALT_DOMAIN,
  decodeArmor,
  encodeArmor,
  packPayload,
  parseHeader,
  serializeHeader,
  unpackPayload,
  type PayloadMeta,
} from './format';

function getCrypto(): Crypto {
  if (typeof globalThis.crypto === 'undefined' || !globalThis.crypto.subtle) {
    throw new Error('Web Crypto API is not available in this environment.');
  }
  return globalThis.crypto;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function computeBoundSalt(salt: Uint8Array): Promise<ArrayBuffer> {
  const cryptoApi = getCrypto();
  const combined = new Uint8Array(VEX_SALT_DOMAIN.length + salt.length);
  combined.set(VEX_SALT_DOMAIN, 0);
  combined.set(salt, VEX_SALT_DOMAIN.length);
  return cryptoApi.subtle.digest('SHA-256', toArrayBuffer(combined));
}

/**
 * Vex two-stage domain-bound key derivation:
 * 1) PBKDF2-HMAC-SHA256 using SHA-256(VEX_SALT_DOMAIN || salt) -> 256-bit IKM
 * 2) HKDF-SHA256 using headerBytes as salt & VEX_KEY_INFO as context -> AES-256-GCM key
 *
 * Ensures standard generic PBKDF2+AES-GCM tools cannot derive the content key.
 */
export async function deriveVexKey(
  password: string,
  salt: Uint8Array,
  headerBytes: Uint8Array,
  iterations: number,
  usages: KeyUsage[]
): Promise<CryptoKey> {
  const cryptoApi = getCrypto();
  const encoder = new TextEncoder();

  const passwordKey = await cryptoApi.subtle.importKey(
    'raw',
    toArrayBuffer(encoder.encode(password)),
    'PBKDF2',
    false,
    ['deriveBits']
  );

  const boundSalt = await computeBoundSalt(salt);
  const ikmBits = await cryptoApi.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: boundSalt,
      iterations,
      hash: 'SHA-256',
    },
    passwordKey,
    256
  );

  const hkdfKey = await cryptoApi.subtle.importKey('raw', ikmBits, 'HKDF', false, ['deriveKey']);

  return cryptoApi.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: toArrayBuffer(headerBytes),
      info: toArrayBuffer(VEX_KEY_INFO),
    },
    hkdfKey,
    {
      name: 'AES-GCM',
      length: 256,
    },
    false,
    usages
  );
}

export interface EncryptOptions {
  iterations?: number;
}

export async function encryptBytes(
  data: Uint8Array,
  password: string,
  meta: PayloadMeta,
  options: EncryptOptions = {}
): Promise<Uint8Array> {
  if (!password) {
    throw new Error('A passcode is required to lock data.');
  }

  const cryptoApi = getCrypto();
  const iterations = options.iterations ?? DEFAULT_ITERATIONS;
  const salt = cryptoApi.getRandomValues(new Uint8Array(SALT_LENGTH));
  const iv = cryptoApi.getRandomValues(new Uint8Array(IV_LENGTH));

  const headerBytes = serializeHeader({
    version: FORMAT_VERSION,
    kdfId: KDF_VEX_PBKDF2_HKDF,
    iterations,
    salt,
    iv,
  });

  const key = await deriveVexKey(password, salt, headerBytes, iterations, ['encrypt']);
  const plaintext = packPayload(data, meta);

  const cipherBuffer = await cryptoApi.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(iv),
      additionalData: toArrayBuffer(headerBytes),
    },
    key,
    toArrayBuffer(plaintext)
  );

  const ciphertext = new Uint8Array(cipherBuffer);
  const envelope = new Uint8Array(headerBytes.length + ciphertext.length);
  envelope.set(headerBytes, 0);
  envelope.set(ciphertext, headerBytes.length);
  return envelope;
}

export async function decryptBytes(
  envelope: Uint8Array,
  password: string
): Promise<{ data: Uint8Array; meta: PayloadMeta }> {
  if (!password) {
    throw new Error('Enter your passcode to unlock this item.');
  }

  const cryptoApi = getCrypto();
  const { header, headerBytes, ciphertext } = parseHeader(envelope);
  const key = await deriveVexKey(password, header.salt, headerBytes, header.iterations, ['decrypt']);

  let plainBuffer: ArrayBuffer;
  try {
    plainBuffer = await cryptoApi.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(header.iv),
        additionalData: toArrayBuffer(headerBytes),
      },
      key,
      toArrayBuffer(ciphertext)
    );
  } catch {
    throw new DecryptionFailedError();
  }

  return unpackPayload(new Uint8Array(plainBuffer));
}

export async function encryptText(
  text: string,
  password: string,
  options: EncryptOptions = {}
): Promise<string> {
  const encoder = new TextEncoder();
  const envelope = await encryptBytes(
    encoder.encode(text),
    password,
    {
      kind: 'text',
      name: 'message.txt',
      mimeType: 'text/plain;charset=utf-8',
      createdAt: new Date().toISOString(),
    },
    options
  );
  return encodeArmor(envelope);
}

export async function decryptText(armored: string, password: string): Promise<string> {
  const envelope = decodeArmor(armored);
  const { data } = await decryptBytes(envelope, password);
  const decoder = new TextDecoder();
  return decoder.decode(data);
}
