/**
 * The invented staff of the demonstration company, as plain arithmetic (owner, 2026-12-22: «заполнишь тенант
 * leaddrive сотрудниками и демо данными, чтоб можно было показывать и анализировать»).
 *
 * Who they are, when each comes and goes on a given day, and when each is on leave, ill or away — decided here and
 * nowhere else. Everything is a function of (person, date): a repeated or late run decides the same thing, so the
 * writer (personnel-demo.ts) creates what is missing and nothing twice.
 *
 * Every name, date and number is made up. The numbers are of a kind nobody has: the FİN begins with «7DEMO», the
 * phones are extensions or have 000 where a subscriber would be.
 */
import type { InstructionBody } from "@/lib/mtm/positions"
import { between, dayKeyWeekday, random, seedOf } from "@/lib/mtm/demo-pulse-plan"
import { minutesOfDay, type MtmAttendanceRule } from "@/lib/mtm/attendance-rules"
import type { EmployeeDossierInput } from "@/lib/mtm/employee-dossier"
import { addDateKeyDays } from "@/lib/mtm/mobile-week"

/** The company «came to LeadDrive» this day: the first day the invented staff have on the timesheet. */
export const PERSONNEL_DEMO_START = "2026-09-01"
/** `mtm_agents.externalCode` of an invented person, and the beginning of every key written for one. */
export const PERSONNEL_DEMO_PREFIX = "personnel-demo:"
export const personnelDemoCode = (person: Pick<DemoPerson, "key">) => `${PERSONNEL_DEMO_PREFIX}${person.key}`
export const isPersonnelDemoCode = (externalCode: string | null | undefined) => Boolean(externalCode?.startsWith(PERSONNEL_DEMO_PREFIX))

type Habit = "early" | "steady" | "late"
export type DemoPerson = {
  key: string
  name: string
  legalName: string
  gender: "female" | "male"
  position: string
  department: string
  hired: string
  born: string
  extension: string
  habit: Habit
  married: boolean
  child?: { name: string; born: string }
  studied: { level: "bachelor" | "master" | "vocational"; at: string; what: string; year: number }
  street: string
  /** Travels for work. */
  travels?: boolean
  /** What HR has not collected yet — so the card has something to ask for. */
  missing?: ReadonlyArray<"document" | "address" | "education" | "contract">
}

const HEAD = "Rəhbərlik", SALES = "Satış", CARE = "Müştəri xidməti", IT = "İnformasiya texnologiyaları", MONEY = "Maliyyə", PEOPLE = "Kadrlar"

