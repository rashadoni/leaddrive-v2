/** The words of questions to a supplier: in a tender beside the prices, and on the page of an information request where no price is asked. */
import type { InquiryLang } from "@/lib/procurement/inquiry/rules"

export interface AskedWords {
  title: string; text: string; yes: string; no: string; answer: string; must: string; need: string
  hello: (buyer: string) => string; sub: (count: number) => string; number: string; noPrice: string
  files: string; filesText: string; name: string; filled: (count: number, all: number) => string; send: string; resend: string
  sent: string; sentText: (buyer: string) => string; yours: string; ended: string; endedText: string; back: string; noDoneText: string
}
export const ASKED_WORDS: Record<InquiryLang, AskedWords> = {
  az: {
    title: "Alıcının sualları", text: "Cavablarınız qiymətlə birlikdə müqayisə olunur", yes: "Bəli", no: "Xeyr", answer: "Cavabınız", must: "cavab vacibdir", need: "Bu suala cavab verin.",
    hello: (buyer) => `${buyer} sizə bir neçə sual verir`, sub: (count) => `Sualların sayı: ${count}. Qeydiyyat lazım deyil.`, number: "Məlumat sorğusu", noPrice: "Qiymət yazmaq lazım deyil",
    files: "Kataloq və ya sertifikatınız var?", filesText: "Vacib deyil", name: "Adınız", filled: (count, all) => `${all} sualdan ${count} cavab`, send: "Cavabları göndər", resend: "Dəyişikliyi göndər",
    sent: "Cavablarınız göndərildi", sentText: (buyer) => `${buyer} onları artıq görür. Son günədək dəyişə bilərsiniz.`, yours: "Sizin cavablarınız", ended: "Cavab qəbulu bitib", endedText: "Sualınız varsa, alıcıya yazın.", back: "Cavab vermək istəyirəm", noDoneText: "Fikriniz dəyişsə, son günədək cavab yaza bilərsiniz.",
  },
  ru: {
    title: "Вопросы покупателя", text: "Ваши ответы сравнивают вместе с ценой", yes: "Да", no: "Нет", answer: "Ваш ответ", must: "ответ обязателен", need: "Ответьте на этот вопрос.",
    hello: (buyer) => `${buyer} задаёт вам несколько вопросов`, sub: (count) => `Вопросов: ${count}. Регистрация не нужна.`, number: "Запрос информации", noPrice: "Цену писать не нужно",
    files: "Есть каталог или сертификат?", filesText: "Необязательно", name: "Ваше имя", filled: (count, all) => `Отвечено: ${count} из ${all}`, send: "Отправить ответы", resend: "Отправить изменения",
    sent: "Ваши ответы отправлены", sentText: (buyer) => `${buyer} их уже видит. До последнего дня их можно изменить.`, yours: "Ваши ответы", ended: "Приём ответов закончен", endedText: "Если есть вопрос, напишите покупателю.", back: "Хочу ответить", noDoneText: "Передумаете — ответить можно до последнего дня.",
  },
  en: {
    title: "The buyer's questions", text: "Your answers are compared together with the price", yes: "Yes", no: "No", answer: "Your answer", must: "an answer is needed", need: "Answer this question.",
    hello: (buyer) => `${buyer} asks you a few questions`, sub: (count) => `Questions: ${count}. No registration needed.`, number: "Information request", noPrice: "No price is needed",
    files: "Do you have a catalogue or a certificate?", filesText: "Not required", name: "Your name", filled: (count, all) => `${count} of ${all} answered`, send: "Send the answers", resend: "Send the changes",
    sent: "Your answers are sent", sentText: (buyer) => `${buyer} can already see them. You can change them until the last day.`, yours: "Your answers", ended: "Answers are no longer taken", endedText: "If you have a question, write to the buyer.", back: "I want to answer", noDoneText: "If you change your mind, you can answer until the last day.",
  },
}
