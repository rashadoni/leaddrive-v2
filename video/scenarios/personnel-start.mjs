/**
 * «Kadr uçotu» for somebody who opens it for the first time (owner 2026-12-26: «чтоб не было вопросов у кадровика, который
 * первый раз будет знакомиться с модулем», «где взаимосвязь с приложением мобильным, также там в видеогайдах показывай»).
 *
 *   personnel-start    a company on its first day: the five questions «Bu gün» itself asks — to the first mark on a phone
 *   personnel-time     what an employee has in the hand: Time, screen by screen, and what HR is asked about it
 *   personnel-door     the QR screen at the office door
 *   personnel-shifts   people who work in shifts
 *   personnel-company  the company's requisites, signature and stamp
 *   personnel-leave    leave: the request from a phone, the balance, the order
 *   personnel-analytics  the company's people in figures: what each of the six tiles says and what it does not
 *
 * personnel-start needs `personnel-film-seed.mjs start` and the clock before nine (the mark is on time); personnel-time and
 * personnel-door — `morning`; the others — the ordinary seed. The words of the buttons are the ones on the screens of the CRM
 * and of the application: read them there before changing the voice.
 */
import { askCode, beat, centre, code, company, day, kabinetAddress, onDay, password, phoneOf, press, show, tid, top, type, v, visible, waitFor } from "./personnel-kit.mjs";

const BASE = "/mtm/attendance";
/** The five questions of the first day (attendance-first-steps.tsx): their tabs, and the way on. */
const STEP = (key) => tid(`first-step-${key}`);
const NEXT = STEP("next");
/** What the tax register would answer: the film has no register to ask, and the company is invented. */
const REGISTER = { voen: "9900000001", name: "Nümunə MMC", address: "Bakı şəh., Nümunə küç. 12", director: "Nərgiz Məmmədova" };
const TILE = (view) => `[data-tile='${view}']`;
const CHART = (view) => tid(`chart-${view}`);
/** The names beside a chart. */
const WHO = (view) => `${CHART(view)} + *`;
const TAB = (key) => tid(`attendance-section-tab-${key}`);
const FORM = tid("attendance-add-employee-form");
const ROW = (name) => `${tid("attendance-board-row")}:has-text('${name}')`;
const QR = tid("attendance-qr-display");
const LEAVE = "[data-testid^='leave-request-']:has-text('Aynur Məmmədova')";
const SHIFT = "form:has(textarea):has(input[type=date])";
/** A list writes more than the name — «Anbar · 3»: the line is found by its words. */
const pickOption = async (p, list, words) => {
  const value = await p.locator(`${list} >> option:has-text('${words}')`).first().getAttribute("value", { timeout: 3000 }).catch(() => null);
  if (value === null) return console.log(`    ! no such line: ${words}`);
  await p.locator(list).selectOption(value, { timeout: 3000 }).catch(() => console.log(`    ! not chosen: ${words}`));
};
const phones = {}; // the phone of the scene before, while its page still stands

