/** A month inside a sentence, in the case the sentence needs (ERP card 039): «Noyabrın ƏDV-si», «Осталось с октября», «Зачесть в декабре». The browser has no such forms. */
const AZ = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avqust", "sentyabr", "oktyabr", "noyabr", "dekabr"]
const AZ_OF = ["yanvarın", "fevralın", "martın", "aprelin", "mayın", "iyunun", "iyulun", "avqustun", "sentyabrın", "oktyabrın", "noyabrın", "dekabrın"]
const RU = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"]
const RU_FROM = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"]
const RU_IN = ["январе", "феврале", "марте", "апреле", "мае", "июне", "июле", "августе", "сентябре", "октябре", "ноябре", "декабре"]
const EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

/** name — «ноябрь»; of — «noyabrın», «за ноябрь»; from — «oktyabrdan», «с октября»; at — «dekabrda», «в декабре»; into — «noyabra», «в ноябрь»; whom — «noyabrı bağla», «закрыть ноябрь». */
export type MonthCase = "name" | "of" | "from" | "at" | "into" | "whom"
export function monthCase(locale: string, month: string, as: MonthCase): string {
  const index = Number(month.slice(5, 7)) - 1
  if (locale === "ru") return (as === "from" ? RU_FROM : as === "at" ? RU_IN : RU)[index]
  if (locale !== "az") return EN[index]
  const soft = AZ[index] === "aprel"
  return as === "of" ? AZ_OF[index] : as === "whom" ? AZ_OF[index].slice(0, -1) : `${AZ[index]}${as === "from" ? (soft ? "dən" : "dan") : as === "at" ? (soft ? "də" : "da") : as === "into" ? (soft ? "ə" : "a") : ""}`
}
/** At the start of a line: «İyun», «Ноябрь». */
export const capitalMonth = (locale: string, text: string) => text.charAt(0).toLocaleUpperCase(locale) + text.slice(1)
