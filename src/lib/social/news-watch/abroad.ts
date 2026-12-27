/**
 * «Only Azerbaijan» for the news watch (owner 2026-12-25: «Убери зарубежные», «Да, делай»). A piece is left out only when
 * it names a foreign country or city, no place in Azerbaijan and not the brand itself. Any doubt keeps it: a foreign fire
 * in the list costs a glance, a local one lost costs the client. No AI, no imports: the text itself is asked.
 *
 * The words were weighed on 4955 items of three days from all 172 places (2026-12-27): Ecuador, Peru and the strait of
 * Hormuz had come through because nobody had written them down.
 */
const ABROAD = [
  "türkiyə", "istanbul", "ankara", "izmir", "mersin", "antalya", "rusiya", "moskva", "samara", "peterburq", "dağıstan", "çeçenistan", "ukrayna", "kiyev", "belarus",
  "iran", "tehran", "təbriz", "gürcüstan", "tbilisi", "batumi", "ermənistan", "yerevan", "abş", "amerika", "nyu-york", "kaliforniya", "çin(?!ar)", "hindistan", "yaponiya", "almaniya", "berlin", "fransa", "paris",
  "ingiltərə", "britaniya", "london", "italiya", "ispaniya", "portuqaliya", "yunanıstan", "bolqarıstan", "rumıniya", "polşa", "isveç", "isveçrə", "norveç", "israil", "qəzza", "livan", "suriya", "iraq", "səudiyyə", "misir", "dubay",
  "pakistan", "əfqanıstan", "qazaxıstan", "özbəkistan", "türkmənistan", "qırğızıstan", "tacikistan", "avstraliya", "kanada", "braziliya", "meksika", "koreya", "indoneziya", "tailand", "filippin", "vyetnam",
  "турци", "стамбул", "анкар", "росси", "москв", "петербург", "дагестан", "украин", "киев", "иран", "тегеран", "грузи", "тбилиси", "армени", "ереван", "сша", "америк", "кита", "инди[ияй]", "япони", "германи", "франци", "британи", "итали", "испани",
  "израил", "ливан", "сири", "ирак", "саудовск", "египт", "пакистан", "казахстан", "узбекистан",
  // The rest of the world, by where it lies.
  "qafqazın şimalı", "səmərqənd", "daşkənd", "astana", "almatı", "bişkek", "düşənbə", "aşqabad", "minsk", "xarkov", "odessa", "dnepr", "donetsk", "luqansk", "zaporojye", "xerson",
  "krım", "kreml", "kursk", "belqorod", "bryansk", "rostov", "soçi", "krasnodar", "kazan şəhər", "tatarıstan", "başqırdıstan", "sibir", "yekaterinburq", "novosibirsk", "ufa şəhər", "mahaçqala",
  "dərbənd", "qroznı", "inquşetiya", "osetiya", "abxaziya", "kutaisi", "rustavi", "marneuli", "gümrü", "syunik", "trabzon", "ərzurum", "adana", "qaziantep", "şanlıurfa", "diyarbəkir",
  "diyarbakır", "kayseri", "konya", "bursa", "samsun", "kocaeli", "sakarya", "bodrum", "kapadokya", "hatay", "kahramanmaraş", "ərdəbil", "urmiya", "isfahan", "şiraz", "məşhəd",
  "bəndər", "hörmüz", "bağdad", "bəsrə", "ərbil", "kərkük", "beyrut", "dəməşq", "hələb", "təl-əviv", "tel-əviv", "qüds", "yerusəlim", "fələstin", "həmas", "hizbullah",
  "ər-riyad", "riyad", "məkkə", "mədinə şəhər", "qətər", "doha", "küveyt", "bəhreyn", "əmirlik", "əbu-dabi", "əbu dabi", "yəmən", "səna şəhər", "husi", "iordaniya", "əmman",
  "qahirə", "tramp", "vaşinqton", "pentaqon", "çikaqo", "los-anceles", "los anceles", "mayami", "texas", "florida", "las-veqas", "san-fransisko", "boston", "alyaska", "havay", "putin",
  "zelenski", "netanyahu", "makron", "paşinyan", "mirzoyan", "ekvador", "venesuela", "kolumbiya", "argentina", "boliviya", "uruqvay", "paraqvay", "panama", "kosta rika", "qvatemala", "honduras",
  "salvador", "nikaraqua", "dominikan", "yamayka", "puerto riko", "buenos-ayres", "rio-de-janeyro", "san-paulu", "boqota", "karakas", "mexiko", "şotlandiya", "irlandiya", "uels", "dublin", "mançester",
  "liverpul", "birminhem", "brüssel", "belçika", "niderland", "hollandiya", "amsterdam", "lüksemburq", "avstriya", "vyana", "münhen", "hamburq", "frankfurt", "köln şəhər", "marsel", "madrid",
  "barselona", "valensiya", "lissabon", "milan şəhər", "neapol", "venesiya", "siciliya", "vatikan", "afina", "kipr", "sofiya şəhər", "buxarest", "budapeşt", "macarıstan", "çexiya", "praqa",
  "slovakiya", "sloveniya", "xorvatiya", "serbiya", "belqrad", "bosniya", "monteneqro", "makedoniya", "albaniya", "kosovo", "moldova", "kişinyov", "varşava", "litva", "latviya", "estoniya",
  "vilnüs", "riqa", "tallin", "finlandiya", "helsinki", "stokholm", "danimarka", "kopenhagen", "islandiya", "qrenlandiya", "monako", "malta", "cenevrə", "sürix", "bern şəhər", "pekin",
  "şanxay", "honq-konq", "honq konq", "tayvan", "sinqapur", "malayziya", "kuala-lumpur", "kamboca", "myanma", "banqladeş", "dəkkə", "nepal", "şri-lanka", "şri lanka", "maldiv", "monqolustan",
  "tokio", "osaka", "seul", "pxenyan", "dehli", "mumbay", "kəşmir", "kabil", "islamabad", "kəraçi", "lahor", "cakarta", "banqkok", "manila", "hanoy", "sidney",
  "melburn", "yeni zelandiya", "əlcəzair", "mərakeş", "liviya", "tripoli", "sudan", "efiopiya", "somali", "keniya", "nayrobi", "uqanda", "tanzaniya", "ruanda", "burundi", "konqo",
  "kamerun", "nigeriya", "seneqal", "kot-d", "kotd", "burkina", "mavritaniya", "anqola", "mozambik", "zambiya", "zimbabve", "namibiya", "botsvana", "madaqaskar", "cənubi afrika", "cənub afrika",
  "afrikada", "afrika ölkə", "süveyş", "bosfor", "qırmızı dəniz", "aralıq dəniz", "baltik dəniz", "sakit okean", "atlantik okean", "hind okean", "antarkti",
  "трамп", "вашингтон", "пентагон", "техас", "флорид", "путин", "зеленск", "нетаньяху", "пашинян", "кремл", "крым", "донецк", "харьков", "одесс", "белоруссия", "беларус",
  "казан", "сочи", "краснодар", "дербент", "абхази", "осети", "газа ", "газе", "сектор газа", "палестин", "хамас", "хезболл", "иордан", "катар", "кувейт", "бахрейн",
  "эмират", "дубай", "йемен", "хусит", "ормуз", "афганистан", "кабул", "таджикистан", "киргиз", "кыргыз", "туркменистан", "монголи", "польш", "варшав", "чехи", "словаки",
  "словени", "венгри", "будапешт", "румыни", "молдов", "болгари", "греци", "афин", "кипр", "сербия", "хорвати", "албани", "босни", "черногори", "австри", "вена ",
  "бельги", "брюссел", "нидерланд", "голланд", "швейцари", "швеци", "норвеги", "финлянди", "дани[ияе]", "исланди", "гренланд", "ирланди", "шотланди", "англи", "лондон", "берлин",
  "париж", "мадрид", "португали", "литв", "латви", "эстони", "канад", "мексик", "куб[аеыу](?![\\p{L}])", "бразили", "аргентин", "колумби", "венесуэл", "эквадор", "чили(?![\\p{L}])", "боливи",
  "панам", "коре[яеий]", "сеул", "пекин", "шанха", "тайван", "вьетнам", "таиланд", "индонези", "малайзи", "филиппин", "сингапур", "бангладеш", "непал", "мьянм", "австрали",
  "новой зеланди", "алжир", "марокк", "ливи[ияй]", "судан", "эфиопи", "сомали", "кени[яий]", "нигери", "конго", "африк",
]
/** Short names other words begin with — «Mali» and «maliyyə», «Roma» and «roman»: only the name itself, whatever its case ending. */
const SHORT = ["mali", "çad", "oman", "qana", "niger", "toqo", "peru", "kuba", "çili", "butan", "beliz", "laos", "haiti", "fici", "tunis", "bali", "oslo", "dakar", "roma", "benin", "qabon", "kiyev", "kan"]
const ENDING = "(?:n?[ıiuü]n|[yn]?[aəıiuü]|n?d[aə]n?|d[aə]k[ıi]|l[ıiuü])?(?![\\p{L}])"
const STATE = [
  // The state, its people and its money are named without the country.
  "ilham əliyev", "heydər əliyev", "mehriban əliyeva", "əliyevlə", "əliyevin", "əliyevi", "əliyevə", "prezident əliyev", "neftçi", "adau(?![\\p{L}])", "xalq artisti", "əməkdar artist", "hikmət hacıyev", "ceyhun bayramov", "milli məclis", "fövqəladə hallar nazirli", "fhn", "dsmf", "təbib", "asan xidmət", "azal(?![\\p{L}])", "socar", "azəriqaz", "azərişıq", "azərsu", "ölkəmiz", "respublikamız", "vətənimiz", "xəzər dəniz", "zəngəzur",
  "алиев", "хикмет гаджиев", "джейхун байрамов", "милли меджлис", "нашей стран", "нашей республик", "ильхам", "мехрибан",
]
/** Its towns and districts: they also tell one piece of news from another (./story.ts). */
const PLACES = [
  "azərbaycan", "bakı", "naxçıvan", "gəncə(?!lər)", "sumqayıt", "xırdalan", "abşeron", "cəlilabad", "lənkəran", "hacıqabul", "ağstafa", "qazax(?!ıst)", "balakən", "zaqatala", "şəki(?!l)", "quba", "qusar", "xaçmaz", "şamaxı", "ismayıllı",
  "qəbələ", "mingəçevir", "yevlax", "bərdə", "ağdam", "ağdaş", "ağdərə", "füzuli", "şuşa", "xankəndi", "laçın", "kəlbəcər", "cəbrayıl", "zəngilan", "qubadlı", "qarabağ", "salyan", "biləsuvar", "masallı", "astara", "lerik", "yardımlı", "saatlı",
  "sabirabad", "imişli", "beyləqan", "kürdəmir", "göyçay", "ucar", "zərdab", "ağsu", "ağcabədi", "tərtər", "goranboy", "naftalan", "göygöl", "daşkəsən", "gədəbəy", "şəmkir", "samux", "tovuz", "oğuz", "siyəzən", "şabran", "xızı", "xocalı", "xocavənd",
  "neftçala", "qobustan", "şirvan", "ordubad", "culfa", "şərur", "babək", "sədərək", "nərimanov", "yasamal", "binəqədi", "suraxanı", "sabunçu", "xətai", "nizami rayon", "nəsimi", "qaradağ", "pirallahı", "xəzər rayon", "türkan", "maştağa", "bilgəh", "mərdəkan", "novxanı", "masazır", "buzovna", "şağan", "hövsan", "lökbatan", "ələt", "ramana", "zabrat", "biləcəri", "xocəsən", "badamdar", "əhmədli", "bakıxanov", "zığ", "pirşağı", "nardaran", "kürdəxanı", "ağcabəd", "ağdama", "hadrut", "zabux", "sumqayıt",
  "зангезур", "азербайджан", "баку", "бакинск", "нахчыван", "нахичеван", "гяндж", "сумгайыт", "сумгаит", "хырдалан", "абшерон", "карабах", "ленкоран", "шеки", "губа", "губинск", "хачмаз", "шамахы", "шуша", "ханкенди", "мингячевир",
  "агдам", "агдаш", "агдер", "агстаф", "агсу", "агджабед", "астар[аеыу](?![\\p{L}])", "балакен", "барда(?![\\p{L}])", "бейлаган", "билясувар", "гедабек", "геранбой", "гёйгёл", "гейгель", "гёйчай", "гейчай", "гобустан", "гусар", "дашкесан", "джалилабад", "джебраил",
  "евлах", "загатал", "зангилан", "зардаб", "имишли", "исмаиллы", "кедабек", "кельбаджар", "кюрдамир", "лачын", "лерик", "масаллы", "нафталан", "нефтчал", "огуз", "саатлы", "сабирабад", "сальян", "самух", "сиазан", "тертер", "товуз", "уджар", "физули", "хаджигабул", "ходжал", "ходжавенд",
  "хызы", "шабран", "шамкир", "ширван", "ярдымлы", "габал", "губадлы", "сабунч", "сурахан", "бинагад", "ясамал", "наримановск", "низаминск", "хатаинск", "карадаг", "апшерон", 
]

