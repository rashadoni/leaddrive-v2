/** The words of the page where a supplier sends their papers, in the three languages its reader may choose. */
import type { InquiryLang } from "@/lib/procurement/inquiry/rules"

export interface PapersWords {
  title: (buyer: string) => string; left: (count: number) => string; done: string; doneText: string; how: string; need: string; sent: string
  photo: string; kinds: string; until: string; endless: string; hasEnd: string; pick: string; again: string; replace: string; back: string; expired: (day: string) => string; valid: (day: string) => string; waiting: string; taken: string
  questions: string; call: string; invalid: [string, string]; failed: [string, string]; retry: string
  refused: Record<"DAY" | "FILE_SIZE" | "FILE_TYPE" | "TOO_MANY" | "ACCEPTED" | "SLOW" | "FAILED", string>
}
export const PAPERS_WORDS: Record<InquiryLang, PapersWords> = {
  az: {
    title: (buyer) => `${buyer} sənədlərinizi gözləyir`, left: (count) => `${count} sənəd qalıb`, done: "Hamısı göndərilib. Təşəkkür edirik!", doneText: "Alıcı sənədlərə baxacaq. Başqa nəsə lazım olsa, sizə yazacaq.", how: "Şəklini çəkin və ya faylı seçin. Qeydiyyat lazım deyil.", need: "Göndərmək lazımdır", sent: "Göndərdikləriniz",
    photo: "Şəkil çək və ya fayl seç", kinds: "PDF, şəkil, Word və ya Excel, 9 MB-dək", until: "Sənədin müddəti var?", endless: "Müddətsizdir", hasEnd: "Bitmə günü var", pick: "Bitmə günü", again: "Yenidən göndərin", replace: "Başqasını göndər", back: "Alıcının qeydi", expired: (day) => `${day} bitib`, valid: (day) => `${day} tarixinədək`, waiting: "Baxılır", taken: "Qəbul edilib",
    questions: "Sualınız var?", call: "Zəng et", invalid: ["Link işləmir", "Alıcıdan yeni link istəyin."], failed: ["Səhifə açılmadı", "İnterneti yoxlayıb yenidən cəhd edin."], retry: "Yenidən aç",
    refused: { DAY: "Bitmə gününü seçin, keçmiş gün olmasın.", FILE_SIZE: "Fayl 9 MB-dan böyükdür.", FILE_TYPE: "Bu fayl növü qəbul olunmur.", TOO_MANY: "Bu sənəd üçün çox fayl göndərilib. Alıcıya zəng edin.", ACCEPTED: "Bu sənəd artıq qəbul edilib.", SLOW: "Bir dəqiqə gözləyib yenidən cəhd edin.", FAILED: "Göndərilmədi. Yenidən cəhd edin." },
  },
  ru: {
    title: (buyer) => `${buyer} ждёт ваши документы`, left: (count) => `Осталось документов: ${count}`, done: "Всё отправлено. Спасибо!", doneText: "Покупатель посмотрит документы. Если понадобится что-то ещё, он вам напишет.", how: "Сфотографируйте или выберите файл. Регистрация не нужна.", need: "Нужно отправить", sent: "Вы отправили",
    photo: "Сфотографировать или выбрать файл", kinds: "PDF, фото, Word или Excel, до 9 МБ", until: "У документа есть срок?", endless: "Без срока", hasEnd: "Есть последний день", pick: "Последний день", again: "Пришлите заново", replace: "Отправить другой", back: "Покупатель пишет", expired: (day) => `Закончился ${day}`, valid: (day) => `Действует до ${day}`, waiting: "На проверке", taken: "Принят",
    questions: "Есть вопросы?", call: "Позвонить", invalid: ["Ссылка не работает", "Попросите у покупателя новую ссылку."], failed: ["Страница не открылась", "Проверьте интернет и попробуйте снова."], retry: "Открыть снова",
    refused: { DAY: "Выберите последний день, не раньше сегодняшнего.", FILE_SIZE: "Файл больше 9 МБ.", FILE_TYPE: "Такие файлы не принимаются.", TOO_MANY: "Для этого документа отправлено слишком много файлов. Позвоните покупателю.", ACCEPTED: "Этот документ уже принят.", SLOW: "Подождите минуту и попробуйте снова.", FAILED: "Не отправилось. Попробуйте ещё раз." },
  },
  en: {
    title: (buyer) => `${buyer} is waiting for your papers`, left: (count) => `Papers left: ${count}`, done: "Everything is sent. Thank you!", doneText: "The buyer will look at the papers and write to you if anything else is needed.", how: "Take a photo or choose a file. No registration is needed.", need: "Please send", sent: "You have sent",
    photo: "Take a photo or choose a file", kinds: "PDF, picture, Word or Excel, up to 9 MB", until: "Does the paper have an end?", endless: "No end", hasEnd: "It has a last day", pick: "Last day", again: "Please send it again", replace: "Send another one", back: "The buyer writes", expired: (day) => `Ran out on ${day}`, valid: (day) => `Valid until ${day}`, waiting: "Being looked at", taken: "Accepted",
    questions: "Any questions?", call: "Call", invalid: ["The link does not work", "Ask the buyer for a new link."], failed: ["The page did not open", "Check your internet and try again."], retry: "Open again",
    refused: { DAY: "Pick the last day, not before today.", FILE_SIZE: "The file is larger than 9 MB.", FILE_TYPE: "This kind of file is not accepted.", TOO_MANY: "Too many files were sent for this paper. Please call the buyer.", ACCEPTED: "This paper is already accepted.", SLOW: "Wait a minute and try again.", FAILED: "It was not sent. Please try again." },
  },
}