export const PERSONNEL_DEMO_PEOPLE: readonly DemoPerson[] = [
  { key: "p01", name: "Nigar Səfərli", legalName: "Səfərli Nigar Tural qızı", gender: "female", position: "İcraçı direktor", department: HEAD, hired: "2021-02-15", born: "1984-03-18",
    extension: "101", habit: "early", married: true, child: { name: "Səfərli Aylin", born: "2013-06-09" }, studied: { level: "master", at: "ADA Universiteti", what: "Biznesin idarə edilməsi", year: 2009 }, street: "Nizami küçəsi 90, mənzil 14", travels: true },
  { key: "p02", name: "Emin Cəfərov", legalName: "Cəfərov Emin Rövşən oğlu", gender: "male", position: "Satış şöbəsinin rəhbəri", department: SALES, hired: "2021-06-01", born: "1987-01-27",
    extension: "110", habit: "steady", married: true, child: { name: "Cəfərov Murad", born: "2016-11-02" }, studied: { level: "bachelor", at: "Azərbaycan Dövlət İqtisad Universiteti", what: "Marketinq", year: 2008 }, street: "Həsən bəy Zərdabi prospekti 78, mənzil 31", travels: true },
  { key: "p03", name: "Lalə Kərimova", legalName: "Kərimova Lalə Azər qızı", gender: "female", position: "Böyük satış meneceri", department: SALES, hired: "2022-04-11", born: "1991-07-05",
    extension: "111", habit: "steady", married: true, studied: { level: "bachelor", at: "Bakı Dövlət Universiteti", what: "Beynəlxalq münasibətlər", year: 2012 }, street: "Şərifzadə küçəsi 142, mənzil 8", travels: true },
  { key: "p04", name: "Orxan Bayramov", legalName: "Bayramov Orxan Elşən oğlu", gender: "male", position: "Satış meneceri", department: SALES, hired: "2024-02-05", born: "1996-12-29",
    extension: "112", habit: "late", married: false, studied: { level: "bachelor", at: "Qərbi Kaspi Universiteti", what: "Menecment", year: 2018 }, street: "Əhməd Rəcəbli küçəsi 11, mənzil 45", missing: ["education"] },
  { key: "p05", name: "Fidan Abbaslı", legalName: "Abbaslı Fidan Vüqar qızı", gender: "female", position: "Satış meneceri", department: SALES, hired: "2026-11-16", born: "2001-05-14",
    extension: "113", habit: "early", married: false, studied: { level: "bachelor", at: "Azərbaycan Dillər Universiteti", what: "Tərcümə", year: 2023 }, street: "Tbilisi prospekti 57, mənzil 102", missing: ["document", "contract"] },
  { key: "p06", name: "Rəşad Quluzadə", legalName: "Quluzadə Rəşad Nadir oğlu", gender: "male", position: "Müştəri xidmətinin rəhbəri", department: CARE, hired: "2021-09-13", born: "1988-10-11",
    extension: "120", habit: "steady", married: true, child: { name: "Quluzadə Zəhra", born: "2018-02-20" }, studied: { level: "bachelor", at: "Azərbaycan Texniki Universiteti", what: "Telekommunikasiya", year: 2010 }, street: "Mir Cəlal küçəsi 23, mənzil 6" },
  { key: "p07", name: "Aytac Muradova", legalName: "Muradova Aytac Samir qızı", gender: "female", position: "Dəstək mütəxəssisi", department: CARE, hired: "2023-01-23", born: "1997-02-08",
    extension: "121", habit: "early", married: false, studied: { level: "bachelor", at: "Sumqayıt Dövlət Universiteti", what: "İnformatika", year: 2019 }, street: "Sülh küçəsi 5, mənzil 19" },
  { key: "p08", name: "Kənan Əsgərov", legalName: "Əsgərov Kənan Zaur oğlu", gender: "male", position: "Dəstək mütəxəssisi", department: CARE, hired: "2024-07-01", born: "1999-08-22",
    extension: "122", habit: "late", married: false, studied: { level: "vocational", at: "Bakı Dövlət Rabitə və Nəqliyyat Kolleci", what: "Kompüter şəbəkələri", year: 2020 }, street: "Koroğlu Rəhimov küçəsi 34, mənzil 77", missing: ["address"] },
  { key: "p09", name: "Səbinə Həsənli", legalName: "Həsənli Səbinə İlqar qızı", gender: "female", position: "Tətbiq üzrə mütəxəssis", department: CARE, hired: "2023-10-02", born: "1994-04-30",
    extension: "123", habit: "steady", married: true, child: { name: "Həsənli Kamal", born: "2021-09-17" }, studied: { level: "master", at: "Azərbaycan Dövlət Neft və Sənaye Universiteti", what: "Kompüter mühəndisliyi", year: 2018 }, street: "İnşaatçılar prospekti 48, mənzil 21", travels: true },
  { key: "p10", name: "Tural İsmayılzadə", legalName: "İsmayılzadə Tural Fikrət oğlu", gender: "male", position: "Texniki direktor", department: IT, hired: "2021-03-01", born: "1985-09-03",
    extension: "130", habit: "late", married: true, child: { name: "İsmayılzadə Leyla", born: "2015-04-25" }, studied: { level: "master", at: "Bakı Mühəndislik Universiteti", what: "Proqram mühəndisliyi", year: 2010 }, street: "Zivərbəy Əhmədbəyov küçəsi 9, mənzil 3" },
  { key: "p11", name: "Ülviyyə Nəbiyeva", legalName: "Nəbiyeva Ülviyyə Ramin qızı", gender: "female", position: "Proqramçı", department: IT, hired: "2022-08-15", born: "1995-06-16",
    extension: "131", habit: "steady", married: false, studied: { level: "bachelor", at: "ADA Universiteti", what: "Kompüter elmləri", year: 2017 }, street: "Fətəli Xan Xoyski prospekti 115, mənzil 60" },
  { key: "p12", name: "Cavid Rüstəmov", legalName: "Rüstəmov Cavid Tofiq oğlu", gender: "male", position: "Proqramçı", department: IT, hired: "2024-05-20", born: "1998-11-19",
    extension: "132", habit: "late", married: false, studied: { level: "bachelor", at: "Bakı Mühəndislik Universiteti", what: "İnformasiya texnologiyaları", year: 2020 }, street: "Əlövsət Quliyev küçəsi 131, mənzil 12" },
  { key: "p13", name: "Zeynəb Tağıyeva", legalName: "Tağıyeva Zeynəb Mübariz qızı", gender: "female", position: "Baş mühasib", department: MONEY, hired: "2021-04-05", born: "1979-01-09",
    extension: "140", habit: "early", married: true, child: { name: "Tağıyev Əli", born: "2006-03-12" }, studied: { level: "master", at: "Azərbaycan Dövlət İqtisad Universiteti", what: "Mühasibat uçotu və audit", year: 2002 }, street: "Cəfər Cabbarlı küçəsi 44, mənzil 27" },
  { key: "p14", name: "Fərid Mehdiyev", legalName: "Mehdiyev Fərid Akif oğlu", gender: "male", position: "Mühasib", department: MONEY, hired: "2023-06-19", born: "1993-10-25",
    extension: "141", habit: "steady", married: true, studied: { level: "bachelor", at: "Azərbaycan Kooperasiya Universiteti", what: "Maliyyə", year: 2015 }, street: "Məhəmməd Hadi küçəsi 88, mənzil 54" },
  { key: "p15", name: "Günay Əlizadə", legalName: "Əlizadə Günay Rafiq qızı", gender: "female", position: "Kadrlar üzrə menecer", department: PEOPLE, hired: "2022-01-10", born: "1990-12-31",
    extension: "150", habit: "early", married: true, child: { name: "Əlizadə Nur", born: "2019-08-05" }, studied: { level: "bachelor", at: "Bakı Dövlət Universiteti", what: "Psixologiya", year: 2011 }, street: "Rəsul Rza küçəsi 62, mənzil 9" },
  { key: "p16", name: "Elnur Şahbazov", legalName: "Şahbazov Elnur Natiq oğlu", gender: "male", position: "Ofis administratoru", department: PEOPLE, hired: "2025-03-03", born: "1992-05-28",
    extension: "151", habit: "steady", married: false, studied: { level: "vocational", at: "Bakı Turizm Peşə Məktəbi", what: "Xidmət işi", year: 2012 }, street: "Asəf Zeynallı küçəsi 7, mənzil 40", missing: ["document"] },
]

