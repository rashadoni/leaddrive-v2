/** What the supplier's page says when the asking is a sealed tender. */
import type { InquiryLang } from "@/lib/procurement/inquiry/rules"

export interface TenderWords {
  number: string; hello: (buyer: string) => string; sub: string
  sealedTitle: string; sealedText: (day: string) => string; how: string; howText: string; lots: string
  sent: string; sentText: (day: string) => string; seal: string; again: string; againText: string; send: string
  questions: string; questionsText: string; toAll: string; waits: string; own: string; place: string; ask: string; asked: string
  waiting: string; waitingText: string; opened: string; openedText: string; won: string; wonText: (lots: string) => string; lost: string; lostText: string; none: string
  STAFF: string; TEXT: string; TOO_MANY: string
}
export const TENDER_WORDS: Record<InquiryLang, TenderWords> = {
  az: {
    number: "Tender", hello: (buyer) => `${buyer} sizi tenderə dəvət edir`, sub: "Qiymətinizi yazın və göndərin. Qeydiyyat lazım deyil.",
    sealedTitle: "Qiymətiniz bağlı zərfdədir", sealedText: (day) => `${day} gününün sonunadək onu heç kim görmür, alıcı da. Sonra bütün zərflər birlikdə açılır.`, how: "Qalib necə seçilir?", howText: "Hamı üçün eyni qayda", lots: "Hissə",
    sent: "Qiymətiniz möhürləndi", sentText: (day) => `Zərf ${day} gününün sonunadək açılmayacaq. Möhürün nömrəsini e-poçtunuza da göndərdik.`, seal: "Möhür", again: "Yeni qiymət göndər", againText: "Təhlükəsizlik üçün yazdığınız qiymətlər burada göstərilmir. Dəyişmək üçün hamısını yenidən yazın: köhnə zərf yenisi ilə əvəz olunacaq.", send: "Möhürlə və göndər",
    questions: "Suallar və cavablar", questionsText: "Hamı görür, kimin soruşduğu yazılmır", toAll: "Bütün iştirakçılara", waits: "Cavab gözlənilir", own: "Sizin sualınız", place: "Alıcıdan nə soruşmaq istəyirsiniz?", ask: "Soruş", asked: "Sualınız göndərildi",
    waiting: "Qiymət qəbulu bitib", waitingText: "Zərflər hələ açılmayıb. Nəticəni sizə yazacağıq.", opened: "Zərflər açıldı", openedText: "Alıcı təklifləri müqayisə edir. Nəticəni sizə yazacağıq.", won: "Siz seçildiniz!", wonText: (lots) => `${lots}. Sifariş ayrıca gələcək.`, lost: "Başqa təklif seçildi", lostText: "İştirakınız üçün təşəkkür edirik.", none: "Siz qiymət göndərməmisiniz.",
    STAFF: "Şirkətin əməkdaşı təchizatçının yerinə qiymət göndərə bilməz.", TEXT: "Sualı yazın.", TOO_MANY: "Daha sual göndərmək olmaz. Alıcıya zəng edin.",
  },
  ru: {
    number: "Тендер", hello: (buyer) => `${buyer} приглашает вас в тендер`, sub: "Впишите цены и отправьте. Регистрация не нужна.",
    sealedTitle: "Ваша цена — в закрытом конверте", sealedText: (day) => `До конца дня ${day} её не видит никто, и покупатель тоже. Потом все конверты вскрывают вместе.`, how: "Как выберут победителя?", howText: "Правило одно для всех", lots: "Часть",
    sent: "Ваша цена запечатана", sentText: (day) => `Конверт не вскроют до конца дня ${day}. Номер печати мы отправили и на вашу почту.`, seal: "Печать", again: "Отправить новую цену", againText: "Ради безопасности ваши цены здесь не показываются. Чтобы изменить, впишите всё заново: новый конверт заменит прежний.", send: "Запечатать и отправить",
    questions: "Вопросы и ответы", questionsText: "Видят все, кто спросил — не написано", toAll: "Всем участникам", waits: "Ждём ответа", own: "Ваш вопрос", place: "Что спросить у покупателя?", ask: "Спросить", asked: "Вопрос отправлен",
    waiting: "Приём цен закончен", waitingText: "Конверты ещё не вскрыты. Об итоге мы вам напишем.", opened: "Конверты вскрыты", openedText: "Покупатель сравнивает предложения. Об итоге мы вам напишем.", won: "Выбрали вас!", wonText: (lots) => `${lots}. Заказ придёт отдельно.`, lost: "Выбрано другое предложение", lostText: "Спасибо за участие.", none: "Вы цену не отправляли.",
    STAFF: "Сотрудник компании не может отправить цену за поставщика.", TEXT: "Напишите вопрос.", TOO_MANY: "Больше вопросов отправить нельзя. Позвоните покупателю.",
  },
  en: {
    number: "Tender", hello: (buyer) => `${buyer} invites you to a tender`, sub: "Write your prices and send them. No registration needed.",
    sealedTitle: "Your price is in a sealed envelope", sealedText: (day) => `Until the end of ${day} nobody sees it, the buyer included. Then all envelopes are opened together.`, how: "How is the winner chosen?", howText: "One rule for everybody", lots: "Part",
    sent: "Your price is sealed", sentText: (day) => `The envelope stays closed until the end of ${day}. The number of the seal is in your e-mail too.`, seal: "Seal", again: "Send a new price", againText: "For safety your prices are not shown here. To change them write everything again: the new envelope replaces the old one.", send: "Seal and send",
    questions: "Questions and answers", questionsText: "Everybody sees them, not who asked", toAll: "To every participant", waits: "Waiting for the answer", own: "Your question", place: "What would you ask the buyer?", ask: "Ask", asked: "Your question is sent",
    waiting: "Prices are no longer taken", waitingText: "The envelopes are not opened yet. We will write to you about the result.", opened: "The envelopes are open", openedText: "The buyer is comparing the offers. We will write to you about the result.", won: "You are chosen!", wonText: (lots) => `${lots}. The order comes separately.`, lost: "Another offer was chosen", lostText: "Thank you for taking part.", none: "You did not send a price.",
    STAFF: "A person of the company cannot send a price for a supplier.", TEXT: "Write the question.", TOO_MANY: "No more questions can be sent. Call the buyer.",
  },
}
