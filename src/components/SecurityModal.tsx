import { ShieldCheck, Trash2, X } from 'lucide-react';

interface SecurityModalProps {
  open: boolean;
  hasLock: boolean;
  onClose: () => void;
  onSetupLock: () => void;
  onRemoveLock: () => void;
}

export function SecurityModal({
  open,
  hasLock,
  onClose,
  onSetupLock,
  onRemoveLock,
}: SecurityModalProps) {
  if (!open) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="security-modal-title"
      onClick={onClose}
    >
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3 id="security-modal-title">Vex</h3>
          <button type="button" className="file-remove" onClick={onClose} aria-label="Close">
            <X size={20} />
          </button>
        </div>

        <p style={{ margin: 0, fontSize: '0.9rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
          Your files and messages stay private on your device. Nothing you seal here is ever
          uploaded, tracked, or stored online.
        </p>

        <div className="spec-list">
          <div className="spec-row">
            <span className="spec-row-label">Privacy</span>
            <span className="spec-row-val">On-device only</span>
          </div>
          <div className="spec-row">
            <span className="spec-row-label">Compatibility</span>
            <span className="spec-row-val">Vex only</span>
          </div>
          <div className="spec-row">
            <span className="spec-row-label">App passcode</span>
            <span className="spec-row-val">{hasLock ? 'Active' : 'Off'}</span>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 14 }}>
          <button
            type="button"
            className="btn"
            style={{ width: '100%' }}
            onClick={() => {
              onClose();
              onSetupLock();
            }}
          >
            <ShieldCheck size={16} />
            {hasLock ? 'Change App Passcode' : 'Set App Passcode'}
          </button>

          {hasLock && (
            <button
              type="button"
              className="btn btn-ghost"
              style={{ width: '100%', color: 'var(--danger)' }}
              onClick={() => {
                onRemoveLock();
                onClose();
              }}
            >
              <Trash2 size={15} />
              Remove App Passcode
            </button>
          )}
        </div>

        <div className="callout warning" style={{ marginBottom: 0 }}>
          <span>
            Keep your passcodes safe. There is no reset option if a passcode is forgotten.
          </span>
        </div>
      </div>
    </div>
  );
}
