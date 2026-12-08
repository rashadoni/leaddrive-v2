/**
 * Ready-made contract templates («Hazır şablonlar», owner 2026-11-30: «Да,
 * начни» on «готовые шаблоны и три вопроса в мастере»). A new organization
 * opened the wizard and found one choice — a blank contract — because the
 * template library starts empty and writing a template with `{{fields}}` is
 * not a manager's or an accountant's job.
 *
 * These live in the code, not in `contract_templates`:
 *   - every organization has them at once, with no backfill of tenant tables;
 *   - a correction to a text reaches everyone with the next release;
 *   - an organization that wants its own wording copies one into its library
 *     (POST /api/v1/contract-templates/starters) and edits the copy — the copy
 *     is an ordinary template from then on.
 *
 * The texts are in Azerbaijani and are SAMPLES: plain, conventional clauses a
 * small company signs every day, with no article numbers of any law. The
 * screens say so, and say to adapt the text before signing.
 *
 * Who is who. A CRM's owner is usually the seller, but not always, so each
 * two-sided template opens with a tick — «we provide the service» — and has
 * two opening clauses, one per answer (a clause's `conditional`). Everything
 * after the opening names the roles, never «we».
 *
 * Auto-renewal (owner 2026-12-01, src/lib/clm/contract-auto-renewal.ts). The
 * contracts that run term after term — services, supply, lease — have the
 * clause «renews for N months unless a party objects M days before the end»:
 * two «term» clauses, one per answer to the wizard's tick, as with the role.
 * A one-off contract (sale, works, loan) and the NDA have no such clause; the
 * wizard then says the tick only records what the person wrote into the text.
 *
 * Fields. Standard ones (src/lib/clm/standard-fields.ts) fill themselves: the
 * parties from settings and the tax registry, number, dates and amount from
 * the wizard's «Şərtlər» step. A template's own fields carry the question in
 * the three interface languages; the answer goes into the Azerbaijani text.
 */
import type { TemplateClause, TemplateVariable } from "@/lib/contract-lifecycle/types"
import { isStandardField, type FieldLang } from "@/lib/clm/standard-fields"
import type { WizardTemplate } from "@/lib/clm/contract-wizard"

type Words = Record<FieldLang, string>

export interface StarterVariable extends TemplateVariable {
  /** The question as a person reads it, per interface language. */
  labels: Words
  /** An example of an answer, shown inside the empty field. */
  placeholders?: Words
}

export interface StarterTemplate {
  key: string
  /** The language of the text. */
  lang: FieldLang
  /** The contract's name in the text's language — the card and the contract's title. */
  name: string
  /** The card's title per interface language. */
  titles: Words
  /** One line on when to pick it, per interface language. */
  descriptions: Words
  contractType: string
  /** The term the wizard offers, in months. */
  durationMonths: number
  clauses: TemplateClause[]
  variables: StarterVariable[]
  /** Made between companies only: a supply agreement is not a contract with a private person. */
  companiesOnly?: true
}

// ── Shared pieces ────────────────────────────────────────────────────────

const text = (name: string, labels: Words, extra: Partial<StarterVariable> = {}): StarterVariable => ({
  name,
  type: "string",
  required: true,
  labels,
  ...extra,
})

// The opening names each side by `*_intro` (src/lib/clm/standard-fields.ts): a company with who signs for it —
// «X MMC, səlahiyyətli nümayəndəsi D şəxsində (bundan sonra — «Role»)» — and a private person with their FİN and
// document and nobody «in the person of» (owner 2026-12-02). One field per side, so the template page shows one chip
// per side (owner 2026-12-03, mock «Шаблон договора, вид 2»). A company the CRM names no signer for is asked one on
// step 3 under `*_represented`: declared here without standing in the text, it is how the wizard asks who signs
// (src/lib/clm/contract-wizard.ts writes the typed name into `*_intro`).
const PARTY_FIELDS: StarterVariable[] = [
  text("our_intro", { az: "Bizim tərəf", ru: "Наша сторона", en: "Our side" }),
  text("our_represented", { az: "Bizim tərəfdən imzalayan şəxs", ru: "Кто подписывает с нашей стороны", en: "Who signs for us" }),
  text("counterparty_intro", { az: "Qarşı tərəf", ru: "Контрагент", en: "The counterparty" }),
  text("counterparty_represented", { az: "Qarşı tərəfdən imzalayan şəxs", ru: "Кто подписывает со стороны контрагента", en: "Who signs for the counterparty" }),
]

const NUMBER = text("contract_number", { az: "Müqavilənin nömrəsi", ru: "Номер договора", en: "Contract number" })
const DATE = text("contract_date", { az: "Müqavilənin tarixi", ru: "Дата договора", en: "Contract date" })
const END_DATE = text("contract_end_date", { az: "Bitmə tarixi", ru: "Дата окончания", en: "End date" })
const AMOUNT = text("contract_amount", { az: "Məbləğ", ru: "Сумма", en: "Amount" })
const CURRENCY = text("contract_currency", { az: "Valyuta", ru: "Валюта", en: "Currency" })

const CITY = text("city", { az: "Şəhər", ru: "Город", en: "City" }, { required: false, default: "Bakı" })

const days = (name: string, labels: Words, byDefault: number): StarterVariable => ({ name, type: "number", required: false, default: byDefault, labels })

const PAYMENT_DAYS = (byDefault: number) =>
  days("payment_days", { az: "Ödəniş müddəti (gün)", ru: "Срок оплаты (дней)", en: "Payment term (days)" }, byDefault)

const role = (name: string, labels: Words): StarterVariable => ({ name, type: "boolean", required: false, default: true, labels })

/** The opening: number, place and date, then who is who. One clause per answer to the role tick. */
function openings(input: { key: string; title: string; flag: string; ourRole: string; theirRole: string }): TemplateClause[] {
  const body = (first: "our" | "counterparty", second: "our" | "counterparty") =>
    [
      "№ {{contract_number}}",
      "{{city}} şəhəri, {{contract_date}}",
      `{{${first}_intro}} (bundan sonra — «${input.ourRole}»), bir tərəfdən, və {{${second}_intro}} (bundan sonra — «${input.theirRole}»), digər tərəfdən, birlikdə «Tərəflər» adlandırılmaqla, bu müqaviləni aşağıdakı şərtlərlə bağladılar.`,
    ].join("\n\n")
  return [
    { id: `${input.key}-opening-ours`, title: input.title, body: body("our", "counterparty"), conditional: { var: input.flag, equals: true } },
    { id: `${input.key}-opening-theirs`, title: input.title, body: body("counterparty", "our"), conditional: { var: input.flag, equals: false } },
  ]
}

