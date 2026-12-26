/**
 * A company's trial without a manager (owner 2026-12-22: «не откладывай, даю добро»; the plan —
 * docs/module-plans/trial-and-pos.md, the mockup — docs/mockups/trial-and-pos).
 *
 * A stranger registers a company on `/start`, proves a phone number by a code in WhatsApp, sets a
 * password, and the CRM is theirs for 14 days — what the site has promised all along. This file is
 * the rules, with nothing of the server in it: the sign-up page, the header and the proxy read it too.
 */

export const TRIAL_DAYS = 14
/** How long the data of an ended trial is kept before the company is marked for deletion. */
export const TRIAL_KEPT_DAYS = 30
/** The extra days a trial gets, once, when the company asks for a plan: the answer is a person's. */
export const TRIAL_GRACE_DAYS = 3
/** From this many days left the header says it louder and the page shows the «choose a plan» line. */
export const TRIAL_WARN_DAYS = 3
/** New companies a day, on the whole platform. Past it the page sends the person to the request form. */
export const TRIALS_PER_DAY = 20
export const TRIAL_MAX_USERS = 5
export const TRIAL_MAX_CONTACTS = 500
/** The plan a trial company is made on; what is open in it is what the person ticked. */
export const TRIAL_PLAN = "professional"
/** What a trial may spend of the platform's AI key a month. */
export const TRIAL_AI_MONTHLY_USD = 2

const DAY_MS = 24 * 60 * 60_000

/**
 * A company's trial, as its row keeps it: `organizations.settings.trial`. In the settings and not in
 * columns of its own on purpose: the Prisma schema's description of itself is at V8's longest
 * string, and every scalar on `Organization` is repeated in some 2 000 generated input types — three
 * new columns there stopped `prisma generate` altogether (2026-12-22). The settings are also what
 * the session and the AI budget already read, so the trial costs them no second query.
 *
 * The key is the server's: no route of a company's own writes it (src/lib/trial/trial-store.ts does).
 */
export const TRIAL_SETTING = "trial"
export type TrialState = { startedAt: string; endsAt: string; graceAt?: string }

const iso = (value: unknown): string | null =>
  typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null

/** The trial the organization's settings hold, or null for a company that is on none. */
export function readTrialState(settings: unknown): TrialState | null {
  const root = settings && typeof settings === "object" && !Array.isArray(settings) ? (settings as Record<string, unknown>)[TRIAL_SETTING] : null
  if (!root || typeof root !== "object" || Array.isArray(root)) return null
  const stored = root as Record<string, unknown>
  const endsAt = iso(stored.endsAt)
  if (!endsAt) return null
  const graceAt = iso(stored.graceAt)
  return { startedAt: iso(stored.startedAt) ?? endsAt, endsAt, ...(graceAt ? { graceAt } : {}) }
}

/** The settings with this trial in them — or without one, for a company moved to a plan. */
export function settingsWithTrial(settings: unknown, state: TrialState | null): Record<string, unknown> {
  const next = settings && typeof settings === "object" && !Array.isArray(settings) ? { ...(settings as Record<string, unknown>) } : {}
  if (state) next[TRIAL_SETTING] = state
  else delete next[TRIAL_SETTING]
  return next
}

/**
 * What a company may spend of the platform's AI key a month: its own limit — and, while it is on a
 * trial, never more than the trial's. Its administrator can raise their own limit in «ИИ и расходы»;
 * the trial's they cannot.
 */
export function trialAiLimit(settings: unknown, own: number | null): number | null {
  if (!readTrialState(settings)) return own
  return own === null ? TRIAL_AI_MONTHLY_USD : Math.min(own, TRIAL_AI_MONTHLY_USD)
}

/**
 * What the person says they will work with. Any of it stands alone (owner, 2026-12-26: Personnel is sold without
 * sales); nothing named at all is «sales».
 */
export const TRIAL_WANTS = ["sales", "chat", "docs", "fin", "hr", "meet", "tasks"] as const
export type TrialWant = (typeof TRIAL_WANTS)[number]

export function readTrialWants(value: unknown): TrialWant[] {
  const asked = new Set(Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [])
  const wants = TRIAL_WANTS.filter((want) => asked.has(want))
  return wants.length ? wants : ["sales"]
}

