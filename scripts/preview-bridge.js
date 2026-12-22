/* Standalone Termux browser bridge + One-Time Setup Wizard + Login Lock.
 * Stores the Bearer session token strictly in JS memory (no sessionStorage or
 * localStorage). Built strictly with safe DOM APIs (no innerHTML).
 * Also exposes window.__LF_BOT_API__ so the dashboard UI can start/stop/restart
 * the live Telegram bot and update its token without raw fetch() in React code.
 */
(function () {
  if (typeof window === 'undefined') return;
  window.Telegram = window.Telegram || {};
  window.Telegram.WebApp = window.Telegram.WebApp || {};
  var wa = window.Telegram.WebApp;
  var hasRealInitData = typeof wa.initData === 'string' && wa.initData.trim().length > 0;
  if (hasRealInitData && wa.Serverless && typeof wa.Serverless.call === 'function') return;

  if (typeof wa.ready !== 'function') wa.ready = function () {};
  if (typeof wa.expand !== 'function') wa.expand = function () {};
  if (!wa.BackButton) {
    wa.BackButton = {
      onClick: function () {},
      offClick: function () {},
      show: function () {},
      hide: function () {},
    };
  }

  // Memory-only session token (never persisted to sessionStorage/localStorage).
  var sessionToken = '';
  var getToken = function () { return sessionToken; };
  var setToken = function (t) { sessionToken = typeof t === 'string' ? t : ''; };

  var authPromise = null;
  var overlayEl = null;

  var OVERLAY_STYLE = 'position:fixed;inset:0;z-index:99999;overflow-y:auto;display:flex;align-items:flex-start;justify-content:center;padding:24px 16px;background:var(--bg,#eef4ff);background-image:radial-gradient(46rem 34rem at 8% -6%,rgba(37,99,235,0.22),transparent 65%),radial-gradient(40rem 30rem at 96% 4%,rgba(14,165,233,0.18),transparent 62%),radial-gradient(42rem 34rem at 55% 108%,rgba(124,58,237,0.14),transparent 66%);backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);font-family:ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:var(--text,#0f172a);';
  var CARD_STYLE = 'width:100%;margin:auto;background:var(--surface-strong,rgba(255,255,255,0.94));border:1px solid var(--border,rgba(148,163,184,0.35));border-radius:20px;box-shadow:0 16px 40px rgba(30,64,175,0.12);padding:26px 22px;color:var(--text,#0f172a);box-sizing:border-box;';
  var BADGE_STYLE = 'width:50px;height:50px;margin:0 auto 12px;border-radius:15px;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:18px;color:#fff;background:linear-gradient(135deg,#2563eb,#0ea5e9);box-shadow:0 8px 20px rgba(37,99,235,0.28);';
  var LABEL_STYLE = 'display:block;font-size:12.5px;font-weight:700;margin:0 0 5px;color:var(--text,#0f172a);';
  var INPUT_STYLE = 'width:100%;box-sizing:border-box;padding:10px 12px;border-radius:11px;border:1px solid var(--border-strong,rgba(100,116,139,0.38));background:var(--input-bg,#fff);color:var(--text,#0f172a);font-size:14.5px;outline:none;';
  var HINT_STYLE = 'font-size:11.5px;color:var(--muted,#55657d);margin-top:4px;line-height:1.4;';
  var SECTION_STYLE = 'border:1px solid var(--border,rgba(148,163,184,0.3));background:var(--surface-soft,rgba(255,255,255,0.58));border-radius:14px;padding:14px;margin-top:14px;';
  var SECTION_TITLE_STYLE = 'font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:0.06em;color:var(--primary,#2563eb);margin:0 0 10px;';
  var BTN_STYLE = 'margin-top:16px;width:100%;padding:12px 16px;border:none;border-radius:12px;background:linear-gradient(135deg,#2563eb,#0ea5e9);color:#fff;font-size:15px;font-weight:700;cursor:pointer;box-shadow:0 6px 16px rgba(37,99,235,0.24);';
  var ERROR_STYLE = 'margin-top:12px;font-size:13px;color:var(--danger,#b91c1c);background:var(--danger-bg,rgba(220,38,38,0.1));border-radius:10px;padding:8px 10px;display:none;';

  function el(tag, style, text) {
    var node = document.createElement(tag);
    if (style) node.style.cssText = style;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function makeField(labelText, opts) {
    var wrap = el('div', 'margin-bottom:11px;');
    var label = el('label', LABEL_STYLE, labelText);
    var input = document.createElement(opts.tag || 'input');
    input.style.cssText = INPUT_STYLE;
    if (opts.type) input.type = opts.type;
    if (opts.placeholder) input.placeholder = opts.placeholder;
    if (opts.autocomplete) input.autocomplete = opts.autocomplete;
    if (opts.required) input.required = true;
    if (opts.inputMode) input.inputMode = opts.inputMode;
    if (opts.value !== undefined) input.value = opts.value;
    if (opts.options) {
      opts.options.forEach(function (opt) {
        var o = document.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        input.appendChild(o);
      });
    }
    wrap.appendChild(label);
    wrap.appendChild(input);
    if (opts.hint) wrap.appendChild(el('div', HINT_STYLE, opts.hint));
    return { wrap: wrap, input: input };
  }

  function makeCheckbox(labelText, checked) {
    var wrap = el('label', 'display:flex;align-items:flex-start;gap:8px;font-size:12.8px;color:var(--text,#0f172a);margin-top:6px;cursor:pointer;line-height:1.35;');
    var cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = Boolean(checked);
    cb.style.marginTop = '2px';
    wrap.appendChild(cb);
    wrap.appendChild(el('span', '', labelText));
    return { wrap: wrap, input: cb };
  }

  function closeOverlay(resolve, token) {
    if (overlayEl && overlayEl.parentNode) {
      overlayEl.parentNode.removeChild(overlayEl);
    }
    overlayEl = null;
    authPromise = null;
    resolve(token);
  }

  function showOverlay(buildContent) {
    if (overlayEl && overlayEl.parentNode) return authPromise;
    var resolveAuth;
    authPromise = new Promise(function (resolve) { resolveAuth = resolve; });

    function mount() {
      var overlay = el('div', OVERLAY_STYLE);
      overlay.id = 'lf-auth-overlay';
      buildContent(overlay, resolveAuth);
      document.body.appendChild(overlay);
      overlayEl = overlay;
    }

    if (document.body) mount();
    else document.addEventListener('DOMContentLoaded', mount, { once: true });
    return authPromise;
  }

  function showSetupWizard(prefill) {
    var defaults = prefill || {};
    return showOverlay(function (overlay, resolveAuth) {
      var form = el('form', CARD_STYLE + 'max-width:520px;');

      var header = el('div', 'text-align:center;margin-bottom:6px;');
      header.appendChild(el('div', BADGE_STYLE, 'LF'));
      header.appendChild(el('h1', 'margin:0;font-size:21px;font-weight:800;letter-spacing:-0.02em;', 'LinkFlow Setup Wizard'));
      header.appendChild(el('p', 'margin:6px 0 0;font-size:13px;color:var(--muted,#55657d);', 'One-time Termux setup. Configure your password, live Bot Token, and optional providers.'));
      form.appendChild(header);

      // Section 1: Admin Access
      var sec1 = el('div', SECTION_STYLE);
      sec1.appendChild(el('div', SECTION_TITLE_STYLE, '1. Admin Password & Owner'));
      var fOwner = makeField('Owner Telegram ID *', {
        type: 'text',
        inputMode: 'numeric',
        placeholder: 'e.g. 123456789',
        value: defaults.ownerTelegramId || '',
        required: true,
        hint: 'Get your numeric Telegram ID from @userinfobot.',
      });
      var fPass = makeField('Create Login Password *', {
        type: 'password',
        placeholder: 'Minimum 4 characters',
        autocomplete: 'new-password',
        required: true,
      });
      var fConfirm = makeField('Confirm Login Password *', {
        type: 'password',
        placeholder: 'Re-enter password',
        autocomplete: 'new-password',
        required: true,
      });
      fConfirm.wrap.style.marginBottom = '0';
      sec1.appendChild(fOwner.wrap);
      sec1.appendChild(fPass.wrap);
      sec1.appendChild(fConfirm.wrap);
      form.appendChild(sec1);

      // Section 2: Live Telegram Bot (Termux long-polling)
      var secBot = el('div', SECTION_STYLE);
      secBot.appendChild(el('div', SECTION_TITLE_STYLE, '2. Live Telegram Bot (Runs in Termux)'));
      var fBotToken = makeField('Telegram Bot Token', {
        type: 'password',
        placeholder: defaults.hasBotToken ? 'Already saved (leave blank to keep)' : 'e.g. 123456789:AAH... from @BotFather',
        autocomplete: 'off',
        hint: 'Verified live via Telegram getMe. Starts polling immediately with no webhooks or CLI needed. If a token was ever shared in chat, revoke it via @BotFather (/revoke) first.',
      });
      fBotToken.wrap.style.marginBottom = '0';
      secBot.appendChild(fBotToken.wrap);
      form.appendChild(secBot);

      // Section 3: Short-Link Providers
      var sec3 = el('div', SECTION_STYLE);
      sec3.appendChild(el('div', SECTION_TITLE_STYLE, '3. Short-Link Provider API Keys (Optional)'));
      var fMode = makeField('Provider Selection Mode', {
        tag: 'select',
        options: [
          { value: 'manual', label: 'Manual (safest default)' },
          { value: 'single', label: 'Single (use default provider)' },
          { value: 'automatic', label: 'Automatic' },
        ],
      });
      fMode.input.value = defaults.providerSelectionMode || 'manual';

      var fDefault = makeField('Default Provider', {
        tag: 'select',
        options: [
          { value: '', label: 'None yet' },
          { value: 'shrinkme', label: 'ShrinkMe' },
          { value: 'gplinks', label: 'GPLinks' },
        ],
      });
      fDefault.input.value = defaults.defaultProvider || '';

      var fShrink = makeField('ShrinkMe API Token', {
        type: 'password',
        placeholder: defaults.hasShrinkmeToken ? 'Already saved (leave blank to keep)' : 'Optional — paste API token',
        autocomplete: 'off',
      });
      var cbShrink = makeCheckbox('Verify & enable ShrinkMe right now', Boolean(defaults.shrinkmeEnabled));
      fShrink.wrap.appendChild(cbShrink.wrap);

      var fGp = makeField('GPLinks API Token', {
        type: 'password',
        placeholder: defaults.hasGplinksToken ? 'Already saved (leave blank to keep)' : 'Optional — paste API token',
        autocomplete: 'off',
      });
      var cbGp = makeCheckbox('Verify & enable GPLinks right now', Boolean(defaults.gplinksEnabled));
      fGp.wrap.appendChild(cbGp.wrap);
      fGp.wrap.style.marginBottom = '0';

      sec3.appendChild(fMode.wrap);
      sec3.appendChild(fDefault.wrap);
      sec3.appendChild(fShrink.wrap);
      sec3.appendChild(fGp.wrap);
      form.appendChild(sec3);

      // Section 4: Optional Chat Routing (channel publishing OFF by default)
      var sec4 = el('div', SECTION_STYLE);
      sec4.appendChild(el('div', SECTION_TITLE_STYLE, '4. Optional Group & Channel Routing'));
      var fSource = makeField('Source Group ID (optional)', {
        type: 'text',
        placeholder: 'e.g. -1001234567890',
        value: defaults.sourceGroupId || '',
        hint: 'Leave empty to message the bot directly in private DM.',
      });
      var fDest = makeField('Destination Channel ID (optional)', {
        type: 'text',
        placeholder: 'e.g. -1009876543210',
        value: defaults.destinationGroupId || '',
        hint: 'Only used if you enable Auto-Publish below.',
      });
      var cbAutoPub = makeCheckbox('Auto-publish shortened links to Destination Channel (OFF by default — reply in chat only)', Boolean(defaults.autoPublishEnabled));
      fDest.wrap.appendChild(cbAutoPub.wrap);
      fDest.wrap.style.marginBottom = '0';
      sec4.appendChild(fSource.wrap);
      sec4.appendChild(fDest.wrap);
      form.appendChild(sec4);

      var note = el('p', 'margin:12px 0 0;font-size:11.5px;color:var(--muted,#55657d);text-align:center;line-height:1.4;', 'Saved locally in data/linkflow.sqlite (gitignored). Password is stored as a salted scrypt hash. This wizard locks permanently after setup.');
      form.appendChild(note);

      var errorBox = el('div', ERROR_STYLE);
      errorBox.setAttribute('role', 'alert');
      form.appendChild(errorBox);

      var btn = el('button', BTN_STYLE, 'Complete Setup & Start Bot');
      btn.type = 'submit';
      form.appendChild(btn);

      function showErr(msg) {
        errorBox.textContent = msg;
        errorBox.style.display = 'block';
      }

      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        errorBox.style.display = 'none';
        var payload = {
          ownerTelegramId: fOwner.input.value.trim(),
          password: fPass.input.value,
          confirmPassword: fConfirm.input.value,
          botToken: fBotToken.input.value.trim(),
          sourceGroupId: fSource.input.value.trim(),
          destinationGroupId: fDest.input.value.trim(),
          autoPublishEnabled: cbAutoPub.input.checked,
          providerSelectionMode: fMode.input.value,
          defaultProvider: fDefault.input.value,
          shrinkmeApiToken: fShrink.input.value.trim(),
          shrinkmeEnabled: cbShrink.input.checked,
          gplinksApiToken: fGp.input.value.trim(),
          gplinksEnabled: cbGp.input.checked,
        };
        if (payload.password !== payload.confirmPassword) {
          showErr('Passwords do not match.');
          return;
        }
        btn.disabled = true;
        btn.textContent = payload.botToken ? 'Verifying bot & saving…' : 'Saving setup…';

        fetch('/api/setup/complete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
          .then(function (r) { return r.json().then(function (j) { return { status: r.status, body: j }; }); })
          .then(function (res) {
            if (res.status === 200 && res.body && res.body.ok && res.body.token) {
              setToken(res.body.token);
              closeOverlay(resolveAuth, res.body.token);
            } else {
              showErr((res.body && res.body.error) || 'Setup failed. Please check your inputs.');
            }
          })
          .catch(function () {
            showErr('Network error while saving setup. Please try again.');
          })
          .finally(function () {
            btn.disabled = false;
            btn.textContent = 'Complete Setup & Start Bot';
          });
      });

      overlay.appendChild(form);
      setTimeout(function () { (fOwner.input.value ? fPass.input : fOwner.input).focus(); }, 25);
    });
  }

  function showLoginModal(initialMessage) {
    return showOverlay(function (overlay, resolveAuth) {
      var form = el('form', CARD_STYLE + 'max-width:400px;text-align:center;');
      form.appendChild(el('div', BADGE_STYLE, 'LF'));
      form.appendChild(el('h1', 'margin:0;font-size:21px;font-weight:800;letter-spacing:-0.02em;', 'LinkFlow Admin'));
      form.appendChild(el('p', 'margin:8px 0 18px;font-size:13.5px;color:var(--muted,#55657d);', 'Enter your login password to unlock the dashboard.'));

      var input = document.createElement('input');
      input.type = 'password';
      input.placeholder = 'Enter password';
      input.autocomplete = 'current-password';
      input.required = true;
      input.style.cssText = INPUT_STYLE + 'text-align:center;font-size:16px;letter-spacing:0.12em;padding:12px 14px;';
      form.appendChild(input);

      var errorBox = el('div', ERROR_STYLE);
      errorBox.setAttribute('role', 'alert');
      if (initialMessage) {
        errorBox.textContent = initialMessage;
        errorBox.style.display = 'block';
      }
      form.appendChild(errorBox);

      var btn = el('button', BTN_STYLE, 'Unlock');
      btn.type = 'submit';
      form.appendChild(btn);

      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var password = input.value || '';
        if (!password) return;
        btn.disabled = true;
        btn.textContent = 'Checking…';
        errorBox.style.display = 'none';

        fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: password }),
        })
          .then(function (r) { return r.json().then(function (j) { return { status: r.status, body: j }; }); })
          .then(function (res) {
            if (res.status === 200 && res.body && res.body.ok && res.body.token) {
              setToken(res.body.token);
              closeOverlay(resolveAuth, res.body.token);
            } else {
              errorBox.textContent = (res.body && res.body.error) || 'Incorrect password.';
              errorBox.style.display = 'block';
              input.value = '';
              input.focus();
            }
          })
          .catch(function () {
            errorBox.textContent = 'Network error. Please try again.';
            errorBox.style.display = 'block';
          })
          .finally(function () {
            btn.disabled = false;
            btn.textContent = 'Unlock';
          });
      });

      overlay.appendChild(form);
      setTimeout(function () { input.focus(); }, 25);
    });
  }

  function ensureAuth(forcePrompt, message) {
    if (forcePrompt) {
      setToken('');
      return showLoginModal(message || '');
    }
    var existing = getToken();
    var headers = existing ? { 'Authorization': 'Bearer ' + existing } : {};
    return fetch('/api/auth/status', { headers: headers, cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (st) {
        if (st && st.setupRequired) {
          setToken('');
          return fetch('/api/setup/status', { cache: 'no-store' })
            .then(function (sr) { return sr.json(); })
            .catch(function () { return {}; })
            .then(function (prefill) {
              return showSetupWizard(prefill && prefill.defaults);
            });
        }
        if (!st || !st.required || st.authenticated) return existing;
        setToken('');
        return showLoginModal(message || '');
      })
      .catch(function () {
        return existing;
      });
  }

  function authedJson(url, method, body) {
    return ensureAuth(false).then(function (token) {
      var headers = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = 'Bearer ' + token;
      return fetch(url, {
        method: method || 'GET',
        headers: headers,
        body: method === 'GET' ? undefined : JSON.stringify(body || {}),
        cache: 'no-store',
      }).then(function (res) {
        return res.json().catch(function () { return { ok: false, error: 'Invalid server response.' }; }).then(function (json) {
          if (res.status === 401) {
            return ensureAuth(true, 'Please enter your password to continue.').then(function (nextToken) {
              var retryHeaders = { 'Content-Type': 'application/json' };
              if (nextToken) retryHeaders['Authorization'] = 'Bearer ' + nextToken;
              return fetch(url, {
                method: method || 'GET',
                headers: retryHeaders,
                body: method === 'GET' ? undefined : JSON.stringify(body || {}),
                cache: 'no-store',
              }).then(function (r2) { return r2.json(); });
            });
          }
          return json;
        });
      });
    });
  }

  // Protected Bot Control helper exposed to Settings.jsx / Overview.jsx.
  window.__LF_BOT_API__ = {
    status: function () { return authedJson('/api/bot/status', 'GET'); },
    start: function () { return authedJson('/api/bot/start', 'POST', {}); },
    stop: function () { return authedJson('/api/bot/stop', 'POST', {}); },
    restart: function () { return authedJson('/api/bot/restart', 'POST', {}); },
    setToken: function (botToken) { return authedJson('/api/bot/token', 'POST', { botToken: botToken }); },
    clearToken: function () { return authedJson('/api/bot/token', 'POST', { action: 'clear' }); },
    setAutoPublish: function (enabled) { return authedJson('/api/bot/auto-publish', 'POST', { enabled: Boolean(enabled) }); },
    logout: function () {
      var token = getToken();
      setToken('');
      return fetch('/api/auth/logout', {
        method: 'POST',
        headers: token ? { 'Authorization': 'Bearer ' + token } : {},
      }).then(function () { window.location.reload(); });
    },
  };

  var previewCall = function (name, input, cb) {
    var done = typeof cb === 'function' ? cb : function () {};

    function send(token, retried) {
      var headers = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = 'Bearer ' + token;
      fetch('/api/endpoint/' + encodeURIComponent(String(name || '')), {
        method: 'POST',
        headers: headers,
        body: JSON.stringify(input && typeof input === 'object' ? input : {}),
      })
        .then(function (res) {
          return res.json().then(function (payload) { return { status: res.status, payload: payload }; }).catch(function () {
            return {
              status: res.status,
              payload: { ok: false, error: { type: 'INTERNAL', message: 'Invalid server response.', parameters: { code: 'INTERNAL_ERROR' } } },
            };
          });
        })
        .then(function (res) {
          if ((res.status === 401 || res.status === 403) && res.payload?.error?.parameters?.code === 'SETUP_REQUIRED' && !retried) {
            return ensureAuth(false).then(function (nextToken) {
              return send(nextToken, true);
            });
          }
          if (res.status === 401 && !retried) {
            return ensureAuth(true, 'Please enter your password to continue.').then(function (nextToken) {
              return send(nextToken, true);
            });
          }
          var payload = res.payload;
          if (payload && payload.ok) {
            done(null, payload.result);
          } else {
            var err = (payload && payload.error) || {
              type: 'INTERNAL',
              message: 'The request failed.',
              parameters: { code: 'INTERNAL_ERROR' },
            };
            done(err);
          }
        })
        .catch(function (err) {
          done({
            type: 'INTERNAL',
            message: (err && err.message) || 'Network error while reaching the local server.',
            parameters: { code: 'INTERNAL_ERROR' },
          });
        });
    }

    ensureAuth(false).then(function (token) {
      send(token, false);
    });
  };

  try {
    wa.Serverless = { call: previewCall };
  } catch (e) {
    // Fallback if wa.Serverless is non-writable.
  }
  if (!wa.Serverless || wa.Serverless.call !== previewCall) {
    try {
      Object.defineProperty(wa, 'Serverless', {
        configurable: true,
        enumerable: true,
        writable: true,
        value: { call: previewCall },
      });
    } catch (e) {
      if (wa.Serverless) {
        try {
          wa.Serverless.call = previewCall;
        } catch (e2) {
          // Ignore if completely locked down.
        }
      }
    }
  }
})();
