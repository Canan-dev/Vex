export const MAGIC_BYTES = new Uint8Array([0x56, 0x45, 0x58, 0x32]); // "VEX2"
export const FORMAT_VERSION = 2;
export const KDF_VEX_PBKDF2_HKDF = 2;
export const DEFAULT_ITERATIONS = 600_000;
export const SALT_LENGTH = 16;
export const IV_LENGTH = 12;
export const TEXT_ARMOR_PREFIX = 'VEX2:';

// Vex-exclusive domain separation tags so generic AES/PBKDF2 tools cannot unwrap Vex payloads
export const VEX_SALT_DOMAIN = new TextEncoder().encode('vex::sealed::envelope::v2::exclusive\0');
export const VEX_KEY_INFO = new TextEncoder().encode('vex::aes-gcm-content-key::v2');
export const VEX_PAYLOAD_TAG = new Uint8Array([0x56, 0x58, 0x50, 0x32]); // "VXP2"
const META_LEN_MASK = 0x56_45_58_32;

export interface VexHeader {
  version: number;
  kdfId: number;
  iterations: number;
  salt: Uint8Array;
  iv: Uint8Array;
}

export interface PayloadMeta {
  kind: 'file' | 'folder' | 'text';
  name: string;
  mimeType: string;
  createdAt: string;
  fileCount?: number;
}

export class InvalidFormatError extends Error {
  constructor(message = 'This data is not a valid Vex encrypted item.') {
    super(message);
    this.name = 'InvalidFormatError';
  }
}

export class UnsupportedVersionError extends Error {
  constructor(version: number) {
    super(`Unsupported Vex format version: ${version}.`);
    this.name = 'UnsupportedVersionError';
  }
}

export class DecryptionFailedError extends Error {
  constructor(message = 'Wrong passcode, or this item was modified.') {
    super(message);
    this.name = 'DecryptionFailedError';
  }
}

export function serializeHeader(header: VexHeader): Uint8Array {
  const totalLen = 4 + 1 + 1 + 4 + 1 + header.salt.length + 1 + header.iv.length;
  const buffer = new Uint8Array(totalLen);
  const view = new DataView(buffer.buffer);

  let offset = 0;
  buffer.set(MAGIC_BYTES, offset);
  offset += 4;

  view.setUint8(offset, header.version);
  offset += 1;

  view.setUint8(offset, header.kdfId);
  offset += 1;

  view.setUint32(offset, header.iterations, false);
  offset += 4;

  view.setUint8(offset, header.salt.length);
  offset += 1;
  buffer.set(header.salt, offset);
  offset += header.salt.length;

  view.setUint8(offset, header.iv.length);
  offset += 1;
  buffer.set(header.iv, offset);

  return buffer;
}

export function parseHeader(envelope: Uint8Array): {
  header: VexHeader;
  headerBytes: Uint8Array;
  ciphertext: Uint8Array;
} {
  if (envelope.length < 40) {
    throw new InvalidFormatError('Encrypted data is too short or incomplete.');
  }

  for (let i = 0; i < 4; i++) {
    if (envelope[i] !== MAGIC_BYTES[i]) {
      throw new InvalidFormatError('Only files and messages encrypted by Vex can be unlocked here.');
    }
  }

  const view = new DataView(envelope.buffer, envelope.byteOffset, envelope.byteLength);
  let offset = 4;

  const version = view.getUint8(offset);
  offset += 1;
  if (version !== FORMAT_VERSION) {
    throw new UnsupportedVersionError(version);
  }

  const kdfId = view.getUint8(offset);
  offset += 1;
  if (kdfId !== KDF_VEX_PBKDF2_HKDF) {
    throw new InvalidFormatError(`Unsupported Vex key derivation ID: ${kdfId}.`);
  }

  const iterations = view.getUint32(offset, false);
  offset += 4;
  if (iterations < 10_000 || iterations > 10_000_000) {
    throw new InvalidFormatError(`Invalid iteration count: ${iterations}.`);
  }

  const saltLen = view.getUint8(offset);
  offset += 1;
  if (saltLen < 16 || offset + saltLen + 1 > envelope.length) {
    throw new InvalidFormatError('Invalid salt length.');
  }
  const salt = envelope.slice(offset, offset + saltLen);
  offset += saltLen;

  const ivLen = view.getUint8(offset);
  offset += 1;
  if (ivLen !== IV_LENGTH || offset + ivLen > envelope.length) {
    throw new InvalidFormatError('Invalid IV length.');
  }
  const iv = envelope.slice(offset, offset + ivLen);
  offset += ivLen;

  if (envelope.length - offset < 16) {
    throw new InvalidFormatError('Encrypted payload is truncated.');
  }

  const headerBytes = envelope.slice(0, offset);
  const ciphertext = envelope.slice(offset);

  return {
    header: { version, kdfId, iterations, salt, iv },
    headerBytes,
    ciphertext,
  };
}

