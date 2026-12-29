import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Download,
  Lock,
  Send,
  Trash2,
  Unlock,
} from 'lucide-react';
import { decryptText, encryptText } from '../crypto/cipher';
import { buildShareLink, isArmoredText, parseShareHash } from '../crypto/format';
import { downloadBytes } from '../utils/files';
import { PasswordField } from './PasswordField';

interface TextPanelProps {
  onNotify: (msg: string) => void;
}

const IS_LOCALHOST =
  typeof window !== 'undefined' &&
  (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

export function TextPanel({ onNotify }: TextPanelProps) {
  const [mode, setMode] = useState<'encrypt' | 'decrypt'>('encrypt');
  const [input, setInput] = useState('');
  const [output, setOutput] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleInputChange = (value: string) => {
    if (value.includes('#open=')) {
      const hashIdx = value.indexOf('#open=');
      const extracted = parseShareHash(value.slice(hashIdx));
      if (extracted) {
        setInput(extracted);
        setMode('decrypt');
        setError(null);
        setOutput('');
        onNotify('Vex link detected');
        return;
      }
    }

    setInput(value);
    setError(null);
    setOutput('');
    if (mode === 'encrypt' && isArmoredText(value)) {
      setMode('decrypt');
      onNotify('Sealed message detected');
    }
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) handleInputChange(text);
    } catch {
      onNotify('Press Ctrl+V to paste');
    }
  };

  const handleCopyOutput = async () => {
    if (!output) return;
    try {
      await navigator.clipboard.writeText(output);
      onNotify('Copied');
    } catch {
      onNotify('Copy manually');
    }
  };

  const handleSend = async () => {
    if (!output || mode !== 'encrypt') return;
    const link = buildShareLink(output);
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'Vex sealed message',
          text: 'Open in Vex to reveal this message.',
          url: link,
        });
        return;
      } catch {
        // User canceled share sheet
        return;
      }
    }
    try {
      await navigator.clipboard.writeText(link);
      onNotify('Ready to send (link copied)');
    } catch {
      onNotify('Could not copy link');
    }
  };

  const handleDownloadOutput = () => {
    if (!output) return;
    const encoder = new TextEncoder();
    const filename = mode === 'encrypt' ? 'message.vex.txt' : 'message.txt';
    downloadBytes(encoder.encode(output), filename, 'text/plain;charset=utf-8');
  };

  const canSubmit =
    !busy &&
    input.length > 0 &&
    password.length > 0 &&
    (mode === 'decrypt' || password === confirmPassword);

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    setOutput('');

    try {
      if (mode === 'encrypt') {
        const armored = await encryptText(input, password);
        setOutput(armored);
        onNotify('Message sealed');
      } else {
        const plaintext = await decryptText(input, password);
        setOutput(plaintext);
        onNotify('Message revealed');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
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
              setError(null);
              setOutput('');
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
              setError(null);
              setOutput('');
            }}
          >
            <Unlock size={14} />
            Reveal
          </button>
        </div>

        <span className="mode-hint">
          {mode === 'encrypt' ? 'Send sealed message' : 'Paste VEX2 text or link'}
        </span>
      </div>

      <div className="field-group">
        <div className="field-label-row">
          <label htmlFor="text-input" className="field-label">
            {mode === 'encrypt' ? 'Message' : 'Sealed message'}
          </label>
          <div className="toolbar-inline">
            <button type="button" className="btn btn-sm btn-ghost" onClick={handlePaste}>
              <ClipboardPaste size={13} />
              Paste
            </button>
            {input && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => {
                  setInput('');
                  setOutput('');
                  setError(null);
                }}
                aria-label="Clear message"
              >
                <Trash2 size={13} />
                Clear
              </button>
            )}
          </div>
        </div>
        <textarea
          id="text-input"
          className={`vault-textarea ${mode === 'decrypt' ? 'mono' : ''}`}
          value={input}
          onChange={(e) => handleInputChange(e.target.value)}
          placeholder={
            mode === 'encrypt'
              ? 'Write a private message...'
              : 'Paste a VEX2:... message or Vex link'
          }
          spellCheck={mode === 'encrypt'}
        />
      </div>

      <div className="hairline-divider" />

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
            {mode === 'encrypt' ? 'Sealing...' : 'Revealing...'}
          </>
        ) : mode === 'encrypt' ? (
          <>
            <Lock size={16} />
            Seal Message
          </>
        ) : (
          <>
            <Unlock size={16} />
            Reveal Message
          </>
        )}
      </button>

      {output && (
        <div className="result-section" role="status">
          <div className="result-top">
            <div className="result-title">
              <CheckCircle2 size={17} />
              {mode === 'encrypt' ? 'Sealed & ready' : 'Revealed'}
            </div>
            <div className="toolbar-inline">
              {mode === 'encrypt' && (
                <button type="button" className="btn btn-sm" onClick={handleSend}>
                  <Send size={14} />
                  Send
                </button>
              )}
              <button type="button" className="btn btn-sm" onClick={handleCopyOutput}>
                <Copy size={14} />
                Copy
              </button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={handleDownloadOutput}>
                <Download size={14} />
                Save
              </button>
            </div>
          </div>

          {mode === 'encrypt' && IS_LOCALHOST && (
            <div className="callout warning" style={{ marginBottom: 10 }}>
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>
                You are running on localhost. Open Vex from your live Vercel link to send messages
                that open on your friend&apos;s device.
              </span>
            </div>
          )}

          <textarea
            className={`vault-textarea ${mode === 'encrypt' ? 'mono' : ''}`}
            readOnly
            value={output}
            style={{ minHeight: 100 }}
            aria-label="Output text"
          />
        </div>
      )}
    </div>
  );
}
