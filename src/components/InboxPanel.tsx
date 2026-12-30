import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  Check,
  Copy,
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
import { decryptText } from '../crypto/cipher';
import { buildInboxAddressLink, isArmoredText, parseShareHash } from '../crypto/format';
import {
  clearInbox,
  deleteInboxMessage,
  listInboxMessages,
  loadRelayIdentity,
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

interface InboxPanelProps {
  onNotify: (msg: string) => void;
  onCountChange?: (count: number) => void;
  syncSignal?: number;
}

function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function InboxPanel({ onNotify, onCountChange, syncSignal = 0 }: InboxPanelProps) {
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

  // Manual "Save sealed message" composer
  const [showAdd, setShowAdd] = useState(false);
  const [addInput, setAddInput] = useState('');
  const [addLabel, setAddLabel] = useState('');
  const [addBusy, setAddBusy] = useState(false);

  // Active message open for Layer-2 (sender passcode) unlock — plaintext stays memory-only
  const [selectedMsg, setSelectedMsg] = useState<InboxMessage | null>(null);
  const [senderPasscode, setSenderPasscode] = useState('');
  const [showSenderPass, setShowSenderPass] = useState(false);
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [revealedText, setRevealedText] = useState<string | null>(null);

  const loadLocal = useCallback(async () => {
    const vaultKey = getActiveVaultKey();
    if (!vaultKey) return;
    const [id, list] = await Promise.all([
      loadRelayIdentity(vaultKey),
      listInboxMessages(vaultKey),
    ]);
    setIdentity(id);
    setMessages(list);
    onCountChange?.(list.length);
  }, [onCountChange]);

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
        onCountChange?.(list.length);
        if (added.length > 0) {
          onNotify(`${added.length} new sealed ${added.length === 1 ? 'message' : 'messages'}`);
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
    [onCountChange, onNotify]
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

  const handleCopyAddress = async () => {
    if (!identity) return;
    const link = buildInboxAddressLink(identity.inboxId);
    try {
      await navigator.clipboard.writeText(link);
      setCopiedAddr(true);
      onNotify('Inbox link copied');
      window.setTimeout(() => setCopiedAddr(false), 1800);
    } catch {
      onNotify('Copy manually');
    }
  };

  const handleShareAddress = async () => {
    if (!identity) return;
    const link = buildInboxAddressLink(identity.inboxId);
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'My Vex Inbox',
          text: `Send me a sealed message on Vex (${identity.inboxId}).`,
          url: link,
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
        onNotify('Discreet notifications on');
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
      const plain = await decryptText(selectedMsg.armored, senderPasscode);
      setRevealedText(plain);
      setSenderPasscode('');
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
    setRevealedText(null);
  };

  const handleDeleteMessage = async (id: string) => {
    await deleteInboxMessage(id);
    if (selectedMsg?.id === id) closeMessageModal();
    await loadLocal();
    onNotify('Message deleted');
  };

  const handleClearAll = async () => {
    await clearInbox();
    closeMessageModal();
    setConfirmClear(false);
    await loadLocal();
    onNotify('Inbox cleared');
  };

  const handleCopyRevealed = async () => {
    if (!revealedText) return;
    try {
      await navigator.clipboard.writeText(revealedText);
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
                Get a private Vex address so friends can send you sealed messages with discreet
                notifications.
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
              On iPhone, add Vex to your Home Screen first so discreet notifications can arrive.
            </p>
          )}
        </form>
      ) : (
        <div className="inbox-address-card">
          <div className="inbox-address-top">
            <div style={{ minWidth: 0 }}>
              <span className="field-hint">My Vex Address</span>
              <div className="inbox-address-code">{identity.inboxId}</div>
            </div>
            <div className="toolbar-inline">
              <button
                type="button"
                className="btn btn-sm"
                onClick={handleCopyAddress}
                aria-label="Copy inbox link"
              >
                {copiedAddr ? <Check size={14} /> : <Copy size={14} />}
                <span>{copiedAddr ? 'Copied' : 'Copy'}</span>
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={handleShareAddress}
                aria-label="Share inbox link"
              >
                <Share2 size={14} />
              </button>
            </div>
          </div>

          <div className="inbox-controls">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void handleSync(false)}
              disabled={syncing}
            >
              <RefreshCw size={14} className={syncing ? 'spin-icon' : ''} />
              {syncing ? 'Syncing...' : 'Sync'}
            </button>

            {isPushSupported() && (
              <button
                type="button"
                className={`btn btn-sm ${identity.pushSubscribed ? 'btn-active-pill' : ''}`}
                onClick={handleTogglePush}
                disabled={pushBusy}
              >
                {identity.pushSubscribed ? <Bell size={14} /> : <BellOff size={14} />}
                {identity.pushSubscribed ? 'Alerts On' : 'Enable Alerts'}
              </button>
            )}

            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => setShowAdd((p) => !p)}
            >
              <Plus size={14} />
              Save VEX2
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

      {/* Optional manual save form (works even without a relay configured) */}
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
              Sealed Message
            </label>
            <textarea
              id="add-armored"
              className="vault-textarea mono"
              style={{ minHeight: 92 }}
              value={addInput}
              onChange={(e) => setAddInput(e.target.value)}
              placeholder="Paste VEX2:... message or Vex link"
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
          Sealed Messages {messages.length > 0 ? `(${messages.length})` : ''}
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
          <Lock size={22} style={{ opacity: 0.5, marginBottom: 6 }} />
          <p className="field-hint" style={{ margin: 0 }}>
            No sealed messages yet. Share your Vex address or save a VEX2 link here.
          </p>
        </div>
      ) : (
        <div className="inbox-list">
          {messages.map((msg) => (
            <div key={msg.id} className="inbox-row">
              <button
                type="button"
                className="inbox-row-main"
                onClick={() => {
                  setSelectedMsg(msg);
                  setRevealedText(null);
                  setUnlockError(null);
                  setSenderPasscode('');
                }}
              >
                <span className="inbox-row-icon">
                  <Lock size={16} />
                </span>
                <span className="inbox-row-text">
                  <span className="inbox-row-title">
                    {msg.label || 'Sealed message'}
                  </span>
                  <span className="inbox-row-meta">
                    <span className="source-badge">{msg.source}</span>
                    <span>{formatRelativeTime(msg.createdAt)}</span>
                    <span>Sender passcode required</span>
                  </span>
                </span>
              </button>
              <button
                type="button"
                className="file-remove"
                onClick={() => handleDeleteMessage(msg.id)}
                aria-label="Delete sealed message"
                title="Delete"
              >
                <Trash2 size={16} />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Layer-2 Sender Passcode Unlock Modal */}
      {selectedMsg && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Unlock sealed message"
          onClick={closeMessageModal}
        >
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>{revealedText !== null ? 'Message revealed' : selectedMsg.label || 'Sealed message'}</h3>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={closeMessageModal}
              >
                Close
              </button>
            </div>

            {revealedText === null ? (
              <form onSubmit={handleUnlockMessage}>
                <p
                  style={{
                    margin: '0 0 14px',
                    fontSize: '0.88rem',
                    color: 'var(--text-secondary)',
                    lineHeight: 1.5,
                  }}
                >
                  Enter the <strong>sender&apos;s passcode</strong> to reveal this message. It stays
                  sealed in your Inbox and clears when you leave Vex.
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
                      Reveal Message
                    </>
                  )}
                </button>
              </form>
            ) : (
              <>
                <div className="unlocked-message">{revealedText}</div>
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
            )}
          </div>
        </div>
      )}
    </div>
  );
}
