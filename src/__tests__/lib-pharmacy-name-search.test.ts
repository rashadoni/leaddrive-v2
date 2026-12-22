import { describe, expect, it } from "vitest"
import { PharmacyNameSearch, spokenWordsApart } from "@/lib/voice-agent/pharmacy/name-search"
import { createSpokenForms, formScore, itemStrengths, spokenStrengths, type SpokenForms } from "@/lib/voice-agent/pharmacy/spoken-forms"

// Labels copied in shape from the Zeytun feed (2026-10-23 live probe): the
// medicine shares its form word with hundreds of other items, and speech
// recognition delivers "Noşpa" for No-şpa and "Ketanol" for Ketonal.
const FEED: Array<[string, string]> = [
  ["nospa-amp", "No-şpa 2ml 40 mq № 25( drotaverin) (Ampula) (Sanofi Aventis) (Macarıstan)"],
  ["nospa-forte", "No-şpa forte 80 mq № 24 (Drotaverine) /*qutu/* \\*Xinoin, Macarıstan\\*"],
  ["ketonal-amp", "Ketonal 2 ml № 10  /*qutu/*  \\*LEK ,Sloveniya\\*"],
  ["ketonal-krem", "Ketonal 30 qr (Krem) (LEK) (Sloveniya)"],
  ["flax-oil", "Масло семян льна(Ketan toxumu yagi)(Zeyerek yagi) 100 ml (Yağ) (Biola) (Azərbaycan)"],
  ["retinol", "Artshine Retinol 0,5% 30 ml (Serum) (Vitamin Grup) (Türkiyə)"],
  ["diklofenak-sam", "Diklofenak 100 mq № 10 (Şam) (Farmaprim) (Moldova)"],
  ["diklofenak-gel", "Diklofenak 40 qr (Gel) (Hemopharma) (Serbiya)"],
  ["nimesil", "Nimesil 100 mq № 30 /*qutu/* \\* Berlin-Chemie ,Almaniya\\*"],
  ["persen", "Persen forte № 20 /*qutu/*  \\*Lek Farmasyutikals DD.Sloveniya\\*"],
]
for (let i = 0; i < 40; i++) FEED.push([`ampoule-${i}`, `Preparat${String.fromCharCode(97 + (i % 26))}${i} 1 qr № 1 (Ampula) (Firma) (Ölkə)`])

function search() {
  const index = new PharmacyNameSearch(true)
  for (const [id, label] of FEED) index.add(id, label)
  return index
}

