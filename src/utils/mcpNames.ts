// --- src/utils/mcpNames.ts ---
// Helpers to expose bridge actions and user scripts as MCP tools.
//
// MCP tool names must match ^[a-zA-Z0-9_-]{1,64}$. Script filenames can
// contain spaces, unicode, dots… so we sanitize aggressively and keep a
// deterministic mapping (same file → same tool name across tools/list calls).

import type { ScriptSettingDefinition } from '../types';

/** Prefix for auto-exposed script tools (namespace separation from actions). */
export const SCRIPT_TOOL_PREFIX = 'pyb_script_';

/**
 * Converts an arbitrary identifier (script filename or action name) into a
 * valid MCP tool-name fragment: lowercase ASCII letters, digits, underscore.
 *
 * @param raw The unsanitized name (e.g. "My Script v2.py").
 * @returns A sanitized fragment (e.g. "my_script_v2_py").
 */
export function sanitizeToolFragment(raw: string): string {
  const lowered = raw.toLowerCase();
  let out = '';
  for (const ch of lowered) {
    if (/[a-z0-9]/.test(ch)) {
      out += ch;
    } else if (out.length > 0 && out[out.length - 1] !== '_') {
      out += '_';
    }
    // Leading separators are dropped; consecutive separators collapse.
  }
  return out.slice(0, 48) || 'unnamed'; // Leave room for prefix within 64 chars
}

/**
 * Full MCP tool name for a script relative path.
 */
export function scriptToolName(relativePath: string): string {
  return `${SCRIPT_TOOL_PREFIX}${sanitizeToolFragment(relativePath)}`;
}

/**
 * Builds the JSON-Schema `properties` + `required` blocks for a script's
 * settings definitions. This is what turns define_settings() into a
 * machine-readable MCP inputSchema — the core of "scripts as MCP tools".
 *
 * Type mapping:
 *   text/textarea  → string
 *   number/slider  → number (with minimum/maximum when defined)
 *   toggle         → boolean
 *   dropdown       → string with enum (when options are plain strings)
 *   secret         → string (treated like text; writeOnly semantics)
 */
export function jsonSchemaFromSettings(
  definitions: ScriptSettingDefinition[]
): { properties: Record<string, unknown>; required: string[] } {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];

  for (const def of definitions) {
    switch (def.type) {
      case 'text':
      case 'textarea':
      case 'secret': {
        properties[def.key] = {
          type: 'string',
          description: `${def.label}${def.description ? ` — ${def.description}` : ''}`,
        };
        break;
      }
      case 'number':
      case 'slider': {
        const prop: Record<string, unknown> = {
          type: 'number',
          description: `${def.label}${def.description ? ` — ${def.description}` : ''}`,
        };
        if (typeof def.min === 'number') prop.minimum = def.min;
        if (typeof def.max === 'number') prop.maximum = def.max;
        properties[def.key] = prop;
        break;
      }
      case 'toggle': {
        properties[def.key] = {
          type: 'boolean',
          description: `${def.label}${def.description ? ` — ${def.description}` : ''}`,
        };
        break;
      }
      case 'dropdown': {
        const enumValues = (def.options || [])
          .map((opt) => (typeof opt === 'string' ? opt : opt.value))
          .filter((v): v is string => typeof v === 'string');
        properties[def.key] = {
          type: 'string',
          description: `${def.label}${def.description ? ` — ${def.description}` : ''}`,
          ...(enumValues.length > 0 ? { enum: enumValues } : {}),
        };
        break;
      }
      default:
        // Unknown type → permissive string property
        properties[def.key] = { type: 'string', description: def.label };
    }
    required.push(def.key);
  }

  return { properties, required };
}
