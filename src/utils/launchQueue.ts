type FileLaunchListener = (file: File) => void;

let pendingFile: File | null = null;
let activeListener: FileLaunchListener | null = null;
let consumerRegistered = false;

/**
 * Register the PWA launchQueue consumer as early as possible (before React mounts)
 * so opening a .vex file directly into Vex never races hydration or the App Lock screen.
 */
export function initFileLaunchConsumer(): void {
  if (consumerRegistered || typeof window === 'undefined' || !window.launchQueue) return;
  consumerRegistered = true;

  window.launchQueue.setConsumer(async (launchParams) => {
    if (!launchParams.files || launchParams.files.length === 0) return;
    try {
      const file = await launchParams.files[0].getFile();
      if (activeListener) {
        activeListener(file);
      } else {
        pendingFile = file;
      }
    } catch {
      // Ignore unreadable launch handles
    }
  });
}

export function subscribeToLaunchedFiles(listener: FileLaunchListener): () => void {
  initFileLaunchConsumer();
  activeListener = listener;
  if (pendingFile) {
    const file = pendingFile;
    pendingFile = null;
    listener(file);
  }
  return () => {
    if (activeListener === listener) {
      activeListener = null;
    }
  };
}