describe("PharmacyNameSearch word ranking for spoken requests", () => {
  it("puts the named medicine above every other item sharing its form word", () => {
    const top = search().find("Noşpa ampula").slice(0, 2)
    expect(top).toEqual(["nospa-amp", "nospa-forte"])
    expect(search().find("No-şpa ampula")[0]).toBe("nospa-amp")
  })

  it("finds a hyphenated name spoken without the hyphen", () => {
    expect(search().find("Noşpa").slice(0, 2).sort()).toEqual(["nospa-amp", "nospa-forte"])
  })

  it("reads a misheard name as the closest catalog spelling, not a rarer or shorter one", () => {
    const top = search().find("Ketanol").slice(0, 2).sort()
    expect(top).toEqual(["ketonal-amp", "ketonal-krem"])
  })

  it("lets quantity words decide nothing", () => {
    const top = search().find("Ketanol üç qutu").slice(0, 2).sort()
    expect(top).toEqual(["ketonal-amp", "ketonal-krem"])
  })

  it("keeps a misheard form word harmless when the name is right", () => {
    expect(search().find("Diklofenak axşamı 100 mq")[0]).toBe("diklofenak-sam")
    expect(search().find("Diklofenak şam 100 mq")[0]).toBe("diklofenak-sam")
  })

  it("treats Azerbaijani letters and their Latin digraphs as one sound", () => {
    // 2026-10-23 live call: "No-şpa" was transcribed "Moshpa", "Ketonal" "Ketenal".
    expect(search().find("Moshpa ampula")[0]).toBe("nospa-amp")
    expect(search().find("Ketenal").slice(0, 2).sort()).toEqual(["ketonal-amp", "ketonal-krem"])
  })

  it("gives short words no spelling slack", () => {
    // "gel" must not reach "gal", "bel", ... by one edit.
    expect(search().find("Diklofenak gel")[0]).toBe("diklofenak-gel")
  })

  it("leaves whole-label search unchanged when words are not indexed", () => {
    const index = new PharmacyNameSearch()
    for (const [id, label] of FEED) index.add(id, label)
    expect(index.find("Noşpa ampula")).not.toContain("ketonal-amp")
    expect(index.find("Ketonal 30 qr (Krem) (LEK) (Sloveniya)")[0]).toBe("ketonal-krem")
  })

  // Live call 2026-10-28: "Adefa" found nothing. Two of three Zeytun feed
  // names are Cyrillic only; the caller's words arrive in Azerbaijani Latin.
  it("finds a Cyrillic-only feed name from the caller's Latin spelling", () => {
    const index = search()
    index.add("adefa", "Адефа № 30 (Таблетки) (Pharmex Rom Industry Srl) (Румыния)")
    index.add("adzhisept", "Аджисепт ананас № 24 (Пастилки) (AGİO PHARMACEUTİCALS LTD,) (Индия)")
    index.add("glukoza", "Глюкоза 5% 200 мл (Раствор) (Новофарм) (Украина)")
    index.add("shalfey", "Шалфей № 20 (Пастилки) (Натур Продукт) (Нидерланды)")
    expect(index.find("Adefa")[0]).toBe("adefa")
    expect(index.find("Adefa otuzluq tablet")[0]).toBe("adefa")
    // Owner's call 2026-10-29: recognition heard "Adexa", "Adelfa", "Ədəfa".
    expect(index.find("Adexa")[0]).toBe("adefa")
    expect(index.find("Adelfa")[0]).toBe("adefa")
    expect(index.find("Ədəfa")[0]).toBe("adefa")
    expect(index.find("Acisept ananas")[0]).toBe("adzhisept")
    expect(index.find("Ajisept")[0]).toBe("adzhisept")
    expect(index.find("Qlükoza")[0]).toBe("glukoza")
    expect(index.find("Şalfey")[0]).toBe("shalfey")
    expect(index.find("Shalfey")[0]).toBe("shalfey")
    // The Latin feed is ranked as before.
    expect(index.find("Ketanol").slice(0, 2).sort()).toEqual(["ketonal-amp", "ketonal-krem"])
  })

  // Line stand 2026-12-10 (TS-1014's products): Ksinokard was heard as "Xenokart" / "Xenocard" and not found.
  it("reads a Latin x before a vowel as ks too, and keeps Azerbaijani x", () => {
    const index = search()
    index.add("ksinokard", "Ксинокард № 30 (Таблетки) (SIA Pristine) (Латвия)")
    index.add("venakard", "Венакард № 30 (Капсулы) (Aktif Life) (Турция)")
    index.add("xolosas", "Холосас 300 мл (Сироп) (Здоровье) (Россия)")
    index.add("kolosar", "Колосар-Денк 100 мг № 28 (Таблетки) (Denk Pharma) (Германия)")
    expect(index.find("Xenokart")[0]).toBe("ksinokard")
    expect(index.find("Xenocard tabletka")[0]).toBe("ksinokard")
    expect(index.find("Ksenokart")[0]).toBe("ksinokard")
    expect(index.find("Xolosas")[0]).toBe("xolosas")
  })

  // Call 5a000669 (pharmacy 443, 2026-12-22): "Nosmax sprey" found nothing while "Nosmaks sprey" came first. 1C writes
  // a brand's "x" as «кс»; of the feed's 635 such names, written with "x" 141 were not among the five candidates.
  it("reads a Latin x inside a word and at its end as ks too", () => {
    const index = search()
    index.add("nosmaks", "Носмакс 25 мл (Спрей) (Altug Medikal) (Турция)")
    index.add("nose-frida", "Аспиратор «NOSE FRIDA» в пластиковой упаковке (Frida) (Швеция)")
    index.add("novopassit", "Ново-пассит 200 мг № 10 (Таблетки) (Teva) (Чехия)")
    index.add("plaviks", "Плавикс 75 мг № 28 (Таблетки) (Sanofi) (Франция)")
    index.add("maksikold", "Максиколд № 10 (Таблетки) (Фармстандарт) (Россия)")
    index.add("bronxomunal", "Бронхо-мунал П 3,5 мг № 10 (Капсулы) (Sandoz) (Словения)")
    index.add("bronksol", "Бронксол 100 мл (Сироп) (Biofarma) (Турция)")
    index.add("xlorofillipt", "Хлорофиллипт 20 мл (Спрей) (Вифитех) (Россия)")
    expect(index.find("Nosmax sprey")[0]).toBe("nosmaks")
    expect(index.find("Nosmax")[0]).toBe("nosmaks")
    expect(index.find("Nosmaks sprey")[0]).toBe("nosmaks")
    expect(index.find("Plavix 75")[0]).toBe("plaviks")
    expect(index.find("Maxicold")[0]).toBe("maksikold")
    // Written, not said: the same reading.
    expect(index.find("nosmax", { typed: true })[0]).toBe("nosmaks")
    // Azerbaijani "x" is still «х»: the name written that way comes before the one the other reading finds.
    expect(index.find("Bronxomunal")[0]).toBe("bronxomunal")
    expect(index.find("Bronxo-munal kapsul")[0]).toBe("bronxomunal")
    expect(index.find("Bronxol sirop")[0]).toBe("bronksol")
    expect(index.find("Xlorofillipt sprey")[0]).toBe("xlorofillipt")
  })

  it("measures a word and its other reading of x as one word", () => {
    expect(spokenWordsApart("nosmax", "носмакс")).toBe(0)
    expect(spokenWordsApart("носмакс", "nosmax")).toBe(0)
    expect(spokenWordsApart("plavix", "plaviks")).toBe(0)
    expect(spokenWordsApart("xenokart", "ксинокард")).toBeLessThanOrEqual(0.2)
    // «х» stays itself, and an "x" at the start before a consonant has one reading.
    expect(spokenWordsApart("bronxo", "бронхо")).toBe(0)
    expect(spokenWordsApart("xlor", "kslor")).toBeGreaterThan(0)
    // Nothing else comes closer: f and x are still alike sounds, half an edit apart.
    expect(spokenWordsApart("adefa", "adexa")).toBeCloseTo(0.1)
    expect(spokenWordsApart("nosmax", "novopassit")).toBeGreaterThan(0.3)
  })

  // Owner, 2026-11-03: "товаров 9к" — a rule for every name, not a fix per
  // product. Sounds a phone line swaps cost half a letter; measured on the
  // whole feed by scripts/zeytun-line/search-benchmark.ts (alike swap: in the
  // five candidates 95.3% → 99.2%).
  it("hears alike sounds as the same name, and keeps unlike ones apart", () => {
    const index = search()
    index.add("azirag", "Азираг 500 № 3 (Таблетки) (BİODEAL PHARMACEUTICALS PVT LTD) (Индия)")
    index.add("agemo", "Агемо № 30 (Капсулы) (Vefa Ilac Sanayi ve Ticaret Ltd Sti) (Турция)")
    index.add("adzhikold", "Аджиколд № 4 (Таблетки) (AGİO PHARMACEUTİCALS LTD,) (Индия)")
    index.add("azem", "Азем 50 мг № 28 (Таблетки) (Abdi Ibrahim İlaç) (Турция)")
    index.add("azis", "Азис 500 мг № 3 (Таблетки) (Abdi Ibrahim İlaç) (Турция)")
    // Azerbaijani writes «г» as "q"; l/r, k/g and voiced pairs come back swapped.
    expect(index.find("Aqemo")[0]).toBe("agemo")
    expect(index.find("Azilaq")[0]).toBe("azirag")
    expect(index.find("Azirak")[0]).toBe("azirag")
    expect(index.find("Acikolt")[0]).toBe("adzhikold")
    // A four-letter name takes one alike sound, not an unlike one.
    expect(index.find("Azam")[0]).toBe("azem")
    expect(index.find("Azom")).not.toContain("azis")
  })
})

