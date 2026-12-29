import { useState } from 'react';
import { Copy, Eye, EyeOff, KeyRound } from 'lucide-react';
import { evaluatePassword, generatePassphrase } from '../crypto/password';

interface PasswordFieldProps {
  mode: 'encrypt' | 'decrypt';
  password: string;
  confirmPassword: string;
  onPasswordChange: (value: string) => void;
  onConfirmChange: (value: string) => void;
  onNotify: (msg: string) => void;
}

export function PasswordField({
  mode,
  password,
  confirmPassword,
  onPasswordChange,
  onConfirmChange,
  onNotify,
}: PasswordFieldProps) {
  const [showPassword, setShowPassword] = useState(false);
  const strength = evaluatePassword(password);
  const mismatch = mode === 'encrypt' && confirmPassword.length > 0 && password !== confirmPassword;

  const handleGenerate = async () => {
    const phrase = generatePassphrase(5);
    onPasswordChange(phrase);
    onConfirmChange(phrase);
    setShowPassword(true);
    try {
      await navigator.clipboard.writeText(phrase);
      onNotify('Passphrase copied');
    } catch {
      onNotify('Passphrase ready');
    }
  };

  const handleCopy = async () => {
    if (!password) return;
    try {
      await navigator.clipboard.writeText(password);
      onNotify('Passcode copied');
    } catch {
      onNotify('Copy failed');
    }
  };

  return (
    <div>
      <div className="field-group">
        <div className="field-label-row">
          <label htmlFor={`pwd-${mode}`} className="field-label">
            Passcode
          </label>

          {mode === 'encrypt' && (
            <div className="toolbar-inline">
              {password && (
                <button type="button" className="btn btn-sm btn-ghost" onClick={handleCopy}>
                  <Copy size={13} />
                  Copy
                </button>
              )}
              <button type="button" className="btn btn-sm btn-ghost" onClick={handleGenerate}>
                <KeyRound size={13} />
                Generate
              </button>
            </div>
          )}
        </div>

        <div className="input-wrap">
          <input
            id={`pwd-${mode}`}
            type={showPassword ? 'text' : 'password'}
            className="text-input"
            value={password}
            onChange={(e) => onPasswordChange(e.target.value)}
            placeholder={mode === 'encrypt' ? 'Create a passcode' : 'Enter passcode'}
            autoComplete={mode === 'encrypt' ? 'new-password' : 'current-password'}
            spellCheck={false}
          />
          <button
            type="button"
            className="input-eye"
            onClick={() => setShowPassword((prev) => !prev)}
            aria-label={showPassword ? 'Hide passcode' : 'Show passcode'}
          >
            {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
          </button>
        </div>

        {mode === 'encrypt' && password.length > 0 && (
          <div className="strength-row" aria-live="polite">
            <div className="strength-bars">
              {[1, 2, 3, 4].map((bar) => (
                <span
                  key={bar}
                  className={`strength-bar ${strength.score >= bar ? `s${Math.max(1, strength.score)}` : ''}`}
                />
              ))}
            </div>
            <span className="strength-label">{strength.label}</span>
          </div>
        )}
      </div>

      {mode === 'encrypt' && (
        <div className="field-group">
          <label htmlFor="pwd-confirm" className="field-label">
            Confirm passcode
          </label>
          <div className="input-wrap">
            <input
              id="pwd-confirm"
              type={showPassword ? 'text' : 'password'}
              className="text-input"
              value={confirmPassword}
              onChange={(e) => onConfirmChange(e.target.value)}
              placeholder="Re-enter passcode"
              autoComplete="new-password"
              spellCheck={false}
            />
          </div>
          {mismatch && (
            <span className="field-hint" style={{ color: 'var(--danger)' }}>
              Passcodes do not match.
            </span>
          )}
        </div>
      )}
    </div>
  );
}