/** Someone's first day on the timesheet: the day the company came to LeadDrive, or their own first day after it. */
export const demoFirstDay = (person: DemoPerson) => (person.hired > PERSONNEL_DEMO_START ? person.hired : PERSONNEL_DEMO_START)

/** What HR has written about them so far. */
export function demoDossier(person: DemoPerson): EmployeeDossierInput {
  const lacks = new Set(person.missing ?? []), number = Number(person.key.slice(1)), two = String(number).padStart(2, "0")
  return {
    expectedVersion: 0,
    person: {
      legalName: person.legalName, birthDate: person.born, gender: person.gender, citizenship: "Azərbaycan",
      docKind: lacks.has("document") ? null : "id_card", fin: lacks.has("document") ? null : `7DEMO${two}`, docNumber: lacks.has("document") ? null : `AA 00000${two}`,
      docIssuedOn: lacks.has("document") ? null : "2020-02-10", docIssuedBy: lacks.has("document") ? null : "Asan 1",
      registeredAddress: lacks.has("address") ? null : `Bakı şəhəri, ${person.street}`, livingAddress: lacks.has("address") ? null : `Bakı şəhəri, ${person.street}`,
      emergencyName: person.married ? "Həyat yoldaşı" : "Ana", emergencyRelation: person.married ? "Həyat yoldaşı" : "Ana", emergencyPhone: `+994 50 000 00 ${two}`,
    },
    family: { maritalStatus: person.married ? "married" : "single", members: person.child ? [{ relation: "child", name: person.child.name, birthDate: person.child.born }] : [] },
    education: lacks.has("education") ? [] : [{ level: person.studied.level, institution: person.studied.at, speciality: person.studied.what, graduatedYear: person.studied.year }],
    military: { status: person.gender === "male" ? "liable" : "not_liable", ticketNumber: null, rank: null },
    contract: lacks.has("contract") ? { number: null, signedOn: null, term: null, endsOn: null, probationMonths: 3, regime: "full", workplace: "main", ssn: null }
      : { number: `ƏM-${person.hired.slice(0, 4)}/${two}`, signedOn: person.hired, term: "indefinite", endsOn: null, probationMonths: 3, regime: "full", workplace: "main", ssn: `000000000${two}` },
  }
}

