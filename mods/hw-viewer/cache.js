// Pure cache key, appHome-relative path, and 100 MiB LRU eviction logic for hw-viewer.

export const CACHE_SUBDIR = "data/hw-viewer";
export const REMOTE_BINARY_LIMIT_BYTES = 5 * 1024 * 1024; // 5 MiB
export const CACHE_LIMIT_BYTES = 100 * 1024 * 1024; // 100 MiB

function hashHex(input) {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
}

function safeExt(filePath) {
  const base = String(filePath ?? "").split(/[\\/]/).pop() ?? "";
  const idx = base.lastIndexOf(".");
  if (idx <= 0 || idx === base.length - 1) return "";
  const ext = base.slice(idx + 1).toLowerCase().replace(/[^a-z0-9]/g, "");
  return ext ? `.${ext.slice(0, 8)}` : "";
}

// `version` (Inhaltsprüfsumme) gibt geändertem Inhalt einen neuen Namen,
// damit GPUI kein veraltetes Bild aus seinem Cache zeigt.
export function buildCacheFileName({ machine = null, path, suffix = "", version = "" } = {}) {
  const mKey = typeof machine === "string" && machine.length > 0 ? machine : "local";
  const input = `${mKey}::${path}::${suffix}`;
  const digest = hashHex(version ? `${input}::${version}` : input);
  const ext = suffix ? "" : safeExt(path);
  return `${digest}${suffix}${ext}`;
}

/**
 * Returns path relative to `appHome()` as required by GPUI `image(path)`.
 */
export function buildRelativeCachePath(fileName) {
  return `${CACHE_SUBDIR}/${fileName}`;
}

/** Liest die Ausgabe von `cksum`: `<crc> <bytes> <datei>`. */
export function parseCksum(stdout) {
  const match = /^(\d+)\s+(\d+)/.exec(String(stdout ?? "").trim());
  if (!match) return null;
  return { version: `${match[1]}-${match[2]}`, size: Number(match[2]) };
}

export function isWithinRemoteBinaryLimit(byteSize) {
  return Number.isFinite(byteSize) && byteSize >= 0 && byteSize <= REMOTE_BINARY_LIMIT_BYTES;
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

/**
 * Plans LRU cache eviction so total retained size stays <= `limitBytes`.
 * Each entry: `{ key, relPath, size, lastUsedAt }`.
 */
export function planLruEviction(entries, limitBytes = CACHE_LIMIT_BYTES) {
  const list = Array.isArray(entries)
    ? [...entries].filter((e) => e && typeof e.key === "string" && Number.isFinite(e.size))
    : [];
  let total = list.reduce((sum, e) => sum + Math.max(0, e.size), 0);
  if (total <= limitBytes) {
    return { keep: list, evict: [], totalBytes: total };
  }
  list.sort((a, b) => (a.lastUsedAt ?? 0) - (b.lastUsedAt ?? 0));
  const evict = [];
  const keep = [];
  for (const entry of list) {
    if (total > limitBytes) {
      evict.push(entry);
      total -= Math.max(0, entry.size);
    } else {
      keep.push(entry);
    }
  }
  return { keep, evict, totalBytes: total };
}

export function touchCacheEntry(entries, entry) {
  const list = Array.isArray(entries) ? entries.filter((e) => e?.key !== entry.key) : [];
  list.push({ ...entry, lastUsedAt: entry.lastUsedAt ?? Date.now() });
  return list;
}
