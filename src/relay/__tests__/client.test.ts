import { afterEach, describe, expect, it, vi } from 'vitest';
import { isValidInboxId } from '../../crypto/format';
import { createRelayInbox, generateInboxId, hashInboxToken, sendToInbox } from '../client';

describe('Relay client', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('generates valid inbox IDs and deterministic SHA-256 token hashes', async () => {
    const id = generateInboxId();
    expect(isValidInboxId(id)).toBe(true);

    const h1 = await hashInboxToken('secret-token');
    const h2 = await hashInboxToken('secret-token');
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[a-f0-9]{64}$/);
  });

  it('registers an inbox sending only tokenHash (never the raw secret token)', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), { status: 201 })
    );

    const identity = await createRelayInbox('https://relay.example.com/');
    expect(identity.relayUrl).toBe('https://relay.example.com');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [, init] = fetchMock.mock.calls[0];
    const body = JSON.parse(String(init?.body)) as { inboxId: string; tokenHash: string };
    expect(body.inboxId).toBe(identity.inboxId);
    expect(body.tokenHash).not.toBe(identity.inboxToken);
    expect(body.tokenHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('rejects non-VEX2 plaintext before touching the network', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    await expect(
      sendToInbox('https://relay.example.com', 'vex-9k2m-4x7p', 'plain unencrypted message')
    ).rejects.toThrow(/VEX2/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