// Plan 4.2 "не тот товар": a pharmacy names one variant as "brand + form (+
// strength)". Measured on Zeytun's whole catalog (search-benchmark.ts
// --forms, 2026-11-05): the asked form first 69.7% → 97.4%; "tablet" 22.9% →
// 99.5%, "paket" 17.4% → 100%, "şam" 58.8% → 100%. Labels copied in shape
// from that snapshot.
// Owner 2026-11-28 («если будут писать как попало — будет ли распознавать»): orders written in
// WhatsApp, measured on the whole feed by scripts/zeytun-line/search-benchmark.ts --typed.
describe("PharmacyNameSearch for written requests (typed)", () => {
  const written = () => {
    const index = search()
    for (const [id, label] of [["bronxolitin", "Бронхолитин 125 мл (Сироп) (Sopharma) (Болгария)"],
      ["citramon", "Цитрамон № 10 (Таблетки) (Дарница) (Украина)"], ["bandaj", "Бандаж послеоперационный (Medtextile)"]] as const) {
      index.add(id, label)
    }
    return index
  }

  // Speech makes neither slip nor shortcut: without `typed` the search answers as before (the scan below checks both).
  it("reads two neighbouring letters typed the other way round as one slip", () => {
    expect(written().find("Nimseil", { typed: true })[0]).toBe("nimesil")
    expect(written().find("Kteonal", { typed: true }).slice(0, 2).sort()).toEqual(["ketonal-amp", "ketonal-krem"])
  })

  it("finds a name from its typed beginning", () => {
    expect(written().find("Diklo", { typed: true }).slice(0, 2).sort()).toEqual(["diklofenak-gel", "diklofenak-sam"])
    expect(written().find("Ketonal", { typed: true }).slice(0, 2).sort()).toEqual(["ketonal-amp", "ketonal-krem"])
  })

  it("reads Russian-style Latin as the Cyrillic name", () => {
    expect(written().find("bronkholitin", { typed: true })[0]).toBe("bronxolitin")
    expect(written().find("tsitramon")[0]).toBe("citramon")
    expect(written().find("bandazh")[0]).toBe("bandaj")
  })

  it("takes the form shortcuts a chat has: tab, kaps, amp, sir", () => {
    expect(written().find("Noşpa amp", { typed: true })[0]).toBe("nospa-amp")
    expect(written().find("Bronxolitin sir", { typed: true })[0]).toBe("bronxolitin")
    expect(written().find("Citramon tab", { typed: true })[0]).toBe("citramon")
  })
})