const ALL_TAXES = "Bu məbləğə qanunvericiliklə nəzərdə tutulmuş bütün vergilər daxildir."

const penalty = (payer: string, what: string) =>
  `${payer} gecikdirilən hər gün üçün ${what} 0,1 (sıfır tam onda bir) faizi həcmində, lakin həmin məbləğin 10 (on) faizindən çox olmamaqla dəbbə pulu ödəyir.`

const liabilityByLaw = "Tərəflər bu müqavilə üzrə öhdəliklərini yerinə yetirmədikdə və ya lazımınca yerinə yetirmədikdə Azərbaycan Respublikasının qanunvericiliyinə uyğun olaraq məsuliyyət daşıyırlar."

/** The clause the «it renews by itself» tick adds to a term: the contract's own words for the setting. */
const AUTO_RENEW_LINE =
  "Müqavilənin müddəti bitməzdən azı {{contract_auto_renew_notice_days}} təqvim günü əvvəl Tərəflərdən heç biri müqaviləni uzatmaq istəmədiyini digər Tərəfə yazılı bildirməzsə, müqavilə eyni şərtlərlə növbəti {{contract_auto_renew_months}} ay müddətinə uzadılmış sayılır. Bu qayda hər növbəti müddətə də tətbiq olunur."

/** The standard fields of the auto-renewal clause; a template that declares them has the clause. */
const AUTO_RENEW_FIELDS: StarterVariable[] = [
  {
    name: "contract_auto_renew",
    type: "boolean",
    required: false,
    default: false,
    labels: { az: "Müqavilə özü uzadılır", ru: "Договор продлевается сам", en: "The contract renews by itself" },
  },
  text("contract_auto_renew_months", { az: "Neçə ay müddətinə uzadılır", ru: "На сколько месяцев продлевается", en: "Months of each renewal" }, { required: false, default: "12" }),
  text(
    "contract_auto_renew_notice_days",
    { az: "İmtina üçün müddət (gün)", ru: "За сколько дней можно отказаться", en: "Days of notice to object" },
    { required: false, default: "30" },
  ),
]

function closing(key: string, from: number, term: string, options: { autoRenew?: boolean } = {}): TemplateClause[] {
  const title = `${from + 2}. Müqavilənin müddəti və xitamı`
  const plain = term.replace(/\{n\}/g, String(from + 2))
  // One «term» clause per answer to the wizard's tick; the second adds the renewal as the next numbered line.
  const termClauses: TemplateClause[] = options.autoRenew
    ? [
        { id: `${key}-term`, title, body: plain, conditional: { var: "contract_auto_renew", equals: false } },
        {
          id: `${key}-term-auto`,
          title,
          body: `${plain}\n${from + 2}.${plain.split("\n").length + 1}. ${AUTO_RENEW_LINE}`,
          conditional: { var: "contract_auto_renew", equals: true },
        },
      ]
    : [{ id: `${key}-term`, title, body: plain }]
  return [
    {
      id: `${key}-force-majeure`,
      title: `${from}. Fors-major`,
      body: [
        `${from}.1. Tərəflər bu müqavilə üzrə öhdəliklərin tam və ya qismən yerinə yetirilməməsinə görə, əgər bu, qarşısıalınmaz qüvvənin təsiri (təbii fəlakət, yanğın, hərbi əməliyyatlar, dövlət orqanlarının qərarları və Tərəflərin iradəsindən asılı olmayan digər hallar) nəticəsində baş veribsə, məsuliyyət daşımırlar.`,
        `${from}.2. Belə hallarla üzləşən Tərəf bu barədə digər Tərəfə 5 (beş) təqvim günü ərzində yazılı məlumat verməlidir.`,
      ].join("\n"),
    },
    {
      id: `${key}-disputes`,
      title: `${from + 1}. Mübahisələrin həlli`,
      body: `${from + 1}.1. Bu müqavilədən irəli gələn mübahisələr Tərəflər arasında danışıqlar yolu ilə həll edilir. Razılıq əldə olunmadıqda mübahisə Azərbaycan Respublikasının qanunvericiliyinə uyğun olaraq məhkəmə qaydasında həll edilir.`,
    },
    ...termClauses,
    {
      id: `${key}-final`,
      title: `${from + 3}. Yekun müddəalar`,
      body: [
        `${from + 3}.1. Bu müqaviləyə dəyişikliklər və əlavələr yazılı formada tərtib olunub Tərəflər tərəfindən imzalandıqda qüvvəyə malikdir.`,
        `${from + 3}.2. Müqavilədə nəzərdə tutulmayan məsələlər Azərbaycan Respublikasının qanunvericiliyi ilə tənzimlənir.`,
        `${from + 3}.3. Müqavilə eyni hüquqi qüvvəyə malik iki nüsxədə, hər Tərəf üçün bir nüsxə olmaqla tərtib edilir və ya elektron sənəd formasında imzalanır.`,
      ].join("\n"),
    },
  ]
}

const TERM_WITH_NOTICE = [
  "{n}.1. Bu müqavilə {{contract_date}} tarixindən qüvvəyə minir və {{contract_end_date}} tarixinədək qüvvədədir.",
  "{n}.2. Tərəflərdən hər biri digər Tərəfi azı 30 (otuz) təqvim günü əvvəl yazılı xəbərdar etməklə müqaviləyə xitam verə bilər. Xitam tarixinədək yaranmış öhdəliklər yerinə yetirilməlidir.",
].join("\n")

// ── The templates ────────────────────────────────────────────────────────

