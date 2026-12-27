/**
 * Fail-closed guard for every script that writes into `public/marketing/`.
 *
 * Why this exists
 * ---------------
 * `public/marketing/` is inside `public/`, so Next.js serves it to anonymous
 * visitors. On 2026-08-31 all 29 files there turned out to be captures of the
 * live tenant: client company names, an invoice ledger with overdue balances, a
 * top-10-clients-by-revenue table, the vendor's own P&L, and the full name,
 * work e-mail and mobile number of three client-side contacts. See
 * `docs/isms/evidence/2026-08-31-marketing-screenshots-data-exposure.md`.
 *
 * The failure was not that redaction was missing. `capture-screenshots.mjs`
 * already carried an anonymiser — a list of literal strings to replace. It
 * failed for the two reasons a denylist always eventually fails:
 *
 *   1. It fails OPEN. Anything not on the list is published. Of the real
 *      identifiers that leaked, none were on it.
 *   2. A typo silently disables a rule with no error. One client's name was
 *      listed with a wrong letter. That rule could never match, and nothing
 *      said so.
 *
 * So the control here is inverted. Instead of enumerating what must be hidden,
 * it asserts what must be true: the browser is looking at the designated demo
 * tenant. If that cannot be positively confirmed, nothing is written. A new
 * client signing up tomorrow does not weaken it, because it never depended on
 * knowing their name.
 *
 * The marker scan below is a second, subordinate net. It is deliberately NOT
 * the primary control — treat a marker hit as proof the tenant check was
 * misconfigured, not as routine redaction doing its job.
 *
 * Never rewrite the page before calling the guard: until 2026-12-27 the
 * anonymiser ran first and renamed the live tenant to the very name this file
 * suggests for the demo one, so the guard would have confirmed the live tenant.
 *
 * Why the markers are digests
 * ---------------------------
 * This repository is public, and until 2026-12-27 the list spelled out the
 * names, addresses and phone numbers it was there to protect. Now it holds
 * digests, in the repository rather than in a private file: a file that lives
 * on one machine goes missing, and the check is needed on CI runners too. Know
 * the limits:
 *
 *   - Someone who already suspects a name can confirm it. Nobody can read the
 *     list off this file.
 *   - A phone number has too few possible values for any fast hash to hide it, so
 *     a phone keeps only five hex digits: dozens of real numbers share each one.
 *   - A digest cannot be proofread. Changing `normaliseText`, the salt or a
 *     digest length would disable every marker at once with no error, which is
 *     failure 2 all over again. `checkMarkerList` therefore runs invented
 *     canaries through the same code before every verdict, and refuses if one is
 *     not found, or if the list is missing, short or malformed.
 *
 * Add a marker with `node scripts/screenshot-marker.mjs <kind>`; it reads the
 * value from stdin, so the value never reaches Git or the shell history.
 */

import { createHash } from "node:crypto"

/** @typedef {"text" | "figure" | "phone"} MarkerKind */
/** `[kind, length of the normalised value, digest]` @typedef {[MarkerKind, number, string]} Marker */
/** @typedef {{ kind: MarkerKind, id: string, line: number }} MarkerHit */

const SALT = "leaddrive-screenshot-marker-v1"

/** @type {Record<MarkerKind, number>} */
const DIGEST_LENGTH = { text: 16, figure: 16, phone: 5 }

/** @type {Record<MarkerKind, string>} */
const KIND_NAMES = { text: "name or address", figure: "figure from the books", phone: "phone number" }

/**
 * Org names that may appear in a marketing screenshot. Nothing else may.
 *
 * `env` is typed as a loose record rather than left to inference: defaulting to
 * `process.env` would infer `NodeJS.ProcessEnv`, and callers passing a plain
 * object literal — every test does — would fail assignability.
 *
 * @param {Record<string, string | undefined>} [env]
 * @returns {string}
 */
export function requireDemoTenant(env = process.env) {
  const org = env.SCREENSHOT_DEMO_ORG?.trim() || ""
  if (!org) {
    throw new Error(
      "SCREENSHOT_DEMO_ORG is required.\n" +
        "Set it to the exact organisation name shown in the app header of the demo tenant, e.g.\n" +
        "  SCREENSHOT_DEMO_ORG='Acme Corp'\n" +
        "Capturing without it is refused: that is how the 2026-08-31 exposure happened.",
    )
  }
  return org
}

