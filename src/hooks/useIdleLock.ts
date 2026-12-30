import { useEffect, useRef, useState } from 'react';

export const IDLE_LOCK_MS = 60_000;
const WARNING_WINDOW_MS = 10_000;

interface UseIdleLockOptions {
  enabled: boolean;
  timeoutMs?: number;
  warningMs?: number;
  onLock: () => void;
}

/**
 * Tracks user activity (touch, mouse, pointer, keyboard, scroll, click)
 * and automatically locks the app after a period of inactivity.
 * Returns `secondsLeft` during the final warning window, or `null` otherwise.
 */
export function useIdleLock({
  enabled,
  timeoutMs = IDLE_LOCK_MS,
  warningMs = WARNING_WINDOW_MS,
  onLock,
}: UseIdleLockOptions): number | null {
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const onLockRef = useRef(onLock);
  onLockRef.current = onLock;

  useEffect(() => {
    if (!enabled) {
      setSecondsLeft(null);
      return;
    }

    let deadline = Date.now() + timeoutMs;
    let lastReset = Date.now();
    let locked = false;

    const resetTimer = () => {
      const now = Date.now();
      // Light throttle for high-frequency pointermove/mousemove/touchmove events
      if (now - lastReset < 200) return;
      lastReset = now;
      deadline = now + timeoutMs;
      setSecondsLeft((prev) => (prev === null ? prev : null));
    };

    const events: (keyof WindowEventMap)[] = [
      'pointerdown',
      'pointermove',
      'mousedown',
      'mousemove',
      'touchstart',
      'touchmove',
      'keydown',
      'wheel',
      'scroll',
      'click',
    ];

    events.forEach((ev) => {
      window.addEventListener(ev, resetTimer, { passive: true, capture: true });
    });

    const interval = window.setInterval(() => {
      if (locked) return;
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        locked = true;
        setSecondsLeft(null);
        onLockRef.current();
        return;
      }
      if (remaining <= warningMs) {
        setSecondsLeft(Math.ceil(remaining / 1000));
      } else {
        setSecondsLeft((prev) => (prev === null ? prev : null));
      }
    }, 250);

    return () => {
      window.clearInterval(interval);
      events.forEach((ev) => {
        window.removeEventListener(ev, resetTimer, { capture: true });
      });
    };
  }, [enabled, timeoutMs, warningMs]);

  return secondsLeft;
}
