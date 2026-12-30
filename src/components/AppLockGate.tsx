import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, Eye, EyeOff, ShieldCheck } from 'lucide-react';
import { setAppPasscode, verifyAppPasscode } from '../crypto/appLock';

interface AppLockGateProps {
  mode: 'setup' | 'unlock';
  onAuthenticated: () => void;
  lockReason?: 'idle' | null;
}

export function AppLockGate({ mode, onAuthenticated, lockReason }: AppLockGateProps) {
  const [passcode, setPasscode] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const ensurePlaying = () => {
      video.muted = true;
      const promise = video.play();
      if (promise && typeof promise.catch === 'function') {
        promise.catch(() => {
          // Autoplay blocked by browser policy; will retry on first user gesture
        });
      }
    };

    ensurePlaying();

    const onVisibility = () => {
      if (document.visibilityState === 'visible') ensurePlaying();
    };
    const onGesture = () => {
      if (video.paused) ensurePlaying();
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pointerdown', onGesture, { passive: true });
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pointerdown', onGesture);
    };
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);

    if (mode === 'setup') {
      if (passcode.length < 4) {
        setError('Use at least 4 characters or digits.');
        return;
      }
      if (passcode !== confirm) {
        setError('Passcodes do not match.');
        return;
      }
      setBusy(true);
      try {
        await setAppPasscode(passcode);
        onAuthenticated();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not save passcode.');
      } finally {
        setBusy(false);
      }
      return;
    }

    if (!passcode) return;
    setBusy(true);
    try {
      const ok = await verifyAppPasscode(passcode);
      if (ok) {
        onAuthenticated();
      } else {
        setError('Incorrect passcode.');
        setPasscode('');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="gate-backdrop">
      <div className="gate-video-bg" aria-hidden="true">
        <video
          ref={videoRef}
          className="gate-video"
          src="/videos/lock-bg.mp4"
          autoPlay
          loop
          muted
          playsInline
          preload="auto"
          disablePictureInPicture
        />
        <div className="gate-video-scrim" />
      </div>

      <div className="vault-surface unlock-shell gate-card">
        <div className="unlock-logo">
          <img src="/icons/logo.png" alt="Vex" className="brand-logo" />
        </div>

        <h1 className="unlock-title">
          {mode === 'setup' ? 'Set app passcode' : 'Enter Vex'}
        </h1>
        <p className="unlock-sub">
          {mode === 'setup'
            ? 'Protect Vex with a passcode required every time you open the app on this device.'
            : lockReason === 'idle'
              ? 'Vex locked automatically after inactivity. Enter your passcode to continue.'
              : 'Enter your passcode to continue.'}
        </p>

        <form className="unlock-form" onSubmit={handleSubmit}>
          <div className="field-group">
            <div className="input-wrap">
              <input
                type={show ? 'text' : 'password'}
                className="text-input"
                value={passcode}
                onChange={(e) => {
                  setPasscode(e.target.value);
                  setError(null);
                }}
                placeholder={mode === 'setup' ? 'Create passcode (4+ chars)' : 'Passcode'}
                autoComplete={mode === 'setup' ? 'new-password' : 'current-password'}
                autoFocus
                spellCheck={false}
                aria-label="App passcode"
              />
              <button
                type="button"
                className="input-eye"
                onClick={() => setShow((p) => !p)}
                aria-label={show ? 'Hide passcode' : 'Show passcode'}
              >
                {show ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>

          {mode === 'setup' && (
            <div className="field-group">
              <div className="input-wrap">
                <input
                  type={show ? 'text' : 'password'}
                  className="text-input"
                  value={confirm}
                  onChange={(e) => {
                    setConfirm(e.target.value);
                    setError(null);
                  }}
                  placeholder="Confirm passcode"
                  autoComplete="new-password"
                  spellCheck={false}
                  aria-label="Confirm app passcode"
                />
              </div>
            </div>
          )}

          {error && (
            <div className="callout error" role="alert">
              <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            className="btn btn-primary"
            disabled={busy || !passcode || (mode === 'setup' && !confirm)}
          >
            {busy ? (
              <>
                <span className="spinner" aria-hidden="true" />
                {mode === 'setup' ? 'Saving...' : 'Checking...'}
              </>
            ) : (
              <>
                <ShieldCheck size={17} />
                {mode === 'setup' ? 'Save & Enter' : 'Enter'}
              </>
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
