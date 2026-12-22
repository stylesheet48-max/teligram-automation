import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { initTelegram } from './lib/telegram.js';
import './styles.css';

// telegram-web-app.js is loaded asynchronously so a slow or unreachable CDN can
// never leave the Mini App shell blank. Inside Telegram the bridge is normally
// ready almost immediately; outside it (or offline) we render the gate after a
// short wait so the user sees a clear explanation with a retry action.
const BRIDGE_WAIT_MS = 2500;

function hasTelegramBridge() {
  try {
    return Boolean(
      window.Telegram
      && window.Telegram.WebApp
      && window.Telegram.WebApp.Serverless
      && typeof window.Telegram.WebApp.Serverless.call === 'function',
    );
  } catch {
    return false;
  }
}

function waitForTelegramBridge() {
  if (hasTelegramBridge() || typeof window === 'undefined') return Promise.resolve(true);
  return new Promise((resolve) => {
    let settled = false;
    let timer = null;
    let poll = null;
    const script = document.getElementById('tg-web-app-script');

    const finish = (ok) => {
      if (settled) return;
      settled = true;
      if (timer !== null) window.clearTimeout(timer);
      if (poll !== null) window.clearInterval(poll);
      if (script) {
        script.removeEventListener('load', onLoad);
        script.removeEventListener('error', onError);
      }
      resolve(ok);
    };
    const onLoad = () => finish(hasTelegramBridge());
    const onError = () => finish(false);

    if (script) {
      script.addEventListener('load', onLoad);
      script.addEventListener('error', onError);
    }
    poll = window.setInterval(() => {
      if (hasTelegramBridge()) finish(true);
    }, 50);
    timer = window.setTimeout(() => finish(hasTelegramBridge()), BRIDGE_WAIT_MS);
  });
}

waitForTelegramBridge().then(() => {
  initTelegram();
  createRoot(document.getElementById('root')).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
});
