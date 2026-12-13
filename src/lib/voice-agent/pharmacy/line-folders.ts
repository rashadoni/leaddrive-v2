import { readdir } from "node:fs/promises"
import { dirname, join } from "node:path"

/**
 * Where the installation's other order lines live (zeytun-line-host.ts): the
 * first line is the grant file the installation names; every other line is a
 * private folder beside it, `lines/<name>/`, holding its own grant.
 */
export const EXTRA_LINES_FOLDER = "lines"
export const EXTRA_LINE_GRANT_FILE = "inbound-grant.json"
export const EXTRA_LINES_MAX = 8

/** The other lines' folders, by name. No `lines` folder, or one that cannot be listed, is no other line. */
export async function extraLineFolders(firstGrantFile: string): Promise<Array<{ name: string; folder: string }>> {
  if (!firstGrantFile) return []
  const root = join(dirname(firstGrantFile), EXTRA_LINES_FOLDER)
  const names = await readdir(root, { withFileTypes: true })
    .then(entries => entries.filter(entry => entry.isDirectory() && /^[a-z0-9][a-z0-9-]{0,40}$/u.test(entry.name)).map(entry => entry.name))
    .catch((): string[] => [])
  return names.sort().slice(0, EXTRA_LINES_MAX).map(name => ({ name, folder: join(root, name) }))
}
