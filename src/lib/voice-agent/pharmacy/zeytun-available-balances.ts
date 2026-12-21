import { createHash } from "node:crypto"
import { performance } from "node:perf_hooks"
import { TextDecoder } from "node:util"
import { z } from "zod"

import { PharmacyOrderError } from "./contracts"
import { PharmacyNameSearch } from "./name-search"
import { itemFormOfKind } from "./spoken-forms"
import { assortmentExtras, productSound, type ProductSound } from "./zeytun-assortment-ranking"
import { formKey, innKey, parseSubstituteRequest, sameStrength, strengthOf, SUBSTITUTE_PREFIX } from "./zeytun-substitutes"
import { NEW_GOODS_PREFIX, ZeytunNewGoods } from "./zeytun-new-goods"
import { productLeads, PROMOTIONS_PREFIX, ZeytunPromotions } from "./zeytun-promotions"

export const ZEYTUN_BALANCES_MAX_BYTES = 25 * 1024 * 1024
const text = z.string().trim().max(512)
const guid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
  .transform((value) => value.toLowerCase())
const productGuid = guid.refine((value) => value !== "00000000-0000-0000-0000-000000000000")
function decimal(scale: number) {
  return z.number().finite().nonnegative().max(1_000_000_000)
    .refine((value) => Number(value.toFixed(scale)) === value)
    // Preserve the observed decimal value; never do price arithmetic in floats.
    .transform((value) => value.toFixed(scale).replace(/\.?0+$/, ""))
}
const reference = z.object({ Наименование: text, Guid: guid })
const rowSchema = z.object({
  Номенклатура: z.object({
    Наименование: text.min(1), НаименованиеАз: text,
    Guid: productGuid, Номер: text.min(1),
    БазоваяЕдиницаИзмерения: text.min(1),
    КолУпак: z.number().int().positive().max(1_000_000),
    Психотропное: z.boolean(), Сильнодействующее: z.boolean(), Дефектура: z.boolean(),
    РеферентныйПрепарат: z.boolean(), РекламнаяАкция: z.boolean(),
    ДействительноС: z.string().regex(/^\d{8}$/), ДействительноДо: z.string().regex(/^\d{8}$/),
    Купи: z.number().int().nonnegative().max(1_000_000),
    Получи: z.number().int().nonnegative().max(1_000_000),
    ВидНоменклатуры: reference, ОтделениеСклада: reference,
    ФармакологическиеНаименования: reference,
    МассивШтрихкодов: z.array(z.object({ ТипШтрихкода: text, Штрихкод: text })).max(100),
    // Since 2026-12-14: every batch of the product, in each of its rows. Taken as it comes (batchTotal).
    МассивСроков: z.unknown().optional(),
  }),
  Количество: decimal(6), Цена: decimal(4), РеферентЦена: decimal(4).optional(),
  // Owner's client, 2026-11-30: «когда спрашивают срок годности, чтоб отвечал ИИ». Asked for as one field
  // (docs/zeytun-1c-expiry-request.md); 1C sends the batches instead (nearestExpiry), and this stays for a feed
  // without them. Taken as it comes: a date written another way than asked
  // must cost the line the date, never the catalog (a row that fails this schema refuses the whole feed).
  СрокГодности: z.unknown().optional(),
})
// The rows are checked one by one while the feed is built (rowSchema), so a
// slice of the work can stop between them; the envelope is checked first.
const responseSchema = z.object({
  code: z.literal(0),
  data: z.object({ goods: z.array(z.unknown()).min(1).max(50_000) }),
})
const contextSchema = z.strictObject({
  organizationId: z.string().trim().min(1).max(128),
  observedAt: z.iso.datetime({ offset: true }),
  source: z.enum(["attachment", "live"]),
})
export type ZeytunBalancesContext = z.infer<typeof contextSchema>
export const zeytunBalanceQuerySchema = z.strictObject({
  text: text.min(1).max(240).optional(),
  externalId: productGuid.optional(),
  itemCode: text.min(1).optional(),
  barcode: text.min(1).optional(),
}).refine((value) => Object.values(value).filter((item) => item !== undefined).length === 1)

