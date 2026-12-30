import { useState, type FormEvent } from 'react';
import { AlertTriangle, CheckCircle2, ShieldCheck, X } from 'lucide-react';
import { changeAppPasscode } from '../crypto/appLock';

interface SecurityModalProps {
  open: boolean;
  hasLock: boolean;
  hasRelay: boolean;
  onClose: () => void;
  onSetupLock: () => void;
}

export function SecurityModal({
  open,
  hasLock,
  hasRelay,
  onClose,
  onSetupLock,
}: SecurityModalProps) {
  const [changing, setChanging] = useState(false);
  const [currentPass, setCurrentPass] = useState('');
  const [nextPass, setNextPass] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  if (!open) return null;

  const resetForm = () => {
    setChanging(false);
    setCurrentPass('');
    setNextPass('');
    setConfirmPass('');
    setError(null);
    setDone(false);
  };

  const handleClose = () => {
    resetForm();
    onClose();
  };

  const handleChangeSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setDone(false);

    if (nextPass.length < 4) {
      setError('Use at least 4 characters or digits.');
      return;
    }
    if (nextPass !== confirmPass) {
      setError('New passcodes do not match.');
      return;
    }

    setBusy(true);
    try {
      await changeAppPasscode(currentPass, nextPass);
      setDone(true);
      setCurrentPass('');
      setNextPass('');
      setConfirmPass('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update passcode.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="security-modal-title"
      onClick={handleClose}
    >
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3 id="security-modal-title">Vex Security</h3>
          <button type="button" className="file-remove" onClick={handleClose} aria-label="Close">
            <X size={20} />
          </button>
        </div>

        <p
          style={{
            margin: 0,
            fontSize: '0.9rem',
            color: 'var(--text-secondary)',
            lineHeight: 1.55,
          }}
        >
          Your files and messages stay encrypted on your device. Even when using the Vex Inbox
          relay, only scrambled VEX2 ciphertext ever leaves your phone or PC.
        </p>

        <div className="spec-list">
          <div className="spec-row">
            <span className="spec-row-label">Privacy</span>
            <span className="spec-row-val">Zero-knowledge</span>
          </div>
          <div className="spec-row">
            <span className="spec-row-label">Inbox layers</span>
            <span className="spec-row-val">App + Sender passcode</span>
          </div>
          <div className="spec-row">
            <span className="spec-row-label">Auto-lock</span>
            <span className="spec-row-val">Immediate (on app switch)</span>
          </div>
          <div className="spec-row">
            <span className="spec-row-label">Relay Inbox</span>
            <span className="spec-row-val">{hasRelay ? 'Connected' : 'Local only'}</span>
          </div>
        </div>

        {!changing ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 14 }}>
            <button
              type="button"
              className="btn"
              style={{ width: '100%' }}
              onClick={() => {
                if (hasLock) {
                  setChanging(true);
                  setDone(false);
                  setError(null);
                } else {
                  handleClose();
                  onSetupLock();
                }
              }}
            >
              <ShieldCheck size={16} />
              {hasLock ? 'Change App Passcode' : 'Set App Passcode'}
            </button>
          </div>
        ) : (
          <form onSubmit={handleChangeSubmit} style={{ marginBottom: 14 }}>
            <div className="field-group">
              <label htmlFor="cur-pass" className="field-label">
                Current passcode
              </label>
              <input
                id="cur-pass"
                type="password"
                className="text-input text-input-plain"
                value={currentPass}
                onChange={(e) => setCurrentPass(e.target.value)}
                autoComplete="current-password"
              />
            </div>
            <div className="field-group">
              <label htmlFor="new-pass" className="field-label">
                New passcode
              </label>
              <input
                id="new-pass"
                type="password"
                className="text-input text-input-plain"
                value={nextPass}
                onChange={(e) => setNextPass(e.target.value)}
                placeholder="4+ characters or digits"
                autoComplete="new-password"
              />
            </div>
            <div className="field-group">
              <label htmlFor="confirm-new-pass" className="field-label">
                Confirm new passcode
              </label>
              <input
                id="confirm-new-pass"
                type="password"
                className="text-input text-input-plain"
                value={confirmPass}
                onChange={(e) => setConfirmPass(e.target.value)}
                autoComplete="new-password"
              />
            </div>

            {error && (
              <div className="callout error" role="alert">
                <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>{error}</span>
              </div>
            )}

            {done && (
              <div className="callout success" role="status">
                <CheckCircle2 size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>Passcode updated. Your saved Inbox messages remain intact.</span>
              </div>
            )}

            <div className="toolbar-inline" style={{ justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={resetForm}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-sm btn-primary-inline"
                disabled={busy || !currentPass || !nextPass || !confirmPass}
              >
                {busy ? 'Updating...' : 'Save Passcode'}
              </button>
            </div>
          </form>
        )}

        <div className="callout warning" style={{ marginBottom: 0 }}>
          <span>
            Keep your passcodes safe. There is no reset option if a passcode is forgotten.
          </span>
        </div>
      </div>
    </div>
  );
}
