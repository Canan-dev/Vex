import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  Inbox,
  Lock,
  Plus,
  RefreshCw,
  Send,
  Share2,
  Trash2,
  Unlock,
} from 'lucide-react';
import { getActiveVaultKey } from '../crypto/appLock';
import { unpackZip, type ArchiveEntry } from '../crypto/archive';
import { decryptBytes } from '../crypto/cipher';
import { decodeArmor, isArmoredText, parseShareHash } from '../crypto/format';
import {
  clearInbox,
  deleteInboxMessage,
  listInboxMessages,
  loadRelayIdentity,
  markInboxMessageSeen,
  saveInboxMessage,
  saveRelayIdentity,
  type InboxMessage,
  type RelayIdentity,
} from '../crypto/inbox';
import {
  DEFAULT_RELAY_URL,
  createRelayInbox,
  isIosSafari,
  isPushSupported,
  normalizeRelayUrl,
  subscribeToPush,
  syncInboxMessages,
  unsubscribeFromPush,
} from '../relay/client';
import { downloadBytes, formatBytes } from '../utils/files';
import { MediaPreview } from './MediaPreview';

interface InboxPanelProps {
  onNotify: (msg: string) => void;
  onUnreadCountChange?: (count: number) => void;
  syncSignal?: number;
}

type RevealedPayload =
  | { kind: 'text'; text: string }
  | {
      kind: 'file';
      name: string;
      mimeType: string;
      bytes: Uint8Array;
      isFolder: boolean;
      entries?: ArchiveEntry[];
    };

function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function countUnread(list: InboxMessage[]): number {
  return list.filter((m) => !m.seen).length;
}

