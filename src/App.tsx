import { useEffect, useState } from 'react';
import { FileLock2, MessageSquareLock } from 'lucide-react';
import { AppLockGate } from './components/AppLockGate';
import { FilesPanel } from './components/FilesPanel';
import { Header } from './components/Header';
import { SecurityModal } from './components/SecurityModal';
import { TextPanel } from './components/TextPanel';
import { UnlockScreen, type IncomingItem } from './components/UnlockScreen';
import { clearAppPasscode, hasAppPasscode } from './crypto/appLock';
import { parseShareHash } from './crypto/format';
import { usePwaInstall } from './hooks/usePwaInstall';

type Theme = 'dark' | 'light';
type Tab = 'files' | 'text';

const THEME_KEY = 'vex-theme';

function extractIncomingFromLocation(): string | null {
  // 1. Check URL hash (#open=...)
  const fromHash = parseShareHash(window.location.hash);
  if (fromHash) return fromHash;

  // 2. Check query params (?open=... or ?url=... from Android PWA share_target)
  const params = new URLSearchParams(window.location.search);
  for (const key of ['open', 'url', 'text']) {
    const val = params.get(key);
    if (!val) continue;
    if (val.includes('#open=')) {
      const nested = parseShareHash(val.slice(val.indexOf('#open=')));
      if (nested) return nested;
    }
    const direct = parseShareHash(`#open=${encodeURIComponent(val)}`);
    if (direct) return direct;
  }
  return null;
}

export function App() {
  const [tab, setTab] = useState<Tab>('files');
  const [securityOpen, setSecurityOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const [lockConfigured, setLockConfigured] = useState<boolean>(() => hasAppPasscode());
  const [gateMode, setGateMode] = useState<'none' | 'setup' | 'unlock'>(() =>
    hasAppPasscode() ? 'unlock' : 'setup'
  );

  const [incoming, setIncoming] = useState<IncomingItem | null>(() => {
    const armored = extractIncomingFromLocation();
    return armored ? { kind: 'text', armored } : null;
  });

  const [theme, setTheme] = useState<Theme>(() => {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      return saved === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  const { canInstall, promptInstall } = usePwaInstall();

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'dark' ? '#000000' : '#f2f2f5');
    }
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Ignore storage errors
    }
  }, [theme]);

  useEffect(() => {
    const onHashChange = () => {
      const armored = extractIncomingFromLocation();
      if (armored) {
        setIncoming({ kind: 'text', armored });
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // PWA File Handler: opening a .vex file launches directly into Vex
  useEffect(() => {
    if (!window.launchQueue) return;
    window.launchQueue.setConsumer(async (launchParams) => {
      if (!launchParams.files || launchParams.files.length === 0) return;
      try {
        const fileHandle = launchParams.files[0];
        const file = await fileHandle.getFile();
        setIncoming({ kind: 'file', file });
      } catch {
        setToast('Could not open file');
      }
    });
  }, []);

  const notify = (msg: string) => {
    setToast(msg);
  };

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const dismissIncoming = () => {
    setIncoming(null);
    if (window.location.hash.includes('open=') || window.location.search.includes('open=')) {
      window.history.replaceState(null, '', window.location.pathname);
    }
  };

  if (gateMode === 'setup' || gateMode === 'unlock') {
    return (
      <AppLockGate
        mode={gateMode}
        onAuthenticated={() => {
          setLockConfigured(true);
          setGateMode('none');
        }}
        onSkipSetup={() => setGateMode('none')}
      />
    );
  }

  return (
    <div className="app-shell">
      <Header
        theme={theme}
        onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
        onOpenSecurity={() => setSecurityOpen(true)}
        canInstall={canInstall}
        onInstall={promptInstall}
        hasLock={lockConfigured}
        onLockNow={() => setGateMode('unlock')}
      />

      <main>
        {incoming ? (
          <UnlockScreen item={incoming} onDismiss={dismissIncoming} onNotify={notify} />
        ) : (
          <>
            <div className="tabs-wrap">
              <nav className="tabs-bar" aria-label="Workspace">
                <button
                  type="button"
                  className={`tab-btn ${tab === 'files' ? 'active' : ''}`}
                  onClick={() => setTab('files')}
                >
                  <FileLock2 size={17} />
                  Files
                </button>
                <button
                  type="button"
                  className={`tab-btn ${tab === 'text' ? 'active' : ''}`}
                  onClick={() => setTab('text')}
                >
                  <MessageSquareLock size={17} />
                  Message
                </button>
              </nav>
            </div>

            <section className="vault-surface">
              {tab === 'files' ? (
                <FilesPanel onNotify={notify} />
              ) : (
                <TextPanel onNotify={notify} />
              )}
            </section>
          </>
        )}
      </main>

      <SecurityModal
        open={securityOpen}
        hasLock={lockConfigured}
        onClose={() => setSecurityOpen(false)}
        onSetupLock={() => setGateMode('setup')}
        onRemoveLock={() => {
          clearAppPasscode();
          setLockConfigured(false);
          notify('App passcode removed');
        }}
      />

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}

export default App;
