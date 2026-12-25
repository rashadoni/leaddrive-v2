/**
 * «Only Azerbaijan» for the news watch (owner 2026-12-25: «Убери зарубежные», «Да, делай»). A piece is left out only when
 * it names a foreign country or city, no place in Azerbaijan and not the brand itself. Any doubt keeps it: a foreign fire
 * in the list costs a glance, a local one lost costs the client. No AI, no imports: the text itself is asked.
 */
const ABROAD = [
  "türkiyə", "istanbul", "ankara", "izmir", "mersin", "antalya", "rusiya", "moskva", "samara", "peterburq", "dağıstan", "çeçenistan", "ukrayna", "kiyev", "belarus",
  "iran", "tehran", "təbriz", "gürcüstan", "tbilisi", "batumi", "ermənistan", "yerevan", "abş", "amerika", "nyu-york", "kaliforniya", "çin(?!ar)", "hindistan", "yaponiya", "almaniya", "berlin", "fransa", "paris",
  "ingiltərə", "britaniya", "london", "italiya", "ispaniya", "portuqaliya", "yunanıstan", "bolqarıstan", "rumıniya", "polşa", "isveç", "isveçrə", "norveç", "israil", "qəzza", "livan", "suriya", "iraq", "səudiyyə", "misir", "dubay",
  "pakistan", "əfqanıstan", "qazaxıstan", "özbəkistan", "türkmənistan", "qırğızıstan", "tacikistan", "avstraliya", "kanada", "braziliya", "meksika", "koreya", "indoneziya", "tailand", "filippin", "vyetnam",
  "турци", "стамбул", "анкар", "росси", "москв", "петербург", "дагестан", "украин", "киев", "иран", "тегеран", "грузи", "тбилиси", "армени", "ереван", "сша", "америк", "кита", "инди", "япони", "германи", "франци", "британи", "итали", "испани",
  "израил", "ливан", "сири", "ирак", "саудовск", "египт", "пакистан", "казахстан", "узбекистан",
]
const HOME = [
  "azərbaycan", "bakı", "naxçıvan", "gəncə(?!lər)", "sumqayıt", "xırdalan", "abşeron", "cəlilabad", "lənkəran", "hacıqabul", "ağstafa", "qazax(?!ıst)", "balakən", "zaqatala", "şəki(?!l)", "quba", "qusar", "xaçmaz", "şamaxı", "ismayıllı",
  "qəbələ", "mingəçevir", "yevlax", "bərdə", "ağdam", "ağdaş", "ağdərə", "füzuli", "şuşa", "xankəndi", "laçın", "kəlbəcər", "cəbrayıl", "zəngilan", "qubadlı", "qarabağ", "salyan", "biləsuvar", "masallı", "astara", "lerik", "yardımlı", "saatlı",
  "sabirabad", "imişli", "beyləqan", "kürdəmir", "göyçay", "ucar", "zərdab", "ağsu", "ağcabədi", "tərtər", "goranboy", "naftalan", "göygöl", "daşkəsən", "gədəbəy", "şəmkir", "samux", "tovuz", "oğuz", "siyəzən", "şabran", "xızı", "xocalı", "xocavənd",
  "neftçala", "qobustan", "şirvan", "ordubad", "culfa", "şərur", "babək", "sədərək", "nərimanov", "yasamal", "binəqədi", "suraxanı", "sabunçu", "xətai", "nizami rayon", "nəsimi", "qaradağ", "pirallahı", "xəzər rayon", "türkan",
  "азербайджан", "баку", "бакинск", "нахчыван", "нахичеван", "гяндж", "сумгайыт", "сумгаит", "хырдалан", "абшерон", "карабах", "ленкоран", "шеки", "губа", "губинск", "хачмаз", "шамахы", "шуша", "ханкенди", "мингячевир",
]

const START = "(?<![\\p{L}\\p{N}])"
const abroad = new RegExp(`${START}(?:${ABROAD.join("|")})`, "u")
const home = new RegExp(`${START}(?:${HOME.join("|")})`, "u")
/** «Tbilisi prospekti» and «Moskva prospekti» are streets of Baku. */
const street = new RegExp(`${START}(?:${ABROAD.join("|")})\\p{L}*\\s+(?:prospekt|pr\\.|küçə|проспект|улиц)\\p{L}*`, "gu")
const lower = (text: string): string => text.normalize("NFKC").replace(/İ/g, "i").replace(/I/g, "ı").toLowerCase()
const letters = (text: string): string => lower(text).replace(/[^\p{L}\p{N}]+/gu, "")

/** The brand's name and the phrase it is short for: «ABC» and «Alma Bağ Cəmiyyəti». */
export function ownNames(name: string, words: readonly string[]): string[] {
  const short = letters(name)
  return [name, ...words.filter((word) => { const parts = lower(word).split(/[^\p{L}\p{N}]+/u).filter(Boolean); return parts.length > 1 && parts.map((part) => part[0]).join("") === short })]
}

/** `namesBrand` — whether a text names the brand itself; such a piece always stays. */
export function isAbroadOnly(text: string, namesBrand: (text: string) => boolean): boolean {
  const said = lower(text)
  return abroad.test(said.replace(street, " ")) && !home.test(said) && !namesBrand(text)
}