describe("PharmacyNameSearch: form and strength choose among the brand's own variants", () => {
  function catalog() {
    const index = new PharmacyNameSearch(true)
    index.add("acc-200", "А,Ц,Ц  200 мг № 20 (Шипучие таблетки) (Hexal) (Германия)", [], "effervescent")
    index.add("acc-200", "Asetilsistein 200 mq №20 (fışıldayan tablet) /*qutu/*", [], "effervescent")
    index.add("acc-600", "А,Ц,Ц лонг  600 мг № 10 (Шипучие таблетки) (Hexal) (Германия)", [], "effervescent")
    index.add("acc-600", "Asetilsistein 600 mq №10 (fışıldayan tablet) /*qutu/*", [], "effervescent")
    index.add("dikl-tab", "Диклофенак 50 мг № 20 (Таблетки) (Борисовский ЗМП) (Беларусия)", [], "tablet")
    index.add("dikl-sam", "Диклофенак 100 мг № 10 (Свечи) (Farmaprim) (Moldova)", [], "suppository")
    index.add("dikl-gel", "Диклофенак 1% 40 гр (Гель) (Hemopharma) (Serbiya)", [], "gel")
    index.add("cefekon-50", "Цефекон-Д (1-3мес,) 50 мг № 10 (Свечи) (НижФарм) (Россия)", [], "suppository")
    index.add("cefekon-50", "Parasetamol şam 50 mg №10 /*qutu/* \\*Nijfarm Asc,Rusiya\\*", [], "suppository")
    index.add("cefekon-100", "Цефекон-Д (от3мес до3лет) 100 мг № 10 (Свечи) (НижФарм) (Россия)", [], "suppository")
    index.add("cefekon-100", "Parasetamol  şam 125 mq № 10 /*qutu/*", [], "suppository")
    index.add("para-tab", "Парацетамол 0,5 гр № 20 (Таблетки) (Sopharma ) (Болгария)", [], "tablet")
    index.add("para-tab", "Parasetamol 500 mq № 20 /*qutu/*", [], "tablet")
    index.add("para-syrup", "Парацетамол 120мг/5мл 100 мл (Сироп) (REPLEK FARM) (Македония)", [], "syrup")
    index.add("ketonal-amp", "Кетонал 100 мг/ 2 мл № 10 (Ампулы) (LEK) (Словения)", [], "ampoule")
    index.add("ketonal-amp", "Ketonal 2 ml № 10  /*qutu/*", [], "ampoule")
    index.add("ketonal-krem", "Кетонал 5%  30 гр (Крем) (LEK) (Словения)", [], "cream")
    index.add("ketonal-krem", "Ketonal 30 qr (Krem) (LEK) (Sloveniya)", [], "cream")
    // Cyrillic only: it must still count as Ketonal (the folded spelling is the brand).
    index.add("ketonal-sase", "Кетонал экстра 25 мг № 30 (Саше) (FINE FOODS) (Словения)", [], "sachet")
    index.add("ketanur", "Кетанур Плюс (Selenium Sulfid 2%) 100 мл (Шампунь) (Altuğ Medikal) (Турция)", [], "shampoo")
    index.add("mezim-3500", "Мезим форте  3500 ЕД № 20 (Таблетки) (Berlin-Chemie) (Германия)", [], "tablet")
    index.add("mezim-10000", "Мезим форте 10000 ЕД № 20 (Таблетки) (Berlin-Chemie) (Германия)", [], "tablet")
    index.add("otrivin-drops", "Отривин 0,05% 10 мл (Капли) (Novartis-Farma) (Швейцария)", [], "drops")
    index.add("otrivin-spray", "Отривин 0,1%  10 мл (Спрей) (Novartis-Farma) (Швейцария)", [], "spray")
    index.add("smekta", "Смекта 3 гр № 10 (Саше) (Beaufour Ipsen Pharma) (Франция)", [], "sachet")
    index.add("smekta", "Smekta 3 qr № 10 (DIOSMECTITE) (Saşe) (Beaufour Ipsen Pharma) (Fransa)", [], "sachet")
    for (let i = 0; i < 30; i++) index.add(`other-amp-${i}`, `Препарат${i} 1 мл № 5 (Ампулы) (Firma) (Ölkə)`, [], "ampoule")
    return index
  }

  it("never lets a form word pull another brand above the one named", () => {
    // Before: "tablet" is rare in 1C's names, so the two effervescent ACC came first.
    expect(catalog().find("Diklofenak tablet")[0]).toBe("dikl-tab")
    expect(catalog().find("Diklofenak tablet").slice(0, 3)).not.toContain("acc-200")
    expect(catalog().find("Ketonal ampula")[0]).toBe("ketonal-amp")
    expect(catalog().find("Ketonal ampula").slice(0, 3).every((id) => id.startsWith("ketonal"))).toBe(true)
  })

  it("puts the asked form of the brand first, in any of the words callers use", () => {
    expect(catalog().find("Diklofenak şam")[0]).toBe("dikl-sam")
    expect(catalog().find("Diklofenak geli")[0]).toBe("dikl-gel")
    expect(catalog().find("Diklofenak həb")[0]).toBe("dikl-tab")
    expect(catalog().find("Otrivin damcı")[0]).toBe("otrivin-drops")
    expect(catalog().find("Otrivin sprey")[0]).toBe("otrivin-spray")
    expect(catalog().find("Parasetamol şərbət")[0]).toBe("para-syrup")
    // "paket" is also a count word: as a form it is 1C's sachet.
    expect(catalog().find("Ketonal paket")[0]).toBe("ketonal-sase")
    expect(catalog().find("Ketonal saşe")[0]).toBe("ketonal-sase")
  })

  it("chooses the strength among the brand's variants, and does not read a count as one", () => {
    expect(catalog().find("Parasetamol şam 50")[0]).toBe("cefekon-50")
    expect(catalog().find("Parasetamol şam 125")[0]).toBe("cefekon-100")
    expect(catalog().find("Parasetamol 500")[0]).toBe("para-tab")
    expect(catalog().find("Mezim forte 10000")[0]).toBe("mezim-10000")
    expect(catalog().find("Mezim forte 3500 mq 10 qutu")[0]).toBe("mezim-3500")
    // "10 qutu" is how many, not which: the 10000 variant gains nothing from it.
    expect(catalog().find("Mezim forte 10 qutu")[0]).toBe(catalog().find("Mezim forte")[0])
  })

  it("lets the asked form tip a brand heard almost alike", () => {
    // "Ketanol" sounds closer to Кетанур than to Кетонал; only Ketonal has ampoules.
    expect(catalog().find("Ketanol ampula")[0]).toBe("ketonal-amp")
  })

  it("keeps a form word the name when nothing else is said", () => {
    expect(catalog().find("ampula").slice(0, 5).every((id) => id.includes("amp"))).toBe(true)
  })
})