/** A company that came for Personnel and nothing else: it is shown no CRM, in the words or in the menu. */
export const onlyPersonnel = (wants: readonly TrialWant[]) => wants.length === 1 && wants[0] === "hr"

const WANT_MODULES: Record<TrialWant, string[]> = {
  sales: ["crm", "sales"],
  chat: ["omnichannel", "whatsapp"],
  docs: ["contracts"],
  fin: ["finance"],
  hr: ["personnel"],
  meet: ["booking"],
  tasks: ["boards"],
}

/**
 * The modules, add-ons and channels a trial company starts with. Channels are named outright:
 * left out, provisioning reads «all of them» and switches Omni-Channel and Social Monitoring on.
 */
export function trialModules(wants: readonly TrialWant[]): { features: string[]; addons: string[]; channels: string[] } {
  const features = [...new Set(wants.flatMap((want) => WANT_MODULES[want])), "settings"]
  const chat = wants.includes("chat")
  return { features, addons: chat ? ["ai", "channels"] : onlyPersonnel(wants) ? [] : ["ai"], channels: chat ? ["whatsapp", "instagram", "facebook", "telegram"] : [] }
}

export function trialEndFrom(start: Date): Date {
  return new Date(start.getTime() + TRIAL_DAYS * DAY_MS)
}

export function trialKeptUntil(endsAt: Date): Date {
  return new Date(endsAt.getTime() + TRIAL_KEPT_DAYS * DAY_MS)
}

function moment(value: string | Date | null | undefined): number | null {
  if (!value) return null
  const ms = value instanceof Date ? value.getTime() : Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

/** A trial that is over. A company with no trial date is never «ended». */
export function trialEnded(endsAt: string | Date | null | undefined, now: number = Date.now()): boolean {
  const end = moment(endsAt)
  return end !== null && now >= end
}

/** Whole days left, counting the one that has started: 13 days and an hour is «14». Never below 0. */
export function trialDaysLeft(endsAt: string | Date | null | undefined, now: number = Date.now()): number | null {
  const end = moment(endsAt)
  if (end === null) return null
  return Math.max(0, Math.ceil((end - now) / DAY_MS))
}

/** Which day of the trial it is, and of how many: «day 6 of 14». */
export function trialDay(startedAt: string | Date | null | undefined, endsAt: string | Date | null | undefined, now: number = Date.now()): { day: number; of: number } | null {
  const start = moment(startedAt)
  const end = moment(endsAt)
  if (start === null || end === null || end <= start) return null
  const of = Math.max(1, Math.round((end - start) / DAY_MS))
  return { day: Math.min(of, Math.max(1, Math.floor((now - start) / DAY_MS) + 1)), of }
}

/** A company's or a person's name as typed: 2–120 characters with a letter in it, spaces collapsed, no markup. */
export function readTrialName(value: unknown, max = 120): string | null {
  if (typeof value !== "string") return null
  const name = value.replace(/\s+/g, " ").trim()
  if (name.length < 2 || name.length > max) return null
  if (!/\p{L}/u.test(name) || /[<>\u0000-\u001f]|https?:\/\//i.test(name)) return null
  return name
}

const LATIN: Record<string, string> = {
  ə: "e", ı: "i", ö: "o", ü: "u", ş: "s", ç: "c", ğ: "g",
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n",
  о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "c", ч: "ch", ш: "sh", щ: "sh", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
}

/**
 * The company's address word: its name in Latin letters and a random tail, 3–30 characters of
 * `[a-z0-9-]`. The tail keeps two companies of one name apart and a reserved word out.
 */
export function trialSlug(companyName: string, tail: string): string {
  const latin = [...companyName.toLowerCase().normalize("NFC")].map((letter) => LATIN[letter] ?? letter).join("")
  const base = latin.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 22).replace(/-+$/g, "")
  const end = tail.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 6) || "0"
  return `${base || "company"}-${end}`
}

/** The password a person sets for themselves: 10–72 characters, a letter and a digit. */
export function trialPasswordProblem(value: unknown): "short" | "long" | "weak" | null {
  if (typeof value !== "string" || value.length < 10) return "short"
  if (value.length > 72) return "long"
  return /\p{L}/u.test(value) && /\d/.test(value) ? null : "weak"
}
