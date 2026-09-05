// --- src/utils/canonicalJson.ts ---
// Deterministic JSON serialization used for reliable deep-equality checks.
//
// `JSON.stringify` is order-sensitive: two objects with identical keys in a
// different insertion order produce different strings. Settings caches are
// rebuilt from live discovery runs, so key order is NOT guaranteed to be
// stable between runs. Canonical (sorted-key) serialization fixes that class
// of false-positive "definition changed" events.

/**
 * Recursively serializes a JSON-compatible value with object keys sorted.
 * Arrays keep their order (order IS meaningful there).
 *
 * @param value Any JSON-compatible value.
 * @returns A deterministic string representation.
 */
export function canonicalJson(value: unknown): string {
  return serialize(value);
}

function serialize(value: unknown): string {
  if (
    value === null ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return JSON.stringify(value);
  }
  if (typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    const items = value.map((item) => serialize(item));
    return `[${items.join(',')}]`;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    const pairs = keys.map(
      (key) => `${JSON.stringify(key)}:${serialize(record[key])}`
    );
    return `{${pairs.join(',')}}`;
  }
  // Functions, symbols, undefined… are not representable; degrade to null
  // so the function never throws on odd payloads.
  return 'null';
}

/**
 * Deep-equality helper based on canonical serialization.
 * Safe for JSON-compatible data only (which settings always are).
 */
export function canonicalEquals(a: unknown, b: unknown): boolean {
  return canonicalJson(a) === canonicalJson(b);
}
