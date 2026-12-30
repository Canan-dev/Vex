const DB_NAME = 'vex-inbox-v1';
const DB_VERSION = 1;
const MESSAGES_STORE = 'messages';
const IDENTITY_STORE = 'identity';
const IDENTITY_KEY = 'primary';

export type InboxSource = 'relay' | 'link' | 'saved';

export interface InboxMessage {
  id: string;
  createdAt: number;
  armored: string; // Original VEX2:... payload (sender passcode layer preserved)
  source: InboxSource;
  label?: string; // Optional sender/note label, encrypted under vaultKey at rest
  seen?: boolean; // Unread badge tracking (undefined/false = unread)
}

export interface SealedRecord {
  id: string;
  createdAt: number;
  iv: Uint8Array;
  ciphertext: Uint8Array;
}

export interface RelayIdentity {
  inboxId: string;
  inboxToken: string;
  relayUrl: string;
  pushSubscribed: boolean;
}

function toBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export async function sealJson<T>(vaultKey: CryptoKey, value: T): Promise<{
  iv: Uint8Array;
  ciphertext: Uint8Array;
}> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(value));
  const buf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toBuffer(iv) },
    vaultKey,
    toBuffer(encoded)
  );
  return { iv, ciphertext: new Uint8Array(buf) };
}

export async function openJson<T>(
  vaultKey: CryptoKey,
  iv: Uint8Array,
  ciphertext: Uint8Array
): Promise<T> {
  const buf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toBuffer(iv) },
    vaultKey,
    toBuffer(ciphertext)
  );
  return JSON.parse(new TextDecoder().decode(new Uint8Array(buf))) as T;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(MESSAGES_STORE)) {
        db.createObjectStore(MESSAGES_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(IDENTITY_STORE)) {
        db.createObjectStore(IDENTITY_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Could not open local inbox storage.'));
  });
}

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Local storage operation failed.'));
  });
}

export function createMessageId(): string {
  if (typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function saveInboxMessage(
  vaultKey: CryptoKey,
  input: Omit<InboxMessage, 'id' | 'createdAt'> & { id?: string; createdAt?: number }
): Promise<InboxMessage> {
  const msg: InboxMessage = {
    id: input.id ?? createMessageId(),
    createdAt: input.createdAt ?? Date.now(),
    armored: input.armored.trim(),
    source: input.source,
    label: input.label?.trim() || undefined,
    seen: input.seen ?? false,
  };

  const sealed = await sealJson(vaultKey, msg);
  const record: SealedRecord = {
    id: msg.id,
    createdAt: msg.createdAt,
    iv: sealed.iv,
    ciphertext: sealed.ciphertext,
  };

  const db = await openDatabase();
  try {
    const tx = db.transaction(MESSAGES_STORE, 'readwrite');
    await idbRequest(tx.objectStore(MESSAGES_STORE).put(record));
  } finally {
    db.close();
  }
  return msg;
}

export async function listInboxMessages(vaultKey: CryptoKey): Promise<InboxMessage[]> {
  const db = await openDatabase();
  let records: SealedRecord[];
  try {
    const tx = db.transaction(MESSAGES_STORE, 'readonly');
    records = await idbRequest(tx.objectStore(MESSAGES_STORE).getAll());
  } finally {
    db.close();
  }

  const messages: InboxMessage[] = [];
  for (const record of records) {
    try {
      const msg = await openJson<InboxMessage>(vaultKey, record.iv, record.ciphertext);
      messages.push(msg);
    } catch {
      // Skip unreadable/corrupted entries rather than breaking the entire inbox view
    }
  }

  return messages.sort((a, b) => b.createdAt - a.createdAt);
}

export async function markInboxMessageSeen(
  vaultKey: CryptoKey,
  id: string
): Promise<void> {
  const db = await openDatabase();
  let record: SealedRecord | undefined;
  try {
    const tx = db.transaction(MESSAGES_STORE, 'readonly');
    record = await idbRequest(tx.objectStore(MESSAGES_STORE).get(id));
  } finally {
    db.close();
  }
  if (!record) return;

  try {
    const msg = await openJson<InboxMessage>(vaultKey, record.iv, record.ciphertext);
    if (msg.seen) return;
    const updated: InboxMessage = { ...msg, seen: true };
    const sealed = await sealJson(vaultKey, updated);
    const nextRecord: SealedRecord = {
      id: updated.id,
      createdAt: updated.createdAt,
      iv: sealed.iv,
      ciphertext: sealed.ciphertext,
    };
    const dbWrite = await openDatabase();
    try {
      const tx = dbWrite.transaction(MESSAGES_STORE, 'readwrite');
      await idbRequest(tx.objectStore(MESSAGES_STORE).put(nextRecord));
    } finally {
      dbWrite.close();
    }
  } catch {
    // Ignore corrupted records
  }
}

export async function deleteInboxMessage(id: string): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(MESSAGES_STORE, 'readwrite');
    await idbRequest(tx.objectStore(MESSAGES_STORE).delete(id));
  } finally {
    db.close();
  }
}

export async function clearInbox(): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(MESSAGES_STORE, 'readwrite');
    await idbRequest(tx.objectStore(MESSAGES_STORE).clear());
  } finally {
    db.close();
  }
}

export async function saveRelayIdentity(
  vaultKey: CryptoKey,
  identity: RelayIdentity
): Promise<void> {
  const sealed = await sealJson(vaultKey, identity);
  const record: SealedRecord = {
    id: IDENTITY_KEY,
    createdAt: Date.now(),
    iv: sealed.iv,
    ciphertext: sealed.ciphertext,
  };

  const db = await openDatabase();
  try {
    const tx = db.transaction(IDENTITY_STORE, 'readwrite');
    await idbRequest(tx.objectStore(IDENTITY_STORE).put(record));
  } finally {
    db.close();
  }
}

export async function loadRelayIdentity(vaultKey: CryptoKey): Promise<RelayIdentity | null> {
  const db = await openDatabase();
  let record: SealedRecord | undefined;
  try {
    const tx = db.transaction(IDENTITY_STORE, 'readonly');
    record = await idbRequest(tx.objectStore(IDENTITY_STORE).get(IDENTITY_KEY));
  } finally {
    db.close();
  }

  if (!record) return null;
  try {
    return await openJson<RelayIdentity>(vaultKey, record.iv, record.ciphertext);
  } catch {
    return null;
  }
}

export async function clearRelayIdentity(): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(IDENTITY_STORE, 'readwrite');
    await idbRequest(tx.objectStore(IDENTITY_STORE).delete(IDENTITY_KEY));
  } finally {
    db.close();
  }
}