/** Leave used before the company came to LeadDrive, for the work year that was running then. */
export function demoLeaveOpening(person: DemoPerson): { usedDays: number; carryDays: number } {
  const seed = seedOf(`${person.key}:opening`)
  return { usedDays: [0, 5, 7][seed % 3], carryDays: [0, 2, 4, 7][(seed >>> 4) % 4] }
}

// ── One day ──────────────────────────────────────────────────────────────────

export type DemoMark = { type: "START" | "PAUSE" | "RESUME" | "FINISH"; minute: number }
export type DemoDay = { marks: DemoMark[]; pausedMinutes: number; lateMinutes: number }

const HABITS: Record<Habit, { from: number; to: number; late: number }> = {
  early: { from: -22, to: -3, late: 0.02 },
  steady: { from: -9, to: 6, late: 0.06 },
  late: { from: -4, to: 9, late: 0.17 },
}

/**
 * The marks a person makes on a working day, in minutes from midnight by the company's own hours; null — they did
 * not come and nobody said why (a couple of times a year: there has to be something to ask about).
 */
export function planDemoDay(person: DemoPerson, date: string, rule: Pick<MtmAttendanceRule, "startTime" | "endTime" | "lunchMinutes" | "lunchStart" | "lateGraceMinutes">): DemoDay | null {
  const next = random(seedOf(`${PERSONNEL_DEMO_PREFIX}${person.key}:${date}`)), habit = HABITS[person.habit]
  if (next() < 0.006) return null
  const opens = minutesOfDay(rule.startTime), closes = minutesOfDay(rule.endTime)
  const late = next() < habit.late
  const start = opens + (late ? rule.lateGraceMinutes + between(next, 4, 48) : between(next, habit.from, habit.to))
  // An ordinary evening ends on time; about one a month runs over, and only those are overtime.
  const stays = next() < 0.045, after = stays ? between(next, 55, 130) : between(next, 0, 7)
  const finish = Math.min(closes + after, 23 * 60 + 30)
  const marks: DemoMark[] = [{ type: "START", minute: start }]
  let pausedMinutes = 0
  if (rule.lunchMinutes > 0) {
    const lunch = (rule.lunchStart ? minutesOfDay(rule.lunchStart) : Math.round((opens + closes - rule.lunchMinutes) / 2)) + between(next, -6, 18)
    // Whoever comes early eats longer: the day adds up to the company's hours, or a few minutes less.
    pausedMinutes = stays ? rule.lunchMinutes + between(next, -10, 5) : rule.lunchMinutes + Math.max(0, opens - start) + after + between(next, 2, 8)
    pausedMinutes = Math.max(15, pausedMinutes)
    if (lunch > start && lunch + pausedMinutes < finish) marks.push({ type: "PAUSE", minute: lunch }, { type: "RESUME", minute: lunch + pausedMinutes })
    else pausedMinutes = 0
  }
  marks.push({ type: "FINISH", minute: finish })
  return { marks, pausedMinutes, lateMinutes: Math.max(0, start - opens) }
}