// The index skips words and labels that cannot score; it must answer exactly
// as the plain scan of every word and label it replaced (2026-10-28: on
// prod's 9 176 items that scan held the web process 0.1-0.9 s a request).
// This is that scan, kept as the definition the index must reproduce.
class ScanSearch {
  private readonly terms = new Map<string, Set<string>>()
  private readonly postings = new Map<string, Set<string>>()
  private readonly sizes = new Map<string, number>()
  private readonly words = new Map<string, { grams: Set<string>; letters: string[]; folded: string[] }>()
  private readonly ids = new Set<string>()
  private readonly fullLabels = new Set<string>()
  private readonly forms = new Map<string, string | null>()
  private readonly amounts = new Map<string, Set<number>>()

  add(id: string, rawName: string): void {
    const name = rawName.normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase()
    this.ids.add(id)
    this.fullLabels.add(name)
    // No kind given: the first label naming a form decides it.
    if (!this.forms.get(id)) this.forms.set(id, scanForms().labelForm(name))
    const amounts = this.amounts.get(id) ?? new Set<number>()
    for (const amount of itemStrengths(name)) amounts.add(amount)
    this.amounts.set(id, amounts)
    const labels = new Set([name])
    for (const said of scanWords(name)) {
      // «Люголя» is also found as «лугола»: the caller says "Lüqol" (name-search.ts softVowelsPlain).
      const plain = said.replace(/(?<=[бвгджзклмнпрстфхцчшщ])[юя]/gu, (vowel) => (vowel === "ю" ? "у" : "а"))
      for (const word of plain === said ? [said] : [said, plain]) {
        labels.add(word)
        if (!this.words.has(word)) this.words.set(word, { grams: scanTrigrams(word), letters: Array.from(word), folded: scanFold(word) })
      }
    }
    for (const label of labels) {
      const existing = this.terms.get(label)
      if (existing) { existing.add(id); continue }
      this.terms.set(label, new Set([id]))
      const grams = scanTrigrams(label)
      this.sizes.set(label, grams.size)
      for (const gram of grams) {
        const terms = this.postings.get(gram)
        if (terms) terms.add(label)
        else this.postings.set(gram, new Set([label]))
      }
    }
  }

  find(rawName: string, typed = false): string[] {
    const name = rawName.normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase()
    if (Array.from(name).length < 3) return [...(this.terms.get(name) ?? [])]
    const grams = scanTrigrams(name), counts = new Map<string, number>()
    for (const gram of grams) for (const term of this.postings.get(gram) ?? []) counts.set(term, (counts.get(term) ?? 0) + 1)
    const whole = new Map<string, number>(), full = new Map<string, number>()
    for (const [term, count] of counts) {
      const score = 2 * count / (grams.size + this.sizes.get(term)!)
      if (this.fullLabels.has(term)) for (const id of this.terms.get(term)!) full.set(id, Math.max(full.get(id) ?? 0, score))
      if (score < 0.3) continue
      for (const id of this.terms.get(term)!) whole.set(id, Math.max(whole.get(id) ?? 0, score))
    }
    // Form and strength words (spoken-forms.ts) choose among the variants of
    // what the other words named; with no other word, they are the name.
    const said = [...new Set(scanWords(name))], spokenForms = scanForms()
    const forms = said.map((word) => spokenForms.formOf(word)).filter((form): form is string => form !== null)
    const named = said.filter((word) => !SCAN_QUANTITY.has(word) && !spokenForms.formOf(word) && !(forms.length && spokenForms.kindOf(word)))
    let spoken: SpokenForms | null = null
    if (named.length) {
      spoken = { forms, kinds: forms.length ? said.map((word) => spokenForms.kindOf(word)).filter((kind): kind is string => kind !== null) : [],
        strengths: spokenStrengths(name, (word) => SCAN_QUANTITY.has(word)) }
      if (!forms.length && !spoken.strengths.length) spoken = null
    }
    const covered = new Map<string, number>(), brands = new Map<string, string>()
    for (const [position, word] of (named.length ? named : said.filter((each) => !SCAN_QUANTITY.has(each))).entries()) {
      const matches = this.matchSpoken(word, typed)
      if (!matches.size) continue
      const [closest] = [...matches].sort(([a, left], [b, right]) => right - left || a.localeCompare(b))[0]
      const weight = Math.log(1 + this.ids.size / this.terms.get(closest)!.size)
      // Per item its best score and the catalog spelling it came from: the brand it was heard as.
      const best = new Map<string, { score: number; spelling: string }>()
      for (const [label, score] of matches) {
        for (const id of this.terms.get(label)!) {
          const value = score * weight, known = best.get(id)
          if (!known) best.set(id, { score: Math.max(0, value), spelling: scanFold(label).join("") })
          else if (value > known.score) best.set(id, { score: value, spelling: scanFold(label).join("") })
        }
      }
      for (const [id, { score, spelling }] of best) {
        covered.set(id, (covered.get(id) ?? 0) + score)
        brands.set(id, `${brands.get(id) ?? ""}${position}:${spelling} `)
      }
    }
    // An item of the asked form counts a tenth more: it tips only brands heard almost alike.
    if (spoken?.forms.length) for (const [id, score] of covered) if (formScore(this.forms.get(id) ?? null, spoken) > 0) covered.set(id, score * 1.1)
    const by = (scores: Map<string, number>, a: string, b: string) => (scores.get(b) ?? 0) - (scores.get(a) ?? 0)
    const order = [...new Set([...whole.keys(), ...covered.keys()])].sort((a, b) => by(covered, a, b) || by(full, a, b) || by(whole, a, b) || a.localeCompare(b))
    if (!spoken) return order
    // Within one brand: the asked form first, then the asked strength; the brand keeps its places.
    const asked = spoken, result = order.slice()
    for (const brand of new Set(brands.values())) {
      const places = order.flatMap((id, at) => (brands.get(id) === brand ? [at] : []))
      const fit = (id: string) => [formScore(this.forms.get(id) ?? null, asked), asked.strengths.some((amount) => this.amounts.get(id)!.has(amount)) ? 1 : 0]
      const ranked = places.map((at) => order[at]).sort((a, b) => fit(b)[0] - fit(a)[0] || fit(b)[1] - fit(a)[1] || order.indexOf(a) - order.indexOf(b))
      places.forEach((place, k) => { result[place] = ranked[k] })
    }
    return result
  }

