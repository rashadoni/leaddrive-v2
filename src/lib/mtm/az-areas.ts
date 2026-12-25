/**
 * Every city and district of Azerbaijan, for the «Şəhər və ya rayon» filter of
 * «Müştərilər» and «Müəssisələr» (owner 2026-12-25: «тут город и район надо
 * вручную писать — это не правильно, надо делать выбор из тех районов, которые
 * есть, и нужно, чтоб у тебя был список всех регионов»).
 *
 * Tenants type the city and district of a client by hand, in Azerbaijani with
 * or without its letters, and in Russian («Yasamal r.», «Yasamal rayonu»,
 * «Ясамальский р-н»). So an area carries the spellings it is written in, and a
 * chosen area finds them all. Pure: the picker reads it in the browser, the
 * list filter on the server.
 */

export type AzAreaKind = "city" | "bakuDistrict" | "district"

export interface AzArea {
  /** The name as Azerbaijan writes it — also the value the filter carries. */
  name: string
  kind: AzAreaKind
  /** Shown beside the name: «Bakı» for its districts, «Naxçıvan» for the republic's. */
  parent?: string
  /** Other ways the name is written (Russian, older spellings). */
  also?: readonly string[]
}

const BAKU = "Bakı"
const NAKHCHIVAN = "Naxçıvan"

const city = (name: string, ...also: string[]): AzArea => ({ name, kind: "city", also })
const bakuDistrict = (name: string, ...also: string[]): AzArea => ({ name, kind: "bakuDistrict", parent: BAKU, also })
const district = (name: string, ...also: string[]): AzArea => ({ name, kind: "district", also })
const nakhchivanDistrict = (name: string, ...also: string[]): AzArea => ({ name, kind: "district", parent: NAKHCHIVAN, also })

/** Baku, its twelve districts, the other cities, then every district (rayon). */
export const AZ_AREAS: readonly AzArea[] = [
  city(BAKU, "Баку", "Baku"),
  bakuDistrict("Binəqədi", "Бинагади"),
  bakuDistrict("Qaradağ", "Гарадаг", "Карадаг"),
  bakuDistrict("Xətai", "Хатаи"),
  bakuDistrict("Xəzər", "Хазар"),
  bakuDistrict("Nərimanov", "Нариманов"),
  bakuDistrict("Nəsimi", "Насими"),
  bakuDistrict("Nizami", "Низами"),
  bakuDistrict("Pirallahı", "Пираллахи"),
  bakuDistrict("Sabunçu", "Сабунчу", "Сабунчи"),
  bakuDistrict("Səbail", "Сабаил"),
  bakuDistrict("Suraxanı", "Сураханы", "Сурахан"),
  bakuDistrict("Yasamal", "Ясамал"),

  city("Gəncə", "Гянджа", "Ganja"),
  city("Sumqayıt", "Сумгаит", "Сумгайыт"),
  city("Mingəçevir", "Мингечевир", "Мингячевир"),
  city("Xırdalan", "Хырдалан"),
  city("Şirvan", "Ширван"),
  city("Lənkəran", "Ленкорань", "Ленкоран", "Lankaran"),
  city("Şəki", "Шеки", "Shaki"),
  city("Yevlax", "Евлах"),
  city("Naftalan", "Нафталан"),
  city("Xankəndi", "Ханкенди"),
  city("Şuşa", "Шуша", "Shusha"),
  city(NAKHCHIVAN, "Нахчыван", "Нахичевань", "Nakhchivan"),

  district("Abşeron", "Абшерон"),
  district("Ağcabədi", "Агджабеди"),
  district("Ağdam", "Агдам"),
  district("Ağdaş", "Агдаш"),
  district("Ağstafa", "Агстафа"),
  district("Ağsu", "Агсу"),
  district("Astara", "Астара"),
  nakhchivanDistrict("Babək", "Бабек"),
  district("Balakən", "Балакен"),
  district("Beyləqan", "Бейляган"),
  district("Bərdə", "Барда"),
  district("Biləsuvar", "Билясувар"),
  district("Cəbrayıl", "Джебраил"),
  district("Cəlilabad", "Джалилабад"),
  nakhchivanDistrict("Culfa", "Джульфа"),
  district("Daşkəsən", "Дашкесан"),
  district("Füzuli", "Физули"),
  district("Gədəbəy", "Гедабек"),
  district("Goranboy", "Геранбой"),
  district("Göyçay", "Гёйчай", "Гейчай"),
  district("Göygöl", "Гёйгёль", "Гейгель"),
  district("Hacıqabul", "Гаджигабул"),
  district("İmişli", "Имишли"),
  district("İsmayıllı", "Исмаиллы"),
  district("Kəlbəcər", "Кельбаджар"),
  nakhchivanDistrict("Kəngərli", "Кенгерли"),
  district("Kürdəmir", "Кюрдамир"),
  district("Laçın", "Лачин"),
  district("Lerik", "Лерик"),
  district("Masallı", "Масаллы"),
  district("Neftçala", "Нефтчала"),
  district("Oğuz", "Огуз"),
  nakhchivanDistrict("Ordubad", "Ордубад"),
  district("Qax", "Гах"),
  district("Qazax", "Газах"),
  district("Qəbələ", "Габала"),
  district("Qobustan", "Гобустан"),
  district("Quba", "Губа", "Куба"),
  district("Qubadlı", "Губадлы", "Губадлин"),
  district("Qusar", "Гусар"),
  district("Saatlı", "Саатлы"),
  district("Sabirabad", "Сабирабад"),
  nakhchivanDistrict("Sədərək", "Садарак"),
  district("Salyan", "Сальян"),
  district("Samux", "Самух"),
  district("Siyəzən", "Сиазань", "Сиязань"),
  district("Şabran", "Шабран"),
  nakhchivanDistrict("Şahbuz", "Шахбуз"),
  district("Şamaxı", "Шамахы", "Шемаха"),
  district("Şəmkir", "Шамкир"),
  nakhchivanDistrict("Şərur", "Шарур"),
  district("Tərtər", "Тертер"),
  district("Tovuz", "Товуз"),
  district("Ucar", "Уджар"),
  district("Xaçmaz", "Хачмаз"),
  district("Xızı", "Хызы"),
  district("Xocalı", "Ходжалы"),
  district("Xocavənd", "Ходжавенд"),
  district("Yardımlı", "Ярдымлы"),
  district("Zaqatala", "Загатала"),
  district("Zəngilan", "Зангилан"),
  district("Zərdab", "Зардаб"),
]