// ── Leave, illness, trips ────────────────────────────────────────────────────

export type DemoAbsence = { kind: "ANNUAL_LEAVE" | "SICK_LEAVE" | "BUSINESS_TRIP" | "TIME_OFF" | "REMOTE_WORK"; from: string; to: string; reason: string }
const REASONS: Record<DemoAbsence["kind"], readonly string[]> = {
  ANNUAL_LEAVE: ["Əmək məzuniyyəti", "Ailə ilə istirahət", "Məzuniyyət"],
  SICK_LEAVE: ["Qrip, xəstəlik vərəqəsi var", "Həkim istirahət yazıb", "Yüksək hərarət"],
  BUSINESS_TRIP: ["Gəncədə müştəri ilə görüş", "Sumqayıtda sistemin təqdimatı", "Şəkidə işə salınma"],
  TIME_OFF: ["Ailə işləri", "Sənəd işləri", "Şəxsi səbəb"],
  REMOTE_WORK: ["Evdən işləyəcəyəm", "Uşağa baxmaq lazımdır", "Usta gələcək"],
}
/** The Monday of the week that holds 4 January, moved by whole weeks: 0…51. */
function mondayOf(year: number, week: number): string {
  const fourth = `${year}-01-04`
  return addDateKeyDays(fourth, -((dayKeyWeekday(fourth) + 6) % 7) + week * 7)
}

/** A person's year: two weeks of leave and one more, an illness, for those who travel two trips, a day off. Never two at once. */
export function demoYear(person: DemoPerson, year: number): DemoAbsence[] {
  const next = random(seedOf(`${PERSONNEL_DEMO_PREFIX}${person.key}:${year}`)), taken = new Set<number>(), absences: DemoAbsence[] = []
  const week = (length: number) => {
    for (let guard = 0; guard < 200; guard += 1) {
      const first = between(next, 1, 50 - length)
      const weeks = Array.from({ length: length + 2 }, (_, index) => first - 1 + index)
      // A free week on either side: nobody comes back from leave straight into an illness.
      if (weeks.some((one) => taken.has(one))) continue
      for (const one of weeks) taken.add(one)
      return mondayOf(year, first)
    }
    return null
  }
  const add = (kind: DemoAbsence["kind"], length: number, shift: number, days: number) => {
    const monday = week(length)
    if (monday) absences.push({ kind, from: addDateKeyDays(monday, shift), to: addDateKeyDays(monday, shift + days - 1), reason: REASONS[kind][between(next, 0, 2)] })
  }
  add("ANNUAL_LEAVE", 2, 0, 14)
  add("ANNUAL_LEAVE", 1, 0, 7)
  add("SICK_LEAVE", 1, between(next, 0, 1), between(next, 2, 4))
  add("REMOTE_WORK", 1, between(next, 1, 3), 2)
  add("TIME_OFF", 1, between(next, 0, 4), 1)
  if (person.travels) for (let trip = 0; trip < 2; trip += 1) add("BUSINESS_TRIP", 1, between(next, 0, 2), between(next, 2, 3))
  return absences.sort((left, right) => left.from.localeCompare(right.from))
}