  // A Latin "x" is «х» in Azerbaijani and «кс» in a brand's own spelling: the word as written and the word with
  // its "x" read as "ks" (at the start only before a vowel), the closer of the two per catalog word, in the
  // words' own order.
  private matchSpoken(word: string, typed: boolean): Map<string, number> {
    const written = this.matchWord(word, typed), read = word.replace(/^x(?=[aeiouyıəöü])|(?<=\p{L})x/gu, "ks")
    if (read === word) return written
    const asKs = this.matchWord(read, typed), result = new Map<string, number>()
    for (const label of this.words.keys()) {
      const score = Math.max(written.get(label) ?? -Infinity, asKs.get(label) ?? -Infinity)
      if (score > -Infinity) result.set(label, score)
    }
    return result
  }

  private matchWord(word: string, typed: boolean): Map<string, number> {
    const grams = scanTrigrams(word), letters = Array.from(word), folded = scanFold(word)
    const slack = scanSlack(folded.length), result = new Map<string, number>()
    for (const [label, entry] of this.words) {
      let shared = 0
      for (const gram of grams) if (entry.grams.has(gram)) shared++
      let score = 2 * shared / (grams.size + entry.grams.size)
      const limit = Math.min(slack, scanSlack(entry.folded.length))
      if (score < 0.5) {
        const distance = scanDistance(folded, entry.folded, limit, typed)
        if (distance <= limit) score = Math.max(score, 1 - distance / (2 * Math.max(folded.length, entry.folded.length)))
      }
      // Written: a word of four letters or more may be the beginning of a longer name.
      if (score < 0.5 && typed && folded.length >= 4 && entry.folded.length > folded.length && entry.folded.join("").startsWith(folded.join(""))) {
        score = 0.5 + 0.3 * folded.length / entry.folded.length
      }
      if (score < 0.5) continue
      let prefix = 0
      while (prefix < 4 && letters[prefix] !== undefined && letters[prefix] === entry.letters[prefix]) prefix++
      result.set(label, score + 0.03 * prefix - 0.03 * Math.abs(letters.length - entry.letters.length))
    }
    return result
  }
}

function scanTrigrams(text: string): Set<string> {
  const characters = Array.from(`  ${text} `), result = new Set<string>()
  for (let i = 0; i + 2 < characters.length; i++) result.add(characters[i] + characters[i + 1] + characters[i + 2])
  return result
}

// In half letters: a swap between sounds that sound alike costs 1, any other edit 2.
const SCAN_ALIKE = ["kg", "dt", "bp", "vfxh", "sz", "cj", "lr", "mn", "ae", "ou", "iy"]
const scanSound = (letter: string) => SCAN_ALIKE.find((group) => group.includes(letter)) ?? letter
function scanDistance(left: string[], right: string[], limit: number, transpose = false): number {
  if (2 * Math.abs(left.length - right.length) > limit) return limit + 1
  let before: number[] = [], previous = Array.from({ length: right.length + 1 }, (_, i) => 2 * i)
  for (let i = 1; i <= left.length; i++) {
    const current = [2 * i]
    let best = 2 * i
    for (let j = 1; j <= right.length; j++) {
      const swap = left[i - 1] === right[j - 1] ? 0 : scanSound(left[i - 1]) === scanSound(right[j - 1]) ? 1 : 2
      current[j] = Math.min(previous[j] + 2, current[j - 1] + 2, previous[j - 1] + swap)
      // Written: two neighbouring letters the other way round are one edit.
      if (transpose && i > 1 && j > 1 && left[i - 1] !== right[j - 1] && left[i - 1] === right[j - 2] && left[i - 2] === right[j - 1]) {
        current[j] = Math.min(current[j], before[j - 2] + 2)
      }
      best = Math.min(best, current[j])
    }
    if (best > limit) return limit + 1
    before = previous
    previous = current
  }
  return previous[right.length]
}

