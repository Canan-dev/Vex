/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface LaunchParams {
  files: ReadonlyArray<FileSystemFileHandle>;
  targetURL?: string;
}

interface LaunchQueue {
  setConsumer: (consumer: (launchParams: LaunchParams) => void | Promise<void>) => void;
}

interface Window {
  launchQueue?: LaunchQueue;
}