type WireRow = z.infer<typeof rowSchema>
/** 1C shows a pharmacy at most this much of a product, however much there is. */
const STOCK_SHOWN_MAX = 100
/** Rows of one feed that may be left out, unreadable or at odds with another row of the product; more refuses it. */
const LEFT_OUT_SHARE = 0.01

/**
 * The product's stock over its batches, as much of it as 1C shows; null without a readable list.
 *
 * On 2026-12-14 1C's programmer added the batches with their expiry dates, and with them the feed began to
 * write a row per batch: 11 024 rows for 8 917 products, alike in everything but `Количество`, which is now one
 * batch's. Two batches of one size share a row («Дуаслор»: 3 and 3, one row of 3), so the rows cannot be added
 * up; the list of batches can. On products in one row it gives 1C's own figure (7 306 of 7 322; the other 16
 * are exactly such pairs).
 */
function batchTotal(batches: unknown): number | null {
  if (!Array.isArray(batches) || !batches.length) return null
  let total = 0
  for (const batch of batches) {
    const quantity = (batch as { Количество?: unknown } | null)?.Количество
    if (typeof quantity !== "number" || !Number.isFinite(quantity) || quantity < 0) return null
    total += quantity
  }
  return Math.min(STOCK_SHOWN_MAX, Number(total.toFixed(6)))
}

/** The calendar day, in Baku, of a moment. */
const bakuDay = (moment: string) => new Date(Date.parse(moment) + 4 * 3_600_000).toISOString().slice(0, 10)
/**
 * The earliest expiry among the product's batches that is still ahead: the one a pharmacy is shipped first.
 * A batch past its date is passed over (2026-12-14: six products have one beside good ones, «Сиафен» nothing
 * else), and so is a batch without a date; with no other batch there is nothing to say, and a manager confirms.
 */
function nearestExpiry(batches: unknown, today: string): string | null {
  if (!Array.isArray(batches)) return null
  let nearest: string | null = null
  for (const batch of batches) {
    const { Количество: quantity, СрокГодности: written } = (batch ?? {}) as { Количество?: unknown; СрокГодности?: unknown }
    const day = typeof written === "string" ? /^(\d{4}-\d{2}-\d{2})(?:T|$)/.exec(written)?.[1] : undefined
    if (day && day > today && (typeof quantity !== "number" || quantity > 0) && (nearest === null || day < nearest)) nearest = day
  }
  return nearest
}
const more = (reported: string, other: number | string | null) =>
  other !== null && Number(other) > Number(reported) ? String(other) : reported
