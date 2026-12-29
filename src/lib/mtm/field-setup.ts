/**
 * «Настройка модуля»: a company answers a few questions about who works in the field, and its Route & Field menu and
 * rules come out of the answers (owner, 2026-12-29: «сам клиент будет выбирать какой у него профиль… его выборами
 * будет строиться его модуль»; mock `docs/mockups/route-field-setup` — «Давай, строй»).
 *
 * Nothing here is a second store. A section with a switch of its own (planograms, clients…) moves that switch; the
 * others go into `fieldMenuHidden`. Hidden means out of the menu: the address opens, the data stays. What a company
 * answered is kept only to show the choice back — how things ARE is always read from the settings, so a second walk
 * never undoes what somebody changed on «Parametrlər» meanwhile.
 *
 * Deliveries by truck are not here yet: that module is not built.
 *
 * Pure: the page, the settings route and the menu read this.
 */

/** Pages with no switch of their own that a company may take out of its menu. The rest of the menu is the module. */
export const FIELD_MENU_SECTIONS = ["tasks", "products", "alerts", "photos", "operations", "analytics", "leaderboard", "activity"] as const
export type FieldMenuSection = (typeof FIELD_MENU_SECTIONS)[number]

/** Sections that already have a switch in the settings. */
export const FIELD_SWITCHED_SECTIONS = {
  planograms: "planogramsEnabled",
  merchandising: "merchandisingEnabled",
  promotions: "pharmacyPromotionsEnabled",
  contacts: "fieldContactsEnabled",
} as const
export type FieldSwitchedSection = keyof typeof FIELD_SWITCHED_SECTIONS
export type FieldSection = FieldMenuSection | FieldSwitchedSection

/** In the order of the menu. */
export const FIELD_SECTIONS: readonly FieldSection[] = [
  "tasks", "planograms", "merchandising", "promotions", "contacts", "products", "alerts", "photos", "operations", "analytics", "leaderboard", "activity",
]

export const FIELD_WHO = ["agent", "med", "merch", "fix"] as const
export type FieldWho = (typeof FIELD_WHO)[number]
export const FIELD_WORK = ["order", "photo", "shelf", "merch", "present", "promo", "task"] as const
export type FieldWork = (typeof FIELD_WORK)[number]
export const FIELD_SIZES = ["small", "mid", "big"] as const
export type FieldSize = (typeof FIELD_SIZES)[number]
export const FIELD_WATCH = ["zone", "eta", "close", "rating"] as const
export type FieldWatch = (typeof FIELD_WATCH)[number]

/** What each kind of employee usually does; ticking him ticks this. */
export const WORK_OF: Record<FieldWho, readonly FieldWork[]> = {
  agent: ["order", "photo", "task"],
  med: ["present", "task"],
  merch: ["shelf", "merch", "photo", "task"],
  fix: ["photo", "task"],
}

/** A profile is a set of answers and nothing more: every one of them can be changed on the next steps. */
export const FIELD_PROFILES = { distributor: ["agent"], pharma: ["med"], brand: ["merch"], service: ["fix"] } as const satisfies Record<string, readonly FieldWho[]>
export type FieldProfile = keyof typeof FIELD_PROFILES
export const FIELD_PROFILE_IDS = Object.keys(FIELD_PROFILES) as FieldProfile[]

/** The settings the walk reads and writes. */
export interface FieldSetupSettings {
  planogramsEnabled: boolean
  merchandisingEnabled: boolean
  pharmacyPromotionsEnabled: boolean
  fieldContactsEnabled: boolean
  fieldMenuHidden: string[]
  fieldSetupAnswers: string[]
  alertOutOfZone: boolean
  alertLongBreak: boolean
  agentCheckInOutsideZone: boolean
  customerEtaLinksEnabled: boolean
  workdayAutoCloseEnabled: boolean
  taskSelfCreate: boolean
  taskSelfRecurring: boolean
}

export interface FieldSetupState {
  profile: FieldProfile | null
  who: FieldWho[]
  work: FieldWork[]
  size: FieldSize
  watch: FieldWatch[]
  /** Sections switched by hand on the last step, against what the answers say. */
  own: Partial<Record<FieldSection, boolean>>
}

const ANSWERS: readonly string[] = [
  ...FIELD_PROFILE_IDS.map((id) => `profile:${id}`), ...FIELD_WHO.map((id) => `who:${id}`),
  ...FIELD_WORK.map((id) => `work:${id}`), ...FIELD_SIZES.map((id) => `size:${id}`),
]
const known = (names: readonly string[]) => (raw: unknown): string[] => Array.isArray(raw) ? names.filter((name) => raw.includes(name)) : []
export const coerceFieldMenuHidden = known(FIELD_MENU_SECTIONS)
export const coerceFieldSetupAnswers = known(ANSWERS)

const zoneWatched = (now: FieldSetupSettings) => now.alertOutOfZone && !now.agentCheckInOutsideZone

/** What the menu shows today. */
export function sectionsNow(now: FieldSetupSettings): Record<FieldSection, boolean> {
  return Object.fromEntries(FIELD_SECTIONS.map((id) => [id, id in FIELD_SWITCHED_SECTIONS
    ? now[FIELD_SWITCHED_SECTIONS[id as FieldSwitchedSection]]
    : !now.fieldMenuHidden.includes(id)])) as Record<FieldSection, boolean>
}

