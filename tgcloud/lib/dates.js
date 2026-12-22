// Date/time helpers. The runtime has Date but no timers.

export function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

export function nowDate() {
  return new Date();
}

export function addSeconds(seconds, fromMs = Date.now()) {
  return new Date(fromMs + seconds * 1000);
}

// Converts Date | unix-seconds number | ISO string into an ISO string, or null.
export function toIso(value) {
  if (value === null || value === undefined) return null;
  let d;
  if (value instanceof Date) d = value;
  else if (typeof value === 'number') d = new Date(value * 1000);
  else d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

// Converts Date | unix-seconds number into unix seconds (integer).
export function toUnixSeconds(value) {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return Math.floor(value.getTime() / 1000);
  if (typeof value === 'number') return Math.floor(value);
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : Math.floor(d.getTime() / 1000);
}