const SERVICE: StarterTemplate = {
  key: "service",
  lang: "az",
  name: "Xidmət müqaviləsi",
  titles: { az: "Xidmət müqaviləsi", ru: "Договор оказания услуг", en: "Service agreement" },
  descriptions: {
    az: "Bir tərəf xidmət göstərir, o biri haqqını ödəyir. Sabit məbləğ, qəbul akt ilə.",
    ru: "Одна сторона оказывает услуги, другая платит. Фиксированная сумма, приёмка по акту.",
    en: "One side provides a service, the other pays. A fixed amount, accepted by an act.",
  },
  contractType: "service_agreement",
  durationMonths: 12,
  variables: [
    role("we_provide", { az: "Xidməti biz göstəririk (biz İcraçıyıq)", ru: "Услуги оказываем мы (мы — Исполнитель)", en: "We provide the service (we are the Contractor)" }),
    ...PARTY_FIELDS,
    NUMBER,
    DATE,
    END_DATE,
    ...AUTO_RENEW_FIELDS,
    AMOUNT,
    CURRENCY,
    text(
      "service_subject",
      { az: "Hansı xidmət göstərilir?", ru: "Какие услуги оказываются?", en: "Which service is provided?" },
      { placeholders: { az: "məs.: mühasibat uçotunun aparılması", ru: "напр.: mühasibat uçotunun aparılması", en: "e.g. mühasibat uçotunun aparılması" } },
    ),
    PAYMENT_DAYS(10),
    CITY,
  ],
  clauses: [
    ...openings({ key: "service", title: "XİDMƏT GÖSTƏRİLMƏSİ HAQQINDA MÜQAVİLƏ", flag: "we_provide", ourRole: "İcraçı", theirRole: "Sifarişçi" }),
    {
      id: "service-subject",
      title: "1. Müqavilənin predmeti",
      body: [
        "1.1. İcraçı bu müqavilənin şərtlərinə uyğun olaraq Sifarişçiyə aşağıdakı xidmətləri göstərməyi, Sifarişçi isə həmin xidmətləri qəbul etməyi və haqqını ödəməyi öhdəsinə götürür: {{service_subject}}.",
        "1.2. Xidmətlərin həcmi, müddəti və digər təfərrüatları zərurət olduqda bu müqavilənin ayrılmaz hissəsi olan əlavələrdə göstərilir.",
      ].join("\n"),
    },
    {
      id: "service-price",
      title: "2. Xidmət haqqı və ödəniş qaydası",
      body: [
        `2.1. Xidmətlərin ümumi dəyəri {{contract_amount}} {{contract_currency}} təşkil edir. ${ALL_TAXES}`,
        "2.2. Ödəniş İcraçının təqdim etdiyi hesab-faktura əsasında, hesab-fakturanın alındığı gündən {{payment_days}} bank günü ərzində İcraçının bank hesabına köçürmə yolu ilə aparılır.",
        "2.3. Göstərilmiş xidmətlər Tərəflərin imzaladığı təhvil-təslim aktı ilə rəsmiləşdirilir.",
      ].join("\n"),
    },
    {
      id: "service-duties",
      title: "3. Tərəflərin hüquq və vəzifələri",
      body: [
        "3.1. İcraçı xidmətləri keyfiyyətlə və razılaşdırılmış müddətdə göstərməyə, xidmətlərin gedişi barədə Sifarişçinin sorğusu ilə məlumat verməyə borcludur.",
        "3.2. Sifarişçi xidmətlərin göstərilməsi üçün zəruri olan məlumat və sənədləri vaxtında təqdim etməyə, göstərilmiş xidmətləri qəbul etməyə və haqqını bu müqavilədə nəzərdə tutulmuş qaydada ödəməyə borcludur.",
        "3.3. Sifarişçi təhvil-təslim aktını aldığı gündən 5 (beş) iş günü ərzində imzalamalı və ya əsaslandırılmış yazılı etirazını bildirməlidir; əks halda xidmətlər qəbul edilmiş sayılır.",
      ].join("\n"),
    },
    {
      id: "service-liability",
      title: "4. Tərəflərin məsuliyyəti",
      body: [`4.1. ${liabilityByLaw}`, `4.2. Ödəniş gecikdirildikdə ${penalty("Sifarişçi", "vaxtında ödənilməmiş məbləğin")}`].join("\n"),
    },
    {
      id: "service-confidentiality",
      title: "5. Məxfilik",
      body: "5.1. Tərəflər bu müqavilənin icrası ilə əlaqədar əldə etdikləri kommersiya və digər məxfi məlumatları digər Tərəfin yazılı razılığı olmadan üçüncü şəxslərə açıqlamamağı öhdələrinə götürürlər.",
    },
    ...closing("service", 6, TERM_WITH_NOTICE, { autoRenew: true }),
  ],
}

