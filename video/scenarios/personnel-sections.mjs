/**
 * «Kadr uçotu», the other sections (owner 2026-12-22: «видео гайды… по всем разделам полноценные»): Bu gün, Tabel,
 * Əməkdaşlar, Vəzifələr, İzahatlar, Hesabatlar, Parametrlər. The personal file, documents, «Kabinetim» and announcements are in
 * personnel.mjs.
 *
 * Recorded on a stand with an invented company (scripts/help-video/personnel-film-seed.mjs): thirteen people and a
 * full month of marks, which the `demo` company cannot have — its marks begin on 22 December. Seed again before every
 * language: a take approves requests, asks for explanations and adds an employee. «Bu gün» is filmed with FILM_TZ of a
 * place where it is afternoon; the others with Asia/Baku — «İş vaxtı» prints the zone.
 */
import { askCode, beat, code, company, kabinetAddress, phoneOf, v } from "./personnel-kit.mjs";

const tid = (id) => `[data-testid='${id}']`;
// A row the page never shows costs the scene its whole wait, and the film runs past the voice: the log names it.
const waitFor = (p, selector, ms = 12000) => p.locator(selector).first().waitFor({ state: "visible", timeout: ms }).catch(() => console.log(`    ! waited for in vain: ${selector}`));
const visible = (p, selector) => p.locator(selector).first().isVisible().catch(() => false);
const centre = (p, selector) => p.locator(selector).first().evaluate((el) => el.scrollIntoView({ block: "center" }), null, { timeout: 4000 }).catch(() => {});
const top = (p) => p.evaluate(() => { for (const el of [document.scrollingElement, document.querySelector("main")]) el?.scrollTo({ top: 0, behavior: "smooth" }); }).catch(() => {});
// h.click falls back to the middle of <main> when nothing matches: here that would press a random button.
const press = async (p, h, selector) => { await centre(p, selector); if (await visible(p, selector)) await h.click([selector]); else console.log(`    ! not on the screen: ${selector}`); };
const show = async (p, h, selector) => { await centre(p, selector); if (await visible(p, selector)) await h.hover([selector]); else console.log(`    ! not on the screen: ${selector}`); };

const BASE = "/mtm/attendance";
const HOME = tid("attendance-today-arrived");
const ROW = (name) => `${tid("attendance-board-row")}:has-text('${name}')`;
const REQUEST = (name) => `[data-testid^='attendance-today-request-']:has-text('${name}')`;
const ATTENTION = tid("attendance-today-attention");
const PERSON = (name) => `${tid("attendance-month-person")}:has-text('${name}')`;
const CELL = (name, day) => `${PERSON(name)} button >> nth=${day - 1}`;
const POSITION = (name) => `${tid("position-row")}[data-position="${name}"] button`;
const REPORT = (key) => tid(`attendance-report-card-${key}`);
const SETTING = (key) => tid(`attendance-settings-card-${key}`);

