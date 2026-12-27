/**
 * «Kadr uçotu», the papers around a person's work (owner 2026-12-23/24, HR steps 2 and 4 — «не забудь потом обновить видео
 * гайды»): documents for signature with the labour contract, certificates, issued things, leaving.
 *
 * Recorded on the invented company of scripts/help-video/personnel-film-seed.mjs: its people sign with links and codes the
 * stand keeps instead of sending (events-surveys-film-net.cjs). Seed again before every language: a take sends a
 * contract, gives a certificate and a phone out, and writes an order of leaving.
 *
 * A PDF opens in a window of its own, which the recorder does not film: where the voice speaks of a paper, its sheet is on
 * the page.
 */
import { invited, openPaper, phoneOf, signPaper, v } from "./personnel-kit.mjs";

const tid = (id) => `[data-testid='${id}']`;
const waitFor = (p, selector, ms = 12000) => p.locator(selector).first().waitFor({ state: "visible", timeout: ms }).catch(() => console.log(`    ! waited for in vain: ${selector}`));
const visible = (p, selector) => p.locator(selector).first().isVisible().catch(() => false);
const centre = (p, selector) => p.locator(selector).first().evaluate((el) => el.scrollIntoView({ block: "center" }), null, { timeout: 4000 }).catch(() => {});
const top = (p) => p.evaluate(() => { for (const el of [document.scrollingElement, document.querySelector("main")]) el?.scrollTo({ top: 0, behavior: "smooth" }); }).catch(() => {});
// h.click falls back to the middle of <main> when nothing matches: here that would press a random button.
const there = async (p, selector) => { if (await visible(p, selector)) return true; console.log(`    ! not on the screen: ${selector}`); return false; };
const press = async (p, h, selector) => { await centre(p, selector); if (await there(p, selector)) await h.click([selector]); };
const show = async (p, h, selector) => { await centre(p, selector); if (await there(p, selector)) await h.hover([selector]); };
/** Typed as a person types; whatever stood in the field goes. */
const type = async (p, h, selector, text) => {
  if (!(await there(p, selector))) return;
  await h.click([selector]); await p.locator(selector).first().fill("").catch(() => {});
  await p.locator(selector).first().pressSequentially(text, { delay: 28 }).catch(() => {});
};
/** A day this many days from the browser's today; one on a weekend moves to the Monday after it. */
const day = async (p, h, selector, ahead) => {
  const value = await p.evaluate((n) => { const d = new Date(); d.setDate(d.getDate() + n); while (n && [0, 6].includes(d.getDay())) d.setDate(d.getDate() + 1); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); }, ahead);
  await show(p, h, selector); await p.locator(selector).first().fill(value).catch(() => console.log(`    ! no day written: ${selector}`));
};
/** A day of the next week, 0 — its Monday: a trip the voice calls three days long is three days long whenever it is filmed. */
const nextWeek = async (p, h, selector, weekday) => {
  const value = await p.evaluate((n) => { const d = new Date(); d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7) + n); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); }, weekday);
  await show(p, h, selector); await p.locator(selector).first().fill(value).catch(() => console.log(`    ! no day written: ${selector}`));
};

const BASE = "/mtm/attendance";
const EMPLOYEES = `${BASE}/people?tab=employees`;
const WALL = tid("document-wall");
const DOC_TILE = (key) => tid(`document-tile-${key}`);
const SHELF = (name) => tid(`documents-shelf-${name}`);
const NEXT = tid("send-next");
const PERSON = (testId, name) => `${tid(testId)}:has-text('${name}')`;
const CARD_LINK = (name) => `${tid("employee-row")}:has-text('${name}') a`;
const openCard = async (p, h, name) => { await waitFor(p, tid("employee-row")); await press(p, h, CARD_LINK(name)); await waitFor(p, tid("employee-more"), 20000); };

const phones = {}; // the phone of the scene before, while its page still stands