const SALE: StarterTemplate = {
  key: "sale",
  lang: "az",
  name: "Alğı-satqı müqaviləsi",
  titles: { az: "Alğı-satqı müqaviləsi", ru: "Договор купли-продажи", en: "Sale and purchase agreement" },
  descriptions: {
    az: "Birdəfəlik satış: mal, sabit qiymət, təhvil-təslim aktı.",
    ru: "Разовая продажа: товар, фиксированная цена, акт приёма-передачи.",
    en: "A one-off sale: the goods, a fixed price, a handover act.",
  },
  contractType: "sale",
  durationMonths: 12,
  variables: [
    role("we_sell", { az: "Malı biz satırıq (biz Satıcıyıq)", ru: "Товар продаём мы (мы — Продавец)", en: "We sell the goods (we are the Seller)" }),
    ...PARTY_FIELDS,
    NUMBER,
    DATE,
    END_DATE,
    AMOUNT,
    CURRENCY,
    text(
      "goods",
      { az: "Nə satılır? (malın adı və miqdarı)", ru: "Что продаётся? (товар и количество)", en: "What is sold? (goods and quantity)" },
      { placeholders: { az: "məs.: ofis kreslosu, 20 ədəd", ru: "напр.: ofis kreslosu, 20 ədəd", en: "e.g. ofis kreslosu, 20 ədəd" } },
    ),
    days("delivery_days", { az: "Təhvil müddəti (gün)", ru: "Срок передачи товара (дней)", en: "Delivery term (days)" }, 10),
    PAYMENT_DAYS(10),
    CITY,
  ],
  clauses: [
    ...openings({ key: "sale", title: "ALĞI-SATQI MÜQAVİLƏSİ", flag: "we_sell", ourRole: "Satıcı", theirRole: "Alıcı" }),
    {
      id: "sale-subject",
      title: "1. Müqavilənin predmeti",
      body: [
        "1.1. Satıcı aşağıdakı malı Alıcının mülkiyyətinə verməyi, Alıcı isə həmin malı qəbul etməyi və dəyərini ödəməyi öhdəsinə götürür: {{goods}}.",
        "1.2. Satıcı təsdiq edir ki, mal onun mülkiyyətindədir, girov qoyulmayıb, həbs altında deyil və üçüncü şəxslərin hüquqları ilə yüklü deyil.",
      ].join("\n"),
    },
    {
      id: "sale-price",
      title: "2. Malın qiyməti və ödəniş qaydası",
      body: [
        `2.1. Malın ümumi dəyəri {{contract_amount}} {{contract_currency}} təşkil edir. ${ALL_TAXES}`,
        "2.2. Alıcı malın dəyərini mal təhvil verildiyi gündən {{payment_days}} bank günü ərzində Satıcının bank hesabına köçürmə yolu ilə ödəyir.",
      ].join("\n"),
    },
    {
      id: "sale-delivery",
      title: "3. Malın təhvil verilməsi",
      body: [
        "3.1. Satıcı malı bu müqavilə imzalandığı gündən {{delivery_days}} təqvim günü ərzində Alıcıya təhvil verir.",
        "3.2. Malın təhvil verilməsi Tərəflərin imzaladığı təhvil-təslim aktı (qaimə-faktura) ilə rəsmiləşdirilir. Mal üzərində mülkiyyət hüququ və malın təsadüfən məhv olması riski həmin sənədin imzalandığı andan Alıcıya keçir.",
        "3.3. Alıcı malı qəbul edərkən onun miqdarını və keyfiyyətini yoxlayır. Aşkar edilmiş çatışmazlıqlar barədə Satıcıya 5 (beş) iş günü ərzində yazılı məlumat verilir.",
      ].join("\n"),
    },
    {
      id: "sale-quality",
      title: "4. Malın keyfiyyəti",
      body: "4.1. Malın keyfiyyəti həmin növ mallar üçün müəyyən edilmiş tələblərə uyğun olmalıdır. Keyfiyyətsiz mal Satıcı tərəfindən öz hesabına 10 (on) iş günü ərzində dəyişdirilir və ya onun dəyəri Alıcıya qaytarılır.",
    },
    {
      id: "sale-liability",
      title: "5. Tərəflərin məsuliyyəti",
      body: [
        `5.1. ${liabilityByLaw}`,
        `5.2. Ödəniş gecikdirildikdə ${penalty("Alıcı", "vaxtında ödənilməmiş məbləğin")}`,
        `5.3. Malın təhvili gecikdirildikdə ${penalty("Satıcı", "vaxtında təhvil verilməmiş malın dəyərinin")}`,
      ].join("\n"),
    },
    ...closing("sale", 6, TERM_WITH_NOTICE),
  ],
}

const SUPPLY: StarterTemplate = {
  key: "supply",
  lang: "az",
  name: "Mal göndərmə müqaviləsi",
  titles: { az: "Mal göndərmə müqaviləsi", ru: "Договор поставки", en: "Supply agreement" },
  descriptions: {
    az: "Mütəmadi tədarük: qiymətlər qiymət razılaşdırma protokolunda, hər partiya hesab-faktura ilə.",
    ru: "Регулярные поставки: цены в протоколе согласования цены, каждая партия по счёту-фактуре.",
    en: "Regular deliveries: prices in the price protocol, each batch by its invoice.",
  },
  contractType: "supply",
  durationMonths: 12,
  companiesOnly: true,
  variables: [
    role("we_supply", { az: "Malı biz göndəririk (biz Malgöndərənik)", ru: "Товар поставляем мы (мы — Поставщик)", en: "We deliver the goods (we are the Supplier)" }),
    ...PARTY_FIELDS,
    NUMBER,
    DATE,
    END_DATE,
    ...AUTO_RENEW_FIELDS,
    text(
      "goods_kind",
      { az: "Hansı mallar göndərilir?", ru: "Какие товары поставляются?", en: "Which goods are supplied?" },
      { placeholders: { az: "məs.: ərzaq məhsulları", ru: "напр.: ərzaq məhsulları", en: "e.g. ərzaq məhsulları" } },
    ),
    PAYMENT_DAYS(30),
    CITY,
  ],
  clauses: [
    ...openings({ key: "supply", title: "MAL GÖNDƏRMƏ MÜQAVİLƏSİ", flag: "we_supply", ourRole: "Malgöndərən", theirRole: "Alıcı" }),
    {
      id: "supply-subject",
      title: "1. Müqavilənin predmeti",
      body: [
        "1.1. Malgöndərən bu müqavilənin qüvvədə olduğu müddətdə Alıcının sifarişləri əsasında aşağıdakı malları partiyalarla göndərməyi, Alıcı isə onları qəbul etməyi və dəyərini ödəməyi öhdəsinə götürür: {{goods_kind}}.",
        "1.2. Malların adı, çeşidi, ölçü vahidi və qiyməti Tərəflərin imzaladığı və bu müqavilənin ayrılmaz hissəsi olan qiymət razılaşdırma protokolunda göstərilir. Hər partiyanın miqdarı hesab-fakturada (qaimə-fakturada) əks olunur.",
      ].join("\n"),
    },
    {
      id: "supply-price",
      title: "2. Qiymət və ödəniş qaydası",
      body: [
        "2.1. Malların qiyməti qiymət razılaşdırma protokolu ilə müəyyən edilir və yalnız Tərəflərin yazılı razılığı ilə dəyişdirilə bilər.",
        "2.2. Alıcı hər partiyanın dəyərini həmin partiya üzrə hesab-fakturanın təqdim edildiyi gündən {{payment_days}} təqvim günü ərzində Malgöndərənin bank hesabına köçürmə yolu ilə ödəyir.",
        "2.3. Tərəflər zərurət olduqda qarşılıqlı hesablaşmaların üzləşdirmə aktını tərtib edirlər.",
      ].join("\n"),
    },
    {
      id: "supply-delivery",
      title: "3. Malların göndərilməsi və qəbulu",
      body: [
        "3.1. Mallar Alıcının sifarişində göstərilən miqdarda və Tərəflərin razılaşdırdığı müddətdə göndərilir.",
        "3.2. Hər partiyanın təhvil verilməsi qaimə-faktura və ya təhvil-təslim aktı ilə rəsmiləşdirilir. Mal üzərində mülkiyyət hüququ və malın təsadüfən məhv olması riski həmin sənədin imzalandığı andan Alıcıya keçir.",
        "3.3. Miqdar və keyfiyyət üzrə iradlar malın qəbul edildiyi gündən 5 (beş) iş günü ərzində Malgöndərənə yazılı bildirilir.",
      ].join("\n"),
    },
    {
      id: "supply-quality",
      title: "4. Malların keyfiyyəti",
      body: "4.1. Malların keyfiyyəti həmin növ mallar üçün müəyyən edilmiş tələblərə uyğun olmalıdır. Keyfiyyətsiz mal Malgöndərən tərəfindən öz hesabına 10 (on) iş günü ərzində dəyişdirilir və ya onun dəyəri Alıcıya qaytarılır.",
    },
    {
      id: "supply-liability",
      title: "5. Tərəflərin məsuliyyəti",
      body: [`5.1. ${liabilityByLaw}`, `5.2. Ödəniş gecikdirildikdə ${penalty("Alıcı", "vaxtında ödənilməmiş məbləğin")}`].join("\n"),
    },
    ...closing("supply", 6, TERM_WITH_NOTICE, { autoRenew: true }),
  ],
}