export default {
  // ── Bu gün ───────────────────────────────────────────────────────────────
  "personnel-today": {
    route: BASE, title: v("Bu gün", "Сегодня", "Today"),
    scenes: [
      { voice: v(
        "«Bu gün» səhifəsi kadrlar şöbəsinin səhəri başladığı yerdir. Bir baxışda görünür: bu gün gözlənilən on iki nəfərdən on nəfəri gəlib, iki nəfər gecikib, iki nəfər isə səbəbsiz gəlməyib.",
        "Со страницы «Сегодня» у отдела кадров начинается утро. С одного взгляда видно: из двенадцати человек, которых сегодня ждут, пришли десять, двое опоздали, а двое не пришли без причины.",
        "«Today» is where HR starts the morning. One look tells it: of the twelve people due today ten have come, two were late, and two did not come and gave no reason."),
        ready: [HOME], do: async (p, l, h) => { await waitFor(p, HOME); await h.hover([HOME]); await h.holdUntil(0.6); await h.hover([tid("attendance-today-late")]); await h.holdUntil(0.78); await h.hover([tid("attendance-today-absent")]); } },
      { voice: v(
        "Aşağıda eyni mənzərə departamentlər üzrədir və hər dəqiqə özü yenilənir. «Kommersiya» kartına basırıq — cədvəldə yalnız bu departament qalır. Yenidən basanda hamı qayıdır.",
        "Ниже та же картина по департаментам, она обновляется сама каждую минуту. Нажимаем карточку «Kommersiya» — в таблице остаётся только этот департамент. Нажали ещё раз — вернулись все.",
        "Below is the same picture by department; it refreshes itself every minute. Press the «Kommersiya» card and only that department stays in the table. Press again and everyone is back."),
        do: async (p, l, h) => { const c = `${tid("attendance-board-group")}:has-text('Kommersiya')`; await show(p, h, c); await h.holdUntil(0.4); await press(p, h, c); await h.holdUntil(0.6); await show(p, h, tid("attendance-board-table")); await h.holdUntil(0.82); await press(p, h, c); } },
      { voice: v(
        "Cədvəldə hər kəsin günü bir sətirdədir: nə vaxt gəlib, nə qədər işləyib, fasilə, gecikmə və indi haradadır. Üstdəki düymələr siyahını seçir — məsələn, yalnız gecikənlər.",
        "В таблице день каждого — одной строкой: когда пришёл, сколько отработал, перерыв, опоздание и где человек сейчас. Кнопки сверху отбирают список — например, только опоздавших.",
        "In the table everyone's day is one line: when they came, how long they have worked, the break, the lateness and where they are now. The buttons above pick the list — only the late ones, for example."),
        do: async (p, l, h) => { await show(p, h, ROW("Aynur Məmmədova")); await h.holdUntil(0.65); await press(p, h, tid("attendance-board-filter-late")); } },
      { voice: v(
        "Sətrə basanda əməkdaşın günü açılır. Rauf qrafik üzrə doqquzda gəlməli idi, qırx yeddi dəqiqə gecikib. Günün norması və nə qədər qaldığı da buradadır.",
        "Нажимаем на строку — открывается день сотрудника. Рауф по графику должен был прийти в девять и опоздал на сорок семь минут. Здесь же норма дня и сколько осталось.",
        "Press a row and the employee's day opens. By the schedule Rauf was due at nine and came forty-seven minutes late. The day's norm and how much is left are here too."),
        do: async (p, l, h) => { await press(p, h, ROW("Rauf Əliyev")); await waitFor(p, tid("attendance-board-tab-summary")); await h.holdUntil(0.4); await h.hover([`${tid("attendance-board-tab-summary")} .grid > div`]); await h.holdUntil(0.75); await h.hover([tid("attendance-board-deviations")]); } },
      { voice: v(
        "«İzahat istə» basırıq, və sorğu dərhal Raufun telefonundadır. O, Time tətbiqində səbəbi yazır və göndərir. Zəng edib soruşmaq lazım deyil: cavab yazılıdır və həmin günün yanında qalır.",
        "Нажимаем «Попросить объяснительную» — и запрос сразу в телефоне Рауфа. Он пишет причину в приложении Time и отправляет. Звонить и спрашивать не нужно: ответ письменный и остаётся рядом с этим днём.",
        "Press «Ask for an explanation», and the request is on Rauf's phone at once. He writes the reason in the Time app and sends it. No need to call and ask: the answer is in writing and stays next to that day."),
        do: async (p, l, h) => { const phone = await phoneOf(p, h, l, "rauf"); await press(p, h, tid("attendance-board-ask")); await p.waitForTimeout(700); await p.keyboard.press("Escape").catch(() => {}); await phone.come(); await phone.push(); await h.holdUntil(0.3); await phone.tapPush(); await phone.press("[data-testid^='explanation-write-']"); await phone.type("[data-testid^='explanation-text-']", beat(l, "Yolda qəza var idi, avtobus dayandı", "Авария на дороге, автобус стоял", "An accident on the road, the bus stood still"), 22); await h.holdUntil(0.7); await phone.press("[data-testid^='explanation-send-']"); await h.holdUntil(0.92); await phone.away(); } },
      { voice: v(
        "«Qərarınızı gözləyir» — əməkdaşların müraciətləri. Elçin sabah həkimə getmək üçün iki saat icazə istəyir. «Təsdiqlə» — cavab dərhal onun telefonundadır, tabeldə isə bu saatlar gəlməmə sayılmayacaq.",
        "«Ждут вашего решения» — заявки сотрудников. Эльчин просит на завтра два часа, чтобы сходить к врачу. «Одобрить» — ответ сразу у него в телефоне, а в табеле эти часы не будут прогулом.",
        "«Waiting for your decision» holds the employees' requests. Elçin asks for two hours tomorrow to see a doctor. «Approve» — the answer is on his phone at once, and the timesheet will not count those hours as absence."),
        do: async (p, l, h) => { await show(p, h, REQUEST("Elçin Babayev")); await h.holdUntil(0.45); const phone = await phoneOf(p, h, l, "elchin"); await press(p, h, `${REQUEST("Elçin Babayev")} button >> nth=0`); await phone.come(); await phone.push(); await h.holdUntil(0.97); await phone.away(); } },
      { voice: v(
        "Zaur ötən iş günü çıxışı qeyd etməyi unudub və düzəliş istəyir: səkkiz əlli beşdən on səkkiz ona qədər. Təsdiqləyəndə onun günü tabeldə düzəlir, düzəlişin izi isə qalır.",
        "Заур в прошлый рабочий день забыл отметить уход и просит исправление: с восьми пятидесяти пяти до восемнадцати десяти. После одобрения его день в табеле исправится, а след исправления останется.",
        "On the last working day Zaur forgot to mark when he left and asks for a correction: from eight fifty-five to six ten in the evening. Once approved, his day in the timesheet is put right, and the trace of the correction stays."),
        do: async (p, l, h) => { await show(p, h, REQUEST("Zaur Nəbiyev")); await h.holdUntil(0.62); await press(p, h, `${REQUEST("Zaur Nəbiyev")} button >> nth=0`); } },
      { voice: v(
        "Yanında — «Diqqətinizi tələb edir»: bu gün gecikən və səbəbsiz gəlməyənlər. «Hamısını seç» — və bir düymə ilə hamısından izahat istəmək olar. Məzuniyyətdə və ya ezamiyyətdə olanlar bura düşmür.",
        "Рядом — «Нужно ваше внимание»: кто сегодня опоздал или не пришёл без причины. «Выбрать всех» — и объяснительную можно запросить у всех одной кнопкой. Те, кто в отпуске или командировке, сюда не попадают.",
        "Next to it is «Needs your attention»: who was late today or did not come without a reason. «Select all» — and one button asks all of them for an explanation. People on leave or on a trip are not listed here."),
        do: async (p, l, h) => { await show(p, h, tid("attendance-explain-bar")); await h.holdUntil(0.4); const all = `${tid("attendance-explain-bar")} input[type=checkbox]`; if (!(await p.locator(all).first().isChecked().catch(() => true))) await h.click([all]); await h.holdUntil(0.62); await press(p, h, tid("attendance-explain-ask")); } },
      { voice: v(
        "Ən aşağıda bütün həftə: hər gün neçə nəfər gəlib, neçəsi gecikib. Günə basanda tabel açılır. Səhər bir səhifə kifayətdir — kimin işdə olduğunu, kimə nə cavab vermək lazım olduğunu bilirsiniz.",
        "В самом низу — вся неделя: сколько человек пришло в каждый день и сколько опоздало. Нажали на день — открылся табель. Утром хватает одной страницы: вы знаете, кто на работе и кому что ответить.",
        "At the very bottom is the whole week: how many came each day and how many were late. Press a day and the timesheet opens. One page is enough in the morning: you know who is at work and who is waiting for an answer."),
        do: async (p, l, h) => { await show(p, h, tid("attendance-today-week")); await h.holdUntil(0.45); await h.hover([`${tid("attendance-today-day")} >> nth=0`]); } },
    ],
  },

  // ── Tabel ────────────────────────────────────────────────────────────────
  "personnel-timesheet": {
    route: `${BASE}/timesheet`, title: v("Tabel", "Табель", "Timesheet"),
    scenes: [
      { voice: v(
        "Tabel özü yığılır. Əməkdaş səhər telefonda «Günü başlat», axşam «Günü bitir» basır, proqram isə ayı doldurur. Hər sətir — bir əməkdaş, hər sütun — bir gün.",
        "Табель собирается сам. Утром сотрудник нажимает в телефоне «Начать день», вечером — «Завершить день», а программа заполняет месяц. Каждая строка — сотрудник, каждый столбец — день.",
        "The timesheet fills itself. In the morning the employee presses «Start day» on the phone, in the evening «Finish day», and the program fills the month. Every row is an employee, every column is a day."),
        ready: [tid("attendance-month-grid")], do: async (p, l, h) => { await waitFor(p, tid("attendance-month-grid")); const phone = await phoneOf(p, h, l, "aynur"); await phone.come(); await phone.press("time-tab-OwnWorkday"); await phone.see("office-workday-action"); await h.holdUntil(0.58); await phone.away(); await h.hover([PERSON("Aynur Məmmədova")]); await h.holdUntil(0.8); await h.hover([CELL("Aynur Məmmədova", 14)]); } },
      { voice: v(
        "Hərflərin mənası cədvəlin altındadır: iş günü, istirahət, xəstəlik, məzuniyyət, ezamiyyət. Qırmızı hərf — adam gəlməyib və səbəb yazılmayıb, qırmızı nida işarəsi — çıxış qeyd olunmayıb.",
        "Что значат буквы, написано под таблицей: рабочий день, выходной, больничный, отпуск, командировка. Красная буква — человек не пришёл и причина не записана, красный восклицательный знак — не отмечен уход.",
        "What the letters mean is written under the table: a working day, a day off, sick leave, leave, a business trip. A red letter means the person did not come and no reason is recorded; a red exclamation mark means the finish was not marked."),
        do: async (p, l, h) => { await show(p, h, tid("attendance-timesheet-legend")); await h.holdUntil(0.6); await show(p, h, `${tid("attendance-month-person")} button:has-text('Q')`); } },
      { voice: v(
        "İstənilən xanaya basın — gün açılır. Rauf bu gün saat doqquzdan sonra gəlib, yanında nə qədər gecikdiyi, nə qədər işlədiyi və telefondakı bütün qeydləri. Səhv varsa, «Günü düzəlt».",
        "Нажмите на любую клетку — откроется день. Рауф в этот день пришёл после девяти, рядом — на сколько опоздал, сколько отработал и все его отметки с телефона. Есть ошибка — «Исправить день».",
        "Press any cell and the day opens. That day Rauf came after nine; next to it is how late he was, how long he worked and every mark from his phone. If something is wrong, «Fix the day»."),
        do: async (p, l, h) => { const day = Number(process.env.GUIDE_LATE_DAY || 21); await press(p, h, CELL("Rauf Əliyev", day)); await waitFor(p, tid("attendance-day-popover"), 6000); await h.holdUntil(0.35); await h.hover([tid("attendance-day-popover")]); await h.holdUntil(0.6); await h.hover([tid("attendance-day-marks")]); } },
      { voice: v(
        "Yalnız problemli günlər lazımdırsa, yuxarıdakı düymələrə basın. «Gecikib» — siyahıda gecikməsi olanlar qalır, onların gecikdiyi günlər isə parlaq görünür. Eləcə də gəlməyənlər, çıxışı qeyd etməyənlər və əlavə iş.",
        "Нужны только проблемные дни — нажмите кнопки наверху. «Опоздали» — в списке остаются те, кто опаздывал, а дни опозданий видны ярко. Так же — кто не пришёл, кто не отметил уход и кто перерабатывал.",
        "If you only need the troubled days, use the buttons at the top. «Late» leaves the people who were late, with those days standing out. The same goes for absences, missing finish marks and overtime."),
        do: async (p, l, h) => { await p.keyboard.press("Escape").catch(() => {}); await top(p); await h.click([tid("attendance-filter-late")]); await h.holdUntil(0.55); await show(p, h, PERSON("Rauf Əliyev")); await h.holdUntil(0.75); await press(p, h, tid("attendance-filter-absent")); } },
      { voice: v(
        "Şöbəni seçmək, ya da əməkdaşı adı ilə tapmaq olar. Əvvəlki aylar da buradadır: ayın adının yanındakı oxa basın.",
        "Можно выбрать отдел или найти сотрудника по имени. Прошлые месяцы тоже здесь: нажмите стрелку рядом с названием месяца.",
        "You can choose a department or find an employee by name. Earlier months are here too: press the arrow next to the month's name."),
        do: async (p, l, h) => { await h.click([`${tid("attendance-timesheet-filters")} button >> nth=0`]); await h.hover([`${tid("attendance-timesheet-filters")} select`]); await h.holdUntil(0.5); await h.click([`${tid("attendance-month-switcher")} button >> nth=0`]); } },
      { voice: v(
        "Hazır tabeli Excel və ya PDF kimi yükləyib mühasibatlığa vermək olar. Fayl ekranda gördüyünüz ay üçündür.",
        "Готовый табель можно скачать в Excel или PDF и отдать в бухгалтерию. Файл — за тот месяц, который вы видите на экране.",
        "The finished timesheet can be downloaded as Excel or PDF and handed to accounting. The file is for the month you see on the screen."),
        do: async (p, l, h) => { const e = `${tid("attendance-export")} button`; await show(p, h, `${e} >> nth=0`); await h.holdUntil(0.5); await show(p, h, `${e} >> nth=1`); } },
      { voice: v(
        "Ay bitəndə «Ayı bağla» basılır. Bağlanmış ay artıq dəyişmir: maaş hansı tabelə görə hesablanıbsa, o da qalır. Bağlanmış aylar «Daha çox» düyməsinin altındadır.",
        "Когда месяц закончился, нажимают «Закрыть месяц». Закрытый месяц больше не меняется: по какому табелю посчитали зарплату, тот и останется. Закрытые месяцы — под кнопкой «Ещё».",
        "When the month is over, press «Close the month». A closed month no longer changes: the timesheet the pay was counted from stays as it was. Closed months are under «More»."),
        do: async (p, l, h) => { await show(p, h, tid("attendance-timesheet-close-month")); await h.holdUntil(0.65); await press(p, h, tid("attendance-timesheet-more")); await h.holdUntil(0.95); await p.keyboard.press("Escape").catch(() => {}); } },
    ],
  },

  // ── Əməkdaşlar ───────────────────────────────────────────────────────────
  "personnel-people": {
    route: `${BASE}/people?tab=employees`, title: v("Əməkdaşlar", "Сотрудники", "Employees"),
    scenes: [
      { voice: v(
        "«Əməkdaşlar» — iş vaxtı qeyd olunan insanların siyahısı. Hər sətirdə tabel nömrəsi, vəzifə, işə qəbul tarixi, bu gün saat neçədə gəldiyi və Time tətbiqinə daxil olub-olmadığı.",
        "«Сотрудники» — список людей, чьё рабочее время ведётся. В каждой строке табельный номер, должность, дата приёма, во сколько человек пришёл сегодня и вошёл ли он в приложение Time.",
        "«Employees» is the list of people whose working time is tracked. Every row has the personnel number, the position, the hire date, when the person came today and whether they have signed in to the Time app."),
        ready: [tid("employee-row")], do: async (p, l, h) => { await kabinetAddress(p); await waitFor(p, tid("employee-row")); await show(p, h, `${tid("employee-row")}:has-text('Aynur Məmmədova')`); } },
      { voice: v(
        "«Yaxınlaşan müddətlər» unutmağa qoymur: Turalın müqaviləsi, Zaurun isə vəsiqəsi bu ay bitir. Proqram bir ay və bir həftə əvvəl bildiriş göndərir. Həll olunubsa, «Baxıldı» basın və sətir gedir.",
        "«Подходят сроки» не дают забыть: в этом месяце кончается договор Турала и удостоверение Заура. Программа присылает уведомление за месяц и за неделю. Разобрались — нажмите «Разобрались», и строка уйдёт.",
        "«Deadlines ahead» does not let you forget: this month Tural's contract and Zaur's identity card run out. The program sends a notification a month and a week ahead. Once that is done, press «Dealt with», and the line goes away."),
        do: async (p, l, h) => { const DAY = (kind) => `${tid("deadline-row")}[data-kind="${kind}"]`; await waitFor(p, tid("personnel-deadlines")); await show(p, h, DAY("contract")); await h.holdUntil(0.35); await show(p, h, DAY("document")); await h.holdUntil(0.75); await show(p, h, `${DAY("document")} ${tid("deadline-close")}`); await press(p, h, `${DAY("document")} ${tid("deadline-close")}`); } },
      { voice: v(
        "Yeni əməkdaş gəlib. «Əməkdaş əlavə et» — ad, WhatsApp nömrəsi, vəzifə və işə qəbul tarixi kifayətdir. Şifrə yazmaq lazım deyil: əməkdaş onu telefonuna gələn kodla özü qoyur.",
        "Пришёл новый сотрудник. «Добавить сотрудника» — хватает имени, номера WhatsApp, должности и даты приёма. Пароль писать не нужно: сотрудник поставит его сам по коду, который придёт ему в телефон.",
        "A new employee has come. «Add employee» — the name, the WhatsApp number, the position and the hire date are enough. No need to type a password: the employee sets their own with a code that comes to their phone."),
        do: async (p, l, h) => {
          await top(p); await h.click([tid("attendance-add-employee")]); const f = tid("attendance-add-employee-form"); await waitFor(p, f);
          await h.fill([`${f} input[type=text], ${f} input:not([type])`], "Səbinə Məlikova");
          await h.fill([`${f} input[type=tel]`, tid("attendance-add-employee-phone")], "500000299");
          await h.fill([`${f} input[placeholder*='${beat(l, "mühasib", "бухгалтер", "accountant")}']`], beat(l, "Satış meneceri", "Менеджер по продажам", "Sales manager"));
          await p.locator(`${f} input[type=date]`).first().fill(process.env.GUIDE_HIRE_DATE || "2026-12-21").catch(() => {});
        } },
      { voice: v(
        "«Əlavə et» — və əməkdaş siyahıdadır, tabel nömrəsini proqram özü verib. Adamlar çoxdursa, onları Excel faylı ilə bir dəfəyə yükləmək olar: «Əməkdaşları yüklə».",
        "«Добавить» — и сотрудник в списке, табельный номер программа выдала сама. Если людей много, их можно загрузить разом из файла Excel: «Загрузить сотрудников».",
        "«Add» — and the employee is in the list; the program issued the personnel number itself. If there are many people, load them all at once from an Excel file: «Load employees»."),
        do: async (p, l, h) => { await press(p, h, `${tid("attendance-add-employee-form")} button[type=submit]`); await waitFor(p, tid("attendance-employee-added"), 8000); await h.holdUntil(0.35); await show(p, h, tid("attendance-employee-added")); await h.holdUntil(0.7); await top(p); await h.hover([`button:has-text('${beat(l, "Əməkdaşları yüklə", "Загрузить сотрудников", "Load employees")}')`]); } },
      { voice: v(
        "«Kim artıq Time-dadır» şöbələr üzrə göstərir ki, tətbiqə hələ kim daxil olmayıb. Vərəqəni çap edib paylayın: orada QR-kod, şirkətin qısa adı və addımlar var. Səbinə telefonunda nömrəsini yazır, kodu alır və şifrəsini özü qoyur. iPhone-u olanlar isə brauzerdən «Kabinetim»ə girir.",
        "«Кто уже в Time» показывает по отделам, кто ещё не вошёл в приложение. Распечатайте и раздайте листовку: на ней QR-код, короткое имя компании и шаги. Сабина вводит в телефоне свой номер, получает код и сама ставит пароль. А у кого iPhone, те входят в «Мой кабинет» через браузер.",
        "«Who is in Time already» shows by department who has not signed in to the app yet. Print the leaflet and hand it out: it has a QR code, the company's short name and the steps. Sabina types her number on the phone, gets a code and sets her own password. Those with an iPhone sign in to «My kabinet» in the browser."),
        do: async (p, l, h) => { await kabinetAddress(p); await show(p, h, tid("attendance-time-rollout")); await h.holdUntil(0.22); await h.hover([tid("attendance-time-leaflet")]); const phone = await phoneOf(p, h, l, "sebine", { fresh: true }); await h.holdUntil(0.42); await phone.come(); await company(phone); await askCode(phone, "sebine"); await code(phone, "sebine", l); await h.holdUntil(0.84); await phone.away(); await h.hover([tid("attendance-kabinet-link")]); } },
      { voice: v(
        "Əməkdaşı adı, vəzifəsi və ya telefonu ilə tapın, yaxud şöbəni seçin. «Kart» düyməsi onun bütün məlumatlarını açır: şəxsi iş, müqavilə, məzuniyyət və sənədlər. Kart haqqında ayrıca dərs var.",
        "Найдите сотрудника по имени, должности или телефону либо выберите отдел. Кнопка «Карточка» открывает всё о нём: личное дело, договор, отпуск и документы. О карточке есть отдельный урок.",
        "Find an employee by name, position or phone, or choose a department. The «Card» button opens everything about them: the personal file, the contract, leave and documents. The card has a lesson of its own."),
        do: async (p, l, h) => { await centre(p, "#employee-search"); await h.fill(["#employee-search"], "Rauf"); await h.holdUntil(0.5); await h.hover([`${tid("employee-row")} a`]); } },
      { voice: v(
        "«Şəxsi işlər» — kimin sənədi, ünvanı və ya hesabı çatmır. Onları əməkdaşlar telefonda özləri doldurur, siz yalnız yoxlayırsınız. Bunun da ayrıca dərsi var.",
        "«Личные дела» — у кого не хватает документа, адреса или счёта. Их сотрудники заполняют сами в телефоне, вы только проверяете. Об этом тоже есть отдельный урок.",
        "«Personal files» shows whose document, address or account is missing. Employees fill these in themselves on the phone, and you only check. That has a lesson of its own too."),
        route: `${BASE}/people?tab=files`, ready: [tid("files-title")],
        do: async (p, l, h) => { await h.hover([tid("files-title")]); await h.holdUntil(0.4); await show(p, h, tid("files-ask-all")); await h.holdUntil(0.7); await show(p, h, `${tid("files-not-asked")} li`); } },
      { voice: v(
        "«Filiallar» — ofislərin ünvanı və radiusu. Əməkdaş girişdəki QR-kodu skan edəndə proqram bilir ki, o, həqiqətən bu filialdadır. İkinci bölmədə hər kəsin əsas filialı seçilir.",
        "«Филиалы» — адреса офисов и радиус вокруг них. Когда сотрудник сканирует QR-код на входе, программа знает, что он действительно в этом филиале. Во второй вкладке каждому выбирают основной филиал.",
        "«Branches» are the offices' addresses and the radius around them. When an employee scans the QR code at the entrance, the program knows they really are at that branch. The second tab sets everyone's primary branch."),
        route: `${BASE}/people?tab=branches`, ready: [tid("branch-row")],
        do: async (p, l, h) => { await waitFor(p, tid("branch-row")); await h.hover([`${tid("branch-row")} >> nth=1`]); await h.holdUntil(0.65); await h.click([`${tid("attendance-branches")} [role=group] button >> nth=1`]); await waitFor(p, tid("branch-employee")); await h.hover([tid("branch-employee")]); } },
      { voice: v(
        "«Telefonlar» — əlavə nəzarət, ilkin olaraq söndürülüb. Yandırsanız, əməkdaş yeni telefondan qeyd etməzdən əvvəl siz həmin telefonu təsdiqləyirsiniz. Məkan və biometrika burada lazım deyil.",
        "«Телефоны» — дополнительный контроль, изначально выключен. Включите — и прежде чем сотрудник отметится с нового телефона, вы этот телефон одобрите. Ни место, ни биометрия для этого не нужны.",
        "«Phones» is an extra check, off to begin with. Turn it on, and before an employee marks from a new phone you approve that phone. Neither location nor biometrics are needed for it."),
        route: `${BASE}/people?tab=phones`, do: async (p, l, h) => { await waitFor(p, "main h1, main h2"); await h.hover(["main [role=switch]", "main section >> nth=0"]); } },
    ],
  },

  // ── Vəzifələr ────────────────────────────────────────────────────────────
  "personnel-positions": {
    route: `${BASE}/positions`, title: v("Vəzifələr və maaş", "Должности и оклад", "Positions and pay"),
    scenes: [
      { voice: v(
        "«Vəzifələr» — şirkətin ştatı. Neçə yer var, neçəsi tutulub, neçəsi boşdur və aylıq maaş fondu nə qədərdir. Siyahını sıfırdan yazmaq lazım deyil: proqram onu əməkdaşların kartlarından bir düymə ilə yığır.",
        "«Должности» — это штат компании. Сколько мест есть, сколько занято, сколько свободно и какой фонд зарплаты в месяц. Список не нужно писать с нуля: программа собирает его из карточек сотрудников одной кнопкой.",
        "«Positions» is the company's staff list. How many places there are, how many are taken, how many are vacant and what the monthly pay fund is. No need to write the list from scratch: the program gathers it from the employees' cards with one button."),
        ready: [tid("position-row")], do: async (p, l, h) => { await waitFor(p, tid("position-row")); await h.hover([tid("positions-figure-places")]); await h.holdUntil(0.35); await h.hover([tid("positions-figure-vacant")]); await h.holdUntil(0.6); await h.hover([tid("positions-figure-fund")]); } },
      { voice: v(
        "Vəzifəyə basırıq — onu tutan adamlar açılır. Vəzifə təlimatını burada yazır, nümunədən başlayır və ya öz PDF faylınızı qoyursunuz. Bir düymə ilə o, hamıya imzaya gedir, kimin imzaladığı isə adının altında görünür.",
        "Нажимаем на должность — открываются люди, которые её занимают. Должностную инструкцию здесь пишут, начинают с образца или прикладывают свой PDF. Одной кнопкой она уходит всем на подпись, а кто подписал, видно под именем.",
        "Press a position and the people who hold it open. The job description is written here, started from a sample, or added as your own PDF. One button sends it to everyone to sign, and who has signed is shown under the name."),
        do: async (p, l, h) => { await press(p, h, POSITION("Satış meneceri")); await waitFor(p, tid("position-people")); await h.hover([`${tid("position-people")} a`]); await h.holdUntil(0.4); await h.hover([tid("position-instruction-edit")]); await h.holdUntil(0.65); await h.hover([tid("position-instruction-send")]); } },
      { voice: v(
        "«Ştat cədvəli» direktorun imzası üçün hazır PDF-dir, yanında Excel də var. «Maaşlar»da isə hamının indiki maaşını bir dəfəyə yazırsınız, bunun üçün əmr lazım deyil.",
        "«Штатное расписание» — готовый PDF под подпись директора, рядом есть и Excel. А в «Окладах» нынешние суммы вписывают сразу всем, приказ для этого не нужен.",
        "«Staff list» is a PDF ready for the director's signature, with Excel next to it. In «Salaries» you write everyone's present salary at once; no order is needed for that."),
        do: async (p, l, h) => { await top(p); await h.hover([tid("positions-table-pdf")]); await h.holdUntil(0.4); await press(p, h, tid("positions-tab-pay")); await waitFor(p, tid("pay-roster")); await h.holdUntil(0.65); await show(p, h, `${tid("pay-roster")} [data-person] >> nth=2`); } },
      { voice: v(
        "Kadrlar şöbəsi məbləğləri görməməlidirsə, səhifənin sonundakı işarəni qoyun: maaşları yalnız administrator görəcək. Vəzifələr və təlimatlar kadrlar şöbəsində qalır.",
        "Если отделу кадров суммы видеть не нужно, поставьте галочку внизу страницы: оклады увидит только администратор. Должности и инструкции останутся у кадровиков.",
        "If HR should not see the sums, tick the box at the bottom of the page: only an administrator will see salaries. Positions and job descriptions stay with HR."),
        do: async (p, l, h) => { await show(p, h, tid("positions-pay-admin-only")); } },
      { voice: v(
        "Günelin adına basırıq — kartında «Maaş və keçirilmə» açılır. İndiki vəzifəsi, şöbəsi, maaşı və üç seçim: başqa vəzifəyə keçir, maaşı dəyiş və ya kimisə müvəqqəti əvəz edir.",
        "Нажимаем на имя Гюнель — в её карточке открывается «Оклад и перевод». Нынешняя должность, отдел, оклад и три варианта: перевести на другую должность, изменить оклад или временно заместить другого.",
        "Press Günel's name — «Pay and transfer» opens on her card. The present position, the department, the salary and three choices: move to another position, change the salary, or stand in for somebody for a while."),
        do: async (p, l, h) => {
          const GUNEL = `${tid("position-people")} a:has-text('Günel')`;
          await top(p); await press(p, h, tid("positions-tab-list")); if (!(await visible(p, GUNEL))) await press(p, h, POSITION("Satış meneceri"));
          await waitFor(p, GUNEL); await press(p, h, GUNEL); await waitFor(p, tid("pay-now-salary"), 20000); await show(p, h, tid("pay-now-salary")); await h.holdUntil(0.5); await h.hover([tid("pay-start-transfer")]); await h.holdUntil(0.68); await h.hover([tid("pay-start-salary")]); await h.holdUntil(0.84); await h.hover([tid("pay-start-acting")]); } },
      { voice: v(
        "Günel satış rəhbəri olur. Vəzifəni seçirik — yeni maaş özü yazılır, sağda isə əmr hazırlanır. Onunla birlikdə əmək müqaviləsinə əlavə razılaşma və yeni vəzifənin təlimatı da imzalanır.",
        "Гюнель становится руководителем продаж. Выбираем должность — новый оклад подставляется сам, а справа готовится приказ. Вместе с ним подписывают дополнительное соглашение к трудовому договору и инструкцию новой должности.",
        "Günel becomes head of sales. We choose the position, the new salary fills in by itself, and the order takes shape on the right. The additional agreement to the labour contract and the new job description are signed together with it."),
        do: async (p, l, h) => {
          await press(p, h, tid("pay-start-transfer")); await waitFor(p, "#pay-positionId"); await centre(p, "#pay-form");
          const boss = await p.locator("#pay-positionId option").allTextContents().then((all) => all.findIndex((one) => one.startsWith("Satış rəhbəri"))).catch(() => -1);
          await h.hover(["#pay-positionId"]); if (boss > 0) await p.locator("#pay-positionId").selectOption({ index: boss }); else console.log("    ! not on the screen: Satış rəhbəri");
          await h.holdUntil(0.35); await h.hover(["#pay-pay"]); await h.holdUntil(0.55); await h.hover([tid("document-paper")]); await h.holdUntil(0.75); await show(p, h, tid("pay-papers")); } },
      { voice: v(
        "Şərtləri şirkət özü dəyişirsə, proqram xatırladır: əməkdaşa ən azı bir ay əvvəl yazılı bildirilir. Razılaşmısınızsa, günü birlikdə seçirsiniz. Dəyişikliyi ƏMAS sistemində də qeyd edin: proqram ora yazmır.",
        "Если условия меняет сама компания, программа напомнит: сотрудника предупреждают письменно не позже чем за месяц. Если договорились, день выбираете вместе. Отметьте изменение и в государственной системе: программа туда не пишет.",
        "If the company changes the terms by itself, the program reminds you: the employee is told in writing at least a month ahead. If you agreed, you choose the day together. Record the change in the state system as well: the program does not write there."),
        do: async (p, l, h) => { await press(p, h, tid("pay-initiative-company")); await h.holdUntil(0.3); await show(p, h, tid("pay-notice")); await h.holdUntil(0.55); await press(p, h, tid("pay-initiative-agreed")); } },
      { voice: v(
        "İmza keçidlə, telefona gələn kodla və ya kağızda qoyulur. İmzalanana və günü çatana qədər kart dəyişmir. Sonra vəzifə və maaş özü yenilənir, tarixçədə isə nə vaxt, nə qədər və hansı əmrlə olduğu qalır.",
        "Подписывают по ссылке, кодом из телефона, или на бумаге. Пока не подписано и не наступил день, карточка не меняется. Потом должность и оклад обновляются сами, а в истории остаётся, когда, на сколько и каким приказом.",
        "They sign by a link with a code from the phone, or on paper. Until it is signed and the day has come, the card does not change. Then the position and the salary update by themselves, and the history keeps when, how much and by which order."),
        do: async (p, l, h) => {
          await press(p, h, tid("pay-submit-paper")); await waitFor(p, `${tid("pay-change")} ${tid("change-paper")}`); await h.holdUntil(0.3);
          await press(p, h, tid("change-paper")); await waitFor(p, tid("change-ask-yes")); await h.holdUntil(0.48); await press(p, h, tid("change-ask-yes"));
          await p.waitForFunction(() => /400/.test(document.querySelector("[data-testid='pay-now-salary']")?.textContent ?? ""), null, { timeout: 6000 }).catch(() => console.log("    ! the new salary is not on the card"));
          await h.holdUntil(0.7); await show(p, h, tid("pay-now-salary")); await h.holdUntil(0.86); await show(p, h, tid("pay-change")); } },
    ],
  },
  // ── İzahatlar ────────────────────────────────────────────────────────────
  "personnel-explanations": {
    route: `${BASE}/explanations`, title: v("İzahatlar", "Объяснительные", "Explanations"),
    scenes: [
      { voice: v(
        "«İzahatlar» — ayın bütün gecikmə və gəlməmələri üzrə yazılı cavablar bir yerdə. Kağız izahat toplamaq lazım deyil: əməkdaş onu telefonda, Time tətbiqində yazır.",
        "«Объяснительные» — письменные ответы по всем опозданиям и неявкам месяца в одном месте. Собирать бумажные не нужно: сотрудник пишет объяснительную в телефоне, в приложении Time.",
        "«Explanations» keeps the written answers about the month's late arrivals and absences in one place. No paper to collect: the employee writes the explanation on the phone, in the Time app."),
        ready: [tid("attendance-explanation-row")], do: async (p, l, h) => { await waitFor(p, tid("attendance-explanation-row")); await h.hover([tid("attendance-explanations")]); } },
      { voice: v(
        "Birinci siyahı — «Qərar gözləyir». Rauf ötən iş günü iyirmi beş dəqiqə gecikib və yazıb: səhər müştəri ilə görüşüb, sonra ofisə gəlib. Kimin nə vaxt soruşduğu da görünür.",
        "Первый список — «Ждут решения». Рауф в прошлый рабочий день опоздал на двадцать пять минут и пишет: утром встречался с клиентом, потом приехал в офис. Видно и то, кто спросил.",
        "The first list is «Waiting for a decision». On the last working day Rauf was twenty-five minutes late and writes that he met a customer in the morning and then came to the office. It also shows who asked."),
        do: async (p, l, h) => { await h.hover([tid("attendance-explanation-row")]); await h.holdUntil(0.45); await h.hover([tid("attendance-explanation-answer")]); } },
      { voice: v(
        "Səbəb üzrlüdürsə — «Qəbul et», deyilsə — «Qəbul etmə». Qərarınız dərhal Raufun telefonundadır. Gecikmə tabeldə qalır, yanında isə izahat və sizin qərarınız.",
        "Причина уважительная — «Принять», нет — «Не принять». Ваше решение сразу в телефоне Рауфа. Опоздание в табеле остаётся, а рядом с ним — объяснение и ваше решение.",
        "If the reason is good, press «Accept»; if not, «Do not accept». Your decision is on Rauf's phone at once. The lateness stays in the timesheet, with the explanation and your decision beside it."),
        do: async (p, l, h) => { const b = `${tid("attendance-explanation-row")} button`; await h.hover([`${b} >> nth=1`]); await h.holdUntil(0.24); const phone = await phoneOf(p, h, l, "rauf"); await press(p, h, `${b} >> nth=0`); await h.holdUntil(0.36); await phone.come(); await phone.press("time-tab-OwnExplanations"); await phone.press("explanations-filter-history"); await phone.see("[data-testid^='explanation-written-']"); await h.holdUntil(0.74); await phone.away(); } },
      { voice: v(
        "«Cavabsız» — sorğu gedib, amma cavab hələ yoxdur. Tural gəlmədiyi günün səbəbini yazmayıb. Kimə xatırlatmaq lazım olduğu dərhal görünür.",
        "«Без ответа» — запрос ушёл, а ответа ещё нет. Турал не написал, почему не пришёл. Сразу видно, кому напомнить.",
        "«No answer yet» — the request went out but nothing has come back. Tural has not written why he did not come. You see at once whom to remind."),
        do: async (p, l, h) => { await h.click([tid("attendance-explanations-filter-asked")]); await h.holdUntil(0.4); await show(p, h, tid("attendance-explanation-row")); } },
      { voice: v(
        "«Hamısı»nda bütün ay var: qəbul edilənlər də, edilməyənlər də. Bir əməkdaş üç dəfə gecikibsə, üç izahatı da yan-yana görürsünüz — söhbətə hazır gedirsiniz.",
        "Во «Все» — весь месяц: и принятые, и непринятые. Если сотрудник опоздал три раза, вы видите рядом все три объяснения и идёте на разговор подготовленными.",
        "«All» has the whole month: the accepted ones and those that were not. If someone was late three times, you see all three explanations side by side and come to the talk prepared."),
        do: async (p, l, h) => { await h.click([tid("attendance-explanations-filter-all")]); await h.holdUntil(0.35); await h.hover([`${tid("attendance-explanation-row")} >> nth=1`]); await h.holdUntil(0.7); await h.hover([`${tid("attendance-explanation-row")} >> nth=3`]); } },
      { voice: v(
        "Yeni izahatı «Bu gün» səhifəsindən istəyirsiniz: gecikənlər orada seçilmiş olur. Əməkdaş özü də, sizdən sorğu gözləmədən, izahat yaza bilər — o da bura düşür.",
        "Новую объяснительную запрашивают со страницы «Сегодня»: опоздавшие там уже отмечены. Сотрудник может написать и сам, не дожидаясь вашего запроса, — такая тоже попадёт сюда.",
        "A new explanation is asked for from «Today», where the late ones are already ticked. An employee can also write one without waiting for your request — it comes here as well."),
        do: async (p, l, h) => { await top(p); await h.hover([`a[href='${BASE}']`]); } },
    ],
  },

  // ── Hesabatlar ───────────────────────────────────────────────────────────
  "personnel-reports": {
    route: `${BASE}/reports`, title: v("Hesabatlar", "Отчёты", "Reports"),
    scenes: [
      { voice: v(
        "«Hesabatlar» kadrlar şöbəsinin suallarına görə düzülüb: hər gün, ay və əmək haqqı, intizam, məzuniyyət. Hər kartda hesabatın nə cavab verdiyi və bir nümunə sətir yazılıb.",
        "«Отчёты» разложены по вопросам кадровика: каждый день, месяц и зарплата, дисциплина, отпуска. На каждой карточке написано, на что отвечает отчёт, и есть строка-пример.",
        "«Reports» are arranged by the questions HR asks: every day, the month and pay, discipline, leave. Every card says what the report answers and has a sample line."),
        ready: [REPORT("day")], do: async (p, l, h) => { await waitFor(p, REPORT("day")); await h.hover([REPORT("day")]); await h.holdUntil(0.6); await show(p, h, REPORT("n1t")); } },
      { voice: v(
        "Kim gecikir? «Gecikmələr və tez gedişlər»i açırıq. Hər hal ayrıca sətirdədir: kim, hansı gün, saat neçədə gəlib və neçə dəqiqə gecikib.",
        "Кто опаздывает? Открываем «Опоздания и ранние уходы». Каждый случай — отдельной строкой: кто, в какой день, во сколько пришёл и на сколько минут опоздал.",
        "Who is late? We open «Late arrivals and early departures». Every case is a line of its own: who, on which day, when they came and by how many minutes they were late."),
        do: async (p, l, h) => { await press(p, h, REPORT("late")); await waitFor(p, tid("attendance-report-viewer")); await waitFor(p, `${tid("attendance-report-viewer")} tbody tr >> nth=1`, 10000); await h.holdUntil(0.5); await h.hover([`${tid("attendance-report-viewer")} tbody tr >> nth=1`]); } },
      { voice: v(
        "Yuxarıda dövrü və şöbəni dəyişmək olar. Hesabat həmin anda yenidən sayılır, «Excel yüklə» və «PDF yüklə» isə məhz ekranda gördüyünüzü verir.",
        "Наверху можно поменять период и отдел. Отчёт пересчитывается сразу, а «Скачать Excel» и «Скачать PDF» отдают ровно то, что вы видите на экране.",
        "At the top you can change the period and the department. The report is counted again at once, and the Excel and PDF buttons give exactly what you see on the screen."),
        do: async (p, l, h) => { await top(p); await h.hover([`${tid("attendance-report-viewer")} input[type=date]`]); await h.holdUntil(0.35); await h.hover([`${tid("attendance-report-viewer")} select`]); await h.holdUntil(0.65); await h.hover([`${tid("attendance-export")} button`]); } },
      { voice: v(
        "Mühasibatlıq üçün rəsmi forma — N-1t. O, tabeldən özü doldurulur: hər əməkdaşın günləri, işlədiyi saatlar və ayın yekunu. Ay bitəndə bir düymə ilə bağlanır.",
        "Официальная форма для бухгалтерии — N-1t. Она заполняется из табеля сама: дни каждого сотрудника, отработанные часы и итог месяца. Когда месяц закончится, его закрывают одной кнопкой.",
        "The official form for accounting is N-1t. It fills itself from the timesheet: every employee's days, the hours worked and the month's total. When the month is over, one button closes it."),
        route: `${BASE}/reports?report=n1t`, ready: [tid("attendance-report-viewer")],
        do: async (p, l, h) => { await waitFor(p, `${tid("attendance-report-viewer")} table`, 15000); await h.hover([`${tid("attendance-report-viewer")} tbody tr >> nth=1`]); } },
      { voice: v(
        "«Kim az, kim çox işləyib» qrafikdəki saatları işlənmiş saatlarla müqayisə edir: mənfi rəqəm — adam az işləyib, müsbət — artıq. Ezamiyyət günü və giriş-çıxış qeydi olmayan uzaqdan iş günü norma üzrə sayılır, bu saatlar ayrıca sütundadır. Əlavə iş üçün ödəniş söhbəti faktla başlayır.",
        "«Кто недоработал, кто переработал» сравнивает часы по графику с отработанными: минус — человек недоработал, плюс — переработал. День командировки и удалённый день без отметок считаются по норме, эти часы стоят отдельным столбцом. Разговор об оплате переработки начинается с факта.",
        "«Who worked less, who worked more» compares the scheduled hours with the hours worked: a minus means the person worked less, a plus means more. A business trip day, and a remote day with no marks, count by the norm, and those hours stand in a column of their own. The talk about overtime pay starts from a fact."),
        route: `${BASE}/reports?report=balance`, ready: [tid("attendance-report-viewer")],
        do: async (p, l, h) => {
          const table = `${tid("attendance-report-viewer")} table`;
          const at = (name, column) => `${table} tbody tr:has-text('${name}') > * >> nth=${column}`;
          await waitFor(p, at("Sevda Cəfərova", 5), 15000);
          // The whole table in the frame: the rows the voice speaks about stand at its bottom.
          await centre(p, table);
          // Əməkdaş, Şöbə, Norma, İşlənib, Ezamiyyət, Uzaqdan iş, Fərq
          await h.hover([at("Fərid Abbasov", 6)]); await h.holdUntil(0.32);
          await h.hover([at("Vüsal Kərimov", 6)]); await h.holdUntil(0.45);
          await h.hover([at("Lalə Rzayeva", 4)]); await h.holdUntil(0.57);
          await h.hover([at("Sevda Cəfərova", 5)]); await h.holdUntil(0.7);
          await h.hover([`${table} thead th >> nth=5`]); } },
      { voice: v(
        "Rəhbər üçün — «Şöbələrin müqayisəsi»: hər şöbə bir sətirdə, neçə nəfər, işlənmiş saatlar, iştirak, gecikmələr. Hansı şöbəyə diqqət lazım olduğu dərhal görünür.",
        "Для руководителя — «Сравнение отделов»: каждый отдел одной строкой, сколько людей, отработанные часы, посещаемость, опоздания. Сразу видно, какому отделу нужно внимание.",
        "For the head of the company there is «Departments compared»: every department in one line, how many people, hours worked, attendance, late arrivals. You see at once which one needs attention."),
        route: `${BASE}/reports?report=teams`, ready: [tid("attendance-report-viewer")],
        do: async (p, l, h) => { await waitFor(p, `${tid("attendance-report-viewer")} table`, 15000); await h.hover([`${tid("attendance-report-viewer")} tbody tr >> nth=1`]); } },
      { voice: v(
        "Və «Kim nə istəyib, kim icazə verib» — bütün müraciətlər və qərarlar: kim istəyib, kim nə vaxt təsdiqləyib. Mübahisə yarananda cavab bu səhifədədir.",
        "И «Кто что просил и кто разрешил» — все заявки и решения: кто просил, кто и когда одобрил. Если возникнет спор, ответ на этой странице.",
        "And «Who asked for what, who approved» has every request and decision: who asked, who approved it and when. If there is ever a dispute, the answer is on this page."),
        route: `${BASE}/reports?report=decisions`, do: async (p, l, h) => { await waitFor(p, "main table, main li", 12000); await h.hover(["main table", "main li"]); } },
    ],
  },

  // ── Parametrlər ──────────────────────────────────────────────────────────
  "personnel-settings": {
    route: `${BASE}/settings`, title: v("Parametrlər", "Настройки", "Settings"),
    scenes: [
      { voice: v(
        "«Parametrlər» bir dəfə qurulur, sonra tabel özü işləyir. Kartlar mənasına görə bölünüb: iş günü, müraciətlər, gəliş qeydləri və giriş. Kartın üzərində indi nə qurulduğu yazılıb.",
        "«Настройки» задают один раз, дальше табель работает сам. Карточки разложены по смыслу: рабочий день, заявки, отметки прихода и доступ. На карточке написано, как настроено сейчас.",
        "«Settings» are made once, and then the timesheet runs by itself. The cards are grouped by meaning: the working day, requests, arrival marks and access. The card says how it is set now."),
        ready: [SETTING("hours")], do: async (p, l, h) => { await waitFor(p, SETTING("hours")); await h.hover([SETTING("hours")]); await h.holdUntil(0.55); await show(p, h, SETTING("access")); } },
      { voice: v(
        "Ən vacibi — «İş vaxtı». Gün doqquzda başlayır, altıda bitir, nahar bir saat. «Gecikmə güzəşti» on dəqiqədir: doqquz ona qədər gələn gecikmiş sayılmır.",
        "Самое важное — «Рабочее время». День начинается в девять, заканчивается в шесть, обед — час. Допуск на опоздание — десять минут: кто пришёл до девяти десяти, опоздавшим не считается.",
        "The most important one is «Working hours». The day starts at nine and ends at six, with an hour for lunch. The grace is ten minutes: whoever comes by ten past nine is not late."),
        do: async (p, l, h) => { await press(p, h, SETTING("hours")); await waitFor(p, "#attendance-start"); await h.hover(["#attendance-start"]); await h.holdUntil(0.45); await h.hover(["#attendance-lunch"]); await h.holdUntil(0.65); await h.hover(["#attendance-grace"]); } },
      { voice: v(
        "Qayda dəyişəndə onun başlayacağı tarixi seçirsiniz. Keçmiş günlər köhnə qayda ilə qalır, ona görə bağlanmış aylar pozulmur.",
        "Меняя правило, вы выбираете день, с которого оно действует. Прошедшие дни остаются по старому правилу, поэтому прошлые месяцы не портятся.",
        "When a rule changes, you choose the day it starts from. Past days keep the old rule, so earlier months are not spoiled."),
        do: async (p, l, h) => { await show(p, h, "#attendance-effective-from"); } },
      { voice: v(
        "«Bayramlar» — rəsmi bayram günlərini proqram özü təklif edir, siz təsdiqləyirsiniz. Şirkətin öz qeyri-iş gününü də buradan əlavə etmək olar. Bayram günü gəlməmə sayılmır.",
        "«Праздники» — официальные праздничные дни программа предлагает сама, вы подтверждаете. Здесь же можно добавить нерабочий день самой компании. Праздник прогулом не считается.",
        "«Holidays» — the program suggests the official holidays itself and you confirm them. The company's own day off can be added here too. A holiday is never counted as absence."),
        route: `${BASE}/settings?tab=holidays`, ready: [tid("attendance-calendar-day")],
        do: async (p, l, h) => { await waitFor(p, "#attendance-calendar-date"); await show(p, h, tid("attendance-calendar-official")); await h.holdUntil(0.5); await show(p, h, "#attendance-calendar-date"); await h.holdUntil(0.78); await show(p, h, tid("attendance-calendar-day")); } },
      { voice: v(
        "«Tabeldəki hərflər» — tabeldə hər hərfin nə demək olduğu. Öz növünüzü əlavə edə bilərsiniz: məsələn, evdən iş və ya təlim günü.",
        "«Буквы в табеле» — что значит каждая буква. Можно добавить свой вид дня: например, работа из дома или день обучения.",
        "«Timesheet letters» say what each letter means. You can add a kind of day of your own: working from home, for example, or a training day."),
        route: `${BASE}/settings?tab=day-kinds`, ready: [tid("attendance-day-kinds")],
        do: async (p, l, h) => { await waitFor(p, `${tid("attendance-day-kinds")} li`); await show(p, h, `${tid("attendance-day-kinds")} li >> nth=1`); } },
      { voice: v(
        "«Davamiyyət xatırlatmaları»: əməkdaş gəlişi qeyd etməyi unudubsa, telefonuna xatırlatma gedir, gecikmə barədə isə rəhbər xəbər tutur. Hər birini ayrıca yandırırsınız.",
        "«Напоминания об отметках»: если сотрудник забыл отметить приход, ему придёт напоминание в телефон, а об опоздании узнает руководитель. Каждое включается отдельно.",
        "«Attendance reminders»: if an employee forgets to mark their arrival, a reminder comes to their phone, and the manager hears about a late one. Each is turned on separately."),
        route: `${BASE}/settings?tab=reminders`, do: async (p, l, h) => { await waitFor(p, "main [role=switch], main input", 12000); await h.hover(["main [role=switch]", "main input"]); } },
      { voice: v(
        "«Müraciət qaydaları» — ayda neçə dəfə və neçə saat icazə istəmək olar. Limit bitəndə tətbiq bunu əməkdaşa özü deyir, siz hər dəfə saymırsınız.",
        "«Правила заявок» — сколько раз и сколько часов в месяц можно отпрашиваться. Когда лимит кончился, приложение само скажет это сотруднику, и вам не нужно каждый раз считать.",
        "«Request rules» — how many times and for how many hours a month a person may ask for time off. When the limit is used up, the app tells the employee itself, so you do not have to count."),
        route: `${BASE}/settings?tab=requests`, do: async (p, l, h) => { await waitFor(p, "main input", 12000); await h.hover(["main input"]); } },
      { voice: v(
        "«Tabeli kim görür» — kadrlar əməkdaşına bütün şirkətin tabelini açırsınız. Rəhbərlər isə onsuz da yalnız öz komandasını görür. Bununla qurulma bitdi: qalanını tabel özü edir.",
        "«Кто видит табель» — здесь кадровику открывают табель всей компании. Руководители и так видят только свою команду. На этом настройка закончена: остальное табель делает сам.",
        "«Who sees the timesheet» — here you open the whole company's timesheet to an HR employee. Managers see only their own team anyway. That is all the setting up: the timesheet does the rest."),
        route: `${BASE}/settings?tab=access`, ready: [tid("attendance-hr-access")],
        do: async (p, l, h) => { await waitFor(p, tid("attendance-hr-access")); await h.hover([`${tid("attendance-hr-access")} li:has-text('Aydan')`]); } },
    ],
  },
};
