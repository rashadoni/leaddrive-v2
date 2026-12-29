/**
 * The LeadDrive e-Qaimə extension is installed from a file (owner 2026-12-29: «давай будет использовать локальную
 * установку»; the Chrome Web Store takes no publishers from Azerbaijan). Chrome never renews such an extension by itself,
 * so the screen compares the version found in this browser with the one it offers.
 */
import manifest from "../../../extensions/e-qaime/manifest.json"

/** The file the screen offers, and the version inside it (`pack.mjs` builds it from the same sources). */
export const E_QAIME_EXTENSION_ZIP = "/downloads/leaddrive-e-qaime.zip"
export const E_QAIME_EXTENSION_VERSION: string = manifest.version

/** «1.0.9» is older than «1.0.10». What does not read as a version is not called old. */
export function isOlderExtension(found: string | null, offered: string = E_QAIME_EXTENSION_VERSION): boolean {
  if (!found || !/^\d+(\.\d+)*$/.test(found)) return false
  const [mine, fresh] = [found, offered].map((version) => version.split(".").map(Number))
  for (let at = 0; at < Math.max(mine.length, fresh.length); at += 1) {
    const difference = (mine[at] ?? 0) - (fresh[at] ?? 0)
    if (difference !== 0) return difference < 0
  }
  return false
}