/** What the answers ask for; a section switched by hand keeps the hand. */
export function sectionsOf(state: FieldSetupState, now: FieldSetupSettings): Record<FieldSection, boolean> {
  const does = (work: FieldWork) => state.work.includes(work)
  const zone = state.watch.includes("zone")
  return {
    tasks: does("task"),
    planograms: does("shelf"),
    merchandising: does("merch"),
    promotions: does("promo"),
    contacts: state.who.includes("med"),
    products: does("present"),
    // A page of alerts goes only when nothing raises them.
    alerts: zone === zoneWatched(now) ? now.alertOutOfZone || now.alertLongBreak : zone,
    photos: does("photo") || does("shelf"),
    operations: state.size === "big",
    analytics: state.size !== "small",
    leaderboard: state.watch.includes("rating"),
    activity: state.size === "big",
    ...state.own,
  }
}

/** Where the walk starts. `buttons` is what the visit rule shows on the phone now. */
export function fieldSetupStart(now: FieldSetupSettings, buttons: { photo: boolean; present: boolean }): FieldSetupState {
  const answers = coerceFieldSetupAnswers(now.fieldSetupAnswers)
  const picked = <T extends string>(kind: string, ids: readonly T[]) => ids.filter((id) => answers.includes(`${kind}:${id}`))
  const watch: FieldWatch[] = []
  if (zoneWatched(now)) watch.push("zone")
  if (now.customerEtaLinksEnabled) watch.push("eta")
  if (now.workdayAutoCloseEnabled) watch.push("close")
  const state: FieldSetupState = {
    profile: picked("profile", FIELD_PROFILE_IDS)[0] ?? null, who: picked("who", FIELD_WHO), work: [], size: picked("size", FIELD_SIZES)[0] ?? "mid", watch, own: {},
  }
  if (!state.profile) return state
  const menu = sectionsNow(now)
  if (menu.leaderboard) watch.push("rating")
  const is: Record<FieldWork, boolean> = {
    order: answers.includes("work:order"), photo: buttons.photo, shelf: menu.planograms, merch: menu.merchandising, present: buttons.present, promo: menu.promotions, task: menu.tasks,
  }
  state.work = FIELD_WORK.filter((id) => is[id])
  const asked = sectionsOf(state, now)
  for (const id of FIELD_SECTIONS) if (asked[id] !== menu[id]) state.own[id] = menu[id]
  return state
}

export function pickProfile(state: FieldSetupState, profile: FieldProfile): FieldSetupState {
  const who = [...FIELD_PROFILES[profile]] as FieldWho[]
  return { ...state, profile, who, work: FIELD_WORK.filter((work) => who.some((id) => WORK_OF[id].includes(work))), own: {} }
}

/** Ticking an employee ticks his work; taking him off takes away only what nobody left does. */
export function toggleWho(state: FieldSetupState, id: FieldWho): FieldSetupState {
  const on = !state.who.includes(id)
  const who = FIELD_WHO.filter((one) => one === id ? on : state.who.includes(one))
  const left = (work: FieldWork) => who.some((one) => WORK_OF[one].includes(work))
  const work = FIELD_WORK.filter((one) => {
    // A pharmacy promotion is the representatives' work: without them it is not even asked about.
    if (one === "promo" && !who.includes("med")) return false
    return WORK_OF[id].includes(one) ? on || left(one) : state.work.includes(one)
  })
  return { ...state, who, work }
}

/** Only what differs from today: a walk that changes nothing writes nothing but the answers. */
export function fieldSetupChanges(state: FieldSetupState, now: FieldSetupSettings): Partial<FieldSetupSettings> {
  const next = sectionsOf(state, now), menu = sectionsNow(now)
  const changes: Partial<FieldSetupSettings> = {}
  for (const id of Object.keys(FIELD_SWITCHED_SECTIONS) as FieldSwitchedSection[]) {
    if (next[id] !== menu[id]) changes[FIELD_SWITCHED_SECTIONS[id]] = next[id]
  }
  if (FIELD_MENU_SECTIONS.some((id) => next[id] !== menu[id])) changes.fieldMenuHidden = FIELD_MENU_SECTIONS.filter((id) => !next[id])
  // Agents may not go on filling a page nobody in the office sees.
  if (next.tasks !== menu.tasks) {
    if (now.taskSelfCreate !== next.tasks) changes.taskSelfCreate = next.tasks
    if (now.taskSelfRecurring !== next.tasks) changes.taskSelfRecurring = next.tasks
  }
  const zone = state.watch.includes("zone")
  if (zone !== zoneWatched(now)) {
    if (now.alertOutOfZone !== zone) changes.alertOutOfZone = zone
    if (now.alertLongBreak !== zone) changes.alertLongBreak = zone
    if (now.agentCheckInOutsideZone === zone) changes.agentCheckInOutsideZone = !zone
  }
  const eta = state.watch.includes("eta"), close = state.watch.includes("close")
  if (eta !== now.customerEtaLinksEnabled) changes.customerEtaLinksEnabled = eta
  if (close !== now.workdayAutoCloseEnabled) changes.workdayAutoCloseEnabled = close
  const answers = coerceFieldSetupAnswers([`profile:${state.profile}`, `size:${state.size}`, ...state.who.map((id) => `who:${id}`), ...state.work.map((id) => `work:${id}`)])
  if (answers.join() !== coerceFieldSetupAnswers(now.fieldSetupAnswers).join()) changes.fieldSetupAnswers = answers
  return changes
}

/** An answer changed: a section it speaks of follows the answer again, the other sections switched by hand stay. */
export function answered(before: FieldSetupState, after: FieldSetupState, now: FieldSetupSettings): FieldSetupState {
  const was = sectionsOf({ ...before, own: {} }, now), is = sectionsOf({ ...after, own: {} }, now)
  const own = { ...after.own }
  for (const id of FIELD_SECTIONS) if (was[id] !== is[id]) delete own[id]
  return { ...after, own }
}
