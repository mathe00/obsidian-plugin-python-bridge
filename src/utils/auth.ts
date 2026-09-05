// --- src/utils/auth.ts ---
// Bearer-token verification for the bridge HTTP server.
//
// The comparison is constant-time: we hash both sides with SHA-256 first so
// the inputs always have identical byte length (a requirement of
// crypto.timingSafeEqual), then compare the digests. This prevents
// length-based and early-exit timing oracles against the token.

import { createHash, timingSafeEqual } from 'crypto';

/** Expected "Authorization" header scheme. */
const BEARER_PREFIX = 'bearer ';

function sha256(input: string): Buffer {
  return createHash('sha256').update(input, 'utf8').digest();
}

/**
 * Constant-time equality for two secret strings.
 */
export function secureEqual(a: string, b: string): boolean {
  const da = sha256(a);
  const db = sha256(b);
  return timingSafeEqual(da, db);
}

/**
 * Extracts the raw token from an Authorization header value.
 * Accepts case-insensitive "Bearer <token>" and the plain token form
 * (used by clients that cannot set headers conveniently).
 *
 * @returns The extracted token string, or null when absent/malformed.
 */
export function extractBearerToken(
  header: string | undefined | null
): string | null {
  if (!header) return null;
  const trimmed = header.trim();
  if (!trimmed) return null;
  if (trimmed.toLowerCase().startsWith(BEARER_PREFIX)) {
    return trimmed.slice(BEARER_PREFIX.length).trim() || null;
  }
  // Plain-token fallback (no scheme prefix)
  return trimmed;
}

/**
 * Verifies an incoming Authorization header against the expected token.
 *
 * Rules:
 * - If no token is configured (empty/undefined), auth is DISABLED → allow,
 *   but callers are expected to log a warning (backward compatibility).
 * - If a token is configured, the header must carry the exact token.
 *
 * @param expectedToken The server-side configured token (or falsy = disabled).
 * @param authHeader The incoming Authorization header value.
 * @returns true when the request may proceed.
 */
export function verifyAuth(
  expectedToken: string | null | undefined,
  authHeader: string | undefined | null
): boolean {
  if (!expectedToken) return true; // Auth disabled (legacy mode)
  const provided = extractBearerToken(authHeader);
  if (!provided) return false;
  return secureEqual(expectedToken, provided);
}
