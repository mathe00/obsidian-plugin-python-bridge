// --- src/api/replace-section.ts ---
// Heading-scoped surgical text replacement ("markdown-patch lite").
//
// Locates a section delimited by a heading of level N up to the next heading
// of level <= N using the metadata cache, then replaces the FIRST occurrence
// of `findText` within that section only. Runs inside vault.process for
// atomicity — line positions are recomputed on the fresh text at write time,
// so concurrent edits cannot corrupt unrelated parts of the note.

import { TFile, normalizePath } from 'obsidian';
import type ObsidianPythonBridge from '../main';

interface SectionRange {
  startLine: number;
  endLine: number;
}

function locateSection(
  lines: string[],
  headingPositions: { line: number; level: number }[],
  headingText: string
): SectionRange | null {
  // First exact-text match wins (deterministic + documented).
  const target = headingPositions.find(
    (h) =>
      h.line < lines.length &&
      lines[h.line].replace(/^#+\s*/, '').trim() === headingText.trim()
  );
  if (!target) return null;
  const next = headingPositions.find(
    (h) => h.line > target.line && h.level <= target.level
  );
  return {
    startLine: target.line,
    endLine: next ? next.line - 1 : lines.length - 1,
  };
}

/**
 * Replaces the first occurrence of findText inside the section under
 * `headingText`. Fails loudly when either the heading or the text is absent.
 *
 * @param plugin      Plugin instance.
 * @param relativePath Vault-relative note path.
 * @param headingText Exact heading text WITHOUT leading #'s.
 * @param findText    Text to locate inside that section.
 * @param replaceText Replacement text.
 */
export async function replaceInSection(
  plugin: ObsidianPythonBridge,
  relativePath: string,
  headingText: string,
  findText: string,
  replaceText: string
): Promise<void> {
  const normalized = normalizePath(relativePath);
  const file = plugin.app.vault.getAbstractFileByPath(normalized);
  if (!(file instanceof TFile)) {
    throw new Error(`File not found or is not a file at path: ${normalized}`);
  }
  if (!headingText?.trim()) {
    throw new Error('Heading text must be a non-empty string.');
  }
  if (!findText) {
    throw new Error('Find text must be provided.');
  }

  await plugin.app.vault.process(file, (text) => {
    // Recompute everything against the freshest content (race safety).
    const headings =
      plugin.app.metadataCache.getFileCache(file)?.headings ?? [];
    const headingPositions = headings.map((h) => ({
      line: h.position.start.line,
      level: h.level,
    }));
    const lines = text.split('\n');
    const section = locateSection(lines, headingPositions, headingText);
    if (!section) {
      throw new Error(`Heading "${headingText}" not found in ${normalized}.`);
    }
    const body = lines.slice(section.startLine, section.endLine + 1).join('\n');
    if (!body.includes(findText)) {
      throw new Error(
        `Text not found inside section "${headingText}" of ${normalized}.`
      );
    }
    const updatedBody = body.replace(findText, replaceText); // first occurrence only
    const replacementLines = updatedBody.split('\n');
    lines.splice(
      section.startLine,
      section.endLine - section.startLine + 1,
      ...replacementLines
    );
    return lines.join('\n');
  });
  plugin.logDebug(
    `Replaced text inside section "${headingText}" of ${normalized}`
  );
}
