import { useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Copy,
  Download,
  Eye,
  EyeOff,
  Inbox,
  Lock,
  Unlock,
} from 'lucide-react';
import { getActiveVaultKey } from '../crypto/appLock';
import { unpackZip, type ArchiveEntry } from '../crypto/archive';
import { decryptBytes, decryptText } from '../crypto/cipher';
import { saveInboxMessage } from '../crypto/inbox';
import { downloadBytes, formatBytes } from '../utils/files';
import { MediaPreview } from './MediaPreview';

export type IncomingItem =
  | { kind: 'text'; armored: string }
  | { kind: 'file'; file: File };

interface UnlockScreenProps {
  item: IncomingItem;
  onDismiss: () => void;
  onNotify: (msg: string) => void;
  onSavedToInbox?: () => void;
}

export function UnlockScreen({ item, onDismiss, onNotify, onSavedToInbox }: UnlockScreenProps) {
  const [passcode, setPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [savingInbox, setSavingInbox] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [unlockedText, setUnlockedText] = useState<string | null>(null);
  const [unlockedFile, setUnlockedFile] = useState<{
    name: string;
    mimeType: string;
    bytes: Uint8Array;
    isFolder: boolean;
    entries?: ArchiveEntry[];
  } | null>(null);

  const handleUnlock = async (e: FormEvent) => {
    e.preventDefault();
    if (!passcode || busy) return;
    setBusy(true);
    setError(null);

    try {
      if (item.kind === 'text') {
        const plain = await decryptText(item.armored, passcode);
        setUnlockedText(plain);
      } else {
        const envelope = new Uint8Array(await item.file.arrayBuffer());
        const { data, meta } = await decryptBytes(envelope, passcode);
        let entries: ArchiveEntry[] | undefined;
        if (meta.kind === 'folder') {
          try {
            entries = await unpackZip(data);
          } catch {
            // Keep zip downloadable
          }
        }
        setUnlockedFile({
          name: meta.name || item.file.name.replace(/\.vex$/i, '') || 'file',
          mimeType: meta.mimeType || 'application/octet-stream',
          bytes: data,
          isFolder: meta.kind === 'folder',
          entries,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to unlock this item.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopyText = async () => {
    if (!unlockedText) return;
    try {
      await navigator.clipboard.writeText(unlockedText);
      onNotify('Copied message');
    } catch {
      onNotify('Select text and copy manually');
    }
  };

  const handleSaveSealedToInbox = async () => {
    if (item.kind !== 'text' || savingInbox) return;
    const vaultKey = getActiveVaultKey();
    if (!vaultKey) {
      setError('Unlock Vex first to save messages to your Inbox.');
      return;
    }
    setSavingInbox(true);
    setError(null);
    try {
      await saveInboxMessage(vaultKey, {
        armored: item.armored,
        source: 'link',
      });
      onNotify('Saved sealed to Inbox');
      onSavedToInbox?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save to Inbox.');
    } finally {
      setSavingInbox(false);
    }
  };

  const isUnlocked = unlockedText !== null || unlockedFile !== null;

  return (
    <section className="vault-surface unlock-shell">
      <div className="unlock-logo">
        <img src="/icons/logo.png" alt="Vex" className="brand-logo" />
      </div>

      {!isUnlocked ? (
        <>
          <h2 className="unlock-title">
            {item.kind === 'text' ? 'Sealed message' : item.file.name}
          </h2>
          <p className="unlock-sub">
            {item.kind === 'text'
              ? 'Enter the passcode to reveal this message.'
              : `Enter the passcode to reveal this document (${formatBytes(item.file.size)}).`}
          </p>

          <form className="unlock-form" onSubmit={handleUnlock}>
            <div className="field-group">
              <div className="input-wrap">
                <input
                  type={showPasscode ? 'text' : 'password'}
                  className="text-input"
                  value={passcode}
                  onChange={(e) => {
                    setPasscode(e.target.value);
                    setError(null);
                  }}
                  placeholder="Passcode"
                  autoComplete="current-password"
                  autoFocus
                  spellCheck={false}
                  aria-label="Passcode"
                />
                <button
                  type="button"
                  className="input-eye"
                  onClick={() => setShowPasscode((prev) => !prev)}
                  aria-label={showPasscode ? 'Hide passcode' : 'Show passcode'}
                >
                  {showPasscode ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>

            {error && (
              <div className="callout error" role="alert">
                <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              className="btn btn-primary"
              disabled={!passcode || busy}
            >
              {busy ? (
                <>
                  <span className="spinner" aria-hidden="true" />
                  Revealing...
                </>
              ) : (
                <>
                  <Unlock size={17} />
                  Reveal
                </>
              )}
            </button>

            {item.kind === 'text' && (
              <button
                type="button"
                className="btn"
                onClick={handleSaveSealedToInbox}
                disabled={savingInbox}
                style={{ width: '100%', marginTop: 10 }}
              >
                <Inbox size={16} />
                {savingInbox ? 'Saving...' : 'Save Sealed to Inbox'}
              </button>
            )}

            <button
              type="button"
              className="btn btn-ghost"
              onClick={onDismiss}
              style={{ width: '100%', marginTop: 8 }}
            >
              <ArrowLeft size={15} />
              Back to Vex
            </button>
          </form>
        </>
      ) : unlockedText !== null ? (
        <>
          <h2 className="unlock-title">Message revealed</h2>
          <p className="unlock-sub">Opened privately on your device.</p>

          <div className="unlocked-message">{unlockedText}</div>

          <div className="toolbar-inline" style={{ justifyContent: 'center', width: '100%' }}>
            <button type="button" className="btn btn-primary" onClick={handleCopyText}>
              <Copy size={16} />
              Copy Message
            </button>
          </div>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={onDismiss}
            style={{ width: '100%', marginTop: 10 }}
          >
            <Lock size={15} />
            Close &amp; Seal
          </button>
        </>
      ) : (
        unlockedFile && (
          <>
            <h2 className="unlock-title">{unlockedFile.name}</h2>
            <p className="unlock-sub">{formatBytes(unlockedFile.bytes.length)} ready to save.</p>

            <div className="unlock-form">
              {!unlockedFile.isFolder && (
                <div style={{ marginBottom: 14 }}>
                  <MediaPreview
                    bytes={unlockedFile.bytes}
                    name={unlockedFile.name}
                    mimeType={unlockedFile.mimeType}
                  />
                </div>
              )}

              <button
                type="button"
                className="btn btn-primary"
                onClick={() =>
                  downloadBytes(unlockedFile.bytes, unlockedFile.name, unlockedFile.mimeType)
                }
              >
                <Download size={17} />
                {unlockedFile.isFolder ? 'Download Folder ZIP' : 'Save Document'}
              </button>

              {unlockedFile.entries && unlockedFile.entries.length > 0 && (
                <div className="extracted-list" style={{ marginTop: 14 }}>
                  {unlockedFile.entries.map((entry) => (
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

              <button
                type="button"
                className="btn btn-ghost"
                onClick={onDismiss}
                style={{ width: '100%', marginTop: 12 }}
              >
                <Lock size={15} />
                Close &amp; Lock
              </button>
            </div>
          </>
        )
      )}
    </section>
  );
}