export function InboxPanel({ onNotify, onUnreadCountChange, syncSignal = 0 }: InboxPanelProps) {
  const [identity, setIdentity] = useState<RelayIdentity | null>(null);
  const [messages, setMessages] = useState<InboxMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [setupBusy, setSetupBusy] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [relayInput, setRelayInput] = useState(DEFAULT_RELAY_URL);
  const [error, setError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [copiedAddr, setCopiedAddr] = useState(false);

  // Manual "Save sealed item" composer
  const [showAdd, setShowAdd] = useState(false);
  const [addInput, setAddInput] = useState('');
  const [addLabel, setAddLabel] = useState('');
  const [addBusy, setAddBusy] = useState(false);

  // Active item open for Layer-2 (sender passcode) unlock — plaintext/bytes stay memory-only
  const [selectedMsg, setSelectedMsg] = useState<InboxMessage | null>(null);
  const [senderPasscode, setSenderPasscode] = useState('');
  const [showSenderPass, setShowSenderPass] = useState(false);
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<RevealedPayload | null>(null);

  const loadLocal = useCallback(async () => {
    const vaultKey = getActiveVaultKey();
    if (!vaultKey) return;
    const [id, list] = await Promise.all([
      loadRelayIdentity(vaultKey),
      listInboxMessages(vaultKey),
    ]);
    setIdentity(id);
    setMessages(list);
    onUnreadCountChange?.(countUnread(list));
  }, [onUnreadCountChange]);

  const handleSync = useCallback(
    async (silent = false) => {
      const vaultKey = getActiveVaultKey();
      if (!vaultKey) return;
      const currentId = await loadRelayIdentity(vaultKey);
      if (!currentId) return;

      setSyncing(true);
      setError(null);
      try {
        const added = await syncInboxMessages(currentId, vaultKey);
        const list = await listInboxMessages(vaultKey);
        setMessages(list);
        onUnreadCountChange?.(countUnread(list));
        if (added.length > 0) {
          onNotify(`${added.length} new sealed ${added.length === 1 ? 'item' : 'items'}`);
        } else if (!silent) {
          onNotify('Inbox is up to date');
        }
      } catch (err) {
        if (!silent) {
          setError(err instanceof Error ? err.message : 'Could not sync inbox.');
        }
      } finally {
        setSyncing(false);
      }
    },
    [onUnreadCountChange, onNotify]
  );

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      try {
        await loadLocal();
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [loadLocal]);

  useEffect(() => {
    if (syncSignal > 0) {
      void handleSync(true);
    }
  }, [syncSignal, handleSync]);

  const handleCreateInbox = async (e: FormEvent) => {
    e.preventDefault();
    const vaultKey = getActiveVaultKey();
    if (!vaultKey || setupBusy) return;

    const url = normalizeRelayUrl(relayInput);
    if (!url) {
      setError('Enter your relay server URL (for example https://vex-relay.workers.dev).');
      return;
    }

    setSetupBusy(true);
    setError(null);
    try {
      const nextIdentity = await createRelayInbox(url);
      await saveRelayIdentity(vaultKey, nextIdentity);
      setIdentity(nextIdentity);
      onNotify('Vex Inbox ready');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create inbox.');
    } finally {
      setSetupBusy(false);
    }
  };

  // Copy just the clean address code so friends paste it directly into the installed Vex app
  const handleCopyAddress = async () => {
    if (!identity) return;
    try {
      await navigator.clipboard.writeText(identity.inboxId);
      setCopiedAddr(true);
      onNotify('Address copied (paste in Vex)');
      window.setTimeout(() => setCopiedAddr(false), 1800);
    } catch {
      onNotify('Copy manually');
    }
  };

  const handleShareAddress = async () => {
    if (!identity) return;
    const shareText = `Send me sealed messages or photos inside your Vex app.\nMy Vex address: ${identity.inboxId}`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'My Vex Address',
          text: shareText,
        });
        return;
      } catch {
        return;
      }
    }
    await handleCopyAddress();
  };

  const handleTogglePush = async () => {
    const vaultKey = getActiveVaultKey();
    if (!identity || !vaultKey || pushBusy) return;
    setPushBusy(true);
    setError(null);
    try {
      if (identity.pushSubscribed) {
        await unsubscribeFromPush(identity);
        const updated = { ...identity, pushSubscribed: false };
        await saveRelayIdentity(vaultKey, updated);
        setIdentity(updated);
        onNotify('Notifications turned off');
      } else {
        await subscribeToPush(identity);
        const updated = { ...identity, pushSubscribed: true };
        await saveRelayIdentity(vaultKey, updated);
        setIdentity(updated);
        onNotify('Alerts enabled');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update notifications.');
    } finally {
      setPushBusy(false);
    }
  };

  const handleSaveManual = async (e: FormEvent) => {
    e.preventDefault();
    const vaultKey = getActiveVaultKey();
    if (!vaultKey || addBusy) return;

    let armored = addInput.trim();
    if (armored.includes('#open=')) {
      const parsed = parseShareHash(armored.slice(armored.indexOf('#open=')));
      if (parsed) armored = parsed;
    }

    if (!isArmoredText(armored)) {
      setError('Paste a valid VEX2:... sealed message or Vex share link.');
      return;
    }

    setAddBusy(true);
    setError(null);
    try {
      await saveInboxMessage(vaultKey, {
        armored,
        source: 'saved',
        label: addLabel || undefined,
        seen: true,
      });
      setAddInput('');
      setAddLabel('');
      setShowAdd(false);
      await loadLocal();
      onNotify('Saved sealed to Inbox');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save message.');
    } finally {
      setAddBusy(false);
    }
  };

  const handleUnlockMessage = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedMsg || !senderPasscode || unlockBusy) return;
    setUnlockBusy(true);
    setUnlockError(null);
    try {
      const envelope = decodeArmor(selectedMsg.armored);
      const { data, meta } = await decryptBytes(envelope, senderPasscode);

      if (meta.kind === 'text') {
        const text = new TextDecoder().decode(data);
        setRevealed({ kind: 'text', text });
      } else {
        let entries: ArchiveEntry[] | undefined;
        if (meta.kind === 'folder') {
          try {
            entries = await unpackZip(data);
          } catch {
            // Keep zip downloadable
          }
        }
        setRevealed({
          kind: 'file',
          name: meta.name || 'file',
          mimeType: meta.mimeType || 'application/octet-stream',
          bytes: data,
          isFolder: meta.kind === 'folder',
          entries,
        });
      }

      setSenderPasscode('');

      // Mark as seen immediately so the red unread badge clears (or decrements)
      if (!selectedMsg.seen) {
        const vaultKey = getActiveVaultKey();
        if (vaultKey) {
          await markInboxMessageSeen(vaultKey, selectedMsg.id);
        }
        setMessages((prev) => {
          const next = prev.map((m) => (m.id === selectedMsg.id ? { ...m, seen: true } : m));
          onUnreadCountChange?.(countUnread(next));
          return next;
        });
      }
    } catch (err) {
      setUnlockError(err instanceof Error ? err.message : 'Wrong sender passcode.');
    } finally {
      setUnlockBusy(false);
    }
  };

  const closeMessageModal = () => {
    setSelectedMsg(null);
    setSenderPasscode('');
    setShowSenderPass(false);
    setUnlockError(null);
    setRevealed(null);
  };

  const handleDeleteMessage = async (id: string) => {
    await deleteInboxMessage(id);
    if (selectedMsg?.id === id) closeMessageModal();
    await loadLocal();
    onNotify('Deleted');
  };

  const handleClearAll = async () => {
    await clearInbox();
    closeMessageModal();
    setConfirmClear(false);
    await loadLocal();
    onNotify('Inbox cleared');
  };

  const handleCopyRevealed = async () => {
    if (!revealed || revealed.kind !== 'text') return;
    try {
      await navigator.clipboard.writeText(revealed.text);
      onNotify('Copied message');
    } catch {
      onNotify('Select text to copy');
    }
  };

  if (loading) {
    return (
      <div className="inbox-empty">
        <span className="spinner" aria-hidden="true" />
      </div>
    );
  }

  const unreadCount = countUnread(messages);

  return (
    <div>
      {/* Relay Address & Controls */}
      {!identity ? (
        <form className="inbox-setup" onSubmit={handleCreateInbox}>
          <div className="inbox-setup-head">
            <div className="inbox-icon-badge">
              <Inbox size={20} />
            </div>
            <div>
              <h2 className="inbox-title">Your Encrypted Inbox</h2>
              <p className="inbox-sub">
                Get a private Vex address so friends can send you sealed messages and photos with
                discreet alerts.
              </p>
            </div>
          </div>

          <div className="field-group" style={{ marginBottom: 12 }}>
            <label htmlFor="relay-url" className="field-label">
              Relay Server URL
            </label>
            <input
              id="relay-url"
              type="url"
              className="text-input text-input-plain"
              value={relayInput}
              onChange={(e) => {
                setRelayInput(e.target.value);
                setError(null);
              }}
              placeholder="https://vex-relay.your-name.workers.dev"
              spellCheck={false}
              autoCapitalize="none"
            />
          </div>

          <button type="submit" className="btn btn-primary" disabled={setupBusy || !relayInput.trim()}>
            {setupBusy ? (
              <>
                <span className="spinner" aria-hidden="true" />
                Creating Inbox...
              </>
            ) : (
              <>
                <Send size={16} />
                Create My Vex Inbox
              </>
            )}
          </button>

          {isIosSafari() && (
            <p className="field-hint" style={{ marginTop: 10, textAlign: 'center' }}>
              On iPhone, add Vex to your Home Screen first so discreet alerts can arrive.
            </p>
          )}
        </form>
      ) : (
        <div className="inbox-address-card">
          <div className="inbox-address-top">
            <div className="inbox-address-info">
              <span className="field-hint">My Vex Address</span>
              <div className="inbox-address-code">{identity.inboxId}</div>
            </div>
            <div className="inbox-address-actions">
              <button
                type="button"
                className="btn btn-sm"
                onClick={handleCopyAddress}
                aria-label="Copy address"
              >
                {copiedAddr ? <Check size={14} /> : <Copy size={14} />}
                <span>{copiedAddr ? 'Copied' : 'Copy'}</span>
              </button>
              <button
                type="button"
                className="btn btn-sm inbox-icon-only"
                onClick={handleShareAddress}
                aria-label="Share address"
                title="Share address"
              >
                <Share2 size={14} />
              </button>
            </div>
          </div>

          <div className="inbox-controls">
            <button
              type="button"
              className="btn btn-sm inbox-control-btn"
              onClick={() => void handleSync(false)}
              disabled={syncing}
            >
              <RefreshCw size={14} className={syncing ? 'spin-icon' : ''} />
              <span>{syncing ? 'Syncing' : 'Sync'}</span>
            </button>

            {isPushSupported() && (
              <button
                type="button"
                className={`btn btn-sm inbox-control-btn ${
                  identity.pushSubscribed ? 'btn-active-pill' : ''
                }`}
                onClick={handleTogglePush}
                disabled={pushBusy}
              >
                {identity.pushSubscribed ? <Bell size={14} /> : <BellOff size={14} />}
                <span>{identity.pushSubscribed ? 'Alerts On' : 'Alerts'}</span>
              </button>
            )}

            <button
              type="button"
              className="btn btn-sm inbox-control-btn"
              onClick={() => setShowAdd((p) => !p)}
            >
              <Plus size={14} />
              <span>Save</span>
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="callout error" role="alert" style={{ marginTop: 12 }}>
          <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>{error}</span>
        </div>
      )}

      {!identity && (
        <div style={{ marginTop: 12, display: 'flex', justifyContent: 'center' }}>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => setShowAdd((p) => !p)}
          >
            <Plus size={14} />
            {showAdd ? 'Hide manual save' : 'Or save a VEX2 message locally'}
          </button>
        </div>
      )}

      {showAdd && (
        <form className="inbox-add-form" onSubmit={handleSaveManual}>
          <div className="field-group">
            <label htmlFor="add-label" className="field-label">
              Label <span className="field-hint">(optional, encrypted locally)</span>
            </label>
            <input
              id="add-label"
              type="text"
              className="text-input text-input-plain"
              value={addLabel}
              onChange={(e) => setAddLabel(e.target.value)}
              placeholder="e.g. From Alex"
            />
          </div>
          <div className="field-group">
            <label htmlFor="add-armored" className="field-label">
              Sealed Item
            </label>
            <textarea
              id="add-armored"
              className="vault-textarea mono"
              style={{ minHeight: 92 }}
              value={addInput}
              onChange={(e) => setAddInput(e.target.value)}
              placeholder="Paste VEX2:... text or Vex link"
            />
          </div>
          <div className="toolbar-inline" style={{ justifyContent: 'flex-end' }}>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => setShowAdd(false)}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-sm btn-primary-inline"
              disabled={addBusy || !addInput.trim()}
            >
              <Lock size={14} />
              Save Sealed
            </button>
          </div>
        </form>
      )}

      {/* Messages List */}
      <div className="hairline-divider" />

      <div className="inbox-list-header">
        <span className="field-label">
          Inbox {unreadCount > 0 ? `(${unreadCount} new)` : messages.length > 0 ? `(${messages.length})` : ''}
        </span>
        {messages.length > 0 && !confirmClear && (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => setConfirmClear(true)}
          >
            <Trash2 size={13} />
            Clear
          </button>
        )}
        {confirmClear && (
          <div className="toolbar-inline">
            <button
              type="button"
              className="btn btn-sm btn-danger"
              onClick={handleClearAll}
            >
              Confirm Clear
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => setConfirmClear(false)}
            >
              Cancel
            </button>
          </div>
        )}
      </div>

      {messages.length === 0 ? (
        <div className="inbox-empty">
          <Lock size={22} style={{ opacity: 0.65, marginBottom: 6 }} />
          <p className="field-hint" style={{ margin: 0 }}>
            No sealed items yet. Share your Vex address so friends can send messages or photos.
          </p>
        </div>
      ) : (
        <div className="inbox-list">
          {messages.map((msg) => {
            const isUnread = !msg.seen;
            return (
              <div key={msg.id} className={`inbox-row ${isUnread ? 'inbox-row-unread' : ''}`}>
                <button
                  type="button"
                  className="inbox-row-main"
                  onClick={() => {
                    setSelectedMsg(msg);
                    setRevealed(null);
                    setUnlockError(null);
                    setSenderPasscode('');
                  }}
                >
                  <span className="inbox-row-icon">
                    <Lock size={16} />
                    {isUnread && <span className="inbox-unread-dot" aria-label="Unread" />}
                  </span>
                  <span className="inbox-row-text">
                    <span className="inbox-row-title">
                      {msg.label || (isUnread ? 'New sealed item' : 'Sealed item')}
                    </span>
                    <span className="inbox-row-meta">
                      <span className="source-badge">{msg.source}</span>
                      <span>{formatRelativeTime(msg.createdAt)}</span>
                      <span>{isUnread ? 'Unread' : 'Opened'}</span>
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  className="file-remove"
                  onClick={() => handleDeleteMessage(msg.id)}
                  aria-label="Delete sealed item"
                  title="Delete"
                >
                  <Trash2 size={16} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Layer-2 Sender Passcode Unlock Modal (supports messages, images & files) */}
      {selectedMsg && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Unlock sealed item"
          onClick={closeMessageModal}
        >
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>
                {revealed
                  ? revealed.kind === 'file'
                    ? revealed.name
                    : 'Message revealed'
                  : selectedMsg.label || 'Sealed item'}
              </h3>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={closeMessageModal}
              >
                Close
              </button>
            </div>

            {!revealed ? (
              <form onSubmit={handleUnlockMessage}>
                <p
                  style={{
                    margin: '0 0 14px',
                    fontSize: '0.9rem',
                    color: 'var(--text-secondary)',
                    lineHeight: 1.5,
                  }}
                >
                  Enter the <strong>sender&apos;s passcode</strong> to reveal this message or file.
                  It clears automatically when you leave Vex.
                </p>

                <div className="field-group">
                  <div className="input-wrap">
                    <input
                      type={showSenderPass ? 'text' : 'password'}
                      className="text-input"
                      value={senderPasscode}
                      onChange={(e) => {
                        setSenderPasscode(e.target.value);
                        setUnlockError(null);
                      }}
                      placeholder="Sender passcode"
                      autoFocus
                      spellCheck={false}
                      aria-label="Sender passcode"
                    />
                    <button
                      type="button"
                      className="input-eye"
                      onClick={() => setShowSenderPass((p) => !p)}
                      aria-label={showSenderPass ? 'Hide passcode' : 'Show passcode'}
                    >
                      {showSenderPass ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                </div>

                {unlockError && (
                  <div className="callout error" role="alert">
                    <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                    <span>{unlockError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={!senderPasscode || unlockBusy}
                >
                  {unlockBusy ? (
                    <>
                      <span className="spinner" aria-hidden="true" />
                      Revealing...
                    </>
                  ) : (
                    <>
                      <Unlock size={16} />
                      Reveal
                    </>
                  )}
                </button>
              </form>
            ) : revealed.kind === 'text' ? (
              <>
                <div className="unlocked-message">{revealed.text}</div>
                <div className="toolbar-inline" style={{ justifyContent: 'space-between' }}>
                  <button type="button" className="btn btn-sm" onClick={handleCopyRevealed}>
                    <Copy size={14} />
                    Copy
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={closeMessageModal}
                  >
                    <Lock size={14} />
                    Close &amp; Seal
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="field-hint" style={{ margin: '0 0 10px' }}>
                  {formatBytes(revealed.bytes.length)}
                </p>

                {!revealed.isFolder && (
                  <MediaPreview
                    bytes={revealed.bytes}
                    name={revealed.name}
                    mimeType={revealed.mimeType}
                  />
                )}

                <div
                  className="toolbar-inline"
                  style={{ justifyContent: 'space-between', marginTop: 12 }}
                >
                  <button
                    type="button"
                    className="btn btn-sm btn-primary-inline"
                    onClick={() => downloadBytes(revealed.bytes, revealed.name, revealed.mimeType)}
                  >
                    <Download size={14} />
                    {revealed.isFolder ? 'Save ZIP' : 'Save File'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={closeMessageModal}
                  >
                    <Lock size={14} />
                    Close &amp; Seal
                  </button>
                </div>

                {revealed.entries && revealed.entries.length > 0 && (
                  <div className="extracted-list" style={{ marginTop: 12 }}>
                    {revealed.entries.map((entry) => (
                      <div className="extracted-item" key={entry.path}>
                        <span className="file-item-name" title={entry.path}>
                          {entry.path}
                        </span>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={() =>
                            downloadBytes(entry.data, entry.path.split('/').pop() || 'file')
                          }
                          aria-label={`Download ${entry.path}`}
                        >
                          <Download size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
