// --- src/utils/redact.ts ---
// Secret redaction helpers for audit logs and debug output.
//
// Settings of type "secret" (API keys…) must never leak into audit log files
// or verbose console dumps. These helpers replace any matching key's value
// with a fixed mask before serialization.

/** The mask written instead of secret values. */
export const REDACTED = '***redacted***';

/**
 * Returns true when the given key should be redacted.
 * Matching is case-insensitive on both the exact key name and common
 * secret-ish suffixes (token, key, secret, password).
 */
export function isSecretKey(
  key: string,
  extraSecretKeys: Set<string>
): boolean {
  const lowered = key.toLowerCase();
  if (extraSecretKeys.has(lowered)) return true;
  return (
    lowered.endsWith('token') ||
    lowered.endsWith('secret') ||
    lowered.endsWith('password') ||
    lowered.endsWith('_key') ||
    lowered === 'api_key' ||
    lowered === 'apikey'
  );
}

/**
 * Shallow-clone an object with secret-looking values replaced by REDACTED.
 * Non-object inputs pass through untouched.
 */
export function redactObject(
  input: Record<string, unknown> | undefined | null,
  extraSecretKeys: Set<string> = new Set()
): Record<string, unknown> | undefined {
  if (!input) return input ?? undefined;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    out[key] =
      typeof value === 'string' && isSecretKey(key, extraSecretKeys)
        ? REDACTED
        : value;
  }
  return out;
}