const LEASE: StarterTemplate = {
  key: "lease",
  lang: "az",
  name: "İcarə müqaviləsi",
  titles: { az: "İcarə müqaviləsi", ru: "Договор аренды", en: "Lease agreement" },
  descriptions: {
    az: "Ofis, anbar və ya avadanlıq icarəsi: aylıq icarə haqqı, kommunal xərclər ayrıca.",
    ru: "Аренда офиса, склада или оборудования: плата помесячно, коммунальные отдельно.",
    en: "Renting an office, a warehouse or equipment: a monthly rent, utilities apart.",
  },
  contractType: "lease",
  durationMonths: 12,
  variables: [
    role("we_let", { az: "Əmlakı biz icarəyə veririk (biz İcarəyə verənik)", ru: "В аренду сдаём мы (мы — Арендодатель)", en: "We let the property (we are the Lessor)" }),
    ...PARTY_FIELDS,
    NUMBER,
    DATE,
    END_DATE,
    ...AUTO_RENEW_FIELDS,
    CURRENCY,
    text(
      "property",
      { az: "Nə icarəyə verilir? (ünvan, sahə)", ru: "Что сдаётся? (адрес, площадь)", en: "What is let? (address, area)" },
      { placeholders: { az: "məs.: Bakı ş., Nizami küç. 10, 85 kv.m ofis", ru: "напр.: Bakı ş., Nizami küç. 10, 85 kv.m ofis", en: "e.g. Bakı ş., Nizami küç. 10, 85 kv.m ofis" } },
    ),
    text("purpose", { az: "İstifadə məqsədi", ru: "Для чего используется", en: "What it is used for" }, { required: false, default: "ofis kimi istifadə" }),
    { name: "monthly_rent", type: "number", required: true, labels: { az: "Aylıq icarə haqqı", ru: "Арендная плата в месяц", en: "Monthly rent" } },
    days("pay_within_days", { az: "Ayın ilk neçə günü ərzində ödənilir", ru: "Оплата в первые дни месяца (сколько дней)", en: "Paid within the first days of the month (how many)" }, 5),
    CITY,
  ],
  clauses: [
    ...openings({ key: "lease", title: "İCARƏ MÜQAVİLƏSİ", flag: "we_let", ourRole: "İcarəyə verən", theirRole: "İcarəçi" }),
    {
      id: "lease-subject",
      title: "1. Müqavilənin predmeti",
      body: [
        "1.1. İcarəyə verən aşağıdakı əmlakı müvəqqəti sahiblik və istifadəyə verməyi, İcarəçi isə onu qəbul etməyi və icarə haqqını ödəməyi öhdəsinə götürür: {{property}}.",
        "1.2. Əmlakın təyinatı: {{purpose}}.",
        "1.3. İcarəyə verən təsdiq edir ki, əmlakı icarəyə vermək hüququna malikdir və əmlak üçüncü şəxslərin bu müqavilənin icrasına mane olan hüquqları ilə yüklü deyil.",
      ].join("\n"),
    },
    {
      id: "lease-rent",
      title: "2. İcarə haqqı və ödəniş qaydası",
      body: [
        `2.1. Aylıq icarə haqqı {{monthly_rent}} {{contract_currency}} təşkil edir. ${ALL_TAXES}`,
        "2.2. İcarə haqqı hər ay üçün həmin ayın ilk {{pay_within_days}} təqvim günü ərzində İcarəyə verənin bank hesabına köçürmə yolu ilə ödənilir.",
        "2.3. Kommunal xidmətlərin (elektrik enerjisi, su, qaz, internet və digər xidmətlər) haqqı icarə haqqına daxil deyil və İcarəçi tərəfindən ayrıca ödənilir.",
      ].join("\n"),
    },
    {
      id: "lease-duties",
      title: "3. Tərəflərin hüquq və vəzifələri",
      body: [
        "3.1. İcarəyə verən əmlakı istifadəyə yararlı vəziyyətdə təhvil-təslim aktı ilə İcarəçiyə verməyə və əmlakın əsaslı təmirini öz hesabına aparmağa borcludur.",
        "3.2. İcarəçi əmlakdan təyinatı üzrə istifadə etməyə, onu saz vəziyyətdə saxlamağa, cari təmirini öz hesabına aparmağa və icarə haqqını vaxtında ödəməyə borcludur.",
        "3.3. İcarəçi İcarəyə verənin yazılı razılığı olmadan əmlakı üçüncü şəxslərə subicarəyə verə və əmlakda yenidənqurma apara bilməz.",
        "3.4. Müqavilənin müddəti bitdikdə və ya müqaviləyə xitam verildikdə İcarəçi əmlakı normal köhnəlmə nəzərə alınmaqla aldığı vəziyyətdə təhvil-təslim aktı ilə geri qaytarır.",
      ].join("\n"),
    },
    {
      id: "lease-liability",
      title: "4. Tərəflərin məsuliyyəti",
      body: [
        `4.1. ${liabilityByLaw}`,
        `4.2. İcarə haqqı gecikdirildikdə ${penalty("İcarəçi", "vaxtında ödənilməmiş məbləğin")}`,
        "4.3. İcarəçi əmlaka öz təqsiri üzündən vurduğu zərəri tam həcmdə ödəyir.",
      ].join("\n"),
    },
    ...closing("lease", 5, TERM_WITH_NOTICE, { autoRenew: true }),
  ],
}

