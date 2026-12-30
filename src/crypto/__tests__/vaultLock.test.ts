import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  changeAppPasscode,
  clearAppPasscode,
  getActiveVaultKey,
  lockVaultSession,
  setAppPasscode,
  verifyAppPasscode,
} from '../appLock';
import { openJson, sealJson } from '../inbox';

const FAST_ITERATIONS = 10_000;

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  };
}

describe('App lock vault key', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
    });
  });

  afterEach(() => {
    clearAppPasscode();
  });

  it('sets a passcode, unlocks the vault key, and clears it on lock', async () => {
    await setAppPasscode('1234', FAST_ITERATIONS);
    expect(getActiveVaultKey()).not.toBeNull();

    lockVaultSession();
    expect(getActiveVaultKey()).toBeNull();

    expect(await verifyAppPasscode('9999')).toBe(false);
    expect(getActiveVaultKey()).toBeNull();

    expect(await verifyAppPasscode('1234')).toBe(true);
    expect(getActiveVaultKey()).not.toBeNull();
  });

  it('re-wraps the same vault key when changing app passcode', async () => {
    await setAppPasscode('old-pass', FAST_ITERATIONS);
    const keyBefore = getActiveVaultKey();
    expect(keyBefore).not.toBeNull();

    const sealed = await sealJson(keyBefore!, { secret: 'hello world' });

    await changeAppPasscode('old-pass', 'new-pass', FAST_ITERATIONS);
    lockVaultSession();

    expect(await verifyAppPasscode('old-pass')).toBe(false);
    expect(await verifyAppPasscode('new-pass')).toBe(true);

    const keyAfter = getActiveVaultKey();
    const opened = await openJson<{ secret: string }>(keyAfter!, sealed.iv, sealed.ciphertext);
    expect(opened.secret).toBe('hello world');
  });
});
