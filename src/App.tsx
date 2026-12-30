import { useCallback, useEffect, useState } from 'react';
import { FileLock2, Inbox, MessageSquareLock } from 'lucide-react';
import { AppLockGate } from './components/AppLockGate';
import { FilesPanel } from './components/FilesPanel';
import { Header } from './components/Header';
import { InboxPanel } from './components/InboxPanel';
import { SecurityModal } from './components/SecurityModal';
import { TextPanel } from './components/TextPanel';
import { UnlockScreen, type IncomingItem } from './components/UnlockScreen';
import { VideoBackground } from './components/VideoBackground';
import { getActiveVaultKey, hasAppPasscode, lockVaultSession } from './crypto/appLock';
import { parseInboxSendHash, parseShareHash } from './crypto/format';
import { listInboxMessages, loadRelayIdentity } from './crypto/inbox';
import { useIdleLock } from './hooks/useIdleLock';
import { usePwaInstall } from './hooks/usePwaInstall';
import { subscribeToLaunchedFiles } from './utils/launchQueue';

type Theme = 'dark' | 'light';
type Tab = 'files' | 'text' | 'inbox';

const THEME_KEY = 'vex-theme';

function extractIncomingFromLocation(): string | null {
  const fromHash = parseShareHash(window.location.hash);
  if (fromHash) return fromHash;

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

function extractSendRecipientFromLocation(): string | null {
  return parseInboxSendHash(window.location.hash);
}

function extractInitialTab(): Tab {
  if (extractSendRecipientFromLocation()) return 'text';
  const params = new URLSearchParams(window.location.search);
  const tabParam = params.get('tab');
  if (tabParam === 'inbox' || tabParam === 'text' || tabParam === 'files') return tabParam;
  return 'files';
}

export function App() {
  const [tab, setTab] = useState<Tab>(() => extractInitialTab());
  const [securityOpen, setSecurityOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [hasRelay, setHasRelay] = useState(false);
  const [syncSignal, setSyncSignal] = useState(0);
  const [recipientId, setRecipientId] = useState<string | null>(() =>
    extractSendRecipientFromLocation()
  );

  const [lockConfigured, setLockConfigured] = useState<boolean>(() => hasAppPasscode());
  const [gateMode, setGateMode] = useState<'none' | 'setup' | 'unlock'>(() =>
    hasAppPasscode() ? 'unlock' : 'setup'
  );
  const [lockReason, setLockReason] = useState<'idle' | null>(null);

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

  const lockNow = useCallback((reason: 'idle' | null = null) => {
    lockVaultSession();
    setSecurityOpen(false);
    setLockReason(reason);
    setGateMode(hasAppPasscode() ? 'unlock' : 'setup');
  }, []);

  const idleSecondsLeft = useIdleLock({
    enabled: gateMode === 'none' && lockConfigured,
    onLock: () => lockNow('idle'),
  });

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

  // Immediate Auto-Lock whenever the user switches apps, minimizes, or hides the tab
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && hasAppPasscode()) {
        lockNow();
      }
    };
    const onPageHide = () => {
      if (hasAppPasscode()) {
        lockNow();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [lockNow]);

  // Refresh Inbox badge + relay status right after unlocking with the app passcode
  useEffect(() => {
    if (gateMode !== 'none') return;
    const vaultKey = getActiveVaultKey();
    if (!vaultKey) return;
    Promise.all([loadRelayIdentity(vaultKey), listInboxMessages(vaultKey)])
      .then(([id, list]) => {
        setHasRelay(Boolean(id));
        setUnreadCount(list.filter((m) => !m.seen).length);
        if (id) setSyncSignal((s) => s + 1);
      })
      .catch(() => {
        // Ignore storage read errors
      });
  }, [gateMode]);

  useEffect(() => {
    const onHashChange = () => {
      const armored = extractIncomingFromLocation();
      if (armored) {
        setIncoming({ kind: 'text', armored });
        return;
      }
      const sendTo = extractSendRecipientFromLocation();
      if (sendTo) {
        setRecipientId(sendTo);
        setTab('text');
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // Listen for notification click messages from the Service Worker
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onSwMessage = (event: MessageEvent) => {
      if (event.data?.type === 'vex:open-inbox') {
        setTab('inbox');
        setSyncSignal((s) => s + 1);
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onSwMessage);
  }, []);

  // PWA File Handler: opening a .vex file launches directly into Vex
  useEffect(() => {
    return subscribeToLaunchedFiles((file) => {
      setIncoming({ kind: 'file', file });
    });
  }, []);

  const notify = useCallback((msg: string) => {
    setToast(msg);
  }, []);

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

  const isLocked = gateMode === 'setup' || gateMode === 'unlock';

  return (
    <>
      <VideoBackground variant={isLocked ? 'gate' : 'app'} />
      {isLocked ? (
        <AppLockGate
          mode={gateMode}
          lockReason={lockReason}
          onAuthenticated={() => {
            setLockConfigured(true);
            setLockReason(null);
            setGateMode('none');
          }}
        />
      ) : (
        <div className="app-shell">
      <Header
        theme={theme}
        onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
        onOpenSecurity={() => setSecurityOpen(true)}
        canInstall={canInstall}
        onInstall={promptInstall}
        hasLock={lockConfigured}
        onLockNow={() => lockNow()}
      />

      <main>
        {incoming ? (
          <UnlockScreen
            item={incoming}
            onDismiss={dismissIncoming}
            onNotify={notify}
            onSavedToInbox={() => {
              dismissIncoming();
              setTab('inbox');
            }}
          />
        ) : (
          <>
            <div className="tabs-wrap">
              <nav className="tabs-bar tabs-bar-3" aria-label="Workspace">
                <button
                  type="button"
                  className={`tab-btn ${tab === 'files' ? 'active' : ''}`}
                  onClick={() => setTab('files')}
                >
                  <FileLock2 size={17} />
                  <span>Files</span>
                </button>
                <button
                  type="button"
                  className={`tab-btn ${tab === 'text' ? 'active' : ''}`}
                  onClick={() => setTab('text')}
                >
                  <MessageSquareLock size={17} />
                  <span>Message</span>
                </button>
                <button
                  type="button"
                  className={`tab-btn ${tab === 'inbox' ? 'active' : ''}`}
                  onClick={() => setTab('inbox')}
                >
                  <Inbox size={17} />
                  <span>Inbox</span>
                  {unreadCount > 0 && <span className="tab-badge">{unreadCount}</span>}
                </button>
              </nav>
            </div>

            <section className="vault-surface">
              {tab === 'files' ? (
                <FilesPanel onNotify={notify} />
              ) : tab === 'text' ? (
                <TextPanel
                  onNotify={notify}
                  initialRecipientId={recipientId}
                  onClearRecipient={() => {
                    setRecipientId(null);
                    if (window.location.hash.includes('send=')) {
                      window.history.replaceState(null, '', window.location.pathname);
                    }
                  }}
                />
              ) : (
                <InboxPanel
                  onNotify={notify}
                  onUnreadCountChange={setUnreadCount}
                  syncSignal={syncSignal}
                />
              )}
            </section>
          </>
        )}
      </main>

      <SecurityModal
        open={securityOpen}
        hasLock={lockConfigured}
        hasRelay={hasRelay}
        onClose={() => setSecurityOpen(false)}
        onSetupLock={() => setGateMode('setup')}
      />

      {idleSecondsLeft !== null && (
        <div className="idle-countdown-pill" role="status" aria-live="polite">
          <span className="idle-dot" aria-hidden="true" />
          Auto-locking in {idleSecondsLeft}s
        </div>
      )}

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
        </div>
      )}
    </>
  );
}

export default App;
