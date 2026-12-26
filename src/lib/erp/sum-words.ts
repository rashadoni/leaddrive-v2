/**
 * A number and a sum in words, as the printed sheets write them (ERP card 037; rules D-40, D-41, B-901). «manat» and «qəpik» are the
 * currency's own names and stay as they are on a sheet of either language, as the program prints them.
 */
import { SCALE, toUnits } from "@/lib/erp/document-math"

/** The language of a printed sheet (rules D-42, D-42a): the person chooses it, whatever language the screen speaks. */
export const PRINT_LANGUAGES = ["az", "ru"] as const
export type PrintLanguage = (typeof PRINT_LANGUAGES)[number]
export const isPrintLanguage = (text: string | null): text is PrintLanguage => (PRINT_LANGUAGES as readonly (string | null)[]).includes(text)

const AZ = {
  ones: ["", "bir", "iki", "üç", "dörd", "beş", "altı", "yeddi", "səkkiz", "doqquz"], tens: ["", "on", "iyirmi", "otuz", "qırx", "əlli", "altmış", "yetmiş", "səksən", "doxsan"], groups: ["", "min", "milyon", "milyard", "trilyon"],
}
function azGroup(value: number): string[] {
  const [hundreds, tens, ones] = [Math.floor(value / 100), Math.floor(value / 10) % 10, value % 10]
  return [hundreds > 1 ? AZ.ones[hundreds] : "", hundreds ? "yüz" : "", AZ.tens[tens], AZ.ones[ones]].filter(Boolean)
}

const RU = {
  ones: ["", "один", "два", "три", "четыре", "пять", "шесть", "семь", "восемь", "девять", "десять", "одиннадцать", "двенадцать", "тринадцать", "четырнадцать", "пятнадцать", "шестнадцать", "семнадцать", "восемнадцать", "девятнадцать"],
  tens: ["", "", "двадцать", "тридцать", "сорок", "пятьдесят", "шестьдесят", "семьдесят", "восемьдесят", "девяносто"],
  hundreds: ["", "сто", "двести", "триста", "четыреста", "пятьсот", "шестьсот", "семьсот", "восемьсот", "девятьсот"],
  groups: [["", "", ""], ["тысяча", "тысячи", "тысяч"], ["миллион", "миллиона", "миллионов"], ["миллиард", "миллиарда", "миллиардов"], ["триллион", "триллиона", "триллионов"]],
}
function ruGroup(value: number, feminine: boolean): string[] {
  const rest = value % 100
  const last = rest < 20 ? rest : rest % 10
  const word = feminine && last === 1 ? "одна" : feminine && last === 2 ? "две" : RU.ones[last]
  return [RU.hundreds[Math.floor(value / 100)], rest < 20 ? "" : RU.tens[Math.floor(rest / 10)], word].filter(Boolean)
}
const ruForm = (value: number) => (value % 100 >= 11 && value % 100 <= 14 ? 2 : value % 10 === 1 ? 0 : value % 10 >= 2 && value % 10 <= 4 ? 1 : 2)

/** 2360 → «iki min üç yüz altmış», «две тысячи триста шестьдесят». */
export function numberInWords(value: bigint, language: PrintLanguage): string {
  if (value === 0n) return language === "az" ? "sıfır" : "ноль"
  const groups: number[] = []
  for (let left = value < 0n ? -value : value; left > 0n; left /= 1000n) groups.push(Number(left % 1000n))
  const words = groups.flatMap((group, index) => ({ group, index })).reverse().flatMap(({ group, index }) => {
    if (!group) return []
    // «min», not «bir min»; a million and more are counted: «bir milyon».
    if (language === "az") return [...(index === 1 && group === 1 ? [] : azGroup(group)), AZ.groups[index]].filter(Boolean)
    return [...ruGroup(group, index === 1), RU.groups[index][ruForm(group)]].filter(Boolean)
  })
  return [...(value < 0n ? ["minus"] : []), ...words].join(" ").replace(/^minus/, language === "az" ? "mənfi" : "минус")
}
const capital = (text: string, language: PrintLanguage) => text.charAt(0).toLocaleUpperCase(language) + text.slice(1)

/** «İki min üç yüz altmış manat 00 qəpik». */
export function sumInWords(amount: string, language: PrintLanguage): string {
  const all = toUnits(amount, SCALE.money)
  const size = all < 0n ? -all : all
  const whole = size / 100n
  return `${capital(numberInWords(all < 0n ? -whole : whole, language), language)} manat ${String(size % 100n).padStart(2, "0")} qəpik`
}
/** «21 496=00»: how a sheet of the cash desk writes a sum. */
export function cashFigure(amount: string): string {
  const all = toUnits(amount, SCALE.money)
  const size = all < 0n ? -all : all
  return `${all < 0n ? "-" : ""}${String(size / 100n).replace(/\B(?=(\d{3})+(?!\d))/g, " ")}=${String(size % 100n).padStart(2, "0")}`
}
