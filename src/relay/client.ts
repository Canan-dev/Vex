import { isArmoredText, isValidInboxId } from '../crypto/format';
import {
  saveInboxMessage,
  type InboxMessage,
  type RelayIdentity,
} from '../crypto/inbox';

export const DEFAULT_RELAY_URL = normalizeRelayUrl(
  typeof import.meta !== 'undefined' && import.meta.env?.VITE_RELAY_URL
    ? String(import.meta.env.VITE_RELAY_URL)
    : ''
);

const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

export interface RelayHealth {
  ok: boolean;
  vapidPublicKey?: string;
}

export interface PendingRelayEnvelope {
  id: string;
  armored: string;
  createdAt: number;
}

export function normalizeRelayUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (!/^https?:\/\//i.test(trimmed)) return '';
  return trimmed;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToUint8Array(base64Url: string): Uint8Array {
  const padded = base64Url.replace(/-/g, '+').replace(/_/g, '/');
  const full = padded.padEnd(padded.length + ((4 - (padded.length % 4)) % 4), '=');
  const binary = atob(full);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function randomChars(len: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  let out = '';
  for (let i = 0; i < len; i++) {
    out += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return out;
}

export function generateInboxId(): string {
  return `vex-${randomChars(4)}-${randomChars(4)}`;
}

export async function hashInboxToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    toArrayBuffer(new TextEncoder().encode(token))
  );
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as { error?: string };
    if (data?.error) return data.error;
  } catch {
    // Ignore JSON parse errors
  }
  return fallback;
}

export async function fetchRelayHealth(relayUrl: string): Promise<RelayHealth> {
  const base = normalizeRelayUrl(relayUrl);
  if (!base) {
    throw new Error('Relay server URL is not configured.');
  }
  const res = await fetch(`${base}/v1/health`, { method: 'GET' });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, 'Relay server is unreachable.'));
  }
  return (await res.json()) as RelayHealth;
}

export async function createRelayInbox(relayUrl: string): Promise<RelayIdentity> {
  const base = normalizeRelayUrl(relayUrl);
  if (!base) {
    throw new Error('Enter a valid relay server URL (https://...).');
  }

  const inboxId = generateInboxId();
  const inboxToken = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const tokenHash = await hashInboxToken(inboxToken);

  const res = await fetch(`${base}/v1/inboxes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ inboxId, tokenHash }),
  });

  if (!res.ok) {
    throw new Error(await readErrorMessage(res, 'Could not register your Vex Inbox.'));
  }

  return {
    inboxId,
    inboxToken,
    relayUrl: base,
    pushSubscribed: false,
  };
}

export async function sendToInbox(
  relayUrl: string,
  inboxId: string,
  armored: string
): Promise<{ id: string; createdAt: number }> {
  const base = normalizeRelayUrl(relayUrl);
  if (!base) {
    throw new Error('Relay server URL is not configured.');
  }
  const normalizedId = inboxId.trim().toLowerCase();
  if (!isValidInboxId(normalizedId)) {
    throw new Error('Enter a valid Vex address like vex-9k2m-4x7p.');
  }
  if (!isArmoredText(armored)) {
    throw new Error('Only VEX2 sealed messages can be sent to an Inbox.');
  }

  const res = await fetch(`${base}/v1/inbox/${encodeURIComponent(normalizedId)}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ armored: armored.trim() }),
  });

  if (!res.ok) {
    throw new Error(await readErrorMessage(res, 'Could not deliver sealed message.'));
  }

  return (await res.json()) as { id: string; createdAt: number };
}

export async function syncInboxMessages(
  identity: RelayIdentity,
  vaultKey: CryptoKey
): Promise<InboxMessage[]> {
  const base = normalizeRelayUrl(identity.relayUrl);
  if (!base) return [];

  const res = await fetch(`${base}/v1/inbox/${encodeURIComponent(identity.inboxId)}/messages`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${identity.inboxToken}` },
  });

  if (!res.ok) {
    throw new Error(await readErrorMessage(res, 'Could not sync inbox messages.'));
  }

  const payload = (await res.json()) as { messages?: PendingRelayEnvelope[] };
  const pending = payload.messages ?? [];
  const saved: InboxMessage[] = [];

  for (const item of pending) {
    if (!item?.id || !isArmoredText(item.armored)) continue;
    const msg = await saveInboxMessage(vaultKey, {
      id: item.id,
      createdAt: item.createdAt || Date.now(),
      armored: item.armored,
      source: 'relay',
    });
    saved.push(msg);

    // Only delete from relay AFTER saving encrypted copy locally
    try {
      await fetch(
        `${base}/v1/inbox/${encodeURIComponent(identity.inboxId)}/messages/${encodeURIComponent(
          item.id
        )}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${identity.inboxToken}` },
        }
      );
    } catch {
      // Safe to retry next sync; IndexedDB put() is idempotent by id
    }
  }

  return saved;
}

export function isPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function isIosSafari(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

export async function subscribeToPush(
  identity: RelayIdentity,
  vapidPublicKey?: string
): Promise<boolean> {
  if (!isPushSupported()) {
    throw new Error('Push notifications are not supported in this browser.');
  }

  const base = normalizeRelayUrl(identity.relayUrl);
  const publicKey = vapidPublicKey ?? (await fetchRelayHealth(base)).vapidPublicKey;
  if (!publicKey) {
    throw new Error('This relay server does not have push notifications configured.');
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Notifications permission was declined.');
  }

  const registration = await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: toArrayBuffer(base64UrlToUint8Array(publicKey)),
    });
  }

  const json = subscription.toJSON();
  const res = await fetch(`${base}/v1/inbox/${encodeURIComponent(identity.inboxId)}/push`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${identity.inboxToken}`,
    },
    body: JSON.stringify({
      endpoint: json.endpoint,
      keys: json.keys,
    }),
  });

  if (!res.ok) {
    throw new Error(await readErrorMessage(res, 'Could not register push notifications.'));
  }

  return true;
}

export async function unsubscribeFromPush(identity: RelayIdentity): Promise<void> {
  if (!isPushSupported()) return;
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return;

  const endpoint = subscription.endpoint;
  await subscription.unsubscribe();

  const base = normalizeRelayUrl(identity.relayUrl);
  if (!base) return;
  try {
    await fetch(`${base}/v1/inbox/${encodeURIComponent(identity.inboxId)}/push`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${identity.inboxToken}`,
      },
      body: JSON.stringify({ endpoint }),
    });
  } catch {
    // Ignore cleanup errors when offline
  }
}
