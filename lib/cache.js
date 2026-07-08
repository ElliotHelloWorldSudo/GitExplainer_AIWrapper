// Small in-memory TTL + LRU cache. Entries live for `ttl` ms and the least
// recently used entry is evicted once `max` entries are stored.
export class TTLCache {
  constructor({ max = 500, ttl = 3600000 } = {}) {
    this.max = max;
    this.ttl = ttl;
    this.map = new Map();
  }

  get(key) {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expires) {
      this.map.delete(key);
      return undefined;
    }
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  set(key, value) {
    this.map.delete(key);
    this.map.set(key, { value, expires: Date.now() + this.ttl });
    while (this.map.size > this.max) {
      this.map.delete(this.map.keys().next().value);
    }
    return value;
  }

  // Deduplicates concurrent calls for the same key and caches the result.
  async wrap(key, fn) {
    const hit = this.get(key);
    if (hit !== undefined) return hit;
    const pending = this.pending ?? (this.pending = new Map());
    if (pending.has(key)) return pending.get(key);
    const promise = (async () => {
      try {
        return this.set(key, await fn());
      } finally {
        pending.delete(key);
      }
    })();
    pending.set(key, promise);
    return promise;
  }
}

// Survive Next.js dev-server hot reloads by parking caches on globalThis.
export function sharedCache(name, options) {
  const store = (globalThis.__repoBrowserCaches ??= {});
  return (store[name] ??= new TTLCache(options));
}
