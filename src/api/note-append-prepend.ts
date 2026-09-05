// --- src/api/note-append-prepend.ts ---
// Surgical note writes that never rewrite the whole document blindly.
//
// Both helpers use `vault.process()` (atomic read-modify-write) so a user
// typing in the editor cannot interleave edits between our read and write —
// eliminating the race conditions of the legacy full-content replacement.

import { TFile, normalizePath } from 'obsidian';
import type ObsidianPythonBridge from '../main';

function resolveFile(
  plugin: ObsidianPythonBridge,
  relativePath: string
): TFile {
  const normalized = normalizePath(relativePath);
  const file = plugin.app.vault.getAbstractFileByPath(normalized);
  if (!(file instanceof TFile)) {
    throw new Error(`File not found or is not a file at path: ${normalized}`);
  }
  return file;
}

/**
 * Appends content to the end of a note (adds a separating newline when the
 * note does not already end with one).
 */
export async function appendToNote(
  plugin: ObsidianPythonBridge,
  relativePath: string,
  content: string
): Promise<void> {
  const file = resolveFile(plugin, relativePath);
  await plugin.app.vault.process(file, (text) => {
    if (!content) return text;
    const needsNewline = text.length > 0 && !text.endsWith('\n');
    return `${text}${needsNewline ? '\n' : ''}${content}`;
  });
  plugin.logDebug(`Appended ${content.length} chars to ${relativePath}`);
}

/** Detects the end offset of a leading YAML frontmatter block. */
function frontmatterEndOffset(text: string): number {
  if (!text.startsWith('---')) return 0;
  // Closing delimiter must be its own line: "\n---\n" (or end of file).
  const match = /^---\r?\n[\s\S]*?\r?\n(?:---|$)/.exec(text);
  if (!match) return 0;
  // Only treat as frontmatter when a proper closing line exists.
  const closed = new RegExp(`^---\r?\n[\\s\\S]*?\r?\n---`).test(text);
  return closed ? match[0].length : 0;
}

/**
 * Inserts content immediately AFTER the frontmatter block (or at the very
 * top when no frontmatter exists), separated by a blank line.
 */
export async function prependToNote(
  plugin: ObsidianPythonBridge,
  relativePath: string,
  content: string
): Promise<void> {
  const file = resolveFile(plugin, relativePath);
  await plugin.app.vault.process(file, (text) => {
    if (!content) return text;
    const offset = frontmatterEndOffset(text);
    const before = text.slice(0, offset);
    let after = text.slice(offset);
    if (after.length > 0 && !after.startsWith('\n')) {
      after = `\n${after}`;
    }
    return `${before}\n${content}\n${after}`.replace(/^\n{3,}/, '\n\n');
  });
  plugin.logDebug(`Prepended ${content.length} chars to ${relativePath}`);
}
