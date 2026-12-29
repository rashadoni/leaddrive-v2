/** The words of the supplier's page. They are its own: the reader has never seen the program and may not read its language. */
import type { InquiryLang } from "@/lib/procurement/inquiry/rules"

export interface OfferWords {
  loading: string; invalid: [string, string]; failed: [string, string]; again: string
  hello: (buyer: string) => string; sub: (count: number) => string; until: (day: string) => string; left: (days: number) => string; lastDay: string; needed: (day: string) => string; request: string
  steps: [string, string, string]
  files: string; filesText: string
  prices: string; pricesText: string; perUnit: (unit: string) => string; unit: string; none: string; have: string; quantity: string; change: string; lineNote: string; lineNoteHint: string; sum: string
  terms: string; termsText: string; currency: string; lead: string; leadChoice: [number, string][]; leadOther: string; days: string; pay: string; payChoice: string[]; payOther: string; valid: string; validChoice: [number, string][]; validOther: string
  extra: string; extraText: string; name: string; note: string; noteHint: string; attach: string; attachHint: string; remove: string
  total: string; filled: (count: number, all: number) => string; send: string; resend: string; sending: string
  sent: string; sentText: (buyer: string) => string; yours: string; edit: string; when: string
  no: string; noTitle: string; noText: string; noReasons: string[]; noSend: string; back: string; noDone: string; noDoneText: string; noUndo: string
  ended: string; endedText: string; cancelled: string; ordered: string; orderedText: string
  ask: string; call: string
  refused: Record<"NO_PRICE" | "PRICE" | "QUANTITY" | "LEAD" | "VALID" | "ENDED" | "ORDERED" | "SLOW" | "FILE_SIZE" | "FILE_TYPE" | "TOO_MANY" | "FAILED", string>
}

