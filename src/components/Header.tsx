import { Download, Info, Lock, Moon, Sun } from 'lucide-react';

interface HeaderProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onOpenSecurity: () => void;
  canInstall: boolean;
  onInstall: () => void;
  hasLock: boolean;
  onLockNow: () => void;
}

export function Header({
  theme,
  onToggleTheme,
  onOpenSecurity,
  canInstall,
  onInstall,
  hasLock,
  onLockNow,
}: HeaderProps) {
  return (
    <header className="app-header">
      <div className="brand">
        <div className="brand-mark">
          <img src="/icons/logo.png" alt="Vex logo" className="brand-logo" />
        </div>
        <h1 className="brand-title">Vex</h1>
      </div>

      <div className="header-actions">
        {canInstall && (
          <button
            type="button"
            className="glass-icon-btn install-pill"
            onClick={onInstall}
            aria-label="Install Vex"
          >
            <Download size={16} />
            <span>Install</span>
          </button>
        )}

        {hasLock && (
          <button
            type="button"
            className="glass-icon-btn"
            onClick={onLockNow}
            aria-label="Lock Vex"
            title="Lock Vex"
          >
            <Lock size={17} />
          </button>
        )}

        <button
          type="button"
          className="glass-icon-btn"
          onClick={onOpenSecurity}
          aria-label="About Vex"
          title="About Vex"
        >
          <Info size={18} />
        </button>

        <button
          type="button"
          className="glass-icon-btn"
          onClick={onToggleTheme}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} appearance`}
          title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} appearance`}
        >
          {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
        </button>
      </div>
    </header>
  );
}
