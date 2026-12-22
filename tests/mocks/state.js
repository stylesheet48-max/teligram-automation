// Shared, resettable state for the SDK mock (Telegram API + task queue + fetch/kv).

export const mockState = {
  apiCalls: [],
  apiHandlers: {},
  enqueued: [],
  enqueueFailures: 0,
  enqueueError: null,
  fetchCalls: [],
  fetchHandler: null,
  kvStore: new Map(),
};

export function resetMockState() {
  mockState.apiCalls = [];
  mockState.apiHandlers = {};
  mockState.enqueued = [];
  mockState.enqueueFailures = 0;
  mockState.enqueueError = null;
  mockState.fetchCalls = [];
  mockState.fetchHandler = null;
  mockState.kvStore = new Map();
}

/** Register a fake Bot API method handler. */
export function onApi(method, handler) {
  mockState.apiHandlers[method] = handler;
}

/** Register a fake outbound fetch handler: (url, options) => Response-like. */
export function onFetch(handler) {
  mockState.fetchHandler = handler;
}

/** Make the next `n` tasks.enqueue calls fail with a TaskError. */
export function failNextEnqueues(n = 1) {
  mockState.enqueueFailures = n;
}

/** Build a minimal Response-like object for the SDK fetch mock. */
export function jsonResponse(body, { status = 200, headers = {} } = {}) {
  const normalizedHeaders = new Map(
    Object.entries(headers).map(([key, value]) => [String(key).toLowerCase(), String(value)]),
  );
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  let used = false;
  return {
    status,
    statusText: status >= 200 && status < 300 ? 'OK' : 'Error',
    ok: status >= 200 && status < 300,
    url: '',
    headers: {
      get(name) {
        const key = String(name).toLowerCase();
        return normalizedHeaders.has(key) ? normalizedHeaders.get(key) : null;
      },
      has(name) {
        return normalizedHeaders.has(String(name).toLowerCase());
      },
      keys() { return normalizedHeaders.keys(); },
      entries() { return normalizedHeaders.entries(); },
    },
    get bodyUsed() { return used; },
    async text() {
      if (used) throw new TypeError('body used already');
      used = true;
      return text;
    },
    async json() {
      if (used) throw new TypeError('body used already');
      used = true;
      return JSON.parse(text);
    },
  };
}