function mapRow(row: WireRow, today: string) {
  const item = row.Номенклатура
  return {
    externalId: item.Guid, itemCode: item.Номер,
    name: item.Наименование, nameAz: item.НаименованиеАз || null,
    baseUnitAsReported: item.БазоваяЕдиницаИзмерения,
    packQuantityAsReported: item.КолУпак,
    quantityAsReported: more(row.Количество, batchTotal(item.МассивСроков)),
    // The nearest expiry among the batches in stock (catalogExpiry reads it); null — not reported.
    expiryAsReported: item.МассивСроков !== undefined ? nearestExpiry(item.МассивСроков, today) : typeof row.СрокГодности === "string" && row.СрокГодности.length <= 40 ? row.СрокГодности : null,
    priceAsReported: row.Цена,
    referencePriceAsReported: row.РеферентЦена ?? null,
    currency: null,
    category: { id: item.ВидНоменклатуры.Guid, name: item.ВидНоменклатуры.Наименование },
    warehouseSection: { id: item.ОтделениеСклада.Guid, name: item.ОтделениеСклада.Наименование },
    pharmacologicalName: item.ФармакологическиеНаименования.Наименование || null,
    // The supplied export contains empty barcode slots. Keep the SKU, but
    // never index an empty code or pretend that it identifies a product.
    barcodes: item.МассивШтрихкодов.filter((entry) => entry.Штрихкод.length > 0)
      .map((entry) => ({ type: entry.ТипШтрихкода, value: entry.Штрихкод })),
    omittedEmptyBarcodeCount: item.МассивШтрихкодов.filter((entry) => !entry.Штрихкод).length,
    sourceFlags: {
      psychotropic: item.Психотропное, potent: item.Сильнодействующее,
      defectura: item.Дефектура, referenceProduct: item.РеферентныйПрепарат,
    },
    promotionAsReported: {
      enabled: item.РекламнаяАкция, buy: item.Купи, get: item.Получи,
      // Sentinel/format are preserved; these dates do not date the stock feed.
      validFromRaw: item.ДействительноС, validToRaw: item.ДействительноДо,
    },
    // Full names and categories are discovery labels, not verified identity slots.
    identityVerified: false as const,
    quantityUnitVerified: false as const,
    customerPriceVerified: false as const,
    requiresOperatorReview: true as const,
  }
}
export type ZeytunBalanceCandidate = ReturnType<typeof mapRow>
/** Everything a product's rows must agree in: all but the quantity and the date of the one batch. */
const product = (item: ZeytunBalanceCandidate) => JSON.stringify({ ...item, quantityAsReported: null, expiryAsReported: null })

/**
 * The parts of a feed label that name the maker and country, not the product:
 * "Адефа № 30 (Таблетки) (Pharmex Rom Industry Srl) (Румыния)" — the last two
 * groups when there are three or more — and "… \*Sopharma Asc , Bolqarıstan\*".
 * Searched like any word, they weigh less than the name (name-search.ts).
 */
function sourceParts(label: string): string[] {
  const groups = [...label.matchAll(/\(([^()]*)\)/gu)].map((match) => match[1])
  const starred = [...label.matchAll(/\\\*([\s\S]*?)\\\*/gu)].map((match) => match[1])
  return [...(groups.length >= 3 ? groups.slice(-2) : []), ...starred]
}

/**
 * One product as several makers write it: the label without its maker and country ("Диклофенак 75мг 3 мл № 5
 * (Ампулы)"), or null when the label names no maker.
 */
function productWithoutMaker(label: string): string | null {
  const groups = [...label.matchAll(/\(([^()]*)\)/gu)]
  if (groups.length < 3) return null
  return label.slice(0, groups.at(-2)!.index).replace(/\s+/gu, " ").trim().toLowerCase() || null
}

function makersOf(item: { name: string; nameAz: string | null }) {
  return { name: sourceParts(item.name), nameAz: item.nameAz ? sourceParts(item.nameAz) : [] }
}

/** Work between two yields of a build; a call waiting on the web process waits at most about this. */
const BUILD_SLICE_MS = 15
const DEFERRED = Symbol("deferred")

/**
 * Search-only feed. It deliberately cannot satisfy PharmacyCatalog's complete
 * snapshot contract or authorize a quote, reserve, substitution or order.
 * A replacement is constructed completely before the caller swaps its cache.
 */
export class ZeytunAvailableBalances {
  private context!: ZeytunBalancesContext
  private version!: string
  private byteLength!: number
  private leftOutRowCount = 0
  private readonly items = new Map<string, ZeytunBalanceCandidate>()
  private readonly codes = new Map<string, Set<string>>()
  private readonly barcodes = new Map<string, Set<string>>()
  private readonly names = new PharmacyNameSearch(true)
  private readonly sounds = new Map<string, ProductSound>()
  /** 1C's active substance (INN) → items, for substitutes only. */
  private readonly substances = new Map<string, Set<string>>()
  /** Items with a "buy N, get M" promotion, for `promotions:` only. */
  private readonly promotions = new ZeytunPromotions()
  /** The newest product cards, for `new goods:` only. */
  private readonly newGoods = new ZeytunNewGoods()
  /** The same product from other makers, by productWithoutMaker: only products more than one maker sells. */
  private readonly makers = new Map<string, string[]>()