/**
 * One spelling for everything a page may write differently: case, diacritics,
 * the Azerbaijani letters Unicode does not decompose, quotes and spaces.
 *
 * @param {string} value
 * @returns {string}
 */
export function normaliseText(value) {
  return value
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/ı/g, "i")
    .replace(/ə/g, "e")
    .replace(/["'`«»“”„‘’]/g, "")
    .replace(/\s+/g, " ")
    .trim()
}

/**
 * @param {MarkerKind} kind
 * @param {string} normalised
 * @returns {string}
 */
function digest(kind, normalised) {
  return createHash("sha256").update(`${SALT}:${kind}:${normalised}`).digest("hex").slice(0, DIGEST_LENGTH[kind])
}

/**
 * Every grouped number of a line, written as `616,000` whatever separated its
 * thousands. Neighbouring numbers in a table row may read as one, so each run of
 * groups inside it counts too.
 *
 * @param {string} line
 * @returns {Set<string>}
 */
function figuresOf(line) {
  const found = new Set()
  for (const [run] of line.matchAll(/\d{1,3}(?:[^\S\r\n]|[,.])\d{3}(?!\d)(?:(?:[^\S\r\n]|[,.])\d{3}(?!\d))*/g)) {
    const groups = run.split(/\D/)
    for (let from = 0; from < groups.length - 1; from++) {
      for (let to = from + 2; to <= groups.length; to++) found.add(groups.slice(from, to).join(","))
    }
  }
  return found
}

/**
 * The national nine digits of every phone-like run, whatever its punctuation and
 * whether it starts with the country code, a trunk zero or neither.
 *
 * @param {string} line
 * @returns {Set<string>}
 */
function phonesOf(line) {
  const found = new Set()
  for (const [run] of line.matchAll(/\d(?:[\d()+.-]|[^\S\r\n])*\d/g)) {
    for (const start of run.matchAll(/(?<!\d)\d/g)) {
      const digits = run.slice(start.index).replace(/\D/g, "")
      const national = /^(?:(?:00)?994|0)?([1-9]\d{8})/.exec(digits)
      if (national) found.add(national[1])
    }
  }
  return found
}

/**
 * The list entry for a value. The value itself is never stored.
 *
 * @param {MarkerKind} kind
 * @param {string} value
 * @returns {Marker}
 */
export function createMarker(kind, value) {
  if (!Object.hasOwn(DIGEST_LENGTH, kind)) {
    throw new Error(`Unknown marker kind ${JSON.stringify(kind)}: use ${Object.keys(DIGEST_LENGTH).join(", ")}.`)
  }
  if (kind === "text") {
    const text = normaliseText(value)
    if (text.length < 5) throw new Error("A text marker needs at least five characters, or it matches ordinary words.")
    return [kind, text.length, digest(kind, text)]
  }
  const values = [...(kind === "figure" ? figuresOf(value) : phonesOf(value))].sort((a, b) => b.length - a.length)
  if (values.length === 0) throw new Error(`This does not read as a ${KIND_NAMES[kind]}.`)
  return [kind, values[0].length, digest(kind, values[0])]
}

/**
 * Values that must never reach `public/marketing/`.
 *
 * Every entry is something observed in the leaked files, kept so a regression
 * is caught loudly. This list is a tripwire, not a filter — it is not expected
 * to be complete and must never be relied on as if it were.
 *
 * Sorted by digest: the order says nothing about what an entry is.
 *
 * @type {readonly Marker[]}
 */
const REAL_DATA_MARKERS = [
  ["figure", 6, "02d2c3ef3f35d74f"],
  ["text", 11, "0a28291633541a86"],
  ["figure", 7, "158bb18f8ec0d11d"],
  ["text", 16, "1cf6e6eb74802ff0"],
  ["text", 8, "260b8cec7f16d287"],
  ["figure", 9, "363388855d101cf5"],
  ["text", 7, "38b192dd4b181a34"],
  ["text", 12, "39c4d746834b1262"],
  ["text", 16, "3e78d4a295c54c83"],
  ["text", 7, "40f04beb311742f2"],
  ["figure", 7, "5057584c018d221b"],
  ["text", 11, "551908326dcbb0f9"],
  ["text", 10, "59db37bc680f12d9"],
  ["text", 10, "5a405b74621455f4"],
  ["phone", 9, "5fd6a"],
  ["text", 11, "60b7ff4ecd6a16bb"],
  ["text", 10, "65762affea081b4f"],
  ["text", 17, "66982eb72a5a3d25"],
  ["text", 13, "67b053108c67a57e"],
  ["text", 11, "6908f394a48de395"],
  ["text", 6, "77eac7773145ed0a"],
  ["text", 7, "78a046d5c44fdb6b"],
  ["text", 8, "7ddad8598a7d72be"],
  ["figure", 9, "811e8e9be8dc7a30"],
  ["text", 7, "82c1ce7de5ce2907"],
  ["text", 16, "84ddb15d3c63cde8"],
  ["text", 18, "8c2912aa7256e665"],
  ["phone", 9, "90494"],
  ["text", 13, "a68a86849314cef4"],
  ["text", 13, "a7366cdb940dc9ce"],
  ["text", 6, "a87d23002f2e35e8"],
  ["text", 8, "ad5d56e2083a8a22"],
  ["text", 13, "af822220ca46773f"],
  ["text", 8, "b413f4b4b098f325"],
  ["text", 15, "b74b58bdf2a3375c"],
  ["phone", 9, "c15ee"],
  ["text", 25, "ca387dbd5120d045"],
  ["text", 8, "cabec74ec8abfae0"],
  ["figure", 7, "ccf5b5d7719d0c2f"],
  ["figure", 6, "cf5d9f291cdb9bf2"],
  ["text", 6, "d2da3a6c4a26816a"],
  ["text", 12, "d3fe6df5f8d1ad3a"],
  ["text", 13, "d6796eef0fa256fd"],
  ["text", 23, "d954b1c8270a5ec6"],
  ["text", 18, "d96998013e3f0669"],
  ["figure", 7, "dd5d5121a333d7ab"],
  ["figure", 7, "ddef278f3e8e0908"],
  ["text", 13, "e00777db02b14d3f"],
  ["text", 20, "e2dcba1bac4501ce"],
  ["text", 18, "ee0a7a48b28569fc"],
  ["text", 15, "ee28b2377a2e2c92"],
  ["text", 12, "f388800943d9b057"],
  ["text", 23, "f3cc3173f96d1386"],
  ["text", 17, "f5107f0e8e5e3466"],
  ["text", 7, "f9ba78b36108a2ec"],
  ["text", 5, "fe3fc80db670d1cc"],
]

/** Fewer than this is a truncated list, not a decision. */
const MINIMUM_MARKERS = { text: 44, figure: 9, phone: 3 }

/**
 * Invented values with digests written down once. If the code above stops
 * turning the page into the same digests, these stop matching too — loudly.
 *
 * @type {readonly { page: string, marker: Marker }[]}
 */
const CANARIES = [
  { page: `AK "Kanareyka  ŞİRKƏTİ" MMC, Bakı`, marker: ["text", 21, "ae8e15cc18020dc4"] },
  { page: `Cəmi 12 987 654 ₼ 100`, marker: ["figure", 7, "f2d74798e7dc454a"] },
  { page: `Tel.: (050) 000-00-01, 24 saat`, marker: ["phone", 9, "ebd08"] },
]

/** @type {WeakSet<readonly Marker[]>} */
const checkedLists = new WeakSet()

/**
 * Refuse to give a verdict with a list that could not have found anything.
 *
 * @param {readonly Marker[] | null | undefined} markers
 * @returns {asserts markers is readonly Marker[]}
 */
function checkMarkerList(markers) {
  if (Array.isArray(markers) && checkedLists.has(markers)) return
  const refuse = (/** @type {string} */ why) => {
    throw new Error(
      `Refusing to capture: the list of real-tenant markers cannot be trusted — ${why}.\n` +
        `Without it nobody would notice a demo tenant seeded from production data. ` +
        `Restore the list in scripts/screenshot-safety.mjs; do not lower the check.`,
    )
  }
  if (!Array.isArray(markers)) return refuse("it is missing")

  const counts = { text: 0, figure: 0, phone: 0 }
  for (const entry of markers) {
    const [kind, length, value] = Array.isArray(entry) ? entry : []
    if (!Object.hasOwn(DIGEST_LENGTH, String(kind))) return refuse("an entry has no known kind")
    const known = /** @type {MarkerKind} */ (kind)
    if (!Number.isInteger(length) || length < 5) return refuse("an entry has no length")
    if (!new RegExp(`^[0-9a-f]{${DIGEST_LENGTH[known]}}$`).test(String(value))) return refuse("an entry has a malformed digest")
    counts[known]++
  }
  for (const kind of /** @type {MarkerKind[]} */ (Object.keys(MINIMUM_MARKERS))) {
    if (counts[kind] < MINIMUM_MARKERS[kind]) {
      return refuse(`it has ${counts[kind]} of at least ${MINIMUM_MARKERS[kind]} entries of the kind "${KIND_NAMES[kind]}"`)
    }
  }
  for (const { page, marker } of CANARIES) {
    if (findMarkers(page, [marker]).length === 0) return refuse(`the ${marker[0]} canary is no longer recognised`)
  }
  checkedLists.add(markers)
}

/**
 * @param {string} pageText
 * @param {readonly Marker[]} markers
 * @returns {MarkerHit[]}
 */
function findMarkers(pageText, markers) {
  /** @type {Record<MarkerKind, Set<string>>} */
  const wanted = { text: new Set(), figure: new Set(), phone: new Set() }
  const textLengths = new Set()
  for (const [kind, length, value] of markers) {
    wanted[kind].add(value)
    if (kind === "text") textLengths.add(length)
  }

  /** @type {Map<string, MarkerHit>} */
  const hits = new Map()
  const look = (/** @type {MarkerKind} */ kind, /** @type {string} */ candidate, /** @type {number} */ line) => {
    const value = digest(kind, candidate)
    if (wanted[kind].has(value) && !hits.has(value)) hits.set(value, { kind, id: value.slice(0, 8), line })
  }

  const seen = new Set()
  pageText.split(/\r?\n/).forEach((raw, index) => {
    if (seen.has(raw)) return
    seen.add(raw)
    // Every position, not only the start of a word: a page may glue an avatar's
    // initials or a currency code to the name after them.
    const text = normaliseText(raw)
    for (const length of textLengths) {
      for (let at = 0; at + length <= text.length; at++) look("text", text.slice(at, at + length), index + 1)
    }
    if (wanted.figure.size > 0) for (const figure of figuresOf(raw)) look("figure", figure, index + 1)
    if (wanted.phone.size > 0) for (const phone of phonesOf(raw)) look("phone", phone, index + 1)
  })
  return [...hits.values()]
}

/**
 * Confirm the page really shows the demo tenant.
 *
 * `pageText` should be the rendered text of the page about to be captured
 * (`await page.innerText("body")` in Playwright), exactly as the app drew it.
 *
 * Throws unless the demo org name is present. Absence is treated as failure,
 * not as "probably fine" — a blank or still-loading page must not be captured
 * either, because it proves nothing about which tenant is logged in.
 *
 * `pageText` admits null/undefined on purpose: those are exactly the cases a
 * caller hits when the page has not rendered, and they must reach the check
 * rather than be blocked by the type system at the call site.
 *
 * @param {string | null | undefined} pageText
 * @param {string} expectedOrg
 * @param {string} [label]
 * @param {readonly Marker[] | null} [markers] Only tests pass their own.
 * @returns {void}
 */
export function assertDemoTenant(pageText, expectedOrg, label = "page", markers = REAL_DATA_MARKERS) {
  checkMarkerList(markers)
  const text = String(pageText || "")

  if (!text.includes(expectedOrg)) {
    throw new Error(
      `Refusing to capture ${label}: expected organisation ${JSON.stringify(expectedOrg)} ` +
        `was not found on the page.\n` +
        `Either the session belongs to a different tenant, or the page had not rendered. ` +
        `Both are reasons to stop, not to continue.`,
    )
  }

  const hits = findMarkers(text, markers)
  if (hits.length > 0) {
    // The value is not printed: these runs write to public CI logs.
    const where = hits.slice(0, 8).map((hit) => `${KIND_NAMES[hit.kind]} on line ${hit.line} of the page text (${hit.id})`)
    throw new Error(
      `Refusing to capture ${label}: real-tenant data on screen — ${where.join(", ")}` +
        `${hits.length > 8 ? ` (+${hits.length - 8} more)` : ""}.\n` +
        `The demo org name was present, so this is probably a demo tenant seeded from ` +
        `production data. Fix the seed; do not mask these strings.`,
    )
  }
}

/** Exposed for tests. */
export const __REAL_DATA_MARKERS = REAL_DATA_MARKERS