/** On a day the plan leaves everybody at work, one of these stays at home: a company where nobody is ever away is not believed. */
export function demoSomebodyAway(date: string, people: readonly DemoPerson[]): { person: DemoPerson; absence: DemoAbsence } | null {
  if (!people.length) return null
  const next = random(seedOf(`${PERSONNEL_DEMO_PREFIX}away:${date}`)), kind = next() < 0.6 ? "SICK_LEAVE" : "TIME_OFF"
  return { person: people[between(next, 0, people.length - 1)], absence: { kind, from: date, to: addDateKeyDays(date, kind === "SICK_LEAVE" ? between(next, 0, 2) : 0), reason: REASONS[kind][between(next, 0, 2)] } }
}

/** A request that waits for somebody's decision: made for this day, so an approved one is followed by another tomorrow. */
export function demoWaitingRequest(date: string, slot: number, people: readonly DemoPerson[]): { person: DemoPerson; absence: DemoAbsence } | null {
  if (!people.length) return null
  const next = random(seedOf(`${PERSONNEL_DEMO_PREFIX}waiting:${date}:${slot}`))
  const person = people[between(next, 0, people.length - 1)]
  const kind = (["ANNUAL_LEAVE", "TIME_OFF", "REMOTE_WORK"] as const)[slot % 3]
  const monday = addDateKeyDays(date, ((8 - dayKeyWeekday(date)) % 7 || 7) + 7 * (kind === "ANNUAL_LEAVE" ? between(next, 2, 5) : between(next, 0, 1)))
  const shift = kind === "ANNUAL_LEAVE" ? 0 : between(next, 0, 3), days = kind === "ANNUAL_LEAVE" ? 7 : kind === "REMOTE_WORK" ? 2 : 1
  return { person, absence: { kind, from: addDateKeyDays(monday, shift), to: addDateKeyDays(monday, shift + days - 1), reason: REASONS[kind][between(next, 0, 2)] } }
}

// ── What HR has told everybody ───────────────────────────────────────────────

export const PERSONNEL_DEMO_ANNOUNCEMENTS: ReadonlyArray<{ title: string; body: string; pinned: boolean; department: string | null }> = [
  { title: "Müştəri görüşlərinin aylıq xülasəsi", body: "Hər ayın ilk bazar ertəsi saat 10:00-da böyük otaqda. Hər kəs bir uğurlu və bir çətin görüşü danışır.", pinned: false, department: SALES },
  { title: "İngilis dili kursu başlayır", body: "Dərslər çərşənbə axşamı və cümə axşamı saat 17:00-da, ofisdə. Qoşulmaq istəyənlər Günay xanıma yazsın.", pinned: false, department: null },
  { title: "Gəliş və gedişi telefonda qeyd edirik", body: "Səhər ofisə girəndə «İşə başla», axşam çıxanda «Günü bitir» düyməsini basın. Məzuniyyət və icazə müraciətləri də oradadır.", pinned: true, department: null },
]

