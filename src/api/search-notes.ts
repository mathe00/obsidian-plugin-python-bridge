// --- src/api/search-notes.ts ---
// Full-text search across every Markdown note in the vault.
//
// Deliberately simple and dependency-free: linear scan over cached reads.
// Output is capped by `limit` so huge vaults cannot flood the HTTP response.
// (Structured JsonLogic querying remains Local REST API territory; this covers
// the 90% "where did I write X?" use case for Python scripts.)

import type ObsidianPythonBridge from '../main';

export interface SearchMatch {
  path: string;
  /** 1-based line number */
  line: number;
  /** Trimmed matching line (max 200 chars). */
  text: string;
}

export interface SearchResult {
  matches: SearchMatch[];
  /** True when the scan stopped early because `limit` was reached. */
  truncated: boolean;
  /** Number of notes actually scanned (diagnostics). */
  scanned: number;
}

/**
 * Searches all Markdown notes for a substring.
 *
 * @param plugin        Plugin instance.
 * @param query         Non-empty text to look for.
 * @param caseSensitive Case-sensitive comparison (default false).
 * @param limit         Maximum matches returned (default 100, hard-capped at 1000).
 */
export async function searchNotes(
  plugin: ObsidianPythonBridge,
  query: string,
  caseSensitive = false,
  limit = 100
): Promise<SearchResult> {
  if (!query || !query.trim()) {
    throw new Error('Query must be a non-empty string.');
  }
  const effectiveLimit = Math.min(Math.max(1, Math.floor(limit)), 1000);
  const needle = caseSensitive ? query : query.toLowerCase();

  const files = plugin.app.vault.getMarkdownFiles();
  const matches: SearchMatch[] = [];
  let truncated = false;

  for (const file of files) {
    if (truncated) break;
    let text: string;
    try {
      text = await plugin.app.vault.cachedRead(file);
    } catch (error) {
      plugin.logWarn(`Could not read ${file.path} during search:`, error);
      continue;
    }
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const hay = caseSensitive ? lines[i] : lines[i].toLowerCase();
      if (hay.includes(needle)) {
        matches.push({
          path: file.path,
          line: i + 1,
          text: lines[i].trim().slice(0, 200),
        });
        if (matches.length >= effectiveLimit) {
          truncated = true;
          break;
        }
      }
    }
  }

  return { matches, truncated, scanned: files.length };
}