const WORKS: StarterTemplate = {
  key: "works",
  lang: "az",
  name: "Podrat müqaviləsi",
  titles: { az: "Podrat müqaviləsi", ru: "Договор подряда", en: "Works (contractor) agreement" },
  descriptions: {
    az: "İş görülür və nəticəsi təhvil verilir: təmir, quraşdırma, istehsal. Avans və zəmanət müddəti ilə.",
    ru: "Выполняется работа и сдаётся результат: ремонт, монтаж, изготовление. С авансом и гарантийным сроком.",
    en: "Work is done and its result handed over: repair, installation, manufacture. With an advance and a warranty.",
  },
  contractType: "works",
  durationMonths: 3,
  variables: [
    role("we_do_works", { az: "İşləri biz görürük (biz Podratçıyıq)", ru: "Работы выполняем мы (мы — Подрядчик)", en: "We do the works (we are the Contractor)" }),
    ...PARTY_FIELDS,
    NUMBER,
    DATE,
    END_DATE,
    AMOUNT,
    CURRENCY,
    text(
      "works",
      { az: "Hansı işlər görülür? (iş və ünvan)", ru: "Какие работы выполняются? (работа и адрес)", en: "Which works are done? (work and address)" },
      { placeholders: { az: "məs.: Bakı ş., Nizami küç. 10 ünvanındakı ofisin təmiri", ru: "напр.: Bakı ş., Nizami küç. 10 ünvanındakı ofisin təmiri", en: "e.g. Bakı ş., Nizami küç. 10 ünvanındakı ofisin təmiri" } },
    ),
    days("advance_percent", { az: "Avans, %", ru: "Аванс, %", en: "Advance, %" }, 30),
    PAYMENT_DAYS(10),
    days("warranty_months", { az: "Zəmanət müddəti (ay)", ru: "Гарантийный срок (месяцев)", en: "Warranty (months)" }, 12),
    CITY,
  ],
  clauses: [
    ...openings({ key: "works", title: "PODRAT MÜQAVİLƏSİ", flag: "we_do_works", ourRole: "Podratçı", theirRole: "Sifarişçi" }),
    {
      id: "works-subject",
      title: "1. Müqavilənin predmeti",
      body: [
        "1.1. Podratçı Sifarişçinin tapşırığı ilə aşağıdakı işləri görməyi və nəticəsini Sifarişçiyə təhvil verməyi, Sifarişçi isə işin nəticəsini qəbul etməyi və haqqını ödəməyi öhdəsinə götürür: {{works}}.",
        "1.2. İşlər {{contract_date}} tarixindən başlayaraq {{contract_end_date}} tarixinədək yerinə yetirilir.",
        "1.3. Tərəflər yazılı şəkildə başqa hal razılaşdırmayıblarsa, işlər Podratçının materialları, qüvvəsi və vasitələri ilə görülür.",
      ].join("\n"),
    },
    {
      id: "works-price",
      title: "2. İşlərin dəyəri və ödəniş qaydası",
      body: [
        `2.1. İşlərin ümumi dəyəri {{contract_amount}} {{contract_currency}} təşkil edir. ${ALL_TAXES}`,
        "2.2. Sifarişçi bu müqavilə imzalandığı gündən 5 (beş) bank günü ərzində işlərin dəyərinin {{advance_percent}} faizi həcmində avans ödəyir.",
        "2.3. Qalan məbləğ işlərin təhvil-təslim aktı imzalandığı gündən {{payment_days}} bank günü ərzində Podratçının bank hesabına köçürmə yolu ilə ödənilir.",
      ].join("\n"),
    },
    {
      id: "works-acceptance",
      title: "3. İşlərin təhvili və qəbulu",
      body: [
        "3.1. Podratçı işləri başa çatdırdıqda bu barədə Sifarişçiyə məlumat verir və təhvil-təslim aktını təqdim edir.",
        "3.2. Sifarişçi aktı aldığı gündən 5 (beş) iş günü ərzində işləri qəbul edib aktı imzalamalı və ya əsaslandırılmış yazılı etirazını bildirməlidir.",
        "3.3. Aşkar edilmiş çatışmazlıqlar Podratçı tərəfindən öz hesabına, Tərəflərin razılaşdırdığı müddətdə aradan qaldırılır.",
      ].join("\n"),
    },
    {
      id: "works-warranty",
      title: "4. Zəmanət",
      body: "4.1. Podratçı görülmüş işlərin keyfiyyətinə təhvil-təslim aktının imzalandığı gündən {{warranty_months}} ay müddətinə zəmanət verir. Zəmanət müddətində aşkar edilən və Podratçının təqsiri üzündən yaranmış qüsurlar onun hesabına aradan qaldırılır.",
    },
    {
      id: "works-liability",
      title: "5. Tərəflərin məsuliyyəti",
      body: [
        `5.1. ${liabilityByLaw}`,
        `5.2. Ödəniş gecikdirildikdə ${penalty("Sifarişçi", "vaxtında ödənilməmiş məbləğin")}`,
        `5.3. İşlərin başa çatdırılması gecikdirildikdə ${penalty("Podratçı", "işlərin ümumi dəyərinin")}`,
      ].join("\n"),
    },
    ...closing(
      "works",
      6,
      [
        "{n}.1. Bu müqavilə {{contract_date}} tarixindən qüvvəyə minir və Tərəflər öhdəliklərini tam yerinə yetirənədək qüvvədədir.",
        "{n}.2. Müqaviləyə Tərəflərin qarşılıqlı razılığı ilə, habelə Azərbaycan Respublikasının qanunvericiliyində nəzərdə tutulmuş hallarda xitam verilə bilər.",
      ].join("\n"),
    ),
  ],
}