export default {
  // ── Haradan başlamalı ────────────────────────────────────────────────────
  "personnel-start": {
    route: BASE, title: v("Haradan başlamalı", "С чего начать", "Where to start"),
    scenes: [
      { voice: v(
        "Kadr uçotuna xoş gəldiniz. Burada iki yer birlikdə işləyir: siz kompüterdə, proqramda, əməkdaşlar isə telefonda, LeadDrive Time tətbiqində. Əməkdaş telefonda nə edirsə, siz onu burada görürsünüz.",
        "Добро пожаловать в кадровый учёт. Здесь вместе работают два места: вы за компьютером, в программе, а сотрудники — в телефоне, в приложении LeadDrive Time. Что сотрудник делает в телефоне, то вы видите здесь.",
        "Welcome to Personnel. Two places work together here: you at the computer, in the program, and the employees on the phone, in the LeadDrive Time app. Whatever an employee does on the phone, you see here."),
        ready: [tid("attendance-first-steps")],
        do: async (p, l, h) => { await p.route("**/setup-helper/taxpayer", (route) => route.fulfill({ json: { data: REGISTER } })); const phone = await phoneOf(p, h, l, "sebine", { fresh: true, home: true }); await h.holdUntil(0.42); await phone.come(); await h.holdUntil(0.93); await phone.away(); } },
      { voice: v(
        "Yeni şirkətdə «Bu gün» səhifəsi özü beş sual verir. Suallar bir səhifədədir, sağ tərəfdə isə cavabınızdan nə alınacağı dərhal görünür. Nəyisə indi bilmirsinizsə, «Sonra edərəm» basın: yazdıqlarınız itmir.",
        "В новой компании страница «Сегодня» сама задаёт пять вопросов. Все они на одной странице, а справа сразу видно, что получится из вашего ответа. Чего-то сейчас не знаете — нажмите «Сделаю позже»: вписанное не пропадёт.",
        "In a new company the «Today» page asks five questions by itself. They are all on one page, and on the right you see at once what comes of your answer. If you do not know something yet, press «I'll do it later»: what you typed is kept."),
        do: async (p, l, h) => { await show(p, h, STEP("company")); await h.holdUntil(0.18); await h.hover([STEP("employees")]); await h.holdUntil(0.3); await h.hover([STEP("app")]); await h.holdUntil(0.42); await h.hover([tid("first-step-live")]); await h.holdUntil(0.75); await h.hover([STEP("skip")]); } },
      { voice: v(
        "Birinci sual — şirkətin VÖEN-i. Yazın və «Tap» basın: ad, ünvan və direktor vergi reyestrindən özü gəlir. Sağda əmrin boş yerləri dərhal dolur. Hər şey düzdürsə, «Düzdür, davam et» basın.",
        "Первый вопрос — VÖEN компании. Впишите его и нажмите «Найти»: название, адрес и директор приходят из налогового реестра сами. Справа сразу заполняются пустые места приказа. Если всё правильно, нажмите «Верно, дальше».",
        "The first question is the company's tax number. Type it and press «Find»: the name, the address and the director come from the tax register by themselves. On the right the blanks of the order fill in at once. If it is all correct, press «Correct, next»."),
        do: async (p, l, h) => { await type(p, h, "#first-voen", REGISTER.voen); await h.holdUntil(0.3); await press(p, h, tid("first-company-find")); await waitFor(p, tid("first-company-card"), 6000); await h.holdUntil(0.42); await show(p, h, tid("first-company-card")); await h.holdUntil(0.62); await show(p, h, `${tid("first-step-live")} b >> nth=0`); await h.holdUntil(0.88); await press(p, h, NEXT); await waitFor(p, tid("first-holidays"), 8000); } },
      { voice: v(
        "İkinci sual — iş vaxtı: hansı günlər işləyirsiniz, gün nə vaxt başlayır və bitir, neçə dəqiqə gecikməyə göz yumulur. Sağa baxın: on dəqiqədən artıq gecikən artıq «Gecikib» sayılır. Bayramlar da burada əlavə olunur: bayram günü heç kim gəlməmiş sayılmır.",
        "Второй вопрос — рабочее время: в какие дни работаете, когда день начинается и заканчивается, сколько минут опоздания прощаете. Посмотрите направо: кто пришёл позже чем на десять минут, тот уже опоздал. Здесь же добавляются праздники: в праздник никто не считается прогулявшим.",
        "The second question is working hours: which days you work, when the day starts and ends, how many minutes late you forgive. Look to the right: whoever is more than ten minutes late already counts as late. Public holidays are added here too: on a holiday nobody counts as absent."),
        ready: [tid("first-holidays")],
        do: async (p, l, h) => { await h.holdUntil(0.1); await h.hover([`${tid("attendance-first-steps")} fieldset button[aria-pressed='true'] >> nth=0`]); await h.holdUntil(0.2); await h.hover([tid("first-start-more")]); await h.holdUntil(0.3); await h.hover([`${tid("attendance-first-steps")} fieldset button[aria-pressed='true'] >> nth=1`]); await h.holdUntil(0.45); await show(p, h, `${tid("first-step-live")} li >> nth=1`); await h.holdUntil(0.7); await show(p, h, tid("first-holidays")); await h.holdUntil(0.92); await press(p, h, NEXT); await waitFor(p, "#first-person", 10000); } },
      { voice: v(
        "Üçüncü sual — kim işləyir. Başlamaq üçün ad və WhatsApp nömrəsi kifayətdir. Vəzifəni və işə qəbul tarixini sonra əməkdaşın kartında yazarsınız: məzuniyyət qalığı həmin tarixdən hesablanır. Adam çoxdursa, hamısını Excel faylı ilə birdən yükləyin.",
        "Третий вопрос — кто у вас работает. Для начала хватает имени и номера WhatsApp. Должность и дату приёма впишете потом в карточке сотрудника: от этой даты считается остаток отпуска. Если людей много, загрузите всех сразу из файла Excel.",
        "The third question is who works for you. To begin with, a name and a WhatsApp number are enough. The position and the hire date go onto the employee's card later: the leave balance is counted from that date. If there are many people, load them all from one Excel file."),
        ready: ["#first-person"],
        do: async (p, l, h) => { await type(p, h, "#first-person", "Səbinə Məlikova"); await type(p, h, tid("first-phone"), "500000299"); await h.holdUntil(0.42); await press(p, h, tid("first-person-add")); await waitFor(p, `${tid("first-step-live")} >> text=Səbinə Məlikova`, 8000); await h.holdUntil(0.6); await show(p, h, `${tid("first-step-live")} li >> nth=0`); await h.holdUntil(0.8); await show(p, h, tid("attendance-import-open")); await h.holdUntil(0.94); await press(p, h, NEXT); await waitFor(p, tid("first-phone-demo"), 8000); } },
      { voice: v(
        "Dördüncü sual — gəliş necə qeyd olunsun. «Sadəcə düymə» ən sadəsidir. «Girişdə QR» əməkdaşın ofisdə olduğunu təsdiqləyir, bunun üçün girişə planşet qoyulur. Üçüncüsü telefonun yerini də yoxlayır. Sadə düymə ilə başlayırıq, sonra dəyişmək olar.",
        "Четвёртый вопрос — как отмечать приход. «Просто кнопка» — самое простое. «QR у входа» подтверждает, что сотрудник в офисе, для этого у входа ставят планшет. Третий способ проверяет ещё и место телефона. Начинаем с простой кнопки, потом можно поменять.",
        "The fourth question is how people mark their arrival. «Just a button» is the simplest. «QR at the door» confirms that the person is at the office; for that a tablet stands at the door. The third way also checks where the phone is. We begin with the simple button; it can be changed later."),
        ready: [tid("first-phone-demo")],
        do: async (p, l, h) => {
          // The list of who is in the app reads itself every half a minute: in the film, every four seconds.
          await p.evaluate(() => { const every = window.setInterval; window.setInterval = (run, ms, ...rest) => every(run, ms === 30_000 ? 4_000 : ms, ...rest); }).catch(() => {});
          await h.holdUntil(0.1); await h.hover([tid("first-marking-button")]); await h.holdUntil(0.28); await press(p, h, tid("first-marking-qr")); await h.holdUntil(0.58); await h.hover([tid("first-marking-double")]); await h.holdUntil(0.74); await press(p, h, tid("first-marking-button")); await h.holdUntil(0.82); await press(p, h, tid("first-phone-demo")); await h.holdUntil(0.95); await press(p, h, NEXT); await waitFor(p, tid("first-app-message"), 8000);
        } },
      { voice: v(
        "Beşinci sual — tətbiqi əməkdaşlara vermək. Hazır mətni WhatsApp qrupunuza göndərin, ya da vərəqəni çap edib divara asın. Hər ikisində LeadDrive Time-ın ünvanı, şirkətin qısa adı və addımlar yazılıb.",
        "Пятый вопрос — раздать приложение сотрудникам. Отправьте готовый текст в свою группу WhatsApp или распечатайте листовку и повесьте на стену. И там и там — адрес LeadDrive Time, короткое имя компании и шаги.",
        "The fifth question is handing the app out. Send the ready text to your WhatsApp group, or print the leaflet and put it on the wall. Both carry the address of LeadDrive Time, the company's short name and the steps."),
        ready: [tid("first-app-message")],
        do: async (p, l, h) => { phones.start = await phoneOf(p, h, l, "sebine", { fresh: true, home: true }); await show(p, h, tid("first-app-message")); await h.holdUntil(0.3); await h.hover([tid("first-app-whatsapp")]); await h.holdUntil(0.5); await press(p, h, tid("first-app-leaflet")); await h.holdUntil(0.72); await h.hover([tid("first-app-message")]); } },
      { voice: v(
        "İndi əməkdaşın telefonuna baxaq. Tətbiq əvvəlcə şirkəti soruşur: əməkdaş mətndəki qısa adı yazır və davam edir.",
        "Теперь посмотрим на телефон сотрудника. Сначала приложение спрашивает компанию: сотрудник пишет короткое имя из текста и идёт дальше.",
        "Now let us look at the employee's phone. First the app asks for the company: the employee types the short name from the message and goes on."),
        do: async (p, l, h) => { await phones.start.come(); await phones.start.open(); await company(phones.start); } },
      { voice: v(
        "İndi öz nömrəsini yazır və «Kodu WhatsApp-a göndər» basır. Kod gəlir, onu yazır və öz şifrəsini qoyur. Bu şifrəni nə siz, nə də başqası bilir.",
        "Теперь он вводит свой номер и нажимает «Получить код в WhatsApp». Код приходит, он вводит его и ставит свой пароль. Этот пароль не знаете ни вы, ни кто-либо ещё.",
        "Now the employee types the number and presses «Get a code in WhatsApp». The code comes; it goes in, and a password of one's own is set. Neither you nor anybody else knows it."),
        do: async (p, l, h) => { const phone = phones.start; await askCode(phone, "sebine"); await code(phone, "sebine", l); await h.holdUntil(0.5); await password(phone, "sebine"); await phone.press("login-code-save"); await phone.waitFor("kabinet-wall", 12000); } },
      { voice: v(
        "Siyahıda dərhal görünür ki, Səbinə tətbiqə girib. Siyahı özü yenilənir, hamını gözləmək lazım deyil. «Hazırdır» basırıq: qurmaq bitdi, qalır ilk qeyd.",
        "В списке сразу видно, что Сабина вошла в приложение. Список обновляется сам, ждать всех не нужно. Нажимаем «Готово»: настройка закончена, осталась первая отметка.",
        "The list shows at once that Sabina is in the app. It updates by itself, there is no need to wait for everybody. Press «Done»: the setting up is over, and only the first mark is left."),
        do: async (p, l, h) => { await phones.start.away(); await show(p, h, `${tid("first-step-live")} li >> nth=0`); await h.holdUntil(0.66); await press(p, h, NEXT); await waitFor(p, tid("attendance-works"), 10000); await h.holdUntil(0.86); await show(p, h, tid("attendance-works")); } },
      { voice: v(
        "Və ən vacib düymə. Səhər işə gələndə əməkdaş «Gün» bölməsində «Günü başlat» basır. Vəssalam, gəlişi yazıldı.",
        "И самая важная кнопка. Утром, придя на работу, сотрудник в разделе «День» нажимает «Начать день». Всё, приход записан.",
        "And the most important button. In the morning, on arriving at work, the employee opens «Day» and presses «Start day». That is all: the arrival is on record."),
        do: async (p, l, h) => {
          const phone = phones.start; await phone.come(); await h.holdUntil(0.2); await phone.press("time-tab-OwnWorkday"); await h.holdUntil(0.58);
          // The next scene opens another page, and with it goes the phone: the mark has to be with the company by then.
          const arrived = p.waitForResponse((answer) => answer.request().method() === "POST" && answer.url().includes("/sync/push") && (answer.request().postData() || "").includes('"workdays"') && answer.ok(), { timeout: 8000 }).catch(() => console.log("    ! the mark did not reach the company"));
          await phone.press("office-workday-action"); await arrived; await h.holdUntil(0.97);
        } },
      { route: `${BASE}?day=1`, voice: v(
        "Baxın: «Uçot işləyir», ilk qeyd Səbinənindir. Siyahıda o, artıq işdədir, saatı da yazılıb. Axşam «Günü bitir» basacaq, gün bağlanacaq və tabel özü dolacaq.",
        "Смотрите: «Учёт работает», и первая отметка — Сабины. В списке она уже на работе, и время записано. Вечером она нажмёт «Завершить день», день закроется, и табель заполнится сам.",
        "Look: «It works», and the first mark is Sabina's. In the list she is already at work, and the time is written down. In the evening «Finish day» closes the day, and the timesheet fills itself."),
        ready: [tid("attendance-works"), ROW("Səbinə Məlikova")],
        do: async (p, l, h) => { await show(p, h, `${tid("attendance-works")} h2`); await h.holdUntil(0.34); await show(p, h, ROW("Səbinə Məlikova")); } },
      { voice: v(
        "Aşağıda «Vaxtınız olanda» bölməsi var. Bunlar bu günün işi deyil: məzuniyyət qalıqları, əmək müqavilələri, ilk əmək haqqı. Birini edəndə onun qutusu özü yox olur.",
        "Ниже есть раздел «Когда будет время». Это не дела на сегодня: остатки отпусков, трудовые договоры, первая зарплата. Сделали одно — его плитка исчезает сама.",
        "Below there is a part called «When you have time». None of it is for today: leave balances, labour contracts, the first payroll. As each is done, its tile goes away by itself."),
        do: async (p, l, h) => { await centre(p, tid("attendance-later")); await h.holdUntil(0.42); await show(p, h, tid("attendance-later-leave")); await h.holdUntil(0.55); await h.hover([tid("attendance-later-contracts")]); await h.holdUntil(0.68); await h.hover([tid("attendance-later-pay")]); } },
      { voice: v(
        "Bundan sonra iş belə gedir. Hər səhər «Bu gün»: kim gəlib, kim gecikib, kim cavab gözləyir. Ay ərzində məzuniyyət, sənədlər və izahatlar öz bölmələrində. Ayın sonunda «Tabel» bağlanır və «Əmək haqqı» hesablanır.",
        "Дальше работа идёт так. Каждое утро «Сегодня»: кто пришёл, кто опоздал, кто ждёт ответа. В течение месяца отпуска, документы и объяснительные — в своих разделах. В конце месяца закрывается «Табель» и считается «Зарплата».",
        "From here on the work goes like this. Every morning «Today»: who has come, who was late, who is waiting for an answer. During the month leave, documents and explanations live in their own sections. At the end of the month the «Timesheet» is closed and «Pay» is counted."),
        do: async (p, l, h) => { await top(p); await h.hover([TAB("personnelToday")]); await h.holdUntil(0.4); await h.hover([TAB("personnelLeave")]); await h.holdUntil(0.5); await h.hover([TAB("personnelDocuments")]); await h.holdUntil(0.6); await h.hover([TAB("personnelExplanations")]); await h.holdUntil(0.75); await h.hover([TAB("personnelTimesheet")]); await h.holdUntil(0.88); await h.hover([TAB("personnelPayroll")]); } },
      { voice: v(
        "Hamısını bir gündə öyrənmək lazım deyil. Hər bölmənin öz qısa dərsi var: bölməni açın və video düyməsinə basın. İlk həftə üç səhifə kifayətdir: «Bu gün», «Əməkdaşlar» və «Tabel».",
        "Учить всё за один день не нужно. У каждого раздела свой короткий урок: откройте раздел и нажмите кнопку видео. На первую неделю хватит трёх страниц: «Сегодня», «Сотрудники» и «Табель».",
        "There is no need to learn it all in one day. Every section has a short lesson of its own: open the section and press the video button. For the first week three pages are enough: «Today», «Employees» and «Timesheet»."),
        do: async (p, l, h) => { await h.holdUntil(0.7); await h.hover([TAB("personnelToday")]); await h.holdUntil(0.8); await h.hover([TAB("personnelPeople")]); await h.holdUntil(0.9); await h.hover([TAB("personnelTimesheet")]); } },
    ],
  },

  // ── Time: əməkdaşın telefonu ─────────────────────────────────────────────
  "personnel-time": {
    route: `${BASE}/people`, title: v("Time: əməkdaşın telefonu", "Time: телефон сотрудника", "Time: the employee's phone"), posterAfterScene: 2,
    scenes: [
      { voice: v(
        "Bu dərs əməkdaşın telefonu haqqındadır. LeadDrive Time-ı bir dəfə görsəniz, insanların suallarına özünüz cavab verə biləcəksiniz. Aynur işə gəlir və tətbiqi açır.",
        "Этот урок — о телефоне сотрудника. Увидите LeadDrive Time один раз — и сможете сами отвечать на вопросы людей. Айнур приходит на работу и открывает приложение.",
        "This lesson is about the employee's phone. See LeadDrive Time once, and you will be able to answer people's questions yourself. Aynur comes to work and opens the app."),
        ready: ["h1"],
        do: async (p, l, h) => { phones.time = await phoneOf(p, h, l, "aynur", { place: "middle", home: true }); await phones.time.come(); await h.holdUntil(0.82); await phones.time.open(); } },
      { voice: v(
        "Birinci səhifə «Kabinetim»dir. Yuxarıda bu gün: iş günü başlayıb, ya yox, hansı sənəd imza gözləyir. Aşağıda məzuniyyət, tabel, maaş, arayış və sənədlər. Hər plitənin altında nə olduğu yazılıb.",
        "Первая страница — «Мой кабинет». Наверху сегодня: начат ли рабочий день и какой документ ждёт подписи. Ниже отпуск, табель, зарплата, справки и документы. Под каждой плиткой написано, что внутри.",
        "The first page is «My kabinet». At the top is today: whether the day has started and which document waits for a signature. Below are leave, the timesheet, pay, certificates and documents. Every tile says what is inside."),
        do: async (p, l, h) => { const phone = phones.time; await phone.see("kabinet-tile-day"); await h.holdUntil(0.32); await phone.see("kabinet-tile-toSign"); await h.holdUntil(0.5); await phone.see("kabinet-tile-leave"); await h.holdUntil(0.64); await phone.see("kabinet-tile-certificates"); await h.holdUntil(0.85); await phone.see("kabinet-tile-me"); } },
      { voice: v(
        "Hər gün lazım olan səhifə «Gün»dür. Gələndə «Günü başlat» basır. Fasiləyə çıxanda «Fasilə ver», qayıdanda «Günə davam et». Gedəndə «Günü bitir»: tətbiq bir də soruşur ki, təsadüfən basılmasın.",
        "Каждый день нужна страница «День». Пришёл — «Начать день». Ушёл на перерыв — «Перерыв», вернулся — «Продолжить день». Уходит домой — «Завершить день»: приложение переспросит, чтобы не нажать случайно.",
        "The page for every day is «Day». On arrival — «Start day». Off for a break — «Take a break»; back again — «Resume day». Going home — «Finish day»: the app asks once more, so that nobody presses it by accident."),
        do: async (p, l, h) => { const phone = phones.time; await phone.press("time-tab-OwnWorkday"); await h.holdUntil(0.3); await phone.press("office-workday-action"); await h.holdUntil(0.52); await phone.press("office-workday-break"); await h.holdUntil(0.72); await phone.press("office-workday-break"); await h.holdUntil(0.88); await phone.press("office-workday-action"); } },
      { voice: v(
        "Ofisdə internet yoxdursa, narahat olmayın. Qeyd telefonda saxlanılır və əlaqə qayıdanda özü göndərilir. Tabelə düymənin basıldığı vaxt düşür, göndərildiyi vaxt yox.",
        "Нет интернета в офисе — не страшно. Отметка хранится в телефоне и уходит сама, когда связь вернётся. В табель попадает время нажатия, а не время отправки.",
        "No internet in the office? No worry. The mark is kept on the phone and goes by itself when the connection returns. The timesheet gets the time of the press, not the time of sending."),
        do: async (p, l, h) => { const phone = phones.time; await phone.press(`text=${beat(l, "Açıq saxla", "Оставить открытым", "Keep open")}`, { timeout: 2000 }); await phone.network(false); await h.holdUntil(0.18); await phone.press("office-workday-break"); await h.holdUntil(0.32); await phone.see("office-workday-pending"); await h.holdUntil(0.46); await phone.network(true); await phone.gone("office-workday-pending"); } },
      { voice: v(
        "Axşam «Günü bitir» basmağı unudubsa, gün açıq qalmır. «İş günümü düzəlt» basır, saatı və səbəbi yazır. Müraciət sizə gəlir, təsdiqləyirsiniz və tabel düzəlir.",
        "Забыл вечером нажать «Завершить день» — ничего страшного. Он нажимает «Исправить мой день», пишет время и причину. Заявка приходит вам, вы одобряете, и табель исправляется.",
        "If somebody forgot to press «Finish day», it is easily put right. «Correct my workday», then the time and the reason. The request comes to you, you approve it, and the timesheet is corrected."),
        do: async (p, l, h) => { const phone = phones.time; await phone.see("office-workday-correct"); await h.holdUntil(0.35); await phone.press("office-workday-correct"); await phone.waitFor("attendance-form"); await h.holdUntil(0.7); await phone.see("attendance-chosen-kind"); } },
      { voice: v(
        "İcazə, xəstəlik, ezamiyyət — hamısı «Sorğular»dadır. Növünü seçir, günü və səbəbi yazır, həkim kağızının şəklini əlavə edir. Qərarınız ona bildiriş kimi qayıdır.",
        "Отгул, больничный, командировка — всё в «Заявках». Выбирает вид, пишет день и причину, прикладывает снимок справки от врача. Ваше решение вернётся к нему уведомлением.",
        "Time off, sick leave, a business trip — all of it is in «Requests». Choose the kind, write the day and the reason, attach a picture of the doctor's note. Your decision comes back as a notification."),
        do: async (p, l, h) => { const phone = phones.time; await phone.press("attendance-close-form", { timeout: 1500 }); await phone.press("time-tab-OwnRequests"); await phone.press("attendance-new", { timeout: 3000 }); await phone.see("attendance-kinds"); await h.holdUntil(0.4); await phone.press("attendance-kind-SICK_LEAVE", { timeout: 2500 }); await h.holdUntil(0.75); await phone.see("attendance-approval"); } },
      { voice: v(
        "Sizə mütləq bu sualı verəcəklər: tətbiq məni izləyir? Xeyr. Time insanın harada gəzdiyini izləmir. Məkan yalnız şirkət bunu yandırıbsa, yalnız gəliş və gediş anında və yalnız əməkdaşın razılığı ilə götürülür.",
        "Вас обязательно спросят: приложение за мной следит? Нет. Time не отслеживает, где ходит человек. Место берётся, только если компания это включила, только в минуту прихода и ухода и только с согласия сотрудника.",
        "You will certainly be asked: does the app follow me? No. Time does not track where a person goes. The place is taken only if the company switched that on, only at the moment of arriving and leaving, and only with the employee's consent."),
        do: async (p, l, h) => { const phone = phones.time; await phone.press("time-tab-OwnWorkday"); await phone.see("attendance-location-card"); await h.holdUntil(0.35); await phone.press("attendance-location-disclosure"); await h.holdUntil(0.6); await phone.see("attendance-location-card"); } },
      { voice: v(
        "Telefonunu dəyişib və ya şifrəni unudub? Sizi gözləmir. Tətbiqdə nömrəsini yazır, WhatsApp-dan kod alır və yeni şifrə qoyur. Tətbiq «Bu nömrə şirkətdə yoxdur» deyirsə, onun kartındakı nömrəni düzəldin.",
        "Сменил телефон или забыл пароль? Вас ждать не нужно. Он пишет в приложении свой номер, получает код в WhatsApp и ставит новый пароль. Если приложение говорит «Такого номера нет в компании», исправьте номер в его карточке.",
        "A new phone, or a forgotten password? Nobody has to wait for you. The number goes into the app, a code comes to WhatsApp, and a new password is set. If the app says «This number is not in the company», correct the number on the employee's card."),
        do: async (p, l, h) => { await phones.time.away(); const phone = await phoneOf(p, h, l, "tural", { place: "middle", fresh: true }); await phone.come(); await company(phone); await h.holdUntil(0.45); await phone.type("login-code-phone", "500009999", 60); await phone.press("login-code-send"); await phone.waitFor(`text=${beat(l, "Bu nömrə şirkətdə yoxdur", "Такого номера нет в компании", "This number is not in the company")}`); await h.holdUntil(0.75); await phone.see("login-code-error"); phones.lost = phone; } },
      { voice: v(
        "Time Android telefonlar üçündür. iPhone-u olan əməkdaş eyni nömrə ilə brauzerdən «Kabinetim»ə girir: məzuniyyət, sənədlər və maaş orada da var. Onun günlərini isə siz yazırsınız: tabeldə günə basın və «Günü düzəlt» seçin.",
        "Time работает на телефонах Android. Сотрудник с iPhone входит с тем же номером в «Мой кабинет» через браузер: отпуск, документы и зарплата есть и там. А его дни записываете вы: в табеле нажмите на день и выберите «Исправить день».",
        "Time is for Android phones. An employee with an iPhone signs in to «My kabinet» in the browser with the same number: leave, documents and pay are there as well. That person's days are written down by you: in the timesheet press the day and choose «Fix the day»."),
        do: async (p, l, h) => { await phones.lost?.away(); await kabinetAddress(p); await show(p, h, tid("attendance-kabinet-link")); await h.holdUntil(0.8); await show(p, h, tid("employee-row")); } },
    ],
  },

  // ── Girişdə QR ───────────────────────────────────────────────────────────
  "personnel-door": {
    route: `${BASE}/settings?tab=qr`, title: v("Girişdə QR", "QR на входе", "The QR at the door"), posterAfterScene: 4,
    scenes: [
      { voice: v(
        "Əməkdaş düyməni evdən basmadığına necə əmin olaq? Girişə ekran qoyuruq. Ekran QR kod göstərir, əməkdaş onu Time ilə oxudur. Kod hər dəqiqə dəyişir, ona görə şəklini dostuna göndərmək kömək etmir.",
        "Как убедиться, что сотрудник не нажал кнопку из дома? Ставим у входа экран. Он показывает QR-код, а сотрудник считывает его в Time. Код меняется каждую минуту, поэтому отправить его снимок другу не поможет.",
        "How do you know the button was not pressed from home? Put a screen at the door. It shows a QR code, and the employee reads it with Time. The code changes every minute, so sending a friend a picture of it does not help."),
        ready: [QR], do: async (p, l, h) => { await h.holdUntil(0.4); await show(p, h, tid("attendance-qr-rule")); } },
      { voice: v(
        "Qaydanı yandırırıq. Aşağıda filiallar çıxır. Filialda ekran qoymaq mümkün deyilsə, məsələn tikinti obyektidirsə, «Yalnız GPS» seçin: gəlişi telefonun yeri təsdiqləyəcək.",
        "Включаем правило. Ниже появляются филиалы. Если экран в филиале поставить нельзя, например это стройка, выберите «Только GPS»: приход подтвердит место телефона.",
        "Switch the rule on. The branches appear below. If a branch cannot have a screen — a building site, for example — choose «GPS only»: the place of the phone will confirm the arrival."),
        do: async (p, l, h) => { await press(p, h, `${tid("attendance-qr-rule")} button`); await waitFor(p, tid("attendance-qr-branch")); await h.holdUntil(0.55); await show(p, h, `${tid("attendance-qr-branch")} >> nth=0 >> ${tid("attendance-qr-branch-method-GPS_ONLY")}`); } },
      { voice: v(
        "Ofis üçün «Ekranı qoş» düyməsini basırıq. Proqram sizə ünvan və birdəfəlik kod verir. Onları girişdəki planşetdə yazırsınız. Orada proqrama girmək lazım deyil.",
        "Для офиса нажимаем «Подключить экран». Программа даёт адрес и одноразовый код. Их вводят на планшете у входа. Входить в программу на планшете не нужно.",
        "For the office press «Connect a screen». The program gives an address and a one-time code. They are typed on the tablet at the door. Nobody has to sign in to the program there."),
        do: async (p, l, h) => { await press(p, h, `${tid("attendance-qr-branch")}:has-text('Baş ofis') button:has-text('${beat(l, "Ekranı qoş", "Подключить экран", "Connect")}')`); await waitFor(p, tid("attendance-qr-pairing-code")); phones.pair = (await p.locator(tid("attendance-qr-pairing-code")).first().innerText().catch(() => "")).trim(); await h.holdUntil(0.45); await show(p, h, tid("attendance-qr-pairing-code")); } },
      { route: "/screen", voice: v(
        "Bu, girişdəki planşetdir. Ünvanı açırıq, kodu yazırıq — və QR ekrandadır. Planşetin özü də filialda olmalıdır: onu evə aparsalar, kod görünməyəcək.",
        "Это планшет у входа. Открываем адрес, вводим код — и QR на экране. Сам планшет тоже должен стоять в филиале: если его унести домой, код не появится.",
        "This is the tablet at the door. Open the address, type the code — and the QR is on the screen. The tablet itself has to be at the branch: take it home, and no code appears."),
        ready: [tid("branch-screen")],
        do: async (p, l, h) => { await press(p, h, `${tid("branch-screen")} button.min-h-11`); await waitFor(p, `${tid("branch-screen")} form input`, 5000); await type(p, h, `${tid("branch-screen")} form input`, phones.pair ?? ""); await p.keyboard.press("Enter"); await waitFor(p, tid("branch-screen-countdown")); await h.holdUntil(0.75); await show(p, h, tid("branch-screen-countdown")); } },
      { voice: v(
        "Aynur işə gəlir. Time-da «QR kodu skan et» basır və kameranı ekrana tutur. Kod oxundu, «Günə başla». İki saniyəlik iş.",
        "Айнур приходит на работу. В Time нажимает «Сканировать QR» и наводит камеру на экран. Код считан, «Начать день». Дело двух секунд.",
        "Aynur comes to work. In Time she presses «Scan QR code» and holds the camera to the screen. The code is read, «Start day». It takes two seconds."),
        do: async (p, l, h) => {
          const phone = await phoneOf(p, h, l, "aynur"); const seen = await p.locator(`${tid("branch-screen")} img`).last().screenshot().catch(() => null); if (seen) await phone.camera(`data:image/png;base64,${seen.toString("base64")}`);
          await phone.come(); await phone.press("time-tab-OwnWorkday"); await phone.press("office-workday-qr"); await phone.waitFor("attendance-qr-confirm", 9000); await h.holdUntil(0.72); await phone.press("attendance-qr-confirm"); await phone.waitFor("office-workday-break", 9000);
        } },
      { route: `${BASE}/timesheet`, voice: v(
        "Proqramda «Tabel»i açırıq, «Daha çox», sonra «Filiallar». Aynurun gəlişi Baş ofisin sətrindədir, çünki QR ilə təsdiqlənib. Kod oxunmayıbsa, vaxt yenə saxlanılır, sadəcə filial təsdiqlənmir. Belə qeydlər ayrı sətirdə görünür, qərarı isə siz verirsiniz.",
        "В программе открываем «Табель», «Ещё», затем «Филиалы». Приход Айнур стоит в строке главного офиса, потому что подтверждён по QR. Если код не считан, время всё равно сохраняется, просто филиал не подтверждён. Такие отметки стоят отдельной строкой, а решаете вы.",
        "In the program open the «Timesheet», «More», then «Branches». Aynur's arrival stands in the row of the head office, because it was confirmed by QR. If no code was read, the time is still kept, only the branch is not confirmed. Such marks stand in a row of their own, and the decision is yours."),
        ready: [tid("attendance-timesheet-more")],
        do: async (p, l, h) => { await press(p, h, tid("attendance-timesheet-more")); await h.holdUntil(0.17); await press(p, h, "[role=menuitem][href*='view=branches']"); await waitFor(p, tid("attendance-branch-row")); await show(p, h, tid("attendance-branch-row")); } },
    ],
  },

  // ── Qrafiklər və növbələr ────────────────────────────────────────────────
  "personnel-shifts": {
    route: `${BASE}/settings?tab=shifts`, title: v("Növbələr", "Смены", "Shifts"), posterAfterScene: 4,
    scenes: [
      { voice: v(
        "Hamı doqquzdan altıya işləmir. Gözətçi gecə işləyir, mağaza isə iki gün iş, iki gün istirahətlə. Onlar üçün ayrıca qrafik lazımdır, yoxsa tabel onları gecikmiş və ya gəlməmiş sayacaq.",
        "Не все работают с девяти до шести. Охранник работает ночью, а магазин — два дня через два. Для них нужен отдельный график, иначе табель посчитает их опоздавшими или не пришедшими.",
        "Not everybody works from nine to six. A guard works at night, a shop two days on and two days off. They need a schedule of their own, or the timesheet will count them as late or absent."),
        ready: [tid("attendance-shifts")], do: async (p, l, h) => { await h.holdUntil(0.55); await show(p, h, tid("attendance-shifts")); } },
      { voice: v(
        "«Yeni qrafik» basırıq. Şöbəni seçirik — Anbar, sonra dövrü: yanvarın dördündən otuz birinə qədər. Qrafik yalnız gələcək günlər üçün yazılır, keçmiş tabel dəyişmir.",
        "Нажимаем «Новый график». Выбираем отдел — Склад, затем период: с четвёртого по тридцать первое января. График пишется только на будущие дни, прошлый табель не меняется.",
        "Press «New schedule». Choose the department — the warehouse — then the period: from the fourth to the thirty-first of January. A schedule is written for days ahead only; the timesheet behind does not change."),
        do: async (p, l, h) => { await press(p, h, `${tid("attendance-shifts")} button:has-text('${beat(l, "Yeni qrafik", "Новый график", "New schedule")}')`); await waitFor(p, SHIFT); await h.holdUntil(0.2); await show(p, h, `${SHIFT} select >> nth=0`); await pickOption(p, `${SHIFT} select >> nth=0`, "Anbar"); await h.holdUntil(0.4); await day(p, `${SHIFT} input[type=date] >> nth=0`, "2027-01-04"); await h.hover([`${SHIFT} input[type=date] >> nth=0`]); await h.holdUntil(0.55); await day(p, `${SHIFT} input[type=date] >> nth=1`, "2027-01-31"); await h.hover([`${SHIFT} input[type=date] >> nth=1`]); } },
      { voice: v(
        "İndi təkrarlanan dövrə. Birinci gün iş günüdür: axşam səkkizdən səhər səkkizə qədər. «Növbəti gün bitir» işarələyirik: növbə bir gün başlayır, o biri gün bitir.",
        "Теперь повторяющийся цикл. Первый день — рабочий: с восьми вечера до восьми утра. Отмечаем «Окончание на следующий день»: смена начинается в один день, а заканчивается в другой.",
        "Now the repeating cycle. Day one is a working day: from eight in the evening to eight in the morning. Tick «Ends the following day»: the shift begins on one day and ends on the next."),
        do: async (p, l, h) => { await show(p, h, `${SHIFT} input[type=time] >> nth=0`); await h.holdUntil(0.3); await day(p, `${SHIFT} input[type=time] >> nth=0`, "20:00"); await h.holdUntil(0.45); await day(p, `${SHIFT} input[type=time] >> nth=1`, "08:00"); await h.hover([`${SHIFT} input[type=time] >> nth=1`]); await h.holdUntil(0.6); await press(p, h, `${SHIFT} label:has(input[type=checkbox]):has-text('${beat(l, "Növbəti gün", "следующий день", "following day")}') input`); } },
      { voice: v(
        "«Gün əlavə et» — ikinci və üçüncü gün istirahətdir. Bir gecə iş, iki gün istirahət. Proqram bu üç günü dövrün sonuna qədər özü təkrarlayır.",
        "«Добавить день» — второй и третий дни выходные. Одна ночь работы, два дня отдыха. Эти три дня программа сама повторяет до конца периода.",
        "«Add day» — days two and three are days off. One night of work, two days of rest. The program repeats these three days by itself to the end of the period."),
        do: async (p, l, h) => { const ADD = `${SHIFT} button:has-text('${beat(l, "Gün əlavə et", "Добавить день", "Add day")}')`; await press(p, h, ADD); await h.holdUntil(0.3); await press(p, h, ADD); await h.holdUntil(0.6); await show(p, h, `${SHIFT} h3 >> nth=1`); } },
      { voice: v(
        "Gecənin saatları hansı günə yazılsın: başladığı, ya bitdiyi günə? Adətən başladığı gün seçilir. Qrafikin səbəbini yazırıq və yadda saxlayırıq.",
        "К какому дню отнести ночные часы: к дню начала или к дню конца? Обычно выбирают день начала. Пишем причину графика и сохраняем.",
        "Which day do the night hours belong to: the day the shift began or the day it ended? Usually the day it began. We write the reason for the schedule and save it."),
        do: async (p, l, h) => { await show(p, h, `${SHIFT} select:has(option[value=START_DAY])`); await h.holdUntil(0.55); await type(p, h, `${SHIFT} textarea`, beat(l, "Anbarın gecə növbəsi", "Ночная смена склада", "Night shift of the warehouse")); await h.holdUntil(0.82); await press(p, h, `${SHIFT} button[type=submit]`); } },
      { voice: v(
        "Qrafik siyahıdadır: dövr, neçə nəfərə aiddir və günlərin ardıcıllığı. Qrafik şöbəyə yazılır. Bir şöbədə həm gündüz, həm gecə işləyən varsa, onları iki şöbəyə ayırın.",
        "График в списке: период, скольких человек он касается и порядок дней. График пишется на отдел. Если в одном отделе есть и дневные, и ночные, разделите их на два отдела.",
        "The schedule is in the list: the period, how many people it covers and the order of the days. A schedule belongs to a department. If one department has both day and night people, make two departments of it."),
        do: async (p, l, h) => { await top(p); await waitFor(p, tid("attendance-shift-plan")); await show(p, h, tid("attendance-shift-plan")); } },
    ],
  },

  // ── Şirkət məlumatları ───────────────────────────────────────────────────
  "personnel-company": {
    route: `${BASE}/company`, title: v("Şirkət məlumatları", "Данные компании", "Company details"),
    scenes: [
      { voice: v(
        "Əmr, arayış və əmək müqaviləsi bu məlumatlarla yazılır: VÖEN, şirkətin adı, ünvanı və sənədləri imzalayan direktor. Bir dəfə doldurursunuz, sonra hər sənəd onları özü götürür.",
        "Приказ, справка и трудовой договор пишутся с этими данными: VÖEN, название компании, адрес и директор, который подписывает документы. Заполняете один раз, дальше каждый документ берёт их сам.",
        "Orders, certificates and labour contracts carry these details: the tax number, the company's name, its address and the director who signs. Fill them in once, and every paper takes them by itself."),
        ready: [tid("attendance-company")], do: async (p, l, h) => { const FIELD = `${tid("attendance-company")} input`; await h.holdUntil(0.2); for (const [at, n] of [[0.3, 0], [0.4, 1], [0.5, 2], [0.6, 3]]) { await h.hover([`${FIELD} >> nth=${n}`]); await h.holdUntil(at + 0.06); } } },
      { voice: v(
        "Hamısını əllə yazmaq lazım deyil. VÖEN-i yazıb «Vergidən doldur» basın: ad, ünvan və direktor vergi reyestrindən gələcək. Yoxlayıb yadda saxlayın.",
        "Писать всё руками не нужно. Введите VÖEN и нажмите «Заполнить из налоговой»: название, адрес и директор придут из налогового реестра. Проверьте и сохраните.",
        "There is no need to type it all. Enter the tax number and press «Fill from the tax register»: the name, the address and the director come from there. Check them and save."),
        do: async (p, l, h) => { await h.hover([`${tid("attendance-company")} input >> nth=0`]); await h.holdUntil(0.4); await show(p, h, tid("company-find")); await h.holdUntil(0.85); await show(p, h, `${tid("company-save")} >> xpath=..`); } },
      { voice: v(
        "Aşağıda imza və möhür. Ağ kağızda imza atın, möhür vurun, telefonla şəklini çəkib bura yükləyin. Onlar fayl kimi verdiyiniz arayışa özü qoyulur, və arayışı çap etmədən verə bilirsiniz.",
        "Ниже подпись и печать. Распишитесь и поставьте печать на белой бумаге, сфотографируйте телефоном и загрузите сюда. Они сами встанут на справку, которую вы выдаёте файлом, и печатать её не придётся.",
        "Below are the signature and the stamp. Sign and stamp a white sheet, photograph it with a phone and load it here. They go by themselves onto a certificate given as a file, and there is no need to print it."),
        do: async (p, l, h) => { await show(p, h, `${tid("attendance-company")} img >> nth=0`); await h.holdUntil(0.6); await show(p, h, `${tid("attendance-company")} img >> nth=1`); } },
      { route: `${BASE}/documents`, voice: v(
        "Nəticəsinə baxaq. «İş yerindən arayış» seçirik, sonra Aynuru. Şirkətin adı, direktor, imza və möhür artıq yerindədir. Göndərilmiş sənədlər isə sonradan dəyişmir: onlar necə imzalanıbsa, elə qalır.",
        "Посмотрим, что получилось. Выбираем «Справка с места работы», затем Айнур. Название компании, директор, подпись и печать уже на месте. А отправленные документы потом не меняются: какими подписаны, такими и останутся.",
        "Let us see the result. Choose «Certificate of employment», then Aynur. The company's name, the director, the signature and the stamp are already in place. Papers that have been sent do not change afterwards: they stay as they were signed."),
        ready: [tid("document-wall")],
        do: async (p, l, h) => { await press(p, h, tid("document-tile-certificate-work")); await waitFor(p, tid("certificate-search"), 6000); await type(p, h, tid("certificate-search"), "Aynur"); await press(p, h, `${tid("certificate-person")}:has-text('Aynur')`); await waitFor(p, tid("certificate-sheet")); await h.holdUntil(0.4); await show(p, h, tid("certificate-sheet")); await h.holdUntil(0.6); await show(p, h, `${tid("certificate-sheet")} span.text-right`); } },
    ],
  },

  // ── Məzuniyyətlər ────────────────────────────────────────────────────────
  "personnel-leave": {
    route: `${BASE}/leave`, title: v("Məzuniyyətlər", "Отпуска", "Leave"),
    scenes: [
      { voice: v(
        "Məzuniyyətdə üç sual var: kim istəyir, neçə günü qalıb və əmri hazırdırmı. Cavablar bu üç vərəqdədir: təqvim, qalıqlar və əmrlər.",
        "Об отпуске всегда три вопроса: кто просит, сколько у него дней и готов ли приказ. Ответы — на трёх вкладках: календарь, остатки и приказы.",
        "Leave is always three questions: who asks, how many days are left, and whether the order is ready. The answers are on three tabs: the calendar, the balances and the orders."),
        ready: [LEAVE], do: async (p, l, h) => { await h.holdUntil(0.6); await h.hover([tid("attendance-tab-calendar")]); await h.holdUntil(0.74); await h.hover([tid("attendance-tab-balances")]); await h.holdUntil(0.88); await h.hover([tid("attendance-tab-orders")]); } },
      { voice: v(
        "Əməkdaş məzuniyyəti telefonundan istəyir. Aynur neçə günü qaldığını özü görür, günləri seçir və göndərir. Müraciəti artıq gedib, yanında «Baxılır» yazılıb.",
        "Сотрудник просит отпуск со своего телефона. Айнур сама видит, сколько у неё дней, выбирает даты и отправляет. Её заявка уже ушла, рядом написано «На рассмотрении».",
        "Employees ask for leave from the phone. Aynur sees for herself how many days she has, picks the dates and sends. Her request has already gone; it says it is under review."),
        do: async (p, l, h) => { const phone = phones.leave = await phoneOf(p, h, l, "aynur"); await phone.come(); await h.holdUntil(0.22); await phone.press("kabinet-tile-leave"); await phone.see("kabinet-leave-left"); await h.holdUntil(0.6); await phone.press("kabinet-leave-request"); await phone.see("[data-testid^='attendance-request-status-']"); await h.holdUntil(0.97); await phone.away(); } },
      { voice: v(
        "Sizdə isə qərar üçün hər şey bir yerdədir: hansı günlər, indi neçə günü var, təsdiqdən sonra neçə qalacaq və həmin günlərdə şöbədən başqa kim yoxdur. «Təsdiqlə» basırıq, və cavab dərhal Aynurun telefonundadır.",
        "А у вас всё для решения в одном месте: какие дни, сколько у неё сейчас, сколько останется после одобрения и кого ещё из отдела не будет в эти дни. Нажимаем «Одобрить» — и ответ сразу в телефоне Айнур.",
        "And you have everything for the decision in one place: which days, how many she has now, how many will be left once approved, and who else from the department is away. Press «Approve», and the answer is on Aynur's phone at once."),
        do: async (p, l, h) => { await show(p, h, `${LEAVE} >> ${tid("leave-request-balance")}`); await h.holdUntil(0.62); await press(p, h, `${LEAVE} button >> nth=0`); await phones.leave.come(); await phones.leave.push(); await h.holdUntil(0.8); await phones.leave.tapPush(); await phones.leave.see("[data-testid^='attendance-request-status-']"); await h.holdUntil(0.98); await phones.leave.away(); } },
      { voice: v(
        "Təqvimdə hər kəsin yoxluğu öz rəngindədir: məzuniyyət, xəstəlik, ezamiyyət. Kimlərin günləri üst-üstə düşdüyü əvvəlcədən görünür. Telefonu olmayan əməkdaş üçün müraciəti özünüz yazırsınız: «Əməkdaş üçün yaz».",
        "В календаре отсутствие каждого своего цвета: отпуск, больничный, командировка. Заранее видно, у кого дни совпали. За сотрудника без телефона заявку пишете вы сами: «Записать за сотрудника».",
        "In the calendar every absence has its own colour: leave, sick leave, a trip. You can see in advance whose days overlap. For an employee without a phone you write the request yourself: «Record for an employee»."),
        do: async (p, l, h) => { await show(p, h, tid("leave-calendar")); await h.holdUntil(0.42); await show(p, h, "[data-testid^='leave-span-']"); await h.holdUntil(0.75); await top(p); await h.hover([`${tid("leave-section")} button:has-text('${beat(l, "Əməkdaş üçün yaz", "Записать за сотрудника", "Record")}')`, `a:has-text('${beat(l, "Əməkdaş üçün yaz", "Записать за сотрудника", "Record")}')`]); } },
      { route: `${BASE}/leave?tab=orders`, voice: v(
        "Təsdiqdən sonra əmr lazımdır, və o, artıq yazılıb: ad, vəzifə, günlər, iş ili. Nömrəni və tarixi yoxlayıb «Əmri təsdiqlə» basırıq. Sonra PDF-i çap edirsiniz, ya da «Sənədlər»dən telefona, imzaya göndərirsiniz.",
        "После одобрения нужен приказ, и он уже написан: имя, должность, дни, рабочий год. Проверяем номер и дату, нажимаем «Утвердить приказ». Дальше печатаете PDF или из «Документов» отправляете на подпись в телефон.",
        "Once approved, an order is needed, and it is already written: the name, the position, the days, the working year. We check the number and the date and press «Issue the order». Then print the PDF, or send it from «Documents» to the phone for signature."),
        ready: [tid("leave-orders")],
        do: async (p, l, h) => { await press(p, h, "[data-testid^='leave-order-item-']:has-text('Aynur Məmmədova')"); await waitFor(p, tid("leave-order-paper")); await h.holdUntil(0.3); await show(p, h, tid("leave-order-paper")); await h.holdUntil(0.52); await press(p, h, `${tid("leave-order-form")} button`); } },
      { route: `${BASE}/leave?tab=balances`, voice: v(
        "«Qalıqlar» — hər kəsin iş ili üzrə hüququ, istifadə etdiyi və qalan günləri. Narıncı yazı xəbərdar edir: bəzilərinin qalığı hesablanmır. Proqram onların əvvəl neçə gün istifadə etdiyini bilmir.",
        "«Остатки» — у каждого положенные, использованные и оставшиеся дни за его рабочий год. Оранжевая строка предупреждает: у некоторых остаток не считается. Программа не знает, сколько дней они использовали раньше.",
        "«Balances» shows what each person is entitled to, has used and has left in their working year. The orange line is a warning: for some the balance is not counted. The program does not know how many days they used before."),
        ready: [tid("leave-balances")],
        do: async (p, l, h) => { await show(p, h, "[data-testid^='leave-row-']:has-text('Aynur Məmmədova')"); await h.holdUntil(0.45); await top(p); await show(p, h, tid("leave-missing")); } },
      { voice: v(
        "Bunu bir dəfə yazırsınız: bu iş ilində neçə gün istifadə edib və keçən illərdən neçə gün qalıb. Kamran on gün istifadə edib, üç günü qalıb. «Yadda saxla», və bundan sonra proqram özü sayır.",
        "Это пишут один раз: сколько дней использовано в этом рабочем году и сколько осталось с прошлых лет. Камран использовал десять дней, три осталось. «Сохранить» — и дальше программа считает сама.",
        "This is written once: how many days were used this working year and how many are left from earlier years. Kamran used ten, three are left. «Save», and from now on the program counts by itself."),
        do: async (p, l, h) => { const at = "[data-testid^='leave-row-']:has-text('Kamran Hüseynov')"; await show(p, h, at); await h.holdUntil(0.4); await type(p, h, `${at} input >> nth=0`, "10"); await type(p, h, `${at} input >> nth=1`, "3"); await h.holdUntil(0.75); await press(p, h, `${at} button >> nth=0`); } },
      { voice: v(
        "İllik norma iyirmi bir gündür, şirkət onu dəyişə bilər. Uşağa, staja və ya iş şəraitinə görə əlavə günlər əməkdaşın öz kartında yazılır. İş ili işə qəbul günündən başlayır, ona görə hər yanvarda yenidən heç nə doldurmursunuz.",
        "Норма в год — двадцать один день, компания может её изменить. Дополнительные дни за детей, стаж или условия труда пишутся в карточке самого сотрудника. Рабочий год начинается с даты приёма, поэтому каждый январь ничего заново заполнять не нужно.",
        "The yearly norm is twenty-one days, and the company can change it. Extra days for children, years of service or working conditions are written on the employee's own card. The working year starts on the hire date, so nothing has to be filled in again every January."),
        do: async (p, l, h) => { await top(p); await show(p, h, tid("leave-norm")); await h.holdUntil(0.4); await show(p, h, "[data-testid^='leave-row-']:has-text('Aynur Məmmədova')"); } },
    ],
  },

  // ── Analitika ────────────────────────────────────────────────────────────
  "personnel-analytics": {
    route: `${BASE}/analytics`, title: v("Analitika", "Аналитика", "Analytics"), posterAfterScene: 2,
    scenes: [
      { voice: v(
        "Burada şirkətin insanları rəqəmlərlə görünür. Yuxarıdakı cümlə deyir: bu ay kim gəlib, kim gedib və gecikmələr artıb, yoxsa azalıb. Heç nə doldurmursunuz: rəqəmlər tabeldən, əmrlərdən və kartlardan gəlir.",
        "Здесь люди компании видны в цифрах. Предложение наверху говорит: кто за месяц пришёл, кто ушёл и стало ли опозданий больше или меньше. Заполнять ничего не нужно: цифры приходят из табеля, приказов и карточек.",
        "Here you see the company's people in figures. The sentence at the top says who joined this month, who left, and whether late arrivals went up or down. You fill in nothing: the figures come from the timesheet, the orders and the employee cards."),
        ready: [tid("people-headline")],
        do: async (p, l, h) => { await h.holdUntil(0.25); await show(p, h, `${tid("people-headline")} p >> nth=0`); await h.holdUntil(0.7); await h.hover([`${tid("people-headline")} p >> nth=1`]); } },
      { voice: v(
        "Dövrü sağ yuxarıda seçirsiniz: həftə, ay, rüb və ya il. Altı qutunun hər biri bir rəqəmdir, altında əvvəlki dövrlə müqayisə var. Qutuya basanda onun qrafiki və adlar açılır.",
        "Период выбираете справа вверху: неделя, месяц, квартал или год. Каждая из шести плиток — одна цифра, под ней сравнение с прошлым периодом. Нажмите плитку, и откроются её график и имена.",
        "Choose the period at the top right: a week, a month, a quarter or a year. Each of the six tiles is one figure, with the previous period below it. Press a tile, and its chart and the names open."),
        do: async (p, l, h) => { await top(p); await h.hover([`${tid("people-analytics")} header button[aria-pressed='true']`]); await h.holdUntil(0.4); await h.hover([TILE("people")]); await h.holdUntil(0.55); await h.hover([TILE("late")]); await h.holdUntil(0.8); await h.hover([TILE("leave")]); } },
      { voice: v(
        "«İşləyir»: hər ayın sonunda neçə nəfər olub. Aşağıda şöbələr. Şöbəyə basın, sağda orada işləyənlərin adları çıxacaq.",
        "«Работает»: сколько человек было в конце каждого месяца. Ниже — отделы. Нажмите отдел, и справа появятся имена тех, кто в нём работает.",
        "«Working» shows how many people there were at the end of each month. Below are the departments. Press a department, and the names of its people appear on the right."),
        do: async (p, l, h) => { await press(p, h, TILE("people")); await h.holdUntil(0.2); await show(p, h, `${CHART("people")} h2`); await h.holdUntil(0.6); await press(p, h, `${CHART("people")} ul button >> nth=0`); await h.holdUntil(0.82); await h.hover([WHO("people")]); } },
      { voice: v(
        "«Gəldi və getdi» son on iki ayı göstərir: hansı ayda kim işə gəlib, kim gedib. Adlar sağdadır, ada basanda əməkdaşın kartı açılır.",
        "«Пришли и ушли» показывает последние двенадцать месяцев: в каком месяце кто пришёл на работу и кто ушёл. Имена справа, нажмите имя — откроется карточка сотрудника.",
        "«Joined and left» covers the last twelve months: who came to work in which month, and who left. The names are on the right; press a name, and the employee's card opens."),
        do: async (p, l, h) => { await press(p, h, TILE("moves")); await waitFor(p, CHART("moves"), 5000); await h.holdUntil(0.25); await show(p, h, `${CHART("moves")} h2`); await h.holdUntil(0.68); await h.hover([WHO("moves")]); } },
      { voice: v(
        "«Gecikmələr»: hansı şöbədə və həftənin hansı günü daha çox gecikirlər, sağda isə kim neçə dəfə gecikib. Rəqəm səbəbi demir. Səbəbi «İzahatlar» bölməsində soruşursunuz.",
        "«Опоздания»: в каком отделе и в какой день недели опаздывают чаще, а справа — кто сколько раз. Причину цифра не говорит. Её спрашивают в разделе «Объяснительные».",
        "«Late arrivals» shows in which department and on which weekday people are late more often, and on the right who was late and how many times. A figure does not tell the reason. You ask for that in «Explanations»."),
        do: async (p, l, h) => { await press(p, h, TILE("late")); await waitFor(p, CHART("late"), 5000); await h.holdUntil(0.2); await show(p, h, `${CHART("late")} ul >> nth=0`); await h.holdUntil(0.36); await show(p, h, `${CHART("late")} ul >> nth=1`); await h.holdUntil(0.52); await h.hover([WHO("late")]); await h.holdUntil(0.82); await top(p); await h.hover([TAB("personnelExplanations")]); } },
      { voice: v(
        "«Səbəbsiz gəlməyib»: səbəbi heç yerdə yazılmayan günlər. Məzuniyyət, xəstəlik, ezamiyyət və qəbul etdiyiniz izahat bura düşmür. Tabeli bağlamazdan əvvəl bura baxın: kimdən soruşmaq lazım olduğu dərhal görünür.",
        "«Не пришли без причины»: дни, у которых причина нигде не записана. Отпуск, больничный, командировка и принятая объяснительная сюда не входят. Загляните сюда перед закрытием табеля: сразу видно, кого спросить.",
        "«Absent without a reason» counts the days whose reason is not written anywhere. Leave, sickness, business trips and explanations you have accepted are not in it. Look here before you close the timesheet: you see at once whom to ask."),
        do: async (p, l, h) => { await press(p, h, TILE("absent")); await waitFor(p, CHART("absent"), 5000); await h.holdUntil(0.2); await show(p, h, `${CHART("absent")} h2`); await h.holdUntil(0.35); await h.hover([`${CHART("absent")} h2 + p`]); await h.holdUntil(0.72); await h.hover([WHO("absent")]); } },
      { voice: v(
        "«Yaxın otuz gündə məzuniyyətdə»: kim nə vaxt olmayacaq. Burada bir şöbədən iki nəfərin məzuniyyəti eyni günlərə düşür, və səhifə bunu əvvəlcədən deyir. Hələ vaxt var: birinin tarixini dəyişmək olar.",
        "«В отпуске в ближайшие тридцать дней»: кого и когда не будет. Здесь отпуска двух человек из одного отдела попадают на одни и те же дни, и страница говорит об этом заранее. Время ещё есть: кому-то одному можно сменить даты.",
        "«On leave in the next thirty days» shows who will be away and when. Here the leave of two people from one department falls on the same days, and the page says so in advance. There is still time to move one of them."),
        do: async (p, l, h) => { await press(p, h, TILE("leave")); await waitFor(p, CHART("leave"), 5000); await h.holdUntil(0.28); await show(p, h, `${CHART("leave")} h2`); await h.holdUntil(0.6); await show(p, h, `${CHART("leave")} > :last-child`); } },
      { voice: v(
        "«Əmək haqqı» yalnız təsdiqlənmiş aylardan gəlir və yalnız maaşları görən adamlara açılır. Burada ayda nə qədər getdiyi və hansı şöbəyə nə qədər düşdüyü görünür.",
        "«Зарплата» берётся только из утверждённых месяцев и открыта только тем, кто видит оклады. Здесь видно, сколько уходит за месяц и сколько приходится на каждый отдел.",
        "«Pay» comes only from approved months and is open only to those who may see salaries. It shows how much a month costs and how much of it goes to each department."),
        do: async (p, l, h) => { await press(p, h, TILE("pay")); await waitFor(p, CHART("pay"), 5000); await h.holdUntil(0.55); await show(p, h, `${CHART("pay")} h2`); await h.holdUntil(0.75); await show(p, h, `${CHART("pay")} ul >> nth=-1`); } },
      { voice: v(
        "Aşağıda tez-tez soruşulan suallar var. Birinə basın, məsələn, «Kim üç dəfədən çox gecikib?» — cavab adla çıxacaq. Bu səhifəyə həftədə bir dəfə baxmaq kifayətdir. Rəhbərə fayl lazımdırsa, altdakı link hesabatları açır.",
        "Ниже — частые вопросы. Нажмите один, например «Кто опоздал больше трёх раз?», и ответ появится с именем. Заглядывать сюда достаточно раз в неделю. Если руководителю нужен файл, ссылка внизу открывает отчёты.",
        "Below are the common questions. Press one, for example «Who was late more than three times?», and the answer comes with a name. A look once a week is enough. If your manager needs a file, the link at the bottom opens the reports."),
        do: async (p, l, h) => { await show(p, h, `${tid("people-questions")} h2`); await h.holdUntil(0.25); await press(p, h, `${tid("people-questions")} button >> nth=0`); await h.holdUntil(0.45); await h.hover([`${tid("people-questions")} [role=status]`]); await h.holdUntil(0.82); await show(p, h, `${tid("people-analytics")} a[href='/mtm/attendance/reports']`); } },
    ],
  },
};
