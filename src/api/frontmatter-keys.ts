// --- src/api/frontmatter-keys.ts ---
// Granular YAML frontmatter operations via app.fileManager.processFrontMatter.
//
// processFrontMatter is the official, race-free API: it parses the frontmatter
// block, hands us a mutable object, and rewrites the note preserving the body.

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
 * Sets (creates/updates) one frontmatter key. Any JSON value type is stored:
 * strings become quoted YAML scalars; arrays/objects are serialized by
 * Obsidian's own YAML writer.
 */
export async function setFrontmatterKey(
  plugin: ObsidianPythonBridge,
  relativePath: string,
  key: string,
  value: unknown
): Promise<void> {
  if (!key || !key.trim()) {
    throw new Error('Key must be a non-empty string.');
  }
  const file = resolveFile(plugin, relativePath);
  await plugin.app.fileManager.processFrontMatter(file, (frontmatter) => {
    frontmatter[key] = value;
  });
  plugin.logDebug(`Set frontmatter key "${key}" on ${relativePath}`);
}

/**
 * Removes one frontmatter key. Throws when the key does not exist so callers
 * can distinguish "already gone" from "wrong key".
 */
export async function deleteFrontmatterKey(
  plugin: ObsidianPythonBridge,
  relativePath: string,
  key: string
): Promise<void> {
  if (!key || !key.trim()) {
    throw new Error('Key must be a non-empty string.');
  }
  const file = resolveFile(plugin, relativePath);
  let existed = false;
  await plugin.app.fileManager.processFrontMatter(file, (frontmatter) => {
    existed = Object.prototype.hasOwnProperty.call(frontmatter, key);
    if (existed) delete frontmatter[key];
  });
  if (!existed) {
    throw new Error(`Frontmatter key "${key}" not found on ${relativePath}.`);
  }
  plugin.logDebug(`Deleted frontmatter key "${key}" from ${relativePath}`);
}