/** What a place pays a month and how many places there are when it is not one: «Vəzifələr» of the demonstration company. */
export const PERSONNEL_DEMO_POSITIONS: Readonly<Record<string, { pay: number; places?: number }>> = {
  "İcraçı direktor": { pay: 4500 }, "Satış şöbəsinin rəhbəri": { pay: 2200 }, "Böyük satış meneceri": { pay: 1400 }, "Satış meneceri": { pay: 950, places: 3 },
  "Müştəri xidmətinin rəhbəri": { pay: 1900 }, "Dəstək mütəxəssisi": { pay: 850, places: 3 }, "Tətbiq üzrə mütəxəssis": { pay: 1200 }, "Texniki direktor": { pay: 3800 }, "Proqramçı": { pay: 2100, places: 2 },
  "Baş mühasib": { pay: 1800 }, "Mühasib": { pay: 1050 }, "Kadrlar üzrə menecer": { pay: 1300 }, "Ofis administratoru": { pay: 750 },
}
/** Job descriptions of two of them, so the list shows both kinds of row. */
export const PERSONNEL_DEMO_INSTRUCTIONS: Readonly<Record<string, InstructionBody>> = {
  "Satış meneceri": {
    duties: "Yeni müştərilərlə danışır və ehtiyaclarını öyrənir\nTəklif hazırlayır və müştəriyə göndərir\nHər danışığın nəticəsini CRM-də qeyd edir\nSatış planını yerinə yetirir",
    rights: "5 %-ə qədər güzəşt təklif etmək\nMüştəri ilə görüş təyin etmək", responsibility: "Müştəri məlumatlarının məxfiliyinə görə\nTəklifdəki qiymətlərin düzgünlüyünə görə", requirements: "Ali təhsil\nSatışda ən azı 1 il təcrübə",
  },
  "Baş mühasib": {
    duties: "Şirkətin mühasibat uçotunu aparır\nVergi hesabatlarını vaxtında təqdim edir\nƏmək haqqını hesablayır", rights: "Bütün maliyyə sənədlərini tələb etmək", responsibility: "Hesabatların düzgünlüyünə və vaxtına görə", requirements: "Ali iqtisadi təhsil\nMühasibatda ən azı 5 il təcrübə",
  },
}
/** Changes the cards have been through: a raise in force, somebody standing in, and one order that waits for its signature. Days are counted from the day the company is filled. */
export const PERSONNEL_DEMO_CHANGES: ReadonlyArray<{ person: string; kind: "salary" | "acting"; sum: number; from: number; to?: number; actingFor?: string; reason: string; signed: boolean }> = [
  { person: "p03", kind: "salary", sum: 1550, from: -22, reason: "Rübün satış planı artıqlaması ilə yerinə yetirilib", signed: true },
  { person: "p07", kind: "acting", sum: 150, from: -3, to: 18, actingFor: "p06", reason: "Rəhbər məzuniyyətdədir", signed: true },
  { person: "p12", kind: "salary", sum: 2300, from: 9, reason: "Sınaq müddətindən sonra razılaşdırılıb", signed: false },
]
/** Who leaves in the demo: the order is signed by hand, the last day is ahead and part of the things is handed over. `from` counts days from today. */
export const PERSONNEL_DEMO_EXIT = { person: "p08", reason: "own", lastDay: 18, noticeOn: -12, handedOver: 2 } as const

/** What the company gave to whom; `days` — how long ago. The one who leaves (PERSONNEL_DEMO_EXIT) has something to return. */
export const PERSONNEL_DEMO_PROPERTY: ReadonlyArray<{ person: string; name: string; number: string | null; note?: string; days: number; returned?: number }> = [
  { person: "p02", name: "Noutbuk Dell Latitude", number: "LD-014", note: "çanta və adapterlə", days: 110 }, { person: "p02", name: "Telefon", number: "LD-031", days: 110 }, { person: "p02", name: "Xidməti avtomobil", number: null, note: "açar və texpasport", days: 64 },
  { person: "p03", name: "Noutbuk HP ProBook", number: "LD-015", days: 108 }, { person: "p03", name: "SIM kart", number: "050 000 00 03", days: 108 },
  { person: "p05", name: "Noutbuk Lenovo ThinkPad", number: "LD-042", days: 36 }, { person: "p05", name: "Giriş kartı", number: "113", days: 36 },
  { person: "p08", name: "Noutbuk Lenovo ThinkPad", number: "LD-027", days: 95 }, { person: "p08", name: "Qulaqlıq", number: null, days: 95 },
  { person: "p10", name: "Noutbuk MacBook Pro", number: "LD-003", days: 112 }, { person: "p10", name: "Monitor 27\"", number: "LD-052", days: 80 },
  { person: "p11", name: "Noutbuk MacBook Pro", number: "LD-004", days: 101 }, { person: "p11", name: "Köhnə noutbuk", number: "LD-001", days: 112, returned: 101 },
  { person: "p16", name: "Ofisin açarları", number: null, note: "3 ədəd", days: 90 },
]
/** One asks and waits, two were given before; `days` — how long ago. */
export const PERSONNEL_DEMO_CERTIFICATES: ReadonlyArray<{ person: string; kind: "work" | "pay"; addressee: string; note?: string; days: number; given: boolean }> = [
  { person: "p07", kind: "work", addressee: "Uşaq bağçası", days: 21, given: true },
  { person: "p11", kind: "work", addressee: "Səfirlik", days: 9, given: true },
  { person: "p14", kind: "pay", addressee: "Bank", note: "İpoteka krediti üçün, cümə gününə qədər lazımdır", days: 0, given: false },
]
/** Days that are near when the company is filled: whose, and in how many days. */
export const PERSONNEL_DEMO_DEADLINES = { contract: { person: "p09", inDays: 26 }, document: { person: "p12", inDays: 18 } } as const

