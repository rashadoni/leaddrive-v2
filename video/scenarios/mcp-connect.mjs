/**
 * «MCP Connect»: a large company works in the CRM through Claude (owner 2026-12-27: show Claude's side too, corporate examples,
 * Azerbaijani as well). Only the words live here, for the agreed voices (AGENTS.md, «Help videos and voiceover»). The picture
 * is the real Claude beside the CRM on a stand with made-up companies, filmed outside produce-guides.mjs, so scenes have no `do`.
 *
 * Five requests, each touching several departments: the morning's risks, a contract put to work, a choice of supplier,
 * social posts sorted, a campaign for key accounts. The order of the scenes is the order of the film.
 */
const say = (az, ru) => ({ voice: { az, ru } });

export default {
  "mcp-connect-company": {
    route: "/settings/mcp-connect",
    title: { az: "MCP Connect: böyük şirkət Claude ilə işləyir", ru: "MCP Connect: крупная компания работает через Claude" },
    scenes: [
      say("Böyük şirkət CRM ilə Klod vasitəsilə necə işləyir. Solda söhbət, sağda CRM. Bir xahiş bir neçə şöbənin işini eyni anda başladır.",
        "Как крупная компания работает с си-эр-эм через Клод. Слева чат, справа си-эр-эм. Одна просьба запускает работу сразу нескольких отделов."),
      say("Birinci ssenari: direktorun səhəri. Gecikmiş sövdələşmələri, tiketləri və tapşırıqları tapmağı, üç əsas riski seçib məsul şəxslərə tapşırmağı xahiş edin.",
        "Первый сценарий: утро директора. Попросите найти просроченные сделки, тикеты и задачи, выделить три главных риска и поручить их ответственным."),
      say("Klod satışı, dəstəyi və tapşırıqları oxudu, riskləri dedi və hansı tapşırıqları yaradacağını göstərdi. Hələ heç nə yazılmayıb.",
        "Клод прочитал продажи, поддержку и задачи, назвал риски и показал, какие поручения создаст. Пока ничего не записано."),
      say("Siz «bəli» deyəndən sonra tapşırıqlar CRM-də yarandı, hər məsul şəxsin öz tapşırığı var.",
        "После вашего «да» задачи появились в си-эр-эм, у каждого ответственного своя."),
      say("İkinci: bankın qırx filialının təchizatı üzrə müqavilə. Bir xahişlə sexə sifariş, satınalmaya sorğu və layihə rəhbərinə plan veririk.",
        "Второй: контракт на оснащение сорока филиалов банка. Одной просьбой даём заказ цеху, заявку закупкам и план руководителю проекта."),
      say("Klod bütün qeydləri göstərir: miqdar, müddət, məsul şəxslər. Yoxladınız və bir dəfə razılaşdınız.",
        "Клод показывает все записи: количество, сроки, ответственных. Проверили и согласились один раз."),
      say("İstehsalatda üç yüz iyirmi iş yeri üçün sifariş yarandı, bütün mərhələləri ilə.",
        "В производстве появился заказ на триста двадцать рабочих мест, со всеми этапами."),
      say("Satınalmada lövhə və kənar lenti üçün sorğu var.",
        "У закупок заявка на плиту и кромку."),
      say("Leylada isə layihə üzrə yoxlama siyahısı olan tapşırıq.",
        "А у Лейлы задача с чек-листом по проекту."),
      say("Üçüncü: təxminən yüz min manatlıq satınalma. Üç təchizatçını müqayisə etməyi xahiş edirik, şərt odur ki, çatdırılma otuz günə sığsın.",
        "Третий: закупка примерно на сто тысяч манатов. Просим сравнить трёх поставщиков, при условии, что поставка уложится в тридцать дней."),
      say("Ən ucuz təklif müddətə sığmır. Klod şərtləri müqayisə etdi və uyğun olanı təklif edir.",
        "Самое дешёвое предложение не проходит по сроку. Клод сравнил условия и предлагает подходящее."),
      say("Sifariş qaralama kimi hazırdır, mövqelər və qiymətlər təklifdən götürülüb. Razılaşdırmaq və göndərmək insanlarda qalır.",
        "Заказ подготовлен черновиком, позиции и цены взяты из предложения. Согласование и отправка остаются за людьми."),
      say("Dördüncü: sosial şəbəkələr. Orada iki şikayət və podratçı axtaran bir şirkət var. Hər birinin öz yolu olmalıdır.",
        "Четвёртый: соцсети. Там две жалобы и компания, которая ищет подрядчика. Каждому нужен свой путь."),
      say("Klod yazıları ayırdı: tapşırıq, tiket və yeni lid.",
        "Клод разобрал записи: задача, тикет и новый лид."),
      say("Gecikmə Leyla üçün tapşırıq oldu.",
        "Опоздание стало задачей для Лейлы."),
      say("Qüsur tiket kimi dəstəyə getdi.",
        "Брак ушёл в поддержку тикетом."),
      say("Yeni müştəri isə artıq satış şöbəsinin lidlərindədir.",
        "А новый клиент уже в лидах у продаж."),
      say("Beşinci: əsas müştərilər üçün kampaniya. Seqment, məktub və göndəriş, yenə bir xahişlə.",
        "Пятый: кампания для ключевых клиентов. Сегмент, письмо и рассылка, тоже одной просьбой."),
      say("Klod auditoriyanı yığdı və məktubun mətnini yazdı.",
        "Клод собрал аудиторию и написал текст письма."),
      say("Göndəriş qaralama kimi gözləyir: müştərilərə heç nə getməyib, göndərmə düyməsini siz basırsınız.",
        "Рассылка ждёт черновиком: клиентам ничего не ушло, кнопку отправки нажимаете вы."),
      say("Klod əməkdaşın adından işləyir və yalnız ona açıq olanı görür. Pulu və kadrları dəyişmir, müştərilərə özü heç nə göndərmir.",
        "Клод работает от имени сотрудника и видит только то, что открыто ему. Деньги и кадры он не меняет, клиентам сам ничего не отправляет."),
    ],
  },
};
