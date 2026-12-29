import { describe, expect, it } from 'vitest';
import { packFilesToZip, unpackZip } from '../archive';
import { decryptBytes, decryptText, encryptBytes, encryptText } from '../cipher';
import {
  DecryptionFailedError,
  InvalidFormatError,
  UnsupportedVersionError,
  buildShareLink,
  decodeArmor,
  encodeArmor,
  isArmoredText,
  parseShareHash,
} from '../format';
import { evaluatePassword, generatePassphrase } from '../password';

const FAST_OPTS = { iterations: 20_000 };

describe('Vex v2 exclusive crypto engine', () => {
  it('round-trips ASCII, Unicode, and empty messages', async () => {
    const samples = [
      '',
      'Hello, Vex!',
      'Secret 🔑 中文 العربية\nLine 2\tTab',
      'A'.repeat(10_000),
    ];

    for (const sample of samples) {
      const armored = await encryptText(sample, 'correct-horse-battery-staple', FAST_OPTS);
      expect(isArmoredText(armored)).toBe(true);
      expect(armored.startsWith('VEX2:')).toBe(true);
      const decrypted = await decryptText(armored, 'correct-horse-battery-staple');
      expect(decrypted).toBe(sample);
    }
  });

  it('builds and parses click-to-open share links cleanly', async () => {
    const armored = await encryptText('Open inside Vex', 'pass-1234', FAST_OPTS);
    const link = buildShareLink(armored, 'https://vex.example/');
    expect(link.startsWith('https://vex.example/#open=')).toBe(true);
    const hash = link.slice(link.indexOf('#'));
    const extracted = parseShareHash(hash);
    expect(extracted).toBe(armored);
    const decrypted = await decryptText(extracted!, 'pass-1234');
    expect(decrypted).toBe('Open inside Vex');
  });

  it('produces unique ciphertexts for identical plaintext and passcode', async () => {
    const a = await encryptText('same secret', 'same-pass', FAST_OPTS);
    const b = await encryptText('same secret', 'same-pass', FAST_OPTS);
    expect(a).not.toBe(b);
  });

  it('preserves binary data and keeps filenames hidden', async () => {
    const original = new Uint8Array([0, 1, 2, 255, 128, 64, 32, 16, 8, 4]);
    const meta = {
      kind: 'file' as const,
      name: 'private-contract.pdf',
      mimeType: 'application/pdf',
      createdAt: '2026-12-29T08:00:00.000Z',
    };

    const envelope = await encryptBytes(original, 'strong-passcode!', meta, FAST_OPTS);
    const result = await decryptBytes(envelope, 'strong-passcode!');

    expect(result.data).toEqual(original);
    expect(result.meta).toEqual(meta);
    expect(new TextDecoder().decode(envelope)).not.toContain('private-contract.pdf');
  });

  it('round-trips nested folder archives preserving relative paths', async () => {
    const enc = new TextEncoder();
    const files = [
      { path: 'docs/README.md', data: enc.encode('# Private') },
      { path: 'docs/sub/key.json', data: enc.encode('{"k":"v"}') },
    ];
    const zipped = await packFilesToZip(files);
    const envelope = await encryptBytes(
      zipped,
      'folder-secret',
      {
        kind: 'folder',
        name: 'docs.zip',
        mimeType: 'application/zip',
        createdAt: new Date().toISOString(),
        fileCount: files.length,
      },
      FAST_OPTS
    );

    const decrypted = await decryptBytes(envelope, 'folder-secret');
    expect(decrypted.meta.kind).toBe('folder');
    const restored = await unpackZip(decrypted.data);
    expect(restored).toHaveLength(2);
    const map = new Map(restored.map((e) => [e.path, new TextDecoder().decode(e.data)]));
    expect(map.get('docs/README.md')).toBe('# Private');
    expect(map.get('docs/sub/key.json')).toBe('{"k":"v"}');
  });

  it('rejects wrong passcode, tampered ciphertext, and tampered header', async () => {
    const armored = await encryptText('integrity check', 'right-pass', FAST_OPTS);
    await expect(decryptText(armored, 'wrong-pass')).rejects.toBeInstanceOf(DecryptionFailedError);

    const badCipher = decodeArmor(armored);
    badCipher[badCipher.length - 1] ^= 0xff;
    await expect(decryptBytes(badCipher, 'right-pass')).rejects.toBeInstanceOf(DecryptionFailedError);

    const badHeader = decodeArmor(armored);
    badHeader[14] ^= 0x01;
    await expect(decryptBytes(badHeader, 'right-pass')).rejects.toBeInstanceOf(DecryptionFailedError);
  });

  it('rejects non-Vex payloads and unsupported versions', async () => {
    const nonVex = new Uint8Array(64).fill(0x41);
    await expect(decryptBytes(nonVex, 'pw')).rejects.toBeInstanceOf(InvalidFormatError);

    const armored = await encryptText('ver test', 'pw', FAST_OPTS);
    const bytes = decodeArmor(armored);
    bytes[4] = 99;
    await expect(decryptBytes(bytes, 'pw')).rejects.toBeInstanceOf(UnsupportedVersionError);
    expect(isArmoredText(encodeArmor(bytes))).toBe(true);
  });

  it('evaluates passcode strength and generates strong passphrases', () => {
    expect(evaluatePassword('123').score).toBe(0);
    const generated = generatePassphrase(5);
    expect(generated.split('-').length).toBe(6);
    expect(evaluatePassword(generated).score).toBeGreaterThanOrEqual(3);
  });
});