/** «Şəxsi işlər»: who has moved to another address and who is asked for a bank account. */
export const PERSONNEL_DEMO_MOVED = { key: "p07", address: "Bakı şəhəri, Nümunə küçəsi 48, mənzil 12" }
export const PERSONNEL_DEMO_ASKED = "p16"

type DemoStep = { days: number; at: string; step: { action: "missed" | "offer" | "thinking" } | { action: "meet"; past?: true } | { action: "reject"; reason: "pay" | "experience" } }
/** Whom the company looks for: two places of the staff list that stand empty, and people at every step. `days` — how long ago; the numbers belong to nobody. */
export const PERSONNEL_DEMO_VACANCIES: ReadonlyArray<{ position: string; days: number; pay: { from: string; to: string } | null; wants: string[]; about: string; candidates: ReadonlyArray<{ name: string; phone: string; source: "insta" | "site" | "wa" | "team" | "hand"; by?: string; days: number; note?: string; stars?: number; steps: DemoStep[] }> }> = [
  { position: "Satış meneceri", days: 12, pay: { from: "900", to: "1200" }, wants: ["ready:experience", "ready:russian", "Kompüterdə sərbəst işləyir"], about: "Yeni müştərilərlə danışırsınız, təklif hazırlayıb göndərirsiniz. İlk ay yanınızda təcrübəli əməkdaş olur.", candidates: [
    { name: "Ramin Əsgərov", phone: "+994500000201", source: "insta", days: 1, steps: [] },
    { name: "Nərmin Hacıyeva", phone: "+994500000202", source: "wa", days: 2, note: "Satışda 2 il işləyib", steps: [] },
    { name: "Kənan Rüstəmov", phone: "+994500000203", source: "site", days: 3, steps: [{ days: 1, at: "11:20", step: { action: "missed" } }] },
    { name: "Aysel Nağıyeva", phone: "+994500000204", source: "team", by: "p03", days: 5, note: "Lalə xanımla əvvəlki işdə çalışıb", steps: [{ days: 2, at: "12:10", step: { action: "meet" } }] },
    { name: "Tural Ağayev", phone: "+994500000205", source: "site", days: 9, note: "Yaxşı danışır, müştəri bazası var", stars: 5, steps: [{ days: 7, at: "10:30", step: { action: "meet", past: true } }, { days: 3, at: "16:40", step: { action: "offer" } }] },
    { name: "Elnur Sadıqov", phone: "+994500000206", source: "insta", days: 10, stars: 3, steps: [{ days: 8, at: "15:00", step: { action: "meet", past: true } }, { days: 5, at: "12:00", step: { action: "reject", reason: "pay" } }] },
  ] },
  { position: "Dəstək mütəxəssisi", days: 6, pay: null, wants: ["ready:teach", "Növbə ilə işləyə bilir"], about: "Müştərilərin suallarına telefonda və WhatsApp-da cavab verirsiniz.", candidates: [
    { name: "Günel Məlikova", phone: "+994500000207", source: "wa", days: 1, steps: [] },
    { name: "Vüsal İsmayılov", phone: "+994500000208", source: "hand", days: 4, steps: [{ days: 3, at: "14:15", step: { action: "meet" } }] },
  ] },
]