export function packPayload(data: Uint8Array, meta: PayloadMeta): Uint8Array {
  const encoder = new TextEncoder();
  const metaBytes = encoder.encode(JSON.stringify(meta));
  const combined = new Uint8Array(VEX_PAYLOAD_TAG.length + 4 + metaBytes.length + data.length);
  const view = new DataView(combined.buffer);
  combined.set(VEX_PAYLOAD_TAG, 0);
  view.setUint32(4, (metaBytes.length ^ META_LEN_MASK) >>> 0, false);
  combined.set(metaBytes, 8);
  combined.set(data, 8 + metaBytes.length);
  return combined;
}

export function unpackPayload(combined: Uint8Array): { data: Uint8Array; meta: PayloadMeta } {
  if (combined.length < 8) {
    throw new DecryptionFailedError('Decrypted payload is malformed.');
  }
  for (let i = 0; i < VEX_PAYLOAD_TAG.length; i++) {
    if (combined[i] !== VEX_PAYLOAD_TAG[i]) {
      throw new DecryptionFailedError('Payload did not originate from Vex.');
    }
  }
  const view = new DataView(combined.buffer, combined.byteOffset, combined.byteLength);
  const metaLen = (view.getUint32(4, false) ^ META_LEN_MASK) >>> 0;
  if (8 + metaLen > combined.length) {
    throw new DecryptionFailedError('Decrypted metadata is corrupted.');
  }
  const decoder = new TextDecoder();
  const metaJson = decoder.decode(combined.subarray(8, 8 + metaLen));
  const meta = JSON.parse(metaJson) as PayloadMeta;
  const data = combined.slice(8 + metaLen);
  return { data, meta };
}

export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const normalized = base64.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), '=');
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new InvalidFormatError('Encrypted text contains invalid characters.');
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function isArmoredText(input: string): boolean {
  return input.trimStart().startsWith(TEXT_ARMOR_PREFIX);
}

export function encodeArmor(envelope: Uint8Array): string {
  return `${TEXT_ARMOR_PREFIX}${bytesToBase64(envelope)}`;
}

export function decodeArmor(armored: string): Uint8Array {
  const trimmed = armored.trim();
  if (!trimmed.startsWith(TEXT_ARMOR_PREFIX)) {
    throw new InvalidFormatError(`Encrypted text must start with "${TEXT_ARMOR_PREFIX}".`);
  }
  return base64ToBytes(trimmed.slice(TEXT_ARMOR_PREFIX.length));
}

export function buildShareLink(armored: string, baseUrl?: string): string {
  const envelope = decodeArmor(armored);
  const encoded = bytesToBase64Url(envelope);
  const origin =
    baseUrl ??
    (typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : 'https://vex.app/');
  return `${origin}#open=${encoded}`;
}

export function parseShareHash(hash: string): string | null {
  if (!hash) return null;
  const clean = hash.startsWith('#') ? hash.slice(1) : hash;
  const match = clean.match(/(?:^|&)open=([^&]+)/);
  if (!match) return null;
  const raw = decodeURIComponent(match[1]);
  try {
    // Support both raw base64url envelope and full VEX2: string
    if (raw.startsWith(TEXT_ARMOR_PREFIX)) return raw;
    const bytes = base64ToBytes(raw);
    return encodeArmor(bytes);
  } catch {
    return null;
  }
}

const INBOX_ID_PATTERN = /^vex-[a-z0-9]{4}-[a-z0-9]{4}$/i;

export function isValidInboxId(value: string): boolean {
  return INBOX_ID_PATTERN.test(value.trim());
}

export function buildInboxAddressLink(inboxId: string, baseUrl?: string): string {
  const origin =
    baseUrl ??
    (typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : 'https://vex.app/');
  return `${origin}#send=${encodeURIComponent(inboxId.trim().toLowerCase())}`;
}

export function parseInboxSendHash(input: string): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  if (isValidInboxId(trimmed)) {
    return trimmed.toLowerCase();
  }
  const hashIdx = trimmed.indexOf('#send=');
  const clean = hashIdx >= 0 ? trimmed.slice(hashIdx + 1) : trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
  const match = clean.match(/(?:^|&)send=([^&]+)/);
  if (!match) return null;
  const candidate = decodeURIComponent(match[1]).trim().toLowerCase();
  return isValidInboxId(candidate) ? candidate : null;
}