const LOAN: StarterTemplate = {
  key: "loan",
  lang: "az",
  name: "Borc müqaviləsi (faizsiz)",
  titles: { az: "Borc müqaviləsi (faizsiz)", ru: "Договор займа (беспроцентный)", en: "Loan agreement (interest-free)" },
  descriptions: {
    az: "Bir şirkət digərinə faizsiz pul borc verir; qaytarma tarixi müqavilənin bitmə tarixidir.",
    ru: "Одна компания даёт другой деньги в долг без процентов; срок возврата — дата окончания договора.",
    en: "One company lends another money without interest; it is repaid by the contract's end date.",
  },
  contractType: "loan",
  durationMonths: 12,
  variables: [
    role("we_lend", { az: "Borcu biz veririk (biz Borc verənik)", ru: "Деньги даём мы (мы — Займодавец)", en: "We lend the money (we are the Lender)" }),
    ...PARTY_FIELDS,
    NUMBER,
    DATE,
    END_DATE,
    AMOUNT,
    CURRENCY,
    text("purpose", { az: "Borcun məqsədi", ru: "Цель займа", en: "The loan's purpose" }, { required: false, default: "dövriyyə vəsaitinin artırılması" }),
    days("transfer_days", { az: "Borc neçə bank günü ərzində köçürülür", ru: "За сколько банковских дней переводится заём", en: "Bank days to transfer the loan" }, 5),
    CITY,
  ],
  clauses: [
    ...openings({ key: "loan", title: "BORC MÜQAVİLƏSİ", flag: "we_lend", ourRole: "Borc verən", theirRole: "Borc alan" }),
    {
      id: "loan-subject",
      title: "1. Müqavilənin predmeti",
      body: [
        "1.1. Borc verən Borc alana {{contract_amount}} {{contract_currency}} məbləğində pul vəsaiti (bundan sonra — «Borc») verir, Borc alan isə həmin məbləği bu müqavilədə nəzərdə tutulmuş müddətdə geri qaytarmağı öhdəsinə götürür.",
        "1.2. Borc faizsiz verilir: Borcdan istifadəyə görə Borc alan haqq ödəmir.",
        "1.3. Borcun məqsədi: {{purpose}}.",
      ].join("\n"),
    },
    {
      id: "loan-repayment",
      title: "2. Borcun verilməsi və qaytarılması",
      body: [
        "2.1. Borc bu müqavilə imzalandığı gündən {{transfer_days}} bank günü ərzində Borc alanın bank hesabına köçürmə yolu ilə verilir. Borc, vəsaitin Borc alanın hesabına daxil olduğu andan verilmiş sayılır.",
        "2.2. Borc alan Borcu {{contract_end_date}} tarixindən gec olmayaraq Borc verənin bank hesabına köçürmə yolu ilə tam həcmdə qaytarır.",
        "2.3. Borc alan Borcu vaxtından əvvəl, tam və ya hissə-hissə qaytara bilər.",
      ].join("\n"),
    },
    {
      id: "loan-liability",
      title: "3. Tərəflərin məsuliyyəti",
      body: [
        `3.1. Borc vaxtında qaytarılmadıqda ${penalty("Borc alan", "vaxtında qaytarılmamış məbləğin")}`,
        "3.2. Dəbbə pulunun ödənilməsi Borc alanı əsas öhdəliyin icrasından azad etmir.",
      ].join("\n"),
    },
    ...closing(
      "loan",
      4,
      [
        "{n}.1. Bu müqavilə Borc verildiyi andan qüvvəyə minir və Tərəflər öhdəliklərini tam yerinə yetirənədək qüvvədədir.",
        "{n}.2. Müqavilənin şərtləri yalnız Tərəflərin yazılı razılığı ilə dəyişdirilə bilər.",
      ].join("\n"),
    ),
  ],
}

const NDA: StarterTemplate = {
  key: "nda",
  lang: "az",
  name: "Məxfilik haqqında saziş",
  titles: { az: "Məxfilik haqqında saziş", ru: "Соглашение о конфиденциальности", en: "Non-disclosure agreement" },
  descriptions: {
    az: "Danışıqlardan əvvəl: tərəflər bir-birinin məlumatını açıqlamamağı öhdələrinə götürür.",
    ru: "Перед переговорами: стороны обязуются не разглашать сведения друг друга.",
    en: "Before negotiations: each side undertakes not to disclose the other's information.",
  },
  contractType: "nda",
  durationMonths: 12,
  variables: [
    ...PARTY_FIELDS,
    NUMBER,
    DATE,
    END_DATE,
    text(
      "purpose",
      { az: "Məlumat hansı məqsədlə verilir?", ru: "С какой целью передаются сведения?", en: "Why is the information shared?" },
      { placeholders: { az: "məs.: əməkdaşlıq imkanlarının müzakirəsi", ru: "напр.: əməkdaşlıq imkanlarının müzakirəsi", en: "e.g. əməkdaşlıq imkanlarının müzakirəsi" } },
    ),
    days("secrecy_years", { az: "Saziş bitdikdən sonra məxfilik müddəti (il)", ru: "Срок конфиденциальности после окончания (лет)", en: "Secrecy after the agreement ends (years)" }, 3),
    CITY,
  ],
  clauses: [
    {
      id: "nda-opening",
      title: "MƏXFİLİK HAQQINDA SAZİŞ",
      body: [
        "№ {{contract_number}}",
        "{{city}} şəhəri, {{contract_date}}",
        "{{our_intro}}, bir tərəfdən, və {{counterparty_intro}}, digər tərəfdən (birlikdə — «Tərəflər», ayrılıqda — «Tərəf»), bu sazişi aşağıdakı şərtlərlə bağladılar.",
      ].join("\n\n"),
    },
    {
      id: "nda-subject",
      title: "1. Sazişin predmeti",
      body: [
        "1.1. Tərəflər aşağıdakı məqsədlə bir-birinə məxfi məlumat verə bilərlər: {{purpose}}.",
        "1.2. Məxfi məlumat dedikdə bir Tərəfin (Açıqlayan Tərəf) digər Tərəfə (Qəbul edən Tərəf) yazılı, şifahi, elektron və ya hər hansı digər formada verdiyi, ictimaiyyətə açıq olmayan kommersiya, maliyyə, texniki və digər məlumatlar başa düşülür.",
      ].join("\n"),
    },
    {
      id: "nda-duties",
      title: "2. Tərəflərin öhdəlikləri",
      body: [
        "2.1. Qəbul edən Tərəf məxfi məlumatdan yalnız 1.1-ci bənddə göstərilən məqsəd üçün istifadə etməyə, onu Açıqlayan Tərəfin yazılı razılığı olmadan üçüncü şəxslərə açıqlamamağa və öz məxfi məlumatını qoruduğundan aşağı olmayan səviyyədə qorumağa borcludur.",
        "2.2. Qəbul edən Tərəf məxfi məlumatı yalnız həmin məlumatla tanış olması zəruri olan və məxfilik öhdəliyi daşıyan işçilərinə və məsləhətçilərinə verə bilər.",
        "2.3. Açıqlayan Tərəfin tələbi ilə Qəbul edən Tərəf məxfi məlumatın daşıyıcılarını 10 (on) iş günü ərzində qaytarır və ya məhv edir.",
      ].join("\n"),
    },
    {
      id: "nda-exceptions",
      title: "3. İstisnalar",
      body: "3.1. Bu sazişin öhdəlikləri aşağıdakı məlumata şamil edilmir: Qəbul edən Tərəfin təqsiri olmadan ictimaiyyətə açıq olan və ya açıq olmuş məlumat; Qəbul edən Tərəfə əvvəlcədən qanuni yolla məlum olan məlumat; üçüncü şəxsdən məxfilik öhdəliyi olmadan qanuni yolla alınmış məlumat; qanunvericiliyin tələbi ilə səlahiyyətli dövlət orqanlarına təqdim edilməli olan məlumat.",
    },
    {
      id: "nda-liability",
      title: "4. Məsuliyyət",
      body: "4.1. Bu sazişin şərtlərini pozan Tərəf digər Tərəfə dəymiş zərəri Azərbaycan Respublikasının qanunvericiliyinə uyğun olaraq ödəyir.",
    },
    {
      id: "nda-term",
      title: "5. Sazişin müddəti",
      body: [
        "5.1. Bu saziş {{contract_date}} tarixindən qüvvəyə minir və {{contract_end_date}} tarixinədək qüvvədədir.",
        "5.2. Məxfilik öhdəlikləri sazişin müddəti bitdikdən sonra {{secrecy_years}} il ərzində qüvvədə qalır.",
      ].join("\n"),
    },
    {
      id: "nda-final",
      title: "6. Yekun müddəalar",
      body: [
        "6.1. Bu sazişdən irəli gələn mübahisələr danışıqlar yolu ilə, razılıq əldə olunmadıqda isə Azərbaycan Respublikasının qanunvericiliyinə uyğun olaraq məhkəmə qaydasında həll edilir.",
        "6.2. Sazişə dəyişikliklər və əlavələr yazılı formada tərtib olunub Tərəflər tərəfindən imzalandıqda qüvvəyə malikdir.",
        "6.3. Saziş eyni hüquqi qüvvəyə malik iki nüsxədə, hər Tərəf üçün bir nüsxə olmaqla tərtib edilir və ya elektron sənəd formasında imzalanır.",
      ].join("\n"),
    },
  ],
}