export const WORDS: Record<InquiryLang, OfferWords> = {
  az: {
    loading: "Açılır…", invalid: ["Bu link açılmır", "Link yarımçıq kopyalanıb və ya sorğu silinib. Sizə yazan şirkətdən yenisini istəyin."], failed: ["Səhifə açılmadı", "İnterneti yoxlayın və yenidən cəhd edin."], again: "Yenidən",
    hello: (buyer) => `${buyer} sizdən qiymət istəyir`, sub: (count) => `${count} mövqe. Qiymətləri yazın və göndərin, qeydiyyat lazım deyil.`, until: (day) => `${day} gününün sonunadək`, left: (days) => `${days} gün qalıb`, lastDay: "Bu gün son gündür", needed: (day) => `Mal ${day} tarixinə lazımdır`, request: "Sorğu",
    steps: ["Qiymətlər", "Şərtlər", "Göndər"],
    files: "Çertyoj və sənədlər", filesText: "Alıcı bunları əlavə edib",
    prices: "Qiymətlərinizi yazın", pricesText: "Bir vahidin qiyməti, ƏDV daxil. Sizdə olmayanı «Bizdə yoxdur» edin.", perUnit: (unit) => `1 ${unit} üçün qiymət`, unit: "ədəd", none: "Bizdə yoxdur", have: "Bizdə var", quantity: "Miqdar", change: "Miqdarı dəyiş", lineNote: "Qeyd əlavə et", lineNoteHint: "Marka, model, əvəzedici…", sum: "Cəmi",
    terms: "Şərtləriniz", termsText: "Bir toxunuşla seçin", currency: "Valyuta", lead: "Nə vaxt gətirərsiniz?", leadChoice: [[1, "Sabah"], [3, "3 gün"], [7, "1 həftə"], [14, "2 həftə"], [30, "1 ay"]], leadOther: "Başqa", days: "gün", pay: "Ödəniş necə olsun?", payChoice: ["Qabaqcadan", "Çatdırılanda", "30 gün sonra", "50% qabaqcadan"], payOther: "Başqa", valid: "Qiymət nə vaxtadək qüvvədədir?", validChoice: [[7, "1 həftə"], [14, "2 həftə"], [30, "1 ay"]], validOther: "Başqa gün",
    extra: "Əlavə etmək istədiyiniz var?", extraText: "Vacib deyil", name: "Adınız", note: "Alıcıya qeyd", noteHint: "Məsələn: çatdırılma qiymətə daxildir", attach: "Fayl əlavə et", attachHint: "PDF, şəkil, Word və ya Excel, 9 MB-dək", remove: "Sil",
    total: "Yekun, ƏDV daxil", filled: (count, all) => `${all} mövqedən ${count}`, send: "Qiymətimi göndər", resend: "Dəyişikliyi göndər", sending: "Göndərilir…",
    sent: "Qiymətiniz göndərildi", sentText: (buyer) => `${buyer} onu artıq görür. Son günədək dəyişə bilərsiniz.`, yours: "Sizin təklifiniz", edit: "Dəyiş", when: "Göndərilib",
    no: "İştirak etmirik", noTitle: "Niyə iştirak etmirsiniz?", noText: "Alıcı sizi bir daha gözləməsin deyə bir səbəb seçin.", noReasons: ["Bu mal bizdə yoxdur", "Vaxta çatdıra bilmərik", "Miqdar azdır", "Hazırda yeni sifariş götürmürük"], noSend: "Bildir", back: "Geri", noDone: "Alıcıya bildirdik", noDoneText: "Bu dəfə iştirak etmirsiniz. Fikriniz dəyişsə, son günədək qiymət yaza bilərsiniz.", noUndo: "Qiymət yazmaq istəyirəm",
    ended: "Qiymət toplanması bitib", endedText: "Artıq cavab qəbul olunmur. Sualınız varsa, alıcıya yazın.", cancelled: "Alıcı bu sorğunu ləğv edib", ordered: "Bu təklifiniz üzrə sifariş hazırlanır", orderedText: "Qiyməti burada dəyişmək olmaz. Dəyişiklik lazımdırsa, alıcıya yazın.",
    ask: "Sualınız var?", call: "Zəng et",
    refused: { NO_PRICE: "Heç olmasa bir mövqeyə qiymət yazın.", PRICE: "Qiyməti rəqəmlə yazın, məsələn 12,50.", QUANTITY: "Miqdarı rəqəmlə yazın.", LEAD: "Günlərin sayını rəqəmlə yazın.", VALID: "Bu gün və ya sonrakı tarixi seçin.", ENDED: "Vaxt bitib, cavab qəbul olunmadı.", ORDERED: "Bu təklif üzrə artıq sifariş var, dəyişmək olmaz.", SLOW: "Çox tez-tez cəhd edirsiniz. Bir dəqiqə gözləyin.", FILE_SIZE: "Fayl böyükdür. 9 MB-dək fayl seçin.", FILE_TYPE: "Bu fayl növü qəbul olunmur. PDF, şəkil, Word və ya Excel seçin.", TOO_MANY: "5-dən çox fayl əlavə etmək olmaz.", FAILED: "Alınmadı. Yazdıqlarınız yerindədir, yenidən cəhd edin." },
  },
  ru: {
    loading: "Открываем…", invalid: ["Эта ссылка не открывается", "Она скопирована не целиком или запрос удалён. Попросите новую у компании, которая вам написала."], failed: ["Страница не открылась", "Проверьте интернет и попробуйте ещё раз."], again: "Ещё раз",
    hello: (buyer) => `${buyer} просит ваши цены`, sub: (count) => `Позиций: ${count}. Впишите цены и отправьте, регистрация не нужна.`, until: (day) => `до конца дня ${day}`, left: (days) => `осталось дней: ${days}`, lastDay: "Сегодня последний день", needed: (day) => `Товар нужен к ${day}`, request: "Запрос",
    steps: ["Цены", "Условия", "Отправить"],
    files: "Чертежи и документы", filesText: "Их приложил покупатель",
    prices: "Впишите ваши цены", pricesText: "Цена за одну единицу, вместе с НДС. Чего у вас нет, отметьте «У нас нет».", perUnit: (unit) => `Цена за 1 ${unit}`, unit: "шт", none: "У нас нет", have: "У нас есть", quantity: "Количество", change: "Изменить количество", lineNote: "Добавить примечание", lineNoteHint: "Марка, модель, замена…", sum: "Сумма",
    terms: "Ваши условия", termsText: "Выберите одним нажатием", currency: "Валюта", lead: "Когда привезёте?", leadChoice: [[1, "Завтра"], [3, "3 дня"], [7, "Неделя"], [14, "2 недели"], [30, "Месяц"]], leadOther: "Другое", days: "дней", pay: "Как вам заплатить?", payChoice: ["Предоплата", "При доставке", "Через 30 дней", "50% предоплата"], payOther: "Другое", valid: "До какого дня действует цена?", validChoice: [[7, "Неделя"], [14, "2 недели"], [30, "Месяц"]], validOther: "Другой день",
    extra: "Хотите что-то добавить?", extraText: "Необязательно", name: "Ваше имя", note: "Слова покупателю", noteHint: "Например: доставка входит в цену", attach: "Приложить файл", attachHint: "PDF, фото, Word или Excel, до 9 МБ", remove: "Убрать",
    total: "Итого, с НДС", filled: (count, all) => `Заполнено: ${count} из ${all}`, send: "Отправить цены", resend: "Отправить изменения", sending: "Отправляем…",
    sent: "Ваши цены отправлены", sentText: (buyer) => `${buyer} их уже видит. До последнего дня их можно изменить.`, yours: "Ваше предложение", edit: "Изменить", when: "Отправлено",
    no: "Не участвуем", noTitle: "Почему не участвуете?", noText: "Выберите причину, чтобы покупатель вас не ждал.", noReasons: ["Такого товара у нас нет", "Не успеем к сроку", "Слишком мало", "Сейчас новых заказов не берём"], noSend: "Сообщить", back: "Назад", noDone: "Покупатель предупреждён", noDoneText: "В этот раз вы не участвуете. Передумаете — цены можно вписать до последнего дня.", noUndo: "Хочу вписать цены",
    ended: "Сбор цен закончен", endedText: "Ответы больше не принимаются. Если есть вопрос, напишите покупателю.", cancelled: "Покупатель отменил этот запрос", ordered: "По вашему предложению готовят заказ", orderedText: "Изменить цены здесь уже нельзя. Если нужно, напишите покупателю.",
    ask: "Есть вопрос?", call: "Позвонить",
    refused: { NO_PRICE: "Впишите цену хотя бы одной позиции.", PRICE: "Напишите цену числом, например 12,50.", QUANTITY: "Напишите количество числом.", LEAD: "Напишите число дней.", VALID: "Выберите сегодняшний или более поздний день.", ENDED: "Время вышло, ответ не принят.", ORDERED: "По этому предложению уже есть заказ, изменить его нельзя.", SLOW: "Слишком часто. Подождите минуту.", FILE_SIZE: "Файл слишком большой. Выберите до 9 МБ.", FILE_TYPE: "Такой файл не принимается. Подойдут PDF, фото, Word или Excel.", TOO_MANY: "Больше пяти файлов приложить нельзя.", FAILED: "Не получилось. Всё, что вы написали, на месте, попробуйте ещё раз." },
  },
  en: {
    loading: "Opening…", invalid: ["This link does not open", "It was copied incompletely or the request was deleted. Ask the company that wrote to you for a new one."], failed: ["The page did not open", "Check your connection and try again."], again: "Try again",
    hello: (buyer) => `${buyer} asks for your prices`, sub: (count) => `Lines: ${count}. Write the prices and send them, no registration needed.`, until: (day) => `until the end of ${day}`, left: (days) => `${days} ${days === 1 ? "day" : "days"} left`, lastDay: "Today is the last day", needed: (day) => `The goods are needed by ${day}`, request: "Request",
    steps: ["Prices", "Terms", "Send"],
    files: "Drawings and documents", filesText: "Attached by the buyer",
    prices: "Write your prices", pricesText: "The price of one unit, VAT included. Mark what you do not have with “We do not have it”.", perUnit: (unit) => `Price for 1 ${unit}`, unit: "pc", none: "We do not have it", have: "We have it", quantity: "Quantity", change: "Change the quantity", lineNote: "Add a note", lineNoteHint: "Brand, model, a substitute…", sum: "Sum",
    terms: "Your terms", termsText: "One press each", currency: "Currency", lead: "When can you deliver?", leadChoice: [[1, "Tomorrow"], [3, "3 days"], [7, "1 week"], [14, "2 weeks"], [30, "1 month"]], leadOther: "Other", days: "days", pay: "How should we pay?", payChoice: ["In advance", "On delivery", "In 30 days", "50% in advance"], payOther: "Other", valid: "Until when is the price valid?", validChoice: [[7, "1 week"], [14, "2 weeks"], [30, "1 month"]], validOther: "Another day",
    extra: "Anything to add?", extraText: "Not required", name: "Your name", note: "A note to the buyer", noteHint: "For example: delivery is included", attach: "Attach a file", attachHint: "PDF, picture, Word or Excel, up to 9 MB", remove: "Remove",
    total: "Total, VAT included", filled: (count, all) => `${count} of ${all} lines`, send: "Send my prices", resend: "Send the changes", sending: "Sending…",
    sent: "Your prices are sent", sentText: (buyer) => `${buyer} can already see them. You can change them until the last day.`, yours: "Your offer", edit: "Change", when: "Sent",
    no: "We do not take part", noTitle: "Why not this time?", noText: "Pick a reason so that the buyer does not wait for you.", noReasons: ["We do not have these goods", "We cannot make it in time", "The quantity is too small", "We take no new orders now"], noSend: "Tell the buyer", back: "Back", noDone: "The buyer has been told", noDoneText: "You do not take part this time. If you change your mind, you can write prices until the last day.", noUndo: "I want to write prices",
    ended: "The time for prices is over", endedText: "Answers are no longer taken. If you have a question, write to the buyer.", cancelled: "The buyer has called this request off", ordered: "An order is being made from your offer", orderedText: "Prices can no longer be changed here. If you need to, write to the buyer.",
    ask: "A question?", call: "Call",
    refused: { NO_PRICE: "Write a price for at least one line.", PRICE: "Write the price as a number, for example 12.50.", QUANTITY: "Write the quantity as a number.", LEAD: "Write the number of days.", VALID: "Pick today or a later day.", ENDED: "The time is over, the answer was not taken.", ORDERED: "There is already an order from this offer, it cannot be changed.", SLOW: "Too many tries. Wait a minute.", FILE_SIZE: "The file is too large. Pick one up to 9 MB.", FILE_TYPE: "This kind of file is not taken. Pick a PDF, a picture, Word or Excel.", TOO_MANY: "No more than five files.", FAILED: "It did not work. What you wrote is still here, try again." },
  },
}
