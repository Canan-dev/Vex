import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import { initFileLaunchConsumer } from './utils/launchQueue';
import './styles/app.css';

// Capture any .vex file launch handle immediately before React mounts
initFileLaunchConsumer();

registerSW({ immediate: true });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