export const STARTER_TEMPLATES: readonly StarterTemplate[] = [SERVICE, SALE, SUPPLY, LEASE, WORKS, LOAN, NDA]

const PREFIX = "starter:"

/** `starter:lease` — how the wizard names a ready-made template among the organization's own. */
export function starterId(key: string): string {
  return `${PREFIX}${key}`
}

/** Every name a ready-made template goes by — its titles in each language and the name of its text (template-name.ts). */
export const STARTER_NAMES: readonly { key: string; names: readonly string[] }[] = STARTER_TEMPLATES.map((starter) => ({
  key: starter.key,
  names: [...new Set([starter.name, ...Object.values(starter.titles)])],
}))

export function starterByKey(key: string | null | undefined): StarterTemplate | null {
  if (!key) return null
  return STARTER_TEMPLATES.find((starter) => starter.key === key) ?? null
}

/** A variable as the wizard and the template library read it: one label, one placeholder. */
function variableIn(variable: StarterVariable, lang: FieldLang): TemplateVariable & { label: string; placeholder?: string } {
  const { labels, placeholders, ...rest } = variable
  return { ...rest, label: labels[lang], ...(placeholders ? { placeholder: placeholders[lang] } : {}) }
}

/** The ready-made template as the wizard's text builder takes it, its questions in the person's language. */
export function starterAsWizardTemplate(starter: StarterTemplate, lang: FieldLang): WizardTemplate {
  return {
    id: starterId(starter.key),
    name: starter.name,
    version: 1,
    defaultContractType: starter.contractType,
    defaultDurationMonths: starter.durationMonths,
    clauses: starter.clauses,
    variables: starter.variables.map((variable) => variableIn(variable, lang)),
  }
}

/** What a template card shows, for a ready-made one. */
export function starterCard(starter: StarterTemplate, lang: FieldLang) {
  return {
    key: starter.key,
    name: starter.titles[lang],
    description: starter.descriptions[lang],
    textLang: starter.lang,
    defaultContractType: starter.contractType,
    defaultDurationMonths: starter.durationMonths,
    // An opening per answer to the role tick is one clause to the reader.
    clauseCount: starter.clauses.filter((clause) => clause.conditional?.equals !== false).length,
    ownFieldCount: starter.variables.filter((variable) => !isStandardField(variable.name)).length,
    termFields: requiredTermFields(starter.variables),
    autoRenewClause: hasAutoRenewClause(starter.variables),
    // A private person can be the other side of every ready-made contract but the supply agreement.
    forPeople: starter.companiesOnly !== true,
  }
}

/** Does the template's text carry the auto-renewal clause? Then the wizard's tick writes it into the contract. */
export function hasAutoRenewClause(variables: readonly Pick<TemplateVariable, "name">[]): boolean {
  return variables.some((variable) => variable.name === "contract_auto_renew")
}

/** The contract's terms a template cannot be filled without: `contract_amount`, `contract_end_date`… */
export function requiredTermFields(variables: readonly TemplateVariable[]): string[] {
  return variables.filter((variable) => variable.required && variable.name.startsWith("contract_") && isStandardField(variable.name)).map((variable) => variable.name)
}

/** The ready-made template as a row of the organization's own library — the copy a person then edits. */
export function starterAsLibraryTemplate(starter: StarterTemplate) {
  return {
    name: starter.name,
    description: starter.descriptions[starter.lang],
    clauses: starter.clauses,
    // The library keeps one label per field: the text's own language.
    variables: starter.variables.map((variable) => variableIn(variable, starter.lang)),
    defaultContractType: starter.contractType,
    defaultDurationMonths: starter.durationMonths,
  }
}