export default {
  // ── Sənədlər ─────────────────────────────────────────────────────────────
  "personnel-documents": {
    route: `${BASE}/documents`, title: v("Sənədlər", "Документы", "Documents"),
    scenes: [
      { voice: v(
        "«Sənədlər» bir sualla başlayır: nə göndərək? Hər sənəd bir plitədir və işinə görə yerini tutub: işə qəbul, iş zamanı, arayış, öz fayllarınız. Aşağıda isə artıq göndərilənlər.",
        "«Документы» начинаются с одного вопроса: что отправим? Каждый документ — это плитка, и стоит она там, где нужна: приём на работу, во время работы, справки, ваши файлы. А ниже — всё, что уже отправлено.",
        "«Documents» starts with one question: what shall we send? Every paper is a tile, and it stands where it is needed: hiring, at work, certificates, your own files. Below is everything already sent."),
        ready: [WALL], do: async (p, l, h) => { await waitFor(p, WALL); await h.hover([DOC_TILE("template-contract")]); await h.holdUntil(0.45); await h.hover([DOC_TILE("template-bonus")]); await h.holdUntil(0.65); await show(p, h, DOC_TILE("certificate-work")); await h.holdUntil(0.85); await show(p, h, SHELF("waiting")); } },
      { voice: v(
        "Fəridin yazılı əmək müqaviləsi yoxdur. Word-də nümunə axtarmaq lazım deyil: «Əmək müqaviləsi» plitəsini basırıq və adamı seçirik.",
        "У Фарида нет письменного трудового договора. Искать образец в Word не нужно: нажимаем плитку «Трудовой договор» и выбираем человека.",
        "Farid has no written labour contract. No need to look for a sample in Word: we press the «Labour contract» tile and choose the person."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.3); await press(p, h, DOC_TILE("template-contract")); await waitFor(p, tid("send-search")); await h.holdUntil(0.6); await type(p, h, tid("send-search"), "Fərid"); await press(p, h, PERSON("send-person", "Fərid")); await waitFor(p, tid("document-contract")); } },
      { voice: v(
        "Müqavilə artıq yazılıb: ad, vəzifə, maaş və işə başlama tarixi kartdan götürülüb. Nəsə çatmırsa, bunu da deyir: burada Fəridin ünvanı yazılmayıb, yanında kartına keçid var.",
        "Договор уже написан: имя, должность, оклад и дата начала работы взяты из карточки. Если чего-то не хватает, программа скажет и об этом: здесь не записан адрес Фарида, рядом — ссылка на его карточку.",
        "The contract is already written: the name, the position, the salary and the first day come from the card. If something is missing, the program says so too: Farid's address is not written here, and a link to his card is beside it."),
        do: async (p, l, h) => { await show(p, h, `${tid("document-contract")} [role=region]`); await h.holdUntil(0.55); await show(p, h, tid("contract-gaps")); } },
      { voice: v(
        "Şərtləri solda dəyişirsiniz: müddət, sınaq, həftəlik saat, məzuniyyət. İş yeri kimi anbarın ünvanını yazırıq, və müqavilənin mətni dərhal yenilənir.",
        "Условия меняются слева: срок, испытание, часы в неделю, отпуск. Местом работы пишем адрес склада — и текст договора сразу обновляется.",
        "The terms are changed on the left: the length, the trial, the weekly hours, the leave. As the place of work we write the address of the warehouse, and the text of the contract updates at once."),
        do: async (p, l, h) => {
          await top(p); await show(p, h, tid("template-fact-term")); await h.holdUntil(0.45);
          await press(p, h, tid("template-change-workplace")); await waitFor(p, "#template-workplace", 5000);
          await type(p, h, "#template-workplace", "Bakı şəh., Nümunə şossesi 5, anbar");
          await h.holdUntil(0.78); await show(p, h, `${tid("document-contract")} [role=region]`); } },
      { voice: v(
        "Müqaviləni həmişə iki tərəf imzalayır: əvvəl direktor, sonra əməkdaş. Keçid WhatsApp-a gedir, imza telefona gələn kodla təsdiqlənir. Göndəririk.",
        "Договор всегда подписывают обе стороны: сначала директор, потом сотрудник. Ссылка придёт в WhatsApp, подпись подтверждается кодом из телефона. Отправляем.",
        "A contract is always signed by both sides: the director first, then the employee. The link goes to WhatsApp, and a code on the phone confirms the signature. We send it."),
        do: async (p, l, h) => { await press(p, h, NEXT); await waitFor(p, tid("send-signers")); await show(p, h, tid("send-signers")); await h.holdUntil(0.55); await show(p, h, tid("send-how")); await h.holdUntil(0.85); await press(p, h, tid("send-submit")); await waitFor(p, tid("documents-page-notice"), 20000); } },
      { voice: v(
        "Mükafat əmrində proqram üç şey soruşur: nə qədər, hansı ayın maaşı ilə və nəyə görə. Aynura yüz əlli manat yazırıq. Əmrin nömrəsi, tarixi və mətni özü hazırdır.",
        "В приказе о премии программа спрашивает три вещи: сколько, с зарплатой за какой месяц и за что. Пишем Айнур сто пятьдесят манатов. Номер, дата и текст приказа уже готовы.",
        "For a bonus order the program asks three things: how much, with which month's salary and what for. We write one hundred and fifty manats for Aynur. The order's number, date and text are ready by themselves."),
        do: async (p, l, h) => {
          await top(p); await press(p, h, DOC_TILE("template-bonus")); await waitFor(p, tid("send-search")); await type(p, h, tid("send-search"), "Aynur"); await press(p, h, PERSON("send-person", "Aynur"));
          await waitFor(p, "#template-amount"); await type(p, h, "#template-amount", "150"); await h.holdUntil(0.62);
          await type(p, h, "#template-reason", "yeni kampaniyanı vaxtında hazırlayıb"); await h.holdUntil(0.82); await show(p, h, tid("document-paper")); } },
      { voice: v(
        "Orxan üç günlük Gəncəyə gedir. Yeri və günləri yazırıq, ezamiyyə normasını proqram özü tapır: mehmanxana və gündəlik xərclər birlikdə iki yüz səksən beş manat. Məbləğ dərhal əmrin mətninə yazılır.",
        "Орхан едет в Гянджу на три дня. Пишем место и дни, а норму командировочных программа находит сама: гостиница и суточные вместе — двести восемьдесят пять манатов. Сумма сразу встаёт в текст приказа.",
        "Orkhan goes to Ganja for three days. We write the place and the days, and the program finds the travel norm by itself: the hotel and daily costs together are two hundred and eighty-five manats. The sum goes into the text of the order at once."),
        do: async (p, l, h) => {
          await press(p, h, tid("send-cancel")); await waitFor(p, WALL); await press(p, h, DOC_TILE("template-trip")); await waitFor(p, tid("send-search")); await type(p, h, tid("send-search"), "Orxan"); await press(p, h, PERSON("send-person", "Orxan"));
          await waitFor(p, "#template-destination"); await type(p, h, "#template-destination", "Gəncə"); await nextWeek(p, h, "#template-from", 0); await nextWeek(p, h, "#template-to", 2); await type(p, h, "#template-purpose", "müştəri ilə görüş");
          await h.holdUntil(0.6); await show(p, h, tid("trip-allowance-sum")); await h.holdUntil(0.84); await show(p, h, tid("document-paper")); } },
      { voice: v(
        "Mehmanxananı şirkət ödəyirsə və ya gündə başqa məbləğ verilirsə, «Dəyiş» basıb seçirsiniz. Normadan artıq veriləndə proqram bunu deyir. Tanımadığı yeri isə özü təxmin etmir, soruşur.",
        "Если за гостиницу платит компания или за день дают другую сумму, нажмите «Изменить» и выберите. Когда даёте больше нормы, программа об этом скажет. А незнакомое место она не угадывает, а спрашивает.",
        "If the company pays for the hotel, or gives another sum a day, press «Change» and choose. When you give more than the norm, the program says so. And a place it does not know it does not guess: it asks."),
        do: async (p, l, h) => { await press(p, h, tid("trip-allowance-change")); await waitFor(p, tid("trip-hotel-company")); await show(p, h, tid("trip-hotel-company")); await h.holdUntil(0.4); await type(p, h, "#template-allowanceRate", "120"); await h.holdUntil(0.62); await show(p, h, tid("trip-allowance-over")); await h.holdUntil(0.82); await show(p, h, tid("trip-place-list")); } },
      { voice: v(
        "Təşəkkür və töhmət əmrləri də eyni qaydada yazılır. Tez-tez göndərdiyiniz PDF faylını isə şablon edin: o, ayrıca plitə olur və bir dəfəyə hamıya gedir, hər kəs öz nüsxəsini imzalayır.",
        "Так же пишутся приказы о благодарности и выговоре. А PDF, который отправляете часто, сделайте шаблоном: он станет отдельной плиткой и уйдёт сразу всем, каждый подпишет свою копию.",
        "Orders of thanks and a reprimand are written the same way. And a PDF you send often can be a template: it becomes a tile of its own and goes to everyone at once, each person signing their own copy."),
        do: async (p, l, h) => { await press(p, h, tid("send-cancel")); await waitFor(p, WALL); await show(p, h, DOC_TILE("template-thanks")); await h.holdUntil(0.3); await show(p, h, DOC_TILE("add")); await h.holdUntil(0.6); await show(p, h, `${WALL} button:has-text('Yanğın')`); } },
      { voice: v(
        "Göndərilənlərdə hər sənədin halı görünür. Yanğın qaydaları altı nəfərə gedib, dördü imzalayıb. «Daha çox» altında «Kimlər» hər kəsi ayrıca göstərir, «Xatırlat» isə yalnız imzalamayanlara gedir.",
        "В отправленных видно, что с каждым документом. Правила пожарной безопасности ушли шестерым, четверо подписали. Под «Ещё» пункт «Кто» показывает каждого, а «Напомнить» уходит только тем, кто не подписал.",
        "Among the sent papers you see where each one stands. The fire safety rules went to six people, and four have signed. Under «More», «People» shows each person, and «Remind» goes only to those who have not signed."),
        do: async (p, l, h) => {
          const BATCH = `${tid("batch-row")}:has-text('Yanğın')`; await waitFor(p, BATCH); await show(p, h, `${BATCH} ${tid("document-say")}`); await h.holdUntil(0.45);
          await press(p, h, `${BATCH} ${tid("batch-more")} > button`); await press(p, h, `${BATCH} ${tid("batch-open")}`); await waitFor(p, tid("batch-copies"), 6000); await show(p, h, tid("batch-copies")); await h.holdUntil(0.82); await show(p, h, tid("batch-remind")); } },
      { voice: v(
        "Əməkdaş isə bunu görür. Zaurun WhatsApp-ına keçid gəlir. Sənədi telefonda oxuyur, adını yazır, gələn kodla təsdiqləyir, və imza qoyulub. Tətbiq yükləmək və ya proqrama girmək lazım deyil.",
        "А сотрудник видит вот что. Зауру приходит ссылка в WhatsApp. Он читает документ в телефоне, пишет своё имя, подтверждает кодом — и подпись поставлена. Ни приложения, ни входа в программу для этого не нужно.",
        "And this is what the employee sees. A link comes to Zaur on WhatsApp. He reads the paper on the phone, types his name, confirms with a code, and it is signed. No app to install, and no program to sign in to."),
        do: async (p, l, h) => { const phone = await phoneOf(p, h, l, "zaur", { home: true }); await phone.come(); await invited(phone, l, "Yanğın təhlükəsizliyi qaydaları"); await h.holdUntil(0.22); await openPaper(phone, "zaur"); await h.holdUntil(0.38); await signPaper(phone, "zaur", l, "Zaur Nəbiyev"); await h.holdUntil(0.97); await phone.away(); } },
      { voice: v(
        "Özü imzalanmayacaq sənədlər «Sizin köməyiniz lazımdır» plitəsində toplanır: imtina, vaxtı bitmiş və ya çatmayan keçid. Rauf töhməti imzalamayıb və səbəbini yazıb.",
        "То, что само не подпишется, собирается в плитке «Нужна ваша помощь»: отказ, истёкший срок или недошедшая ссылка. Рауф не подписал выговор и написал почему.",
        "Papers that will not get signed by themselves gather in the tile «Needs your help»: a refusal, an expired term or a link that never arrived. Rauf did not sign the reprimand and wrote why."),
        do: async (p, l, h) => { await show(p, h, SHELF("help")); await h.holdUntil(0.35); await press(p, h, SHELF("help")); await waitFor(p, tid("document-row")); await h.holdUntil(0.65); await show(p, h, `${tid("document-row")} ${tid("document-say")}`); } },
      { voice: v(
        "İmzalanmış nüsxə həm burada, həm də əməkdaşın kabinetində qalır. Hazır mətnlər nümunədir: göndərməzdən əvvəl hüquqşünasınıza göstərin. Müqaviləni ƏMAS-da da qeyd edin: proqram ora yazmır.",
        "Подписанный экземпляр остаётся и здесь, и в кабинете сотрудника. Готовые тексты — образцы: перед отправкой покажите их своему юристу. И отметьте договор в государственной системе: программа туда не пишет.",
        "The signed copy stays both here and in the employee's own page. The ready texts are samples: show them to your lawyer before you send them. And record the contract in the state system as well: the program does not write there."),
        do: async (p, l, h) => { await press(p, h, SHELF("signed")); await waitFor(p, tid("document-row")); await show(p, h, `${tid("document-row")} ${tid("document-pdf")}`); } },
    ],
  },

  // ── Arayışlar ────────────────────────────────────────────────────────────
  "personnel-certificates": {
    route: `${BASE}/documents`, title: v("Arayışlar", "Справки", "Certificates"),
    scenes: [
      { voice: v(
        "Arayış üçün kadrlar şöbəsinə getmək lazım deyil. Aynur telefonunda Time-ı açır və «Arayışlar»a basır. Telefon əlinin altında deyilsə, eyni plitə kompüterdə, «Kabinetim»də də var.",
        "За справкой не нужно идти в отдел кадров. Айнур открывает в телефоне Time и нажимает «Справки». Нет телефона под рукой — та же плитка есть на компьютере, в «Моём кабинете».",
        "There is no need to go to HR for a certificate. Aynur opens Time on her phone and presses «Certificates». If the phone is not at hand, the same tile is on the computer, in «My kabinet»."),
        ready: [WALL], do: async (p, l, h) => { phones.asks = await phoneOf(p, h, l, "aynur", { place: "middle" }); await phones.asks.come(); await h.holdUntil(0.4); await phones.asks.press("kabinet-tile-certificates"); await phones.asks.waitFor("kabinet-certificate-kind-work"); } },
      { voice: v(
        "Nə lazım olduğunu seçir: sadəcə iş yerindən arayış, yoxsa maaşı ilə birlikdə. Sonra hara təqdim edəcəyini yazır, məsələn banka, və göndərir.",
        "Выбирает, что нужно: просто справка с места работы или вместе с окладом. Потом пишет, куда её предъявит, например в банк, и отправляет.",
        "She chooses what she needs: simply a certificate of employment, or one with her salary. Then she writes where it will be shown, a bank for example, and sends the request."),
        do: async (p, l, h) => {
          const phone = phones.asks; await phone.see("kabinet-certificate-kind-work"); await h.holdUntil(0.36); await phone.press("kabinet-certificate-kind-pay"); await h.holdUntil(0.55);
          await phone.type("kabinet-certificate-where", "Nümunə Bank", 60); await h.holdUntil(0.82); await phone.press("kabinet-certificate-ask"); await phone.waitFor("kabinet-certificates-notice"); await h.holdUntil(0.97); } },
      { voice: v(
        "Kadrlar şöbəsi bildiriş alır, müraciət isə «Sənədlər»in ən yuxarısında durur: kim, hansı arayış, hara üçün. «Hazırla» basırıq.",
        "Отдел кадров получает уведомление, а просьба стоит в самом верху «Документов»: кто, какая справка, для кого. Нажимаем «Сделать».",
        "HR gets a notification, and the request stands at the very top of «Documents»: who, which certificate, for whom. We press «Make it»."),
        route: `${BASE}/documents?asked=1`, ready: [tid("certificates-waiting")], do: async (p, l, h) => { await waitFor(p, tid("certificates-waiting")); await h.hover([tid("certificates-waiting")]); await h.holdUntil(0.8); await press(p, h, tid("certificate-make")); await waitFor(p, tid("certificate-sheet")); } },
      { voice: v(
        "Arayış artıq yazılıb. Vəzifə, işə qəbul tarixi və maaş kartdan götürülüb, nömrəni proqram qoyub. Heç nə yazmırıq, sadəcə baxırıq.",
        "Справка уже написана. Должность, дата приёма и оклад взяты из карточки, номер поставила программа. Писать ничего не нужно, только посмотреть.",
        "The certificate is already written. The position, the hire date and the salary come from the card, and the program gave the number. Nothing to write, only to read."),
        do: async (p, l, h) => { await show(p, h, tid("certificate-sheet")); } },
      { voice: v(
        "Necə verəcəyimizi seçirik. «Fayl kimi»: şirkətin imza və möhürü ilə, əməkdaş onu özü yükləyir. «Kağızda»: çap edib əllə imzalayırsınız. Faylı seçib göndəririk.",
        "Выбираем, как выдать. «Файлом» — с подписью и печатью компании, сотрудник скачает его сам. «На бумаге» — распечатаете и подпишете от руки. Выбираем файл и отправляем.",
        "We choose how to give it. «As a file»: with the company's signature and stamp, and the employee downloads it. «On paper»: you print it and sign by hand. We choose the file and send it."),
        do: async (p, l, h) => { await show(p, h, tid("certificate-delivery-file")); await h.holdUntil(0.5); await h.hover([tid("certificate-delivery-paper")]); await h.holdUntil(0.72); phones.gets = await phoneOf(p, h, l, "aynur"); await press(p, h, tid("certificate-delivery-file")); await press(p, h, tid("certificate-issue")); await waitFor(p, tid("certificate-done"), 15000); } },
      { voice: v(
        "Hazırdır, və bildiriş dərhal Aynurun telefonundadır. Ona basır: arayış artıq fayl kimi buradadır, onu açıb banka göndərir.",
        "Готово, и уведомление сразу в телефоне Айнур. Она нажимает на него: справка уже здесь файлом, остаётся открыть её и отправить в банк.",
        "Done, and the notification is on Aynur's phone at once. She taps it: the certificate is already here as a file, ready to be opened and sent to the bank."),
        do: async (p, l, h) => { const phone = phones.gets; await phone.come(); await phone.push(); await h.holdUntil(0.45); await phone.tapPush(); await phone.see("[data-testid^='kabinet-certificate-file-']"); await h.holdUntil(0.97); await phone.away(); } },
      { voice: v(
        "Əməkdaş tətbiqə girmirsə, arayışı özünüz verin: həmin plitələr «Sənədlər»dədir. Vermək olmursa, «İmtina et» basıb səbəbini yazın, əməkdaş onu oxuyacaq. Şirkətin imza və möhür şəkli «Şirkət məlumatları»nda bir dəfə əlavə olunur.",
        "Если сотрудник в приложение не заходит, сделайте справку сами: те же плитки есть в «Документах». Если выдать нельзя, нажмите «Отказать» и напишите почему, сотрудник это прочитает. Подпись и печать компании добавляют один раз в «Данных компании».",
        "If the employee does not use the app, make the certificate yourself: the same tiles are in «Documents». If you cannot give it, press «Decline» and write why; the employee will read it. The company's signature and stamp are added once, in «Company details»."),
        route: `${BASE}/documents`, ready: [WALL], do: async (p, l, h) => { await waitFor(p, WALL); await show(p, h, DOC_TILE("certificate-work")); await h.holdUntil(0.3); await h.hover([DOC_TILE("certificate-pay")]); } },
    ],
  },

  // ── Əmlak ────────────────────────────────────────────────────────────────
  "personnel-property": {
    route: `${BASE}/property`, title: v("Əmlak", "Имущество", "Property"),
    scenes: [
      { voice: v(
        "Noutbuk kimdədir? Anbarın açarları kimdə qalıb? «Əmlak» bunu bir baxışda göstərir: hər əməkdaşın üzərində nə var, nömrəsi neçədir və nə vaxt götürüb.",
        "У кого ноутбук? У кого остались ключи от склада? «Имущество» показывает это с одного взгляда: что числится за каждым сотрудником, какой номер и когда взял.",
        "Who has the laptop? Who kept the warehouse keys? «Property» shows it at a glance: what each employee has, its number and since when."),
        ready: [tid("property-person")], do: async (p, l, h) => { await waitFor(p, tid("property-person")); await h.hover([tid("property-count")]); await h.holdUntil(0.35); await show(p, h, PERSON("property-person", "Vüsal")); await h.holdUntil(0.68); await show(p, h, PERSON("property-person", "Orxan")); } },
      { voice: v(
        "Axtarışa ad, əşya və ya nömrə yazın. Noutbukun arxasındakı nömrəni yazırıq, və kimdə olduğu dərhal görünür.",
        "В поиск можно написать имя, вещь или номер. Пишем номер с наклейки на ноутбуке — и сразу видно, у кого он.",
        "Type a name, a thing or a number in the search. We type the number from the laptop's label, and at once it shows who has it."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.35); await type(p, h, tid("property-search"), "NB-024"); await h.holdUntil(0.75); await show(p, h, tid("property-person")); await h.holdUntil(0.96); await p.locator(tid("property-search")).first().fill("").catch(() => {}); } },
      { voice: v(
        "Zaura telefon veririk. «Əşya ver» basırıq, əməkdaşı seçirik, və onun kartında «Əmlak» açılır.",
        "Выдаём Зауру телефон. Нажимаем «Выдать вещь», выбираем сотрудника — и в его карточке открывается «Имущество».",
        "We give Zaur a phone. We press «Give a thing», choose the employee, and «Property» opens on his card."),
        do: async (p, l, h) => { await top(p); await press(p, h, tid("property-page-give")); const WHO = `${tid("property-page-who")} input`; await waitFor(p, WHO); await h.holdUntil(0.35); await type(p, h, WHO, "Zaur"); await h.holdUntil(0.55); await press(p, h, PERSON("property-page-person", "Zaur")); await waitFor(p, tid("property-add"), 20000); await show(p, h, tid("employee-property")); } },
      { voice: v(
        "Adi əşyalar hazır düymələrdir: «Telefon» basırıq, nömrəsini yazırıq, «Ver». Forma açıq qalır, dərhal ikinci əşyanı da yaza bilərsiniz. Eyni nömrə iki nəfərdə ola bilməz: proqram kimdə olduğunu deyəcək.",
        "Обычные вещи стоят готовыми кнопками: нажимаем «Телефон», пишем номер, «Выдать». Форма остаётся открытой, можно сразу записать вторую вещь. Один номер у двоих быть не может: программа скажет, у кого он.",
        "Usual things are ready buttons: we press «Phone», write its number, «Give». The form stays open, so you can write a second thing at once. Two people cannot have the same number: the program will tell who has it."),
        do: async (p, l, h) => { await press(p, h, tid("property-add")); await waitFor(p, tid("property-form")); await h.holdUntil(0.12); await press(p, h, `${tid("property-usual")}:has-text('Telefon')`); if (l !== "az" && !(await p.locator("#property-name").inputValue().catch(() => ""))) await press(p, h, `${tid("property-usual")} >> nth=1`); await type(p, h, "#property-number", "TL-08"); await h.holdUntil(0.4); await press(p, h, tid("property-give")); await waitFor(p, tid("property-row")); await h.holdUntil(0.62); await show(p, h, "#property-name"); } },
      { voice: v(
        "«Aktı imzaya göndər», və təhvil-təslim aktı hazırdır: üzərində olan hər şey siyahıdadır. Keçid dərhal Zaurun WhatsApp-ındadır, imzanı telefonda qoyur. Kağız doldurmaq lazım deyil.",
        "«Отправить акт на подпись» — и акт приёма-передачи готов: всё, что числится за человеком, в списке. Ссылка сразу у Заура в WhatsApp, подпись он ставит в телефоне. Бумагу заполнять не нужно.",
        "«Send the act to sign», and the handover act is ready: everything the person has is on the list. The link is in Zaur's WhatsApp at once, and he signs on the phone. No paper to fill in."),
        do: async (p, l, h) => { await press(p, h, `${tid("property-form")} button[type=button]:not([data-testid])`); await waitFor(p, tid("property-act-open")); await press(p, h, tid("property-act-open")); await waitFor(p, tid("property-act")); await show(p, h, tid("property-act")); await h.holdUntil(0.4); const phone = await phoneOf(p, h, l, "zaur", { home: true }); await press(p, h, tid("property-act-send")); await waitFor(p, tid("property-tell"), 20000); await phone.come(); await invited(phone, l, "Təhvil-təslim aktı"); await h.holdUntil(0.72); await openPaper(phone, "zaur"); await h.holdUntil(0.98); await phone.away(); } },
      { voice: v(
        "Əşya qayıdanda «Qaytardı» basın. Yazı silinmir: «Qaytarılanlar»da nə vaxt götürdüyü və nə vaxt qaytardığı qalır. İşdən çıxanda isə qaytarılmayan hər şey təhvil siyahısına özü düşür.",
        "Когда вещь вернули, нажмите «Вернули». Запись не стирается: в «Возвращённом» остаётся, когда взял и когда вернул. А при увольнении всё невозвращённое само попадает в обходной лист.",
        "When the thing comes back, press «Returned». The record is not erased: «Returned» keeps when it was taken and when it came back. And when somebody leaves, everything not returned goes on the handover list by itself."),
        do: async (p, l, h) => { await show(p, h, tid("property-return")); await h.holdUntil(0.18); await press(p, h, tid("property-return")); await waitFor(p, tid("property-past")); await h.holdUntil(0.35); await press(p, h, tid("property-past")); await waitFor(p, tid("property-past-row")); await show(p, h, tid("property-past-row")); } },
    ],
  },

  // ── Əmək haqqı (step 3, 2026-12-25) ─────────────────────────────────────────
  // The seed leaves the month unasked: somebody without marks, two leaves, an illness, hours over the schedule. The voice
  // names no day and no sum of the month: they move with the day of filming.
  "personnel-payroll": {
    route: `${BASE}/payroll`, title: v("Əmək haqqı", "Зарплата", "Pay"),
    scenes: [
      { voice: v(
        "Ay bitir, maaşı hesablamaq vaxtıdır. «Əmək haqqı» bunu dörd addımda edir: tabel, suallar, yoxlama və ödəniş. Günləri, saatları, maaşları, məzuniyyətləri və mükafatları proqram artıq özü götürüb.",
        "Месяц заканчивается, пора считать зарплату. Раздел «Зарплата» делает это за четыре шага: табель, вопросы, проверка и выплата. Дни, часы, оклады, отпуска и премии программа уже взяла сама.",
        "The month is ending, and it is time to count the pay. The «Pay» section does it in four steps: the timesheet, the questions, a look and the payment. The program has already taken the days, the hours, the salaries, the leave and the bonuses by itself."),
        ready: [tid("payroll-path")], do: async (p, l, h) => { await waitFor(p, tid("payroll-path")); for (const [at, step] of [[0.3, 1], [0.4, 2], [0.48, 3], [0.55, 4]]) { await h.holdUntil(at); await h.hover([`${tid("payroll-path")} li:nth-child(${step})`]); } } },
      { voice: v(
        "Proqram özü bilmədiyini sizdən soruşur, hər dəfə bir sual. Birincisi şirkət haqqındadır: özəldirsə, vergi və sığortanı proqram hesablayır. Bu sual bir dəfə verilir.",
        "Вас спрашивают только о том, чего программа не знает, по одному вопросу за раз. Первый — о компании: если она частная, налог и взносы считает программа. Этот вопрос задаётся один раз.",
        "You are asked only what the program does not know, one question at a time. The first is about the company: if it is private, the program counts the tax and the contributions. This question is asked once."),
        do: async (p, l, h) => { await show(p, h, tid("payroll-sector")); await h.holdUntil(0.68); await press(p, h, tid("payroll-sector-private")); await waitFor(p, tid("payroll-question")); } },
      { voice: v(
        "Fəridin bəzi günlərdə işarəsi yoxdur. İşləyib, amma qeyd etməyibsə, ödəyirik. Gəlməyibsə, həmin günlər maaşdan çıxılır. Tabeldə düzəliş lazımdırsa, keçid də buradadır. Turalın vəziyyəti eynidir.",
        "У Фарида в некоторые дни нет отметки. Если работал, но не отметился, — оплачиваем. Если не пришёл, эти дни уходят из оклада. Нужно исправить табель — ссылка здесь же. У Турала то же самое.",
        "Farid has no mark on some days. If he worked but did not mark, we pay. If he did not come, those days leave the salary. If the timesheet needs correcting, the link is right here. It is the same with Tural."),
        do: async (p, l, h) => { await show(p, h, tid("payroll-answer-yes")); await h.holdUntil(0.38); await show(p, h, tid("payroll-answer-no")); await h.holdUntil(0.56); await press(p, h, tid("payroll-answer-no")); await p.waitForTimeout(1200); await h.holdUntil(0.86); await press(p, h, tid("payroll-answer-no")); await p.waitForTimeout(1200); } },
      { voice: v(
        "Günel məzuniyyətdədir. Məzuniyyət pulu əvvəlcədən verilibsə, «Bəli» basırıq: proqram vergilərdən sonra nə qədər olduğunu özü yazır. Bu məbləğ indiki ödənişdən çıxılacaq. Nigara isə maaşla birlikdə verilir.",
        "Гюнель в отпуске. Если отпускные выплачены заранее, нажимаем «Да»: программа сама пишет, сколько это после налогов. Эта сумма вычтется из нынешней выплаты. А Нигяр получит их вместе с зарплатой.",
        "Gunel is on leave. If the leave was paid before it began, we press «Yes»: the program itself writes how much that is after taxes. That sum comes off this payment. The next colleague gets hers with the salary."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await press(p, h, tid("payroll-answer-yes")); await waitFor(p, tid("payroll-answer-given")); await show(p, h, tid("payroll-field-given")); await h.holdUntil(0.64); await press(p, h, tid("payroll-answer-given")); await p.waitForTimeout(1200); await h.holdUntil(0.88); await press(p, h, tid("payroll-answer-no")); await p.waitForTimeout(1200); } },
      { voice: v(
        "Elçin xəstə olub, vərəqəsi gəlib. Keçən ilin qazancı proqramda yoxdur, ona görə soruşur: dörd rübdə nə qədər qazanıb. Yazırıq, və bir günün məbləği də, cəmi də dərhal görünür. İlk on dörd günü şirkət ödəyir.",
        "Эльчин болел, больничный лист пришёл. Заработка за прошлый год в программе нет, поэтому она спрашивает, сколько он заработал за четыре квартала. Пишем — и сразу видно, сколько стоит день и сколько всего. Первые четырнадцать дней оплачивает компания.",
        "Elchin was ill, and his certificate has come. His earnings of last year are not in the program, so it asks how much he earned in four quarters. We write it, and at once it shows the sum for a day and in all. The company pays the first fourteen days."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await press(p, h, tid("payroll-answer-yes")); await waitFor(p, tid("payroll-field-earned")); await h.holdUntil(0.4); await type(p, h, tid("payroll-field-earned"), "9600"); await show(p, h, tid("payroll-counted")); await h.holdUntil(0.88); await press(p, h, tid("payroll-answer-sick")); await p.waitForTimeout(1200); } },
      { voice: v(
        "Vüsal qrafikdən artıq işləyib. Cavab verməzdən əvvəl məbləğ düymənin üstündə görünür. Artıq işdirsə, iki qat ödənilir. Zaur isə özü gec qalıb: ona ödənilmir.",
        "Вюсал отработал больше графика. Сумма видна на кнопке ещё до ответа. Если это сверхурочные, они оплачиваются вдвойне. А Заур задержался сам: ему не платим.",
        "Vusal worked over the schedule. The sum is on the button before you answer. If it is overtime, it is paid double. Zaur stayed on his own, so he is not paid for it."),
        do: async (p, l, h) => { await show(p, h, tid("payroll-answer-yes")); await h.holdUntil(0.6); await press(p, h, tid("payroll-answer-yes")); await p.waitForTimeout(1200); await h.holdUntil(0.84); await press(p, h, tid("payroll-answer-no")); await waitFor(p, tid("payroll-approve")); } },
      { voice: v(
        "Suallar bitdi. Hər əməkdaşın öz vərəqəsi var. Vüsalınkını açırıq: nə hesablanıb, nə tutulub, və hər sətrin altında necə çıxdığı yazılıb. Fikrinizi dəyişsəniz, «Dəyiş» basın: sual yenidən verilər.",
        "Вопросы закончились. У каждого сотрудника свой лист. Открываем лист Вюсала: что начислено, что удержано, и под строкой написано, как она посчитана. Передумали — нажмите «Изменить», и вопрос зададут снова.",
        "No questions are left. Every employee has a slip of their own. We open Vusal's: what was earned, what is withheld, and under a line it says how it came out. If you change your mind, press «Change», and the question is asked again."),
        do: async (p, l, h) => { const ROW = `${PERSON("payroll-person", "Vüsal")} button`; await h.holdUntil(0.16); await press(p, h, ROW); await waitFor(p, tid("payroll-line-overtime")); await h.holdUntil(0.4); await show(p, h, tid("payroll-line-overtime")); await h.holdUntil(0.6); await show(p, h, tid("payroll-line-incomeTax")); await h.holdUntil(0.78); await show(p, h, `${tid("payroll-answered-overtime")} button`); } },
      { voice: v(
        "Hər ay eyni qalanı bir dəfə yazırsınız: bank hesabını, vergi güzəştini, alimenti. Elçin iyirmi beş faiz aliment ödəyir. Əlavə edib yadda saxlayırıq, və bundan sonra hər ay özü tutulacaq.",
        "То, что не меняется из месяца в месяц, пишется один раз: счёт в банке, налоговая льгота, алименты. Эльчин платит двадцать пять процентов алиментов. Добавляем, сохраняем — и дальше они удерживаются сами каждый месяц.",
        "What stays the same from month to month is written once: the bank account, a tax relief, alimony. Elchin pays twenty-five percent of alimony. We add it and save, and from now on it is held back every month by itself."),
        do: async (p, l, h) => { await press(p, h, `${PERSON("payroll-person", "Elçin")} button`); await press(p, h, tid("payroll-open-standing")); await waitFor(p, "#payroll-account"); await show(p, h, "#payroll-account"); await h.holdUntil(0.3); await show(p, h, "#payroll-relief"); await h.holdUntil(0.4); await press(p, h, tid("payroll-add-held")); await type(p, h, "#payroll-held-0-percent", "25"); await h.holdUntil(0.66); await press(p, h, tid("payroll-standing-save")); await waitFor(p, tid("payroll-line-held")); await show(p, h, tid("payroll-line-held")); } },
      { voice: v(
        "Avans verirsinizsə, gününü və faizini aşağıda, «Ödəniş günləri»ndə yazın. İndi isə cəmi rəqəmlərə baxırıq: nə qədər veriləcək, nə qədər hesablanıb və şirkətə neçəyə başa gəlir. Hər şey düzdürsə, ayı təsdiqləyirik.",
        "Если выдаёте аванс, впишите его день и процент внизу, в «Днях выплаты». А сейчас смотрим на общие цифры: сколько выдать, сколько начислено и во что это обходится компании. Если всё верно, утверждаем месяц.",
        "If you pay an advance, write its day and percent below, in «Pay days». Now we look at the totals: how much to pay out, how much was earned and what it costs the company. If everything is right, we approve the month."),
        do: async (p, l, h) => { await show(p, h, tid("payroll-setting-days")); await h.holdUntil(0.4); await show(p, h, tid("payroll-totals")); await h.holdUntil(0.7); phones.pay = await phoneOf(p, h, l, "aynur"); await press(p, h, tid("payroll-approve-act")); await waitFor(p, tid("payroll-payout"), 20000); } },
      { voice: v(
        "Ay bağlandı. Bank üçün siyahı və nağd alanların imza atdığı cədvəl hazırdır, vərəqələr isə artıq əməkdaşlardadır. Sonradan səhv tapılsa və ya xəstəlik vərəqəsi gec gəlsə, bu ay dəyişmir: fərq növbəti ayda ayrıca ödənilir.",
        "Месяц закрыт. Готовы список для банка и ведомость, в которой расписываются те, кто получает наличными, а расчётные листы уже у сотрудников. Если потом найдётся ошибка или больничный придёт поздно, этот месяц не изменится: разница платится отдельно в следующем.",
        "The month is closed. The list for the bank and the sheet signed by those who are paid in cash are ready, and the payslips are already with the employees. If a mistake is found later, or a certificate comes late, this month does not change: the difference is paid separately in the next one."),
        do: async (p, l, h) => { await top(p); await show(p, h, `${tid("payroll-bank")}, ${tid("payroll-bank-none")}`); await h.holdUntil(0.22); await show(p, h, tid("payroll-sheet")); await h.holdUntil(0.42); await show(p, h, tid("payroll-slips-out")); await h.holdUntil(0.7); await show(p, h, tid("payroll-path")); } },
      { voice: v(
        "Mühasib üçün də fayl hazırdır: sonuncu qutunu açırıq. Proqram bir dəfə soruşur, hər şöbə nə ilə məşğuldur: satır, istehsal edir, yoxsa ofisdədir. Sonra şirkətin xərcini, əməkdaşlara və dövlətə borcu göstərir və Excel faylını verir. İlk dəfə yükləməzdən əvvəl faylı mühasibə göstərin.",
        "Для бухгалтера тоже готов файл: открываем последнюю плитку. Программа один раз спрашивает, чем занимается каждый отдел: продаёт, производит или работает в офисе. Потом показывает расход компании, долг сотрудникам и государству и даёт файл Excel. Перед первой загрузкой покажите файл бухгалтеру.",
        "There is a file for the accountant too: open the last tile. The program asks once what each department does: sells, makes things or works in the office. Then it shows the cost to the company, what is owed to the employees and to the state, and gives an Excel file. Show the file to your accountant before the first load."),
        do: async (p, l, h) => {
          await press(p, h, tid("payroll-books")); await waitFor(p, tid("books-ask"));
          // One question for every department, in the page's own order: the commercial one sells, the other two keep the office.
          for (const at of [0.26, 0.38, 0.48]) { await h.holdUntil(at); const sells = /Kommersiya/.test(await p.locator(`${tid("books-ask")} h3`).first().textContent().catch(() => "")); await press(p, h, tid(`books-kind-${sells ? "sales" : "office"}`)); await p.waitForTimeout(700); }
          await waitFor(p, tid("books-ready")); await h.holdUntil(0.56); await show(p, h, tid("books-totals")); await h.holdUntil(0.76); await show(p, h, tid("books-file"));
        } },
      { voice: v(
        "Aynurun telefonuna bildiriş gəlib. Ona basır və «Maaşım»da eyni vərəqəni görür: nə üçün nə qədər. Başqasının maaşını burada heç kim görmür. İstəsə, vərəqəni PDF kimi açır. Kompüterdə bu, «Kabinetim»dədir.",
        "На телефон Айнур пришло уведомление. Она нажимает на него и видит в «Моей зарплате» тот же лист: за что и сколько. Чужую зарплату здесь не видит никто. При желании лист открывается в PDF. На компьютере это в «Моём кабинете».",
        "A notification has come to Aynur's phone. She taps it and sees the same slip in «My pay»: how much, and what for. Nobody sees another person's pay here. If she wishes, she opens the slip as a PDF. On a computer it is in «My kabinet»."),
        do: async (p, l, h) => { const phone = phones.pay; await phone.come(); await phone.push(); await h.holdUntil(0.2); await phone.tapPush(); await phone.waitFor("kabinet-pay-sum"); await phone.see("kabinet-pay-sum"); await h.holdUntil(0.45); await phone.see("[data-testid^='kabinet-pay-line-'] >> nth=2"); await h.holdUntil(0.72); await phone.see("kabinet-pay-file"); await h.holdUntil(0.97); } },
    ],
  },

  // ── İşdən çıxma ──────────────────────────────────────────────────────────
  "personnel-leaving": {
    route: EMPLOYEES, title: v("İşdən çıxma", "Увольнение", "Leaving"),
    scenes: [
      { voice: v(
        "Elçin işdən çıxır. Kartını açırıq, «Daha çox» altında «İşdən çıxma» var. Əmr, təhvil siyahısı və mühasib üçün vərəq bir yerdə hazırlanır.",
        "Эльчин увольняется. Открываем его карточку, под «Ещё» есть «Увольнение». Приказ, обходной лист и лист для бухгалтера готовятся в одном месте.",
        "Elchin is leaving. We open his card; «Leaving» is under «More». The order, the handover list and the sheet for the accountant are all prepared in one place."),
        ready: [tid("employee-row")], do: async (p, l, h) => { await openCard(p, h, "Elçin"); await press(p, h, tid("employee-more")); await h.holdUntil(0.5); await press(p, h, tid("employee-more-exit")); await waitFor(p, tid("exit-reason-own")); } },
      { voice: v(
        "Birinci sual: niyə çıxır? Hər səbəbin altında nəyə diqqət etmək yazılıb. Elçin özü istəyir, ərizəsini saxlamaq lazımdır. Sınaq, ixtisar və ya pozuntu seçsəniz, proqram əsasını da soruşacaq.",
        "Первый вопрос: почему уходит? Под каждой причиной написано, на что обратить внимание. Эльчин уходит сам, его заявление нужно сохранить. Если выбрать испытание, сокращение или нарушение, программа спросит и основание.",
        "The first question: why is he leaving? Under each reason it says what to mind. Elchin leaves by his own wish, so his application must be kept. Choose a failed trial, a redundancy or a breach, and the program will ask for the ground as well."),
        do: async (p, l, h) => { await show(p, h, tid("exit-reason-cut")); await h.holdUntil(0.45); await press(p, h, tid("exit-reason-own")); await waitFor(p, "#exit-lastDay"); await h.holdUntil(0.72); await day(p, h, "#exit-noticeOn", 0); } },
      { voice: v(
        "Son iş gününü yazırıq: həmin gün hələ işləyir. Aşağıda nəyi təhvil verəcəyi artıq siyahıdadır. Noutbuk və giriş kartı onun üzərində idi, proqram onları özü əlavə edib.",
        "Пишем последний рабочий день: в этот день он ещё работает. Ниже уже стоит список того, что он сдаёт. Ноутбук и пропуск числились за ним, программа добавила их сама.",
        "We write the last working day: on that day he still works. Below is the list of what he hands over, already filled in. The laptop and the pass were his, and the program added them by itself."),
        do: async (p, l, h) => {
          await day(p, h, "#exit-lastDay", 28); await h.holdUntil(0.45); await show(p, h, tid("exit-property")); await h.holdUntil(0.75); await show(p, h, "#exit-items"); } },
      { voice: v(
        "Sağda əmrin özüdür. Onunla birlikdə iki sənəd də hazır olacaq: son haqq-hesab vərəqi və təhvil siyahısı. Əmri keçidlə imzaya göndərmək olar, biz isə kağızda imzalayırıq.",
        "Справа сам приказ. Вместе с ним будут готовы ещё две бумаги: лист последнего расчёта и обходной лист. Приказ можно отправить на подпись по ссылке, а мы подпишем на бумаге.",
        "On the right is the order itself. Two more papers will be ready with it: the final settlement sheet and the handover list. The order can be sent for signature by a link; we will sign it on paper."),
        do: async (p, l, h) => { await show(p, h, tid("document-paper")); await h.holdUntil(0.35); await show(p, h, tid("exit-papers")); await h.holdUntil(0.78); await show(p, h, tid("exit-submit-paper")); await h.holdUntil(0.9); await press(p, h, tid("exit-submit-paper")); await waitFor(p, tid("exit-order-state"), 20000); } },
      { voice: v(
        "Əmri çap edib imzalayırsınız, sonra «Kağızda imzalanıb» basıb tarixi qeyd edirsiniz. Müqavilənin ləğvini ƏMAS-da da yazın: proqram ora heç nə göndərmir.",
        "Приказ печатаете и подписываете, потом нажимаете «Подписано на бумаге» и отмечаете дату. Прекращение договора запишите и в государственной системе: программа туда ничего не отправляет.",
        "You print the order and sign it, then press «Signed on paper» and give the date. Record the end of the contract in the state system as well: the program sends nothing there."),
        do: async (p, l, h) => { await show(p, h, tid("exit-file-order")); await h.holdUntil(0.25); await press(p, h, tid("exit-paper")); await waitFor(p, tid("exit-ask-yes")); await h.holdUntil(0.55); await press(p, h, tid("exit-ask-yes")); await p.waitForTimeout(900); await show(p, h, tid("exit-order-state")); } },
      { voice: v(
        "İndi «Son haqq-hesab». «Hesabla» basırıq: solda proqramın nə götürdüyü sözlə yazılıb. Son ayda neçə gün işləyib, neçə gün məzuniyyəti qalıb. Sağda isə çek: hər sətrin yanında necə çıxdığı da var.",
        "Теперь «Последний расчёт». Нажимаем «Рассчитать»: слева словами написано, что взяла программа. Сколько дней отработано в последнем месяце, сколько отпуска осталось. А справа чек: у каждой строки видно, как она получилась.",
        "Now the final settlement. We press «Calculate»: on the left it says in words what the program took. How many days were worked in the last month, how much leave is left. On the right is the receipt, and every line shows how it came out."),
        do: async (p, l, h) => { await press(p, h, tid("exit-count")); await waitFor(p, tid("settlement-receipt")); await h.holdUntil(0.3); await show(p, h, tid("settlement-month")); await h.holdUntil(0.58); await show(p, h, tid("settlement-leave")); await h.holdUntil(0.76); await show(p, h, tid("settlement-line-salary")); } },
      { voice: v(
        "Proqram bilmədiyini təxmin etmir, soruşur. Bir neçə ayın maaşı kartda yoxdur: onları bir düymə ilə doldururuq. Elçinə iki yüz manat avans verilib, onu da əlavə edirik. Məbləğ dərhal yenidən hesablanır.",
        "Чего программа не знает, она не угадывает, а спрашивает. За несколько месяцев оклада в карточке нет: заполняем их одной кнопкой. Эльчину выдали аванс двести манатов, добавляем и его. Сумма сразу пересчитывается.",
        "What the program does not know it does not guess: it asks. The salary of a few months is not on the card, and one button fills them in. Elchin was given an advance of two hundred manats, so we add that too. The sum is counted again at once."),
        do: async (p, l, h) => {
          await press(p, h, tid("settlement-average-change")); await waitFor(p, tid("settlement-average-month")); await h.holdUntil(0.36); await press(p, h, tid("settlement-fill")); await h.holdUntil(0.52); await press(p, h, tid("settlement-average-change"));
          await press(p, h, tid("settlement-other-change")); await press(p, h, tid("settlement-add-advance")); await type(p, h, "#settle-held-0-cents", "200"); await h.holdUntil(0.86); await show(p, h, tid("settlement-net")); } },
      { voice: v(
        "Vergi və sığorta artıq çıxılıb, aşağıda ödəniləcək məbləğdir. Yadda saxlayırıq, və vərəq məbləğlərlə çap olunur. Ödənişdən əvvəl onu mühasib yoxlasın: vergini və ya sığortanı əl ilə düzəltmək olar.",
        "Налог и взносы уже вычтены, внизу сумма к выплате. Сохраняем, и лист печатается уже с суммами. Перед выплатой пусть его проверит бухгалтер: налог или взнос можно исправить вручную.",
        "Tax and contributions are already taken off, and below is the sum to be paid. We save it, and the sheet is printed with the sums. Let the accountant check it before paying: a tax or a contribution can be corrected by hand."),
        do: async (p, l, h) => { await show(p, h, tid("settlement-line-incomeTax")); await h.holdUntil(0.25); await show(p, h, tid("settlement-net")); await h.holdUntil(0.42); await press(p, h, tid("settlement-save")); await waitFor(p, tid("settlement-kept"), 15000); await h.holdUntil(0.6); await show(p, h, tid("settlement-print")); await h.holdUntil(0.82); await show(p, h, tid("settlement-write-incomeTax")); } },
      { voice: v(
        "Əşyaları təhvil aldıqca siyahıda işarə qoyun. Noutbuku işarələyirik, və o, «Əmlak»da da dərhal qaytarılmış sayılır. Kim və nə vaxt qəbul edib, yanında yazılır.",
        "По мере того как вещи сдают, ставьте отметки в списке. Отмечаем ноутбук — и в «Имуществе» он сразу считается возвращённым. Кто и когда принял, написано рядом.",
        "As the things come back, tick them on the list. We tick the laptop, and in «Property» it is at once counted as returned. Who took it and when is written beside it."),
        do: async (p, l, h) => { const LAPTOP = `${tid("exit-item")}:has-text('NB-014')`; await show(p, h, LAPTOP); await h.holdUntil(0.35); await press(p, h, `${LAPTOP} button, ${LAPTOP} input`); await h.holdUntil(0.75); await show(p, h, LAPTOP); } },
      { voice: v(
        "Son iş günündən sonra Elçinin tətbiqə girişi özü bağlanır, qeydləri isə tabeldə qalır. Fikrini dəyişibsə, «Çıxmır, əmri ləğv et»: səbəbini yazırsınız və o, işləməyə davam edir.",
        "После последнего дня вход Эльчина в приложение закроется сам, а его отметки останутся в табеле. Если он передумал, нажмите «Остаётся, отменить приказ»: напишете причину, и он работает дальше.",
        "After the last day Elchin's access to the app closes by itself, and his marks stay in the timesheet. If he changes his mind, press «They stay, cancel the order»: you write the reason, and he goes on working."),
        do: async (p, l, h) => { await top(p); await show(p, h, tid("exit-closing")); await h.holdUntil(0.6); await show(p, h, tid("exit-cancel")); } },
    ],
  },
};