const SCAN_CYRILLIC: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "o", ж: "j", з: "z", и: "i", й: "y", к: "k", л: "l",
  м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "x", ц: "s", ч: "ç", ш: "ş",
  щ: "ş", ъ: "", ы: "i", ь: "", э: "e", ю: "yu", я: "ya",
}
const RUSSIAN_LATIN: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o",
  п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh", щ: "shch", ы: "y", э: "e", ю: "yu", я: "ya",
}
function scanFold(word: string): string[] {
  // Russian-style Latin pairs are the one letter Cyrillic folds to: "dzhoint", "bandazh", "bronkh", "tsitramon".
  const latin = word.replace(/дж/gu, "c").replace(/[а-яё]/gu, (ch) => SCAN_CYRILLIC[ch] ?? ch).replace(/dzh|dj/gu, "c")
    .replace(/zh/gu, "j").replace(/kh/gu, "x").replace(/ts/gu, "s").replace(/sh?ch/gu, "ş")
  return Array.from(latin.replace(/sh/gu, "ş").replace(/ch/gu, "ç").replace(/gh/gu, "ğ")
    .replace(/[şç]/gu, (ch) => (ch === "ş" ? "s" : "c")).replace(/[ğq]/gu, "g").replace(/ı/gu, "i")
    .replace(/ö/gu, "o").replace(/ü/gu, "u").replace(/ə/gu, "e"))
}
let scanFormReader: ReturnType<typeof createSpokenForms> | null = null
const scanForms = () => (scanFormReader ??= createSpokenForms((word) => scanFold(word).join("")))
const scanSlack = (length: number) => (length >= 7 ? 4 : length >= 5 ? 2 : length === 4 ? 1 : 0)
const SCAN_QUANTITY = new Set([
  "qutu", "qutusu", "qutudan", "ədəd", "dənə", "paket", "bir", "iki", "üç", "dörd", "beş", "altı", "yeddi",
  "səkkiz", "doqquz", "iyirmi", "otuz", "qırx", "əlli", "altmış", "yetmiş", "səksən", "doxsan", "yüz", "min",
  "lazımdır", "istəyirəm", "yazın", "olsun",
])
function scanWords(name: string): string[] {
  const result: string[] = []
  for (const word of name.match(/[\p{L}\p{M}]+/gu) ?? []) if (Array.from(word).length >= 3) result.push(word)
  for (const joined of name.match(/[\p{L}\p{M}]+(?:-[\p{L}\p{M}]+)+/gu) ?? []) result.push(joined.replace(/-/gu, ""))
  return result
}

describe("PharmacyNameSearch answers exactly as a scan of the whole index", () => {
  it("returns the same ids in the same order for spoken, misheard and full requests", () => {
    let seed = 1028
    const random = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32)
    const pick = <T,>(list: T[]) => list[Math.floor(random() * list.length)]
    const latin = Array.from("abcdefgiklmnoprstuvxyzəışçöüğ"), cyrillic = Array.from("абвгдежзийклмнопрстуфхцчшщыэюя")
    const spell = (letters: string[]) => Array.from({ length: 2 + Math.floor(random() * 9) }, () => pick(letters)).join("")
    // Few distinct words, so many items share each one: ties, common form
    // words and near spellings are the cases an index can get wrong.
    const vocabulary = [...Array.from({ length: 150 }, () => spell(latin)), ...Array.from({ length: 150 }, () => spell(cyrillic)),
      "no-şpa", "ketonal", "ketanol", "retinol", "ampula", "таблетки", "qutu", "Адефа", "аджисепт", "şalfey",
      "şam", "damcı", "göz", "paket", "свечи", "gel"]
    const swapped = (word: string) => {
      const letters = Array.from(word), at = 1 + Math.floor(random() * Math.max(1, letters.length - 1))
      if (at < letters.length) [letters[at - 1], letters[at]] = [letters[at], letters[at - 1]]
      return letters.join("")
    }
    const typo = (word: string) => {
      const letters = Array.from(word), at = Math.floor(random() * letters.length)
      if (random() < 0.5) letters[at] = pick(latin)
      else letters.splice(at, 1)
      return letters.join("")
    }
    const labels: string[] = []
    const index = new PharmacyNameSearch(true), scan = new ScanSearch()
    const add = (id: string, label: string) => { index.add(id, label); scan.add(id, label); labels.push(label) }
    // Form words as callers say them and as 1C writes them, for "brand + form (+ strength)".
    const formWords = ["ampula", "həb", "tablet", "şam", "damcı", "göz damcısı", "krem", "gel", "paket", "saşe", "sirop", "таблетки", "свечи"]
    const queries = () => {
      const label = pick(labels), words = label.toLowerCase().match(/[\p{L}\p{M}-]+/gu) ?? ["x"]
      const amount = label.match(/\d+/u)?.[0] ?? String(Math.floor(random() * 500))
      return [pick(words), typo(pick(words)), words.slice(0, 2).join(" ") + " beş qutu", words.map(typo).join(" "), label,
        pick(words).replace(/[а-я]/gu, (ch) => SCAN_CYRILLIC[ch] ?? ch), pick(words).slice(0, 2), pick(vocabulary),
        `${pick(words)} ${pick(formWords)}`, `${typo(pick(words))} ${pick(formWords)}`, `${pick(words)} ${pick(formWords)} ${amount}`,
        `${pick(words)} ${amount} mq`, `${pick(words)} ${amount} qutu`, pick(formWords),
        // Written (orders in WhatsApp): letters the other way round, a name's beginning, Russian-style Latin.
        swapped(pick(words)), pick(words).slice(0, 4 + Math.floor(random() * 3)), `${swapped(pick(words))} ${pick(formWords)}`,
        pick(words).replace(/[а-я]/gu, (ch) => RUSSIAN_LATIN[ch] ?? ch)]
    }
    for (let i = 0; i < 300; i++) {
      const name = Array.from({ length: 1 + Math.floor(random() * 4) }, () => pick(vocabulary)).join(" ")
      const form = random() < 0.6 ? pick(["Ampula", "Həb", "Таблетки", "Şam", "Свечи", "Damcı", "göz damcısı", "Krem", "Гель", "Saşe", "Сироп", "fışıldayan tablet"]) : pick(vocabulary)
      add(`item-${i}`, `${name} ${Math.floor(random() * 500)} mq № ${Math.floor(random() * 50)} (${form})`)
      if (random() < 0.3) add(`item-${i}`, name)
      if (random() < 0.05) add(`item-${Math.floor(random() * (i + 1))}`, name)
    }
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < 150; i++) {
        for (const query of queries()) {
          expect(index.find(query), query).toEqual(scan.find(query))
          expect(index.find(query, { typed: true }), `typed ${query}`).toEqual(scan.find(query, true))
        }
      }
      // Items added after a search: the per-call buffers must grow with the index.
      for (let i = 0; i < 200; i++) add(`late-${round}-${i}`, `${pick(vocabulary)} ${pick(vocabulary)} ${spell(cyrillic)}`)
    }
    // The scan is the slow definition (18-20 s here, a third longer beside other suites): it is given twice the usual time.
  }, 60_000)
})