  constructor(payload: string | Uint8Array, context: ZeytunBalancesContext, deferred?: typeof DEFERRED) {
    if (deferred === DEFERRED) return
    const steps = this.ingest(payload, context)
    while (!steps.next().done) continue
  }

  /**
   * The same feed, built on the thread that answers requests without holding
   * it. 2026-10-28 on prod: Zeytun's 14 MB feed took 3.2 s to build, 2.9 s of
   * it the name index, and for those seconds the web process answered nothing
   * (a 7 s gap in nginx's log during the deploy's line warm-up, 3.5 s for the
   * station's call-lifecycle request). Built a slice at a time, the longest
   * hold is the feed's decode or JSON.parse, each one step: 149 ms there.
   */
  static async build(payload: string | Uint8Array, context: ZeytunBalancesContext, sliceMs = BUILD_SLICE_MS) {
    const feed = new ZeytunAvailableBalances(payload, context, DEFERRED)
    const steps = feed.ingest(payload, context)
    for (let sliceStart = performance.now(); !steps.next().done;) {
      if (performance.now() - sliceStart < sliceMs) continue
      await new Promise<void>((resolve) => setImmediate(resolve))
      sliceStart = performance.now()
    }
    return feed
  }

  /** Builds this feed, yielding after each step: decode, parse, and every row. */
  private *ingest(payload: string | Uint8Array, context: ZeytunBalancesContext): Generator<void, void> {
    const checkedContext = contextSchema.safeParse(context)
    if (!checkedContext.success) throw new PharmacyOrderError("invalid_catalog")
    this.context = checkedContext.data
    this.byteLength = typeof payload === "string" ? Buffer.byteLength(payload, "utf8") : payload.byteLength
    if (this.byteLength === 0 || this.byteLength > ZEYTUN_BALANCES_MAX_BYTES) {
      throw new PharmacyOrderError("invalid_catalog")
    }
    let json: string, data: unknown
    try { json = typeof payload === "string" ? payload : new TextDecoder("utf-8", { fatal: true }).decode(payload) }
    catch { throw new PharmacyOrderError("invalid_catalog") }
    yield
    try { data = JSON.parse(json.replace(/^\uFEFF/, "")) }
    catch { throw new PharmacyOrderError("invalid_catalog") }
    yield
    const parsed = responseSchema.safeParse(data)
    if (!parsed.success) throw new PharmacyOrderError("invalid_catalog")
    this.version = createHash("sha256").update(payload).digest("hex")
    const { goods } = parsed.data.data
    // One odd row must not cost the line its catalog: 2026-12-14 the first repeated product refused all 8 917.
    const odd = () => {
      if (++this.leftOutRowCount > goods.length * LEFT_OUT_SHARE) throw new PharmacyOrderError("invalid_catalog")
    }
    const disputed = new Set<string>(), today = bakuDay(this.context.observedAt)
    for (const wire of goods) {
      const row = rowSchema.safeParse(wire)
      if (!row.success) odd()
      else {
        const item = mapRow(row.data, today), known = this.items.get(item.externalId)
        if (!known) this.items.set(item.externalId, item)
        // Another batch of the product: the larger figure, which is the batches' total when 1C lists them.
        else if (product(known) === product(item)) known.quantityAsReported = more(known.quantityAsReported, item.quantityAsReported)
        // Two prices or two names for one product: nobody can say which is right.
        else { disputed.add(item.externalId); odd() }
      }
      yield
    }
    for (const externalId of disputed) this.items.delete(externalId)
    if (!this.items.size) throw new PharmacyOrderError("invalid_catalog")
    for (const item of this.items.values()) {
      const form = itemFormOfKind(item.category.name)
      this.names.add(item.externalId, item.name, sourceParts(item.name), form)
      if (item.nameAz) this.names.add(item.externalId, item.nameAz, sourceParts(item.nameAz), form)
      this.addLookup(this.codes, item.itemCode, item.externalId)
      for (const barcode of item.barcodes) this.addLookup(this.barcodes, barcode.value, item.externalId)
      // Pharmacological names are not aliases: one substance can have many SKUs.
      // They are searched only by an explicit substitute request.
      if (item.pharmacologicalName && innKey(item.pharmacologicalName)) this.addLookup(this.substances, innKey(item.pharmacologicalName), item.externalId)
      this.promotions.add(item, makersOf(item))
      this.newGoods.add(item)
      const one = productWithoutMaker(item.name)
      if (one) this.makers.set(one, [...(this.makers.get(one) ?? []), item.externalId])
      yield
    }
    for (const [one, ids] of this.makers) if (ids.length < 2) this.makers.delete(one)
  }

