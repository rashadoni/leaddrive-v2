import type { DemoJourneyManifest } from "./journey/types"

/**
 * Whose name the demo carries.
 *
 * A partner sells this product under its own name (owner, 2026-12-21, on
 * biznesdoktoru.az: «убери везде, они хотят от своего имени продвигать мой
 * бренд»), so a person who asked for a demo on the partner's site must not
 * meet «LeadDrive» in the letter, on the page the link opens or in the demo.
 *
 * The brand is the request's `source`: the site it came from
 * (site-partner.ts), written when the request is stored. No second field, and
 * nothing the browser sends can choose it.
 *
 * Three things follow from a partner's brand:
 *   - every text goes through `demoBrandText` — on the server for the letter,
 *     the story and the assistant's answers, and in the page as a last net
 *     (components/demo-center/demo-brand.tsx), so a sentence added to a scene
 *     tomorrow is covered without anyone remembering this file;
 *   - the parts that reach the prospect's own phone or Page from LeadDrive's
 *     numbers and Meta app are off (issue-grant.ts): those accounts are named
 *     LeadDrive and cannot be renamed for one demo;
 *   - recorded lines that name LeadDrive have a second recording
 *     (demo-guide-voice.test.ts fails while one is missing).
 */
export interface DemoBrand {
  /** The request's `source`. */
  readonly id: string
  /** Who sells: the letter's sender, the page's title. */
  readonly company: string
  /** Two letters for the drawing of a screen on the link's page. */
  readonly initials: string
  /** What the product is called. */
  readonly product: string
  readonly site: string
  /** Under public/icons, which the proxy serves without a session. */
  readonly logo: string
}

const DEMO_BRANDS: Readonly<Record<string, DemoBrand>> = {
  "biznesdoktoru.az": {
    id: "biznesdoktoru.az",
    company: "Biznes Doktoru",
    initials: "BD",
    product: "AI CRM",
    site: "biznesdoktoru.az",
    logo: "/icons/partners/biznes-doktoru-icon.png",
  },
}

export const DEMO_BRAND_IDS: readonly string[] = Object.keys(DEMO_BRANDS)

/** The partner whose demo this is; null — LeadDrive's own. */
export function demoBrandOf(source: string | null | undefined): DemoBrand | null {
  return source && Object.prototype.hasOwnProperty.call(DEMO_BRANDS, source) ? DEMO_BRANDS[source] : null
}

const ADDRESS = /(?:https?:\/\/)?(?:(?:app|www)\.)?leaddrive(?:crm\.org|\.az)/giu
const OPERATOR = /«?FANUM»? MMC/gu
// The Azerbaijani case ending comes with the name: «LeadDrive-ın», «LeadDrive CRM-in».
const NAME = /lead\s?drive(?:\s+crm)?(?:-(\p{Ll}+))?/giu

/** The product's name ends in a front vowel («si-ar-em»), so the ending follows it: -ın → -in, -da → -də. */
function frontEnding(ending: string): string {
  return ending.replaceAll("ı", "i").replaceAll("a", "ə").replaceAll("u", "ü")
}

/** `text` as the partner says it. Without a brand — the text itself. */
export function demoBrandText(text: string, brand: DemoBrand | null | undefined): string {
  if (!brand) return text
  return text
    .replace(ADDRESS, brand.site)
    .replace(OPERATOR, `«${brand.company}»`)
    .replace(NAME, (_match, ending?: string) => brand.product + (ending ? `-${frontEnding(ending)}` : ""))
}

/** A plain structure (the story's manifest) with every string as the partner says it. */
export function demoBrandDeep<T>(value: T, brand: DemoBrand | null | undefined): T {
  if (!brand) return value
  if (typeof value === "string") return demoBrandText(value, brand) as T
  if (Array.isArray(value)) return value.map((item) => demoBrandDeep(item, brand)) as T
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, demoBrandDeep(item, brand)])) as T
  }
  return value
}

/**
 * The story a partner's prospect walks: the same steps in the partner's words,
 * without the chapters' clips — those are filmed on LeadDrive's own screens,
 * its logo in every frame.
 */
export function demoBrandStory(manifest: DemoJourneyManifest, brand: DemoBrand | null | undefined): DemoJourneyManifest {
  if (!brand) return manifest
  const said = demoBrandDeep(manifest, brand)
  return {
    ...said,
    capabilities: { ...said.capabilities, video: false },
    sections: said.sections.map((section) => ({ ...section, intro: undefined })),
  }
}
