/** The words of the supplier's page of an order, in the three languages its reader may choose. */
import type { InquiryLang } from "@/lib/procurement/inquiry/rules"

export interface OrderWords {
  hello: (buyer: string) => string; lead: (count: number) => string; until: (day: string) => string; noDay: string; order: string
  goods: string; goodsText: string; total: string; note: string; address: string
  ask: string; askText: string; confirm: string; confirmText: string; other: string; otherText: string; refuse: string; refuseText: string
  whatDay: string; days: [string, string, string]; pick: string; why: string; reasons: string[]; own: string; name: string; send: string; back: string
  said: { confirmed: string; other_day: (day: string) => string; refused: string }; saidText: { confirmed: string; other_day: string; refused: string }
  change: string; ship: string; shipText: string; shipped: (when: string) => string; shippedText: string
  files: string; filesText: string; attach: string; fileKinds: string
  closed: { received: [string, string]; cancelled: [string, string] }
  questions: string; call: string; invalid: [string, string]; failed: [string, string]; again: string; unit: string
  refused: Record<"DAY" | "REASON" | "CLOSED" | "FILE_SIZE" | "FILE_TYPE" | "TOO_MANY" | "SLOW" | "FAILED", string>
}

export const ORDER_WORDS: Record<InquiryLang, OrderWords> = {
  az: {
    hello: (buyer) => `${buyer} sizə sifariş verir`, lead: (count) => `${count} mövqe. Baxın və bir düymə ilə cavab verin.`, until: (day) => `Mal ${day} gözlənilir`, noDay: "Gün yazılmayıb", order: "Sifariş",
    goods: "Nə sifariş olunub", goodsText: "Qiymətlər ƏDV daxil", total: "Cəmi", note: "Alıcının qeydi", address: "Ünvan",
    ask: "Bu sifarişi yerinə yetirirsiniz?", askText: "Cavabınız dərhal alıcıya çatır.", confirm: "Bəli, təsdiq edirəm", confirmText: "Deyilən günə gətirəcəyəm", other: "Başqa gün lazımdır", otherText: "Malı gətirərəm, amma başqa gün", refuse: "Bacarmıram", refuseText: "Səbəbini yazın",
    whatDay: "Nə vaxt gətirərsiniz?", days: ["3 gün sonra", "1 həftə sonra", "2 həftə sonra"], pick: "Günü seçin", why: "Səbəb nədir?", reasons: ["Mal qurtarıb", "Bu qiymətə vermirik", "Çatdırılma yoxdur"], own: "Öz sözünüzlə", name: "Adınız (vacib deyil)", send: "Göndər", back: "Geri",
    said: { confirmed: "Sifarişi təsdiq etmisiniz", other_day: (day) => `Başqa gün istəmisiniz: ${day}`, refused: "Yerinə yetirə bilmədiyinizi yazmısınız" }, saidText: { confirmed: "Malı yola salanda aşağıdakı düyməni basın.", other_day: "Alıcı razılaşanda bu səhifədə yeni gün görünəcək.", refused: "Vəziyyət dəyişibsə, cavabı dəyişin." },
    change: "Cavabı dəyiş", ship: "Malı göndərdim", shipText: "Alıcı malın yolda olduğunu biləcək", shipped: (when) => `Mal göndərilib: ${when}`, shippedText: "Alıcı xəbərdardır. Qaiməni aşağıda əlavə edə bilərsiniz.",
    files: "Qaimə və sənədlər", filesText: "Fakturanı buradan göndərin, itməz", attach: "Fayl əlavə et", fileKinds: "PDF, şəkil, Word və ya Excel, 9 MB-dək",
    closed: { received: ["Sifariş qəbul edilib", "Alıcı malı tam alıb. Təşəkkür edirik!"], cancelled: ["Sifariş ləğv edilib", "Heç nə gətirmək lazım deyil. Sualınız varsa, alıcıya yazın."] },
    questions: "Sualınız var?", call: "Zəng et", invalid: ["Link işləmir", "Sifariş dəyişdirilir və ya link köhnədir. Alıcıdan yenisini istəyin."], failed: ["Səhifə açılmadı", "İnterneti yoxlayın və yenidən cəhd edin."], again: "Yenidən", unit: "ədəd",
    refused: { DAY: "Bu gündən sonrakı bir gün seçin.", REASON: "Səbəbi yazın.", CLOSED: "Bu sifariş artıq bağlanıb.", FILE_SIZE: "Fayl 9 MB-dan böyükdür.", FILE_TYPE: "Bu fayl növü qəbul olunmur.", TOO_MANY: "Daha fayl əlavə etmək olmur.", SLOW: "Bir dəqiqə gözləyin və yenidən cəhd edin.", FAILED: "Göndərilmədi. Yenidən cəhd edin." },
  },
  ru: {
    hello: (buyer) => `${buyer} делает вам заказ`, lead: (count) => `Позиций: ${count}. Посмотрите и ответьте одной кнопкой.`, until: (day) => `Товар ждут ${day}`, noDay: "День не назван", order: "Заказ",
    goods: "Что заказано", goodsText: "Цены с НДС", total: "Итого", note: "Примечание покупателя", address: "Адрес",
    ask: "Выполните этот заказ?", askText: "Ответ сразу увидит покупатель.", confirm: "Да, подтверждаю", confirmText: "Привезу к этому дню", other: "Нужен другой день", otherText: "Привезу, но в другой день", refuse: "Не могу", refuseText: "Напишите почему",
    whatDay: "Когда привезёте?", days: ["Через 3 дня", "Через неделю", "Через 2 недели"], pick: "Выберите день", why: "Почему?", reasons: ["Товар закончился", "По этой цене не продаём", "Нет доставки"], own: "Своими словами", name: "Ваше имя (не обязательно)", send: "Отправить", back: "Назад",
    said: { confirmed: "Вы подтвердили заказ", other_day: (day) => `Вы попросили другой день: ${day}`, refused: "Вы ответили, что не можете" }, saidText: { confirmed: "Когда отгрузите товар, нажмите кнопку ниже.", other_day: "Когда покупатель согласится, здесь появится новый день.", refused: "Если что-то изменилось, ответьте заново." },
    change: "Изменить ответ", ship: "Товар отгружен", shipText: "Покупатель узнает, что он в пути", shipped: (when) => `Товар отгружен: ${when}`, shippedText: "Покупатель знает. Накладную можно приложить ниже.",
    files: "Счёт и документы", filesText: "Отправьте счёт отсюда, он не потеряется", attach: "Приложить файл", fileKinds: "PDF, фото, Word или Excel, до 9 МБ",
    closed: { received: ["Заказ принят", "Покупатель получил товар полностью. Спасибо!"], cancelled: ["Заказ отменён", "Везти ничего не нужно. Есть вопросы — напишите покупателю."] },
    questions: "Есть вопросы?", call: "Позвонить", invalid: ["Ссылка не работает", "Заказ сейчас меняют, или ссылка устарела. Попросите у покупателя новую."], failed: ["Страница не открылась", "Проверьте интернет и попробуйте ещё раз."], again: "Ещё раз", unit: "шт.",
    refused: { DAY: "Выберите день не раньше сегодняшнего.", REASON: "Напишите причину.", CLOSED: "Этот заказ уже закрыт.", FILE_SIZE: "Файл больше 9 МБ.", FILE_TYPE: "Такой файл не принимается.", TOO_MANY: "Больше файлов приложить нельзя.", SLOW: "Подождите минуту и попробуйте ещё раз.", FAILED: "Не отправилось. Попробуйте ещё раз." },
  },
  en: {
    hello: (buyer) => `${buyer} is ordering from you`, lead: (count) => `Lines: ${count}. Look it over and answer with one press.`, until: (day) => `Expected on ${day}`, noDay: "No day is named", order: "Order",
    goods: "What is ordered", goodsText: "Prices include VAT", total: "Total", note: "A note from the buyer", address: "Address",
    ask: "Will you fulfil this order?", askText: "The buyer sees your answer at once.", confirm: "Yes, I confirm", confirmText: "I will deliver by that day", other: "I need another day", otherText: "I can deliver, but on another day", refuse: "I cannot", refuseText: "Say why",
    whatDay: "When can you deliver?", days: ["In 3 days", "In a week", "In 2 weeks"], pick: "Pick a day", why: "Why?", reasons: ["Out of stock", "Not at this price", "No delivery"], own: "In your own words", name: "Your name (optional)", send: "Send", back: "Back",
    said: { confirmed: "You confirmed the order", other_day: (day) => `You asked for another day: ${day}`, refused: "You answered that you cannot" }, saidText: { confirmed: "Once the goods leave, press the button below.", other_day: "When the buyer agrees, the new day appears here.", refused: "If something has changed, answer again." },
    change: "Change the answer", ship: "The goods are shipped", shipText: "The buyer learns they are on the way", shipped: (when) => `Shipped: ${when}`, shippedText: "The buyer knows. You can attach the invoice below.",
    files: "Invoice and papers", filesText: "Send your invoice from here and it will not get lost", attach: "Attach a file", fileKinds: "PDF, picture, Word or Excel, up to 9 MB",
    closed: { received: ["The order is received", "The buyer has everything. Thank you!"], cancelled: ["The order is cancelled", "Nothing needs to be delivered. If you have questions, write to the buyer."] },
    questions: "Any questions?", call: "Call", invalid: ["The link does not work", "The order is being changed or the link is old. Ask the buyer for a new one."], failed: ["The page did not open", "Check your connection and try again."], again: "Try again", unit: "pcs",
    refused: { DAY: "Pick today or a later day.", REASON: "Write the reason.", CLOSED: "This order is already closed.", FILE_SIZE: "The file is over 9 MB.", FILE_TYPE: "This kind of file is not accepted.", TOO_MANY: "No more files can be attached.", SLOW: "Wait a minute and try again.", FAILED: "It was not sent. Try again." },
  },
}