  summary(organizationId: string) {
    this.assertScope(organizationId)
    const items = [...this.items.values()]
    return {
      version: this.version, ...this.context, byteLength: this.byteLength, itemCount: items.length, leftOutRowCount: this.leftOutRowCount,
      missingAzNameCount: items.filter((item) => !item.nameAz).length,
      fractionalQuantityCount: items.filter((item) => item.quantityAsReported.includes(".")).length,
      zeroPriceCount: items.filter((item) => item.priceAsReported === "0").length,
      flaggedRestrictionCount: items.filter((item) => item.sourceFlags.psychotropic || item.sourceFlags.potent).length,
      omittedEmptyBarcodeCount: items.reduce((sum, item) => sum + item.omittedEmptyBarcodeCount, 0),
      coverage: "unverified" as const, sourceGeneratedAt: null,
      canSubmitTo1c: false as const,
    }
  }

  /** Every item by its labels, for the list of sold-out products (zeytun-departed-items.ts). */
  labels(organizationId: string) {
    this.assertScope(organizationId)
    return [...this.items.values()].map((item) => ({ externalId: item.externalId, itemCode: item.itemCode, name: item.name,
      nameAz: item.nameAz, baseUnitAsReported: item.baseUnitAsReported }))
  }

  /**
   * `now` dates a `promotions:` request (Baku day); nothing else reads it.
   * `assortment`: the calling pharmacy's products, most ordered first
   * (zeytun-pharmacy-assortment.ts), for a name search only: those the five
   * lack and the words sound like come as `preferredExtra`
   * (zeytun-assortment-ranking.ts). The five are the same with it or without.
   * `typed`: the text was written, not said (name-search.ts SearchOptions).
   */
  search(organizationId: string, query: unknown, now = Date.now(),
    /** `limit`: candidates returned — five for the line's ear, more for a list read on a screen. */
    options: { assortment?: { ordered: readonly string[] } | null; within?: number; margin?: number; typed?: boolean; limit?: number } = {}) {
    this.assertScope(organizationId)
    const parsed = zeytunBalanceQuerySchema.safeParse(query)
    if (!parsed.success) throw new PharmacyOrderError("invalid_request")
    const request = parsed.data
    let ids: string[], extra: string[] = []
    if (request.externalId) ids = this.items.has(request.externalId) ? [request.externalId] : []
    else if (request.itemCode) ids = [...(this.codes.get(request.itemCode) ?? [])]
    else if (request.barcode) ids = [...(this.barcodes.get(request.barcode) ?? [])]
    else if (SUBSTITUTE_PREFIX.test(request.text!)) ids = this.substitutes(request.text!)
    else if (PROMOTIONS_PREFIX.test(request.text!)) ids = this.promotions.find(request.text!, now, (filter) => this.closestLeads(filter))
    else if (NEW_GOODS_PREFIX.test(request.text!)) ids = this.newGoods.find()
    else {
      if (options.assortment?.ordered.length) {
        const rows = this.names.rank(request.text!, { typed: options.typed })
        ids = rows.map((row) => row.id)
        extra = assortmentExtras(request.text!, rows.slice(0, 5), options.assortment.ordered, (id) => this.soundOf(id), options.within, undefined, options.margin)
      } else ids = this.names.find(request.text!, { typed: options.typed })
    }
    return {
      catalogVersion: this.version, observedAt: this.context.observedAt, source: this.context.source,
      sourceGeneratedAt: null, coverage: "unverified" as const,
      status: ids.length ? "candidates_only" as const : "not_found_in_snapshot" as const,
      candidateCount: ids.length,
      candidates: ids.slice(0, options.limit ?? 5).map((id) => structuredClone(this.items.get(id)!)),
      // Call e92a3909 (TS-1019, 2026-12-15): «Dikloberl» returned Diclofenac ampoules from China and the Serbian
      // gel, and the agent, asked «Hemofarm Serbiya var?», said the Serbian ampoule was not there — it was, one
      // place lower. A returned product's other makers come after the five, so a list never hides that one exists.
      ...this.otherMakers(ids, options.limit ?? 5),
      // Only when the pharmacy's list adds something: otherwise the result has no such field.
      ...(extra.length ? { preferredExtra: extra.map((id) => structuredClone(this.items.get(id)!)) } : {}),
      canResolveIdentity: false as const, canSubmitTo1c: false as const,
    }
  }

