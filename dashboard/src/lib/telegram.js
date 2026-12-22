// Thin wrappers around the official telegram-web-app.js client.
// Identity is never derived from initDataUnsafe on the client: every endpoint
// call goes through Telegram.WebApp.Serverless.call, which attaches the
// platform-verified init data for the backend to validate.

export function getWebApp() {
  if (typeof window === 'undefined') return null;
  return window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
}

export function initTelegram() {
  const wa = getWebApp();
  if (!wa) return null;
  try {
    if (typeof wa.ready === 'function') wa.ready();
    if (typeof wa.expand === 'function') wa.expand();
  } catch {
    // Older clients may not implement every helper; the dashboard still works.
  }
  return wa;
}

export function showTelegramBackButton(visible, onClick) {
  const wa = getWebApp();
  if (!wa || !wa.BackButton) return () => {};
  try {
    if (typeof wa.BackButton.onClick === 'function') wa.BackButton.onClick(onClick);
    if (visible) {
      if (typeof wa.BackButton.show === 'function') wa.BackButton.show();
    } else if (typeof wa.BackButton.hide === 'function') {
      wa.BackButton.hide();
    }
  } catch {
    // ignore
  }
  return () => {
    try {
      if (typeof wa.BackButton.offClick === 'function') wa.BackButton.offClick(onClick);
    } catch {
      // ignore
    }
  };
}
