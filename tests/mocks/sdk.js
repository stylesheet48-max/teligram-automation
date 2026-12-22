// Test double for the Telegram Serverless `sdk` module. It mirrors the
// documented SDK surface used by LinkFlow Bot (db, api, tasks, errors) and
// exposes helpers to inspect calls and simulate failures.

import db from './sdk-db.js';
import { __resetDatabase } from './db-mock.js';
import { mockState, resetMockState } from './state.js';

export { db, mockState };

export class EndpointError extends Error {
  constructor(description, parameters = {}) {
    super(typeof description === 'string' ? description : String(description));
    this.name = 'EndpointError';
    this.description = typeof description === 'string' ? description : String(description);
    this.parameters = parameters && typeof parameters === 'object' ? parameters : {};
  }
}

export class BotApiError extends Error {
  constructor(input = {}) {
    const code = typeof input === 'object' && input !== null ? input.code : 500;
    const description = typeof input === 'object' && input !== null ? input.description : String(input);
    super(description || 'Telegram API error');
    this.name = 'BotApiError';
    this.code = Number(code);
    this.description = description || 'Telegram API error';
    this.method = (input && input.method) || 'sendMessage';
    this.parameters = (input && input.parameters) || null;
  }
}

export class TaskError extends Error {
  constructor(input = {}) {
    super((input && input.description) || 'Task enqueue refused');
    this.name = 'TaskError';
    this.type = (input && input.type) || 'LIMIT_EXCEEDED';
    this.description = (input && input.description) || 'Task enqueue refused';
    this.parameters = (input && input.parameters) || null;
  }
}

export class CacheError extends Error {
  constructor(input = {}) { super((input && input.description) || 'cache error'); this.name = 'CacheError'; this.type = (input && input.type) || 'INVALID_REQUEST'; }
}
export class KvError extends Error {
  constructor(input = {}) { super((input && input.description) || 'kv error'); this.name = 'KvError'; this.type = (input && input.type) || 'INVALID_REQUEST'; }
}

export class InputFile {
  constructor(bytes, filename, opts = {}) { this.bytes = bytes; this.filename = filename; this.type = opts.type; }
}

// Bot API proxy: dispatches to mockState.apiHandlers[method](params).
export const api = new Proxy({}, {
  get(_target, prop) {
    if (typeof prop !== 'string') return undefined;
    return async (params) => {
      mockState.apiCalls.push({ method: prop, params });
      const handler = mockState.apiHandlers[prop];
      if (!handler) throw new Error(`Unexpected Telegram API call: ${prop}`);
      return handler(params);
    };
  },
});

export const tasks = {
  async enqueue(name, input, options) {
    if (typeof name !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
      throw new TypeError('tasks.enqueue: invalid task name');
    }
    if (input === undefined) input = {};
    if (input === null || typeof input !== 'object' || Array.isArray(input)) {
      throw new TypeError('tasks.enqueue: input must be an object');
    }
    if (options !== undefined && options !== null) {
      if (typeof options !== 'object') throw new TypeError('tasks.enqueue: options must be an object');
      if ('delay' in options && 'at' in options) throw new TypeError('tasks.enqueue: pass delay or at, not both');
      if ('delay' in options && (!Number.isInteger(options.delay) || options.delay < 0)) {
        throw new TypeError('tasks.enqueue: delay must be a non-negative integer');
      }
    }
    if (mockState.enqueueFailures > 0) {
      mockState.enqueueFailures -= 1;
      throw new TaskError({ type: 'LIMIT_EXCEEDED', description: 'Simulated task queue refusal', parameters: { limit: 'enqueues_per_run' } });
    }
    if (mockState.enqueueError) throw mockState.enqueueError;
    mockState.enqueued.push({
      name,
      input: JSON.parse(JSON.stringify(input)),
      options: options ? { ...options } : null,
    });
  },
};

// Outbound fetch mock: tests must register a handler via onFetch(); an
// unregistered call fails loudly instead of silently reaching the network.
export const fetch = async (url, options = {}) => {
  mockState.fetchCalls.push({
    url: String(url),
    method: options && options.method ? String(options.method) : 'GET',
  });
  if (typeof mockState.fetchHandler !== 'function') {
    throw new Error('Unexpected outbound fetch in test: register onFetch() first');
  }
  return mockState.fetchHandler(String(url), options || {});
};

const cloneKvValue = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

// Persistent kv mock mirroring the documented SDK surface used by LinkFlow
// Bot (get/set/delete/getMany). Values are JSON-cloned like the real store.
export const kv = {
  async get(key) {
    if (!mockState.kvStore.has(key)) return null;
    return cloneKvValue(mockState.kvStore.get(key));
  },
  async getMany(keys) {
    return (Array.isArray(keys) ? keys : []).map((key) => (
      mockState.kvStore.has(key) ? cloneKvValue(mockState.kvStore.get(key)) : null
    ));
  },
  async set(key, value) {
    mockState.kvStore.set(key, cloneKvValue(value));
    return true;
  },
  async delete(key) {
    return mockState.kvStore.delete(key);
  },
};

export const cache = new Proxy({}, { get() { throw new Error('cache is not used by LinkFlow Bot'); } });

/** Reset the in-memory database and mock call state (call in beforeEach). */
export function resetMockSdk() {
  resetMockState();
  __resetDatabase();
}