  /** The returned products' other makers the first `shown` lack, in the order the search ranks them; absent when none. */
  private otherMakers(ids: readonly string[], shown: number): { otherMakers?: ZeytunBalanceCandidate[] } {
    const first = ids.slice(0, shown), extra: string[] = []
    for (const id of first) {
      const one = productWithoutMaker(this.items.get(id)!.name)
      for (const other of (one && this.makers.get(one)) || []) if (!first.includes(other) && !extra.includes(other)) extra.push(other)
    }
    const rank = new Map(ids.map((id, index) => [id, index]))
    extra.sort((a, b) => (rank.get(a) ?? ids.length) - (rank.get(b) ?? ids.length))
    return extra.length ? { otherMakers: extra.map((id) => structuredClone(this.items.get(id)!)) } : {}
  }

  /**
   * Items with the same active substance, strength and form as asked
   * (`substitute: INN; strength; form`; every known form when the form is
   * left out). Never a psychotropic, potent or out-of-stock item. Without a
   * substance or a strength it finds nothing.
   */
  private substitutes(text: string): string[] {
    const request = parseSubstituteRequest(text)
    if (!request) return []
    return [...(this.substances.get(request.inn) ?? [])].filter((id) => {
      const item = this.items.get(id)!
      if (item.sourceFlags.psychotropic || item.sourceFlags.potent || item.sourceFlags.defectura) return false
      if (request.form ? formKey(item.category.name) !== request.form : !formKey(item.category.name)) return false
      const strength = strengthOf(item.name) ?? (item.nameAz ? strengthOf(item.nameAz) : null)
      return strength !== null && sameStrength(strength, request.strength)
    })
  }

  /** The name the catalog's product closest to a word goes by, for a misheard `promotions:` filter. */
  private closestLeads(filter: string): Set<string> {
    const top = this.names.find(filter)[0]
    const item = top === undefined ? undefined : this.items.get(top)
    return item ? productLeads(item, makersOf(item)) : new Set()
  }

  /** A product as the pharmacy's list compares it, worked out once per product; null when the catalog lacks it. */
  private soundOf(id: string): ProductSound | null {
    const known = this.sounds.get(id)
    if (known) return known
    const item = this.items.get(id)
    if (!item) return null
    const sound = productSound(item)
    this.sounds.set(id, sound)
    return sound
  }

  private assertScope(organizationId: string): void {
    if (organizationId !== this.context.organizationId) throw new PharmacyOrderError("tenant_mismatch")
  }

  private addLookup(index: Map<string, Set<string>>, key: string, id: string): void {
    const values = index.get(key) ?? new Set<string>()
    values.add(id)
    index.set(key, values)
  }
}