const START = "(?<![\\p{L}\\p{N}])"
const abroad = new RegExp(`${START}(?:${ABROAD.join("|")}|(?:${SHORT.join("|")})${ENDING})`, "u")
const home = new RegExp(`${START}(?:${[...STATE, ...PLACES].join("|")})`, "u")
const places = new RegExp(`${START}(?:${PLACES.join("|")})`, "gu")
/** Too wide to tell two events apart: a street of Baku and Baku are one place. */
const WIDE = /^(?:azərbaycan|bakı|naxçıvan|abşeron|qarabağ|азербайджан|баку|бакинск|нахчыван|нахичеван|карабах|абшерон|апшерон)$/u
/** «Tbilisi prospekti» and «Moskva prospekti» are streets of Baku. */
const street = new RegExp(`${START}(?:${ABROAD.join("|")})\\p{L}*\\s+(?:prospekt|pr\\.|küçə|проспект|улиц)\\p{L}*`, "gu")
const lower = (text: string): string => text.normalize("NFKC").replace(/İ/g, "i").replace(/I/g, "ı").toLowerCase()
const letters = (text: string): string => lower(text).replace(/[^\p{L}\p{N}]+/gu, "")

/** The districts a text names, and whether it names something as wide as Baku. */
export function placesIn(text: string): { districts: Set<string>; wide: boolean } {
  const named = lower(text).match(places) ?? []
  return { districts: new Set(named.filter((one) => !WIDE.test(one))), wide: named.some((one) => WIDE.test(one)) }
}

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