/** Lower case, Azerbaijani letters read as plain ones, «ё» as «е». */
export function foldAreaText(value: string): string {
  return value.toLocaleLowerCase("tr")
    .replace(/i̇/g, "i").replace(/ı/g, "i").replace(/ə/g, "e").replace(/ö/g, "o").replace(/ü/g, "u")
    .replace(/ş/g, "s").replace(/ç/g, "c").replace(/ğ/g, "g").replace(/ё/g, "е")
}

const BY_FOLDED_NAME = new Map(AZ_AREAS.map((area) => [foldAreaText(area.name), area]))

/** The area a filter value names, whichever letters it was written with. */
export function findAzArea(value: string | null | undefined): AzArea | null {
  const folded = foldAreaText((value ?? "").trim())
  return folded ? BY_FOLDED_NAME.get(folded) ?? null : null
}

/**
 * The strings a column is searched for: the name, the name without its
 * letters, «i» for «İ» (a database lower-cases «İ» its own way), and the other
 * spellings. Baku is found by its districts as well: a clinic kept as
 * «Yasamal» with no city is in Baku.
 */
export function azAreaSpellings(area: AzArea): string[] {
  const own = (one: AzArea) => [
    one.name,
    foldAreaText(one.name),
    one.name.replace(/İ/g, "i"),
    ...(one.also ?? []),
  ]
  const children = area.name === BAKU ? AZ_AREAS.filter((one) => one.kind === "bakuDistrict") : []
  return [...new Set([area, ...children].flatMap(own))]
}

/**
 * Longer names that hold this spelling: a column holding «Qubadlı» holds
 * «Quba» too, and must not be counted as Quba.
 */
export function azAreaLongerNames(spelling: string, area: AzArea): string[] {
  const needle = foldAreaText(spelling)
  const out = new Set<string>()
  for (const other of AZ_AREAS) {
    if (other === area || (area.name === BAKU && other.kind === "bakuDistrict")) continue
    for (const candidate of azAreaSpellings(other)) {
      const folded = foldAreaText(candidate)
      if (folded !== needle && folded.includes(needle)) out.add(candidate)
    }
  }
  return [...out]
}

/** Endings a written name may carry: «Yasamalda», «Ясамальский». */
const ENDINGS = new Set([
  "da", "de", "dan", "den", "in", "un", "nin", "nun", "i", "u", "a", "e", "ya", "ye",
  "ский", "ской", "ьский", "ьской", "нский", "нской", "инский", "ий",
])

let spellingIndex: Array<{ folded: string; area: AzArea }> | null = null
function spellings() {
  spellingIndex ??= AZ_AREAS
    .flatMap((area) => [area.name, ...(area.also ?? [])].map((spelling) => ({ folded: foldAreaText(spelling), area })))
    .sort((left, right) => right.folded.length - left.folded.length)
  return spellingIndex
}

/**
 * The areas a text written by a person names: «Bakı ş., Yasamal r-nu» names
 * Baku and Yasamal, «Ясамальский район» Yasamal, «Qubadlı» Qubadlı and not
 * Quba. A word that only begins with a name («Bakıxanov») names nothing.
 */
export function azAreasIn(text: string | null | undefined): AzArea[] {
  const found: AzArea[] = []
  for (const word of foldAreaText(text ?? "").split(/[^\p{L}]+/u).filter(Boolean)) {
    const hit = spellings().find(({ folded }) => {
      if (word === folded) return true
      return folded.length >= 4 && word.startsWith(folded) && ENDINGS.has(word.slice(folded.length))
    })
    if (hit && !found.includes(hit.area)) found.push(hit.area)
  }
  return found
}

/** The order the picker lists areas in: Baku and its districts, cities, then districts by name. */
export function compareAzAreas(left: AzArea, right: AzArea): number {
  return AZ_AREAS.indexOf(left) - AZ_AREAS.indexOf(right)
}

export interface AreaFacets {
  /** Areas of the list that clients of this tenant are kept in. */
  known: string[]
  /** What clients carry that names no area of the list (a village, a settlement). */
  other: string[]
}

/** What the clients carry, as the picker offers it. */
export function areaFacets(values: Iterable<string | null | undefined>): AreaFacets {
  const known = new Set<AzArea>()
  const other = new Map<string, string>()
  for (const raw of values) {
    const value = (raw ?? "").trim().replace(/\s+/g, " ")
    if (!value) continue
    const areas = azAreasIn(value)
    if (areas.length > 0) {
      for (const area of areas) known.add(area)
      continue
    }
    if (value.length > 40 || !/\p{L}/u.test(value)) continue
    const key = foldAreaText(value)
    if (!other.has(key)) other.set(key, value)
  }
  return {
    known: [...known].sort(compareAzAreas).map((area) => area.name),
    other: [...other.values()].sort((left, right) => left.localeCompare(right, "az")).slice(0, 200),
  }
}