// Call e92a3909 (pharmacy 443, 2026-12-15): "Lugol" and "Lüqol" found nothing; 1C writes «Люголя р-р с глицерином».
describe("a Russian «ю» or case ending in the catalog's word", () => {
  it("is found by the name as an Azerbaijani caller says it", () => {
    const index = new PharmacyNameSearch(true)
    index.add("lugol", "Люголя р-р с глицерином 25 гр (Спрей) (Тульская фармфабрика) (Россия)")
    index.add("lumont", "ЛуМонт 10 мг № 28 (Таблетки) (Pharmatrent) (Индия)")
    index.add("crutch", "Костыль подмышечный (аллюмин) (qol alti) (<>) (Китай)")
    index.add("arpeflu", "Арпефлю 100 мг № 20 (Таблетки) (LEKFARM) (Азербайджан)")
    for (const said of ["Lugol", "Lüqol", "Lüqol qliserin sprey", "lugol sprey"]) expect(index.find(said)[0], said).toBe("lugol")
    // The word as Russian writes it is found as before.
    expect(index.find("Lyuqolya")[0]).toBe("lugol")
    expect(index.find("Arpeflyu")[0]).toBe("arpeflu")
    expect(index.find("Arpeflu")[0]).toBe("arpeflu")
  })
})

describe("a name 1C glues to «Др» (call 5795054b, 2026-12-16)", () => {
  const index = new PharmacyNameSearch(true)
  index.add("laktobas", "ДрЛактобас № 10 (Саше) (Eva Med MMC) (Азербайджан)", ["(Eva Med MMC)", "(Азербайджан)"])
  index.add("immunet", "Др иммунет 150 мл (Раствор) (Eva Med MMC) (Азербайджан)", ["(Eva Med MMC)", "(Азербайджан)"])
  index.add("lor", "Doktor lor № 100 (Həb) (Herba Flora) (Azərbaycan)", ["(Herba Flora)", "(Azərbaycan)"])
  index.add("angilor", "Angilor 30 ml (Sprey) (Dr.Müller Pharma) (Cexiya)", ["(Dr.Müller Pharma)", "(Cexiya)"])
  index.add("laktober", "Лактобер 200 мл (Сироп) (Pharmex Rom Industry Srl) (Румыния)", ["(Pharmex Rom Industry Srl)", "(Румыния)"])
  index.add("plavix", "Plaviks 75 mq № 28 /*qutu/*")
  index.add("coplavix", "CoPlavix № 30 (Həb) (Sanofi Aventis) (Fransa)", ["(Sanofi Aventis)", "(Fransa)"])

  it("is found as the pharmacy says it, with «doktor» or without", () => {
    for (const said of ["Doktor Laktobaz nömrə 10 saşe", "Doktor Laktobas", "Laktobaz saşe", "Laktobas", "Dr Laktobas"]) {
      expect(index.find(said)[0], said).toBe("laktobas")
    }
    expect(index.find("Doktor İmmunet")[0]).toBe("immunet")
  })

  it("leaves the names beside it where they were", () => {
    expect(index.find("Doktor lor")[0]).toBe("lor")
    expect(index.find("Laktober sirop")[0]).toBe("laktober")
    // A maker's «Dr.» makes no «doktor» of its product.
    expect(index.find("Doktor")).not.toContain("angilor")
    // Other glued names hold other medicines: CoPlavix is not Plavix.
    expect(index.find("Plavix 75")[0]).toBe("plavix")
  })
})
