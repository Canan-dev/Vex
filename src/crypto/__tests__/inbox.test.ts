import { describe, expect, it } from 'vitest';
import { decryptText, encryptText } from '../cipher';
import { buildInboxAddressLink, isValidInboxId, parseInboxSendHash } from '../format';
import { openJson, sealJson, type InboxMessage } from '../inbox';

describe('Inbox double-layer encryption & address helpers', () => {
  it('validates, builds, and parses Vex inbox address links', () => {
    expect(isValidInboxId('vex-9k2m-4x7p')).toBe(true);
    expect(isValidInboxId('vex-bad')).toBe(false);
    expect(parseInboxSendHash('vex-9k2m-4x7p')).toBe('vex-9k2m-4x7p');

    const link = buildInboxAddressLink('vex-9k2m-4x7p', 'https://vex.example/');
    expect(link).toBe('https://vex.example/#send=vex-9k2m-4x7p');
    expect(parseInboxSendHash(link)).toBe('vex-9k2m-4x7p');
  });

  it('encrypts inbox metadata under vaultKey while preserving sender passcode layer', async () => {
    const vaultKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, [
      'encrypt',
      'decrypt',
    ]);
    const armored = await encryptText('Meet at 7pm 🔐', 'sender-secret', { iterations: 20_000 });

    const msg: InboxMessage = {
      id: 'msg-1',
      createdAt: 1_700_000_000_000,
      armored,
      source: 'relay',
      label: 'From Alex',
    };

    const sealed = await sealJson(vaultKey, msg);
    const cipherTextStr = new TextDecoder().decode(sealed.ciphertext);
    expect(cipherTextStr).not.toContain('From Alex');
    expect(cipherTextStr).not.toContain('Meet at 7pm');
    expect(cipherTextStr).not.toContain('VEX2:');

    const unwrapped = await openJson<InboxMessage>(vaultKey, sealed.iv, sealed.ciphertext);
    expect(unwrapped.label).toBe('From Alex');
    expect(unwrapped.armored.startsWith('VEX2:')).toBe(true);

    // Inner message still requires the original sender passcode
    await expect(decryptText(unwrapped.armored, 'wrong-pass')).rejects.toThrow();
    expect(await decryptText(unwrapped.armored, 'sender-secret')).toBe('Meet at 7pm 🔐');
  });
});
