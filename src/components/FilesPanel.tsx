import { useEffect, useRef, useState, type DragEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  File,
  FileKey2,
  FolderOpen,
  Inbox,
  Lock,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import { getActiveVaultKey } from '../crypto/appLock';
import { packFilesToZip, unpackZip, type ArchiveEntry } from '../crypto/archive';
import { decryptBytes, encryptBytes } from '../crypto/cipher';
import { encodeArmor, parseInboxSendHash } from '../crypto/format';
import { loadRelayIdentity } from '../crypto/inbox';
import { DEFAULT_RELAY_URL, sendToInbox } from '../relay/client';
import {
  downloadBytes,
  extractDroppedItems,
  formatBytes,
  type SelectedFileItem,
} from '../utils/files';
import { MediaPreview } from './MediaPreview';
import { PasswordField } from './PasswordField';

const LARGE_PAYLOAD_WARN_BYTES = 200 * 1024 * 1024;
const MAX_RELAY_ARMORED_LENGTH = 2_097_152; // 2 MB relay limit

interface FilesPanelProps {
  onNotify: (msg: string) => void;
}

interface EncryptedResult {
  kind: 'encrypted';
  filename: string;
  bytes: Uint8Array;
  sourceCount: number;
}

interface DecryptedResult {
  kind: 'decrypted';
  filename: string;
  mimeType: string;
  bytes: Uint8Array;
  isFolder: boolean;
  entries?: ArchiveEntry[];
}

export function FilesPanel({ onNotify }: FilesPanelProps) {
  const [mode, setMode] = useState<'encrypt' | 'decrypt'>('encrypt');
  const [items, setItems] = useState<SelectedFileItem[]>([]);
  const [isFolderSelection, setIsFolderSelection] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<EncryptedResult | DecryptedResult | null>(null);
  const [recipientInput, setRecipientInput] = useState('');
  const [relayUrl, setRelayUrl] = useState(DEFAULT_RELAY_URL);
  const [sendingRelay, setSendingRelay] = useState(false);
  const [relaySent, setRelaySent] = useState(false);

  useEffect(() => {
    const vaultKey = getActiveVaultKey();
    if (!vaultKey) return;
    loadRelayIdentity(vaultKey)
      .then((id) => {
        if (id?.relayUrl) setRelayUrl(id.relayUrl);
      })
      .catch(() => {
        // Ignore if local identity is not configured
      });
  }, []);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const totalSize = items.reduce((sum, item) => sum + item.file.size, 0);
  const isLarge = totalSize > LARGE_PAYLOAD_WARN_BYTES;

  const resetOutputs = () => {
    setError(null);
    setResult(null);
    setRelaySent(false);
  };

  const handleSendFileToInbox = async () => {
    if (!result || result.kind !== 'encrypted' || sendingRelay) return;
    const parsedId = parseInboxSendHash(recipientInput);
    if (!parsedId) {
      setError('Enter a valid friend Vex address like vex-9k2m-4x7p.');
      return;
    }
    if (!relayUrl) {
      setError('Connect a relay server in the Inbox tab first.');
      return;
    }
    const armored = encodeArmor(result.bytes);
    if (armored.length > MAX_RELAY_ARMORED_LENGTH) {
      setError('File is too large for Inbox delivery (max ~1.5 MB). Use Save to share the .vex file instead.');
      return;
    }
    setSendingRelay(true);
    setError(null);
    try {
      await sendToInbox(relayUrl, parsedId, armored);
      setRelaySent(true);
      onNotify(`Sent sealed file to ${parsedId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send file to inbox.');
    } finally {
      setSendingRelay(false);
    }
  };

  const applySelection = (selected: SelectedFileItem[], fromFolder: boolean) => {
    if (selected.length === 0) return;
    resetOutputs();

    if (selected.length === 1 && selected[0].file.name.toLowerCase().endsWith('.vex')) {
      setMode('decrypt');
      setItems(selected);
      setIsFolderSelection(false);
      onNotify('.vex file ready to reveal');
      return;
    }

    setItems(selected);
    setIsFolderSelection(fromFolder || selected.length > 1);
  };

  const handleFileInput = (fileList: FileList | null, fromFolder: boolean) => {
    if (!fileList || fileList.length === 0) return;
    const selected: SelectedFileItem[] = Array.from(fileList).map((file) => ({
      file,
      relativePath: file.webkitRelativePath || file.name,
    }));
    applySelection(selected, fromFolder);
  };

  const handleDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    try {
      const { items: dropped, hasFolder } = await extractDroppedItems(e.dataTransfer);
      applySelection(dropped, hasFolder);
    } catch {
      setError('Could not read dropped files. Try the select buttons.');
    }
  };

  const removeItem = (index: number) => {
    setItems((prev) => {
      const next = prev.filter((_, i) => i !== index);
      if (next.length <= 1 && !next.some((f) => f.relativePath.includes('/'))) {
        setIsFolderSelection(false);
      }
      return next;
    });
    resetOutputs();
  };

  const clearAll = () => {
    setItems([]);
    setIsFolderSelection(false);
    resetOutputs();
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (folderInputRef.current) folderInputRef.current.value = '';
  };

  const canSubmit =
    !busy &&
    items.length > 0 &&
    password.length > 0 &&
    (mode === 'decrypt' || password === confirmPassword);

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    setResult(null);

    try {
      if (mode === 'encrypt') {
        let payloadBytes: Uint8Array;
        let metaName: string;
        let mimeType: string;
        let kind: 'file' | 'folder';

        if (items.length === 1 && !isFolderSelection) {
          setStatusText('Reading...');
          const single = items[0].file;
          payloadBytes = new Uint8Array(await single.arrayBuffer());
          metaName = single.name;
          mimeType = single.type || 'application/octet-stream';
          kind = 'file';
        } else {
          setStatusText(`Bundling ${items.length} files...`);
          const entries: ArchiveEntry[] = await Promise.all(
            items.map(async (item) => ({
              path: item.relativePath,
              data: new Uint8Array(await item.file.arrayBuffer()),
            }))
          );
          payloadBytes = await packFilesToZip(entries);
          const rootFolder = items[0].relativePath.includes('/')
            ? items[0].relativePath.split('/')[0]
            : 'vex-bundle';
          metaName = `${rootFolder}.zip`;
          mimeType = 'application/zip';
          kind = 'folder';
        }

        setStatusText('Sealing...');
        const encrypted = await encryptBytes(payloadBytes, password, {
          kind,
          name: metaName,
          mimeType,
          createdAt: new Date().toISOString(),
          fileCount: items.length,
        });

        const baseName = kind === 'folder' ? metaName.replace(/\.zip$/i, '') : metaName;
        const outputName = `${baseName}.vex`;

        setResult({
          kind: 'encrypted',
          filename: outputName,
          bytes: encrypted,
          sourceCount: items.length,
        });
        onNotify(`Sealed ${outputName}`);
      } else {
        setStatusText('Revealing...');
        const file = items[0].file;
        const envelope = new Uint8Array(await file.arrayBuffer());
        const { data, meta } = await decryptBytes(envelope, password);

        let entries: ArchiveEntry[] | undefined;
        if (meta.kind === 'folder') {
          try {
            entries = await unpackZip(data);
          } catch {
            // Leave raw zip downloadable
          }
        }

        setResult({
          kind: 'decrypted',
          filename: meta.name || file.name.replace(/\.vex$/i, '') || 'file',
          mimeType: meta.mimeType || 'application/octet-stream',
          bytes: data,
          isFolder: meta.kind === 'folder',
          entries,
        });
        onNotify(`Revealed ${meta.name}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
      setStatusText('');
    }
  };

  return (
    <div>
      <div className="mode-row">
        <div className="segmented" role="tablist" aria-label="Action">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'encrypt'}
            className={`seg-btn ${mode === 'encrypt' ? 'active' : ''}`}
            onClick={() => {
              setMode('encrypt');
              resetOutputs();
            }}
          >
            <Lock size={14} />
            Seal
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'decrypt'}
            className={`seg-btn ${mode === 'decrypt' ? 'active' : ''}`}
            onClick={() => {
              setMode('decrypt');
              resetOutputs();
            }}
          >
            <Unlock size={14} />
            Reveal
          </button>
        </div>

        <span className="mode-hint">
          {mode === 'encrypt' ? 'Saves as .vex' : 'Opens .vex files'}
        </span>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        multiple={mode === 'encrypt'}
        accept={mode === 'decrypt' ? '.vex,application/octet-stream' : undefined}
        style={{ display: 'none' }}
        onChange={(e) => handleFileInput(e.target.files, false)}
      />
      <input
        ref={folderInputRef}
        type="file"
        style={{ display: 'none' }}
        // @ts-expect-error webkitdirectory is supported in Chromium/Safari/Firefox
        webkitdirectory=""
        directory=""
        multiple
        onChange={(e) => handleFileInput(e.target.files, true)}
      />

      <div
        className={`dropzone ${isDragging ? 'dragging' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        onClick={() => fileInputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            fileInputRef.current?.click();
          }
        }}
      >
        <div className="dropzone-icon">
          {mode === 'encrypt' ? <Upload size={20} /> : <FileKey2 size={20} />}
        </div>
        <h3>
          {mode === 'encrypt' ? 'Drop files or a folder' : 'Drop a .vex file'}
        </h3>
        <p>
          {mode === 'encrypt'
            ? 'Or choose from your device'
            : 'Click or drop to reveal'}
        </p>
        <div className="drop-actions" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => fileInputRef.current?.click()}
          >
            <File size={14} />
            {mode === 'encrypt' ? 'Files' : 'Choose .vex'}
          </button>
          {mode === 'encrypt' && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => folderInputRef.current?.click()}
            >
              <FolderOpen size={14} />
              Folder
            </button>
          )}
        </div>
      </div>

      {items.length > 0 && (
        <div className="file-list-box">
          <div className="file-list-header">
            <span>
              {items.length} {items.length === 1 ? 'item' : 'items'} &middot;{' '}
              {formatBytes(totalSize)}
            </span>
            <button type="button" className="btn btn-sm btn-ghost" onClick={clearAll}>
              Clear
            </button>
          </div>
          <ul className="file-list">
            {items.slice(0, 50).map((item, idx) => (
              <li className="file-item" key={`${item.relativePath}-${idx}`}>
                <div className="file-item-info">
                  <File size={14} style={{ color: 'var(--text-secondary)', flexShrink: 0 }} />
                  <span className="file-item-name" title={item.relativePath}>
                    {item.relativePath}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <span className="file-item-meta">{formatBytes(item.file.size)}</span>
                  <button
                    type="button"
                    className="file-remove"
                    onClick={() => removeItem(idx)}
                    aria-label={`Remove ${item.file.name}`}
                  >
                    <X size={14} />
                  </button>
                </div>
              </li>
            ))}
            {items.length > 50 && (
              <li className="file-item" style={{ color: 'var(--text-muted)' }}>
                + {items.length - 50} more files
              </li>
            )}
          </ul>
        </div>
      )}

      {isLarge && (
        <div className="callout warning" style={{ marginTop: 12, marginBottom: 0 }}>
          <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>Large file ({formatBytes(totalSize)}) may take longer on mobile devices.</span>
        </div>
      )}

      <div className="hairline-divider" />

      {mode === 'encrypt' && (
        <div className="field-group">
          <label htmlFor="file-recipient-inbox" className="field-label">
            Friend&apos;s Vex Address <span className="field-hint">(optional, up to ~1.5 MB)</span>
          </label>
          <input
            id="file-recipient-inbox"
            type="text"
            className="text-input text-input-plain"
            value={recipientInput}
            onChange={(e) => {
              setRecipientInput(e.target.value);
              setRelaySent(false);
              setError(null);
            }}
            placeholder="vex-9k2m-4x7p"
            autoCapitalize="none"
            spellCheck={false}
          />
        </div>
      )}

      <PasswordField
        mode={mode}
        password={password}
        confirmPassword={confirmPassword}
        onPasswordChange={setPassword}
        onConfirmChange={setConfirmPassword}
        onNotify={onNotify}
      />

      {error && (
        <div className="callout error" role="alert">
          <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>{error}</span>
        </div>
      )}

      <button type="button" className="btn btn-primary" disabled={!canSubmit} onClick={handleSubmit}>
        {busy ? (
          <>
            <span className="spinner" aria-hidden="true" />
            {statusText || 'Working...'}
          </>
        ) : mode === 'encrypt' ? (
          <>
            <Lock size={16} />
            {isFolderSelection ? 'Seal Folder' : 'Seal File'}
          </>
        ) : (
          <>
            <Unlock size={16} />
            Reveal
          </>
        )}
      </button>

      {result && (
        <div className="result-section" role="status">
          <div className="result-top">
            <div>
              <div className="result-title">
                <CheckCircle2 size={17} />
                {result.kind === 'encrypted' ? 'Sealed' : 'Revealed'}
              </div>
              <div className="result-meta">
                {result.filename} &middot; {formatBytes(result.bytes.length)}
              </div>
            </div>
            <div className="toolbar-inline">
              {result.kind === 'encrypted' && recipientInput.trim() && (
                <button
                  type="button"
                  className="btn btn-sm btn-primary-inline"
                  disabled={sendingRelay || relaySent}
                  onClick={handleSendFileToInbox}
                >
                  <Inbox size={14} />
                  {sendingRelay ? 'Sending...' : relaySent ? 'Sent' : 'Send to Inbox'}
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm"
                onClick={() =>
                  downloadBytes(
                    result.bytes,
                    result.filename,
                    result.kind === 'decrypted' ? result.mimeType : 'application/octet-stream'
                  )
                }
              >
                <Download size={14} />
                Save
              </button>
            </div>
          </div>

          {result.kind === 'decrypted' && !result.isFolder && (
            <MediaPreview
              bytes={result.bytes}
              name={result.filename}
              mimeType={result.mimeType}
            />
          )}

          {result.kind === 'decrypted' && result.entries && result.entries.length > 0 && (
            <div className="extracted-list">
              {result.entries.map((entry) => (
                <div className="extracted-item" key={entry.path}>
                  <span className="file-item-name" title={entry.path}>
                    {entry.path}
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span className="file-item-meta">{formatBytes(entry.data.length)}</span>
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
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
