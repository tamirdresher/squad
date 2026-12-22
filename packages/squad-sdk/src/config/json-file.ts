/**
 * Read-modify-write support for Squad's JSON settings and registry files.
 *
 * Commands that update `.squad/config.json`, `squad-registry.json`,
 * `upstream.json` or `plugins/marketplaces.json` must never replace a file
 * they could not parse: doing so silently erases every other entry (#2637).
 * Read-only lookups may still fall back to defaults; writers use this helper.
 *
 * @module config/json-file
 */

import type { StorageProvider } from '../storage/index.js';
import { FSStorageProvider } from '../storage/index.js';

/**
 * Thrown when an existing JSON file cannot be safely updated because it is not
 * valid JSON or does not have the expected top-level shape. The file is left
 * unchanged.
 */
export class JsonFileParseError extends Error {
  readonly filePath: string;

  constructor(filePath: string, reason: string) {
    super(
      `Cannot update ${filePath}: ${reason}. ` +
      'Fix or remove the file and run the command again; it has not been changed.',
    );
    this.name = 'JsonFileParseError';
    this.filePath = filePath;
  }
}

export type JsonFileShape = 'object' | 'array';

/**
 * Reads an existing JSON file that is about to be updated.
 *
 * - Missing, empty or whitespace-only file: returns `undefined` (nothing to preserve).
 * - A leading UTF-8 byte order mark is ignored (RFC 8259 §8.1), so files saved by
 *   Windows editors still parse.
 * - Invalid JSON, or valid JSON of the wrong top-level shape: throws
 *   {@link JsonFileParseError} naming the file.
 */
export function readJsonFileForUpdate(filePath: string, shape: 'object', storage?: StorageProvider): Record<string, unknown> | undefined;
export function readJsonFileForUpdate(filePath: string, shape: 'array', storage?: StorageProvider): unknown[] | undefined;
export function readJsonFileForUpdate(
  filePath: string,
  shape: JsonFileShape,
  storage: StorageProvider = new FSStorageProvider(),
): Record<string, unknown> | unknown[] | undefined {
  if (!storage.existsSync(filePath)) return undefined;
  const raw = storage.readSync(filePath);
  if (raw === undefined) return undefined;
  return parseJsonForUpdate(filePath, raw, shape);
}

/** Async variant of {@link readJsonFileForUpdate}. */
export async function readJsonFileForUpdateAsync(filePath: string, shape: 'object', storage?: StorageProvider): Promise<Record<string, unknown> | undefined>;
export async function readJsonFileForUpdateAsync(filePath: string, shape: 'array', storage?: StorageProvider): Promise<unknown[] | undefined>;
export async function readJsonFileForUpdateAsync(
  filePath: string,
  shape: JsonFileShape,
  storage: StorageProvider = new FSStorageProvider(),
): Promise<Record<string, unknown> | unknown[] | undefined> {
  if (!(await storage.exists(filePath))) return undefined;
  const raw = await storage.read(filePath);
  if (raw === undefined) return undefined;
  return parseJsonForUpdate(filePath, raw, shape);
}

/**
 * Removes a leading UTF-8 byte order mark (RFC 8259 §8.1). Readers of the files
 * above should parse `JSON.parse(stripUtf8Bom(raw))` so they see the same data
 * that {@link readJsonFileForUpdate} preserves on write.
 */
export function stripUtf8Bom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function parseJsonForUpdate(filePath: string, raw: string, shape: JsonFileShape): Record<string, unknown> | unknown[] | undefined {
  const text = stripUtf8Bom(raw);
  if (text.trim() === '') return undefined;

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new JsonFileParseError(filePath, `it is not valid JSON (${err instanceof Error ? err.message : String(err)})`);
  }

  if (shape === 'array') {
    if (!Array.isArray(parsed)) throw new JsonFileParseError(filePath, 'expected a JSON array at the top level');
    return parsed;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new JsonFileParseError(filePath, 'expected a JSON object at the top level');
  }
  return parsed as Record<string, unknown>;
}
