/**
 * «Analytics» (owner 2026-12-25: «Снять уроки»): the company's page, the sales report, a report built by steps, and what is
 * done with it afterwards. Recorded on a stand with a made-up furniture workshop (scripts/help-video/analytics-film-seed.ts).
 *
 * Every figure is counted by the application and the report is really saved: seed again before every take.
 */
import { button, lift, press, quoted, say, show, v, waitFor, write } from "./events-surveys.mjs";

const T = (id) => `main [data-testid='${id}']`;
const PRESSED = (l, key, inside = T("report-step")) => `${inside} button:text-is(${quoted(say(l, key))})`;
const RECORDS = "[data-testid='home-records']";
const GOODS = v("Məhsul", "Товар", "Product");
const KITCHEN = v("Mətbəx", "Кухня", "Kitchen");
const TILE = (entity) => `main [data-tile='${entity}'] >> nth=-1`;
/** A ready question and a section may carry the same tile name: a question is found by its words. */
const QUESTION = (l, key) => `main button[data-tile]:has-text(${quoted(say(l, `reportSteps.${key}`))})`;

export default {
  // ── 1. Şirkətin göstəriciləri ─────────────────────────────────
  analytics: {
    route: "/reports", title: v("Şirkətin göstəriciləri", "Показатели компании", "The Company's Figures"),
    scenes: [
      {
        ready: T("home-main"),
        voice: v(
          "Bu səhifə bütün şirkəti göstərir. Yuxarıdakı cümlə ən vacib olanı deyir: bu ay nə qədər pul daxil olub və əvvəlki dövrdən nə qədər fərqlənir.",
          "Эта страница показывает всю компанию. Фраза наверху говорит самое важное: сколько денег пришло в этом месяце и насколько это отличается от прошлого периода.",
          "This page shows the whole company. The sentence at the top says what matters most: how much money came in this month, and how that differs from the period before."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.moveTo([`${T("home-main")} h2`]); },
      },
      {
        voice: v(
          "Hər rəqəmin yanında əvvəlki dövrün eyni günləri durur. Ay hələ bitməyibsə də, müqayisə düzgündür.",
          "Рядом с каждой цифрой стоят те же дни прошлого периода. Поэтому сравнение верное, даже если месяц ещё не закончился.",
          "Next to each figure stand the same days of the period before. So the comparison is fair even when the month is not over yet."),
        do: async (p, l, h) => { await h.moveTo([`${T("home-main")} [data-figure] >> nth=0`]); await h.holdUntil(0.6); await h.moveTo([`${T("home-main")} [data-figure] >> nth=2`]); },
      },
      {
        voice: v(
          "Rəqəmə basın. Sağda onun arxasındakı qeydlər açılır: hansı sövdələşmələr, kimin və nə vaxt. Hər sətir öz kartını açır.",
          "Нажмите на цифру. Справа откроются записи, из которых она сложилась: какие сделки, чьи и когда. Каждая строка открывает свою карточку.",
          "Press a figure. The records behind it open on the right: which deals, whose they are and when. Each line opens its own card."),
        do: async (p, l, h) => {
          await press(p, h, `${T("home-main")} [data-figure='wonSum']`);
          await waitFor(p, `${RECORDS} li`);
          await h.holdUntil(0.6);
          await h.moveTo([`${RECORDS} li >> nth=1`]);
        },
      },
      {
        voice: v(
          "Dövrü yuxarıda dəyişin: həftə, ay, rüb və ya il. Bütün səhifə yenidən hesablanır.",
          "Период меняется наверху: неделя, месяц, квартал или год. Вся страница пересчитывается.",
          "Change the period at the top: a week, a month, a quarter or a year. The whole page is counted again."),
        do: async (p, l, h) => {
          await press(p, h, `${RECORDS} button:has-text(${quoted(say(l, "analyticsHome.close"))})`);
          await h.holdUntil(0.25);
          await press(p, h, button(l, "analyticsHome.period.quarter"));
          await h.holdUntil(0.82);
          await press(p, h, button(l, "analyticsHome.period.month"));
        },
      },
      {
        voice: v(
          "«Nə dəyişib» bölməsi ən böyük dəyişiklikləri və onların kimdə olduğunu yazır. Səbəbi proqram uydurmur, yalnız qeydlərdəki faktı göstərir.",
          "Блок «Что изменилось» пишет о самых больших переменах и о том, у кого они произошли. Причин программа не придумывает: только факты из записей.",
          "The block about what changed names the biggest changes and whose they are. The program does not invent reasons: it shows only facts from the records."),
        do: async (p, l, h) => { await lift(p, h, T("home-changed")); await h.holdUntil(0.3); await h.moveTo([`${T("home-changed")} li >> nth=0`]); await h.holdUntil(0.65); await h.moveTo([`${T("home-changed")} li >> nth=1`]); },
      },
      {
        voice: v(
          "Aşağıda hər bölmənin öz bloku var: pul, satış, müştərilər, komanda, insanlar. Yalnız sizə açıq olan bölmələr görünür.",
          "Ниже у каждого раздела свой блок: деньги, продажи, клиенты, команда, люди. Видны только те разделы, которые вам открыты.",
          "Below, each section has its own block: money, sales, customers, team, people. You see only the sections that are open to you."),
        do: async (p, l, h) => { await lift(p, h, "main [data-block='money']"); await h.holdUntil(0.35); await h.moveTo(["main [data-row='overdueDebt']"]); await h.holdUntil(0.7); await h.moveTo(["main [data-row='newCustomers']"]); },
      },
      {
        // «People» (2026-12-27): only a company that keeps its staff here has the block.
        voice: v(
          "«İnsanlar» bloku kadrlar haqqındadır: neçə nəfər işləyir, kim işə gəlib, kim çıxıb, neçə gecikmə olub. Rəqəmə basın, adlar açılacaq. Aşağıdakı düymə isə bütün təfərrüatı göstərir.",
          "Блок «Люди» — о кадрах: сколько человек работает, кто пришёл, кто ушёл, сколько было опозданий. Нажмите на цифру, и откроются имена. А кнопка внизу покажет все подробности.",
          "The block about people is your staff: how many work here, who joined, who left, and how often somebody was late. Press a figure, and the names open. The button below shows all the details."),
        do: async (p, l, h) => {
          await lift(p, h, "main [data-block='people']");
          await h.holdUntil(0.14);
          await h.moveTo(["main [data-row='staffWorking']"]);
          await h.holdUntil(0.26);
          await h.moveTo(["main [data-row='staffJoined']"]);
          await h.holdUntil(0.42);
          await press(p, h, "main [data-row='staffLate']");
          await waitFor(p, `${RECORDS} li`);
          await h.holdUntil(0.62);
          await h.moveTo([`${RECORDS} li >> nth=0`]);
          await h.holdUntil(0.78);
          await press(p, h, `${RECORDS} button:has-text(${quoted(say(l, "analyticsHome.close"))})`);
          await h.moveTo([`main [data-block='people'] a:has-text(${quoted(say(l, "analyticsHome.peopleDetails"))})`]);
        },
      },
      {
        voice: v(
          "Sonda sual verin. Hazır suala basın, cavab dərhal hesablanır. Onu hər həftə e-poçtunuza da göndərə bilərsiniz.",
          "В конце можно задать вопрос. Нажмите готовый, и ответ посчитается сразу. Его можно присылать себе на почту каждую неделю.",
          "At the end you can ask a question. Press a ready one, and the answer is counted at once. You can also have it e-mailed to you every week."),
        do: async (p, l, h) => {
          await lift(p, h, "main section[aria-labelledby='home-ask']");
          await press(p, h, `main section[aria-labelledby='home-ask'] button:has-text(${quoted(say(l, "analyticsHome.ask.managers"))})`);
          await waitFor(p, `${T("home-answer")} li`);
          await h.holdUntil(0.75);
          await show(p, h, `${T("home-answer")} button`);
        },
      },
    ],
  },

  // ── 2. Satış hesabatı ─────────────────────────────────
  reports: {
    route: "/reports/sales", title: v("Satış hesabatı", "Отчёт по продажам", "The Sales Report"),
    scenes: [
      {
        ready: "main [data-tour-id='reports-pipeline-funnel']",
        voice: v(
          "Satış hesabatı satışı daha ətraflı göstərir. Birinci blokda qazanılan məbləğ, aktiv müqavilələr və hələ açıq olan sövdələşmələr var.",
          "Отчёт по продажам показывает продажи подробнее. В первом блоке — сколько выиграно, сколько стоят действующие договоры и ещё открытые сделки.",
          "The sales report shows sales in more detail. The first block holds the amount won, the active contracts and the deals that are still open."),
        do: async (p, l, h) => { await lift(p, h, "main [data-tour-id='reports-pipeline-funnel']"); await h.holdUntil(0.4); await h.moveTo(["main [data-tour-id='reports-pipeline-funnel'] .text-green-600"]); },
      },
      {
        voice: v(
          "Yanında sövdələşmələr mərhələlərə görə bölünüb: hər mərhələdə neçə sövdələşmə var və hansı məbləğdədir.",
          "Рядом сделки разложены по этапам: сколько их на каждом этапе и на какую сумму.",
          "Beside it, the deals are laid out by stage: how many there are on each stage, and for what amount."),
        do: async (p, l, h) => { await h.moveTo([`main h3:has-text(${quoted(say(l, "reports.dealsPipeline"))}), main :text-is(${quoted(say(l, "reports.dealsPipeline"))})`]); },
      },
      {
        voice: v(
          "Satış proqnozunda keçmiş aylar real satışdır. Qarşıdakı aylar isə açıq sövdələşmələrdən gözləniləndir: məbləğ vurulsun ehtimal.",
          "В прогнозе прошлые месяцы — это настоящие продажи. А будущие — то, что ожидается по открытым сделкам: сумма, умноженная на вероятность.",
          "In the forecast, past months are real sales. The months ahead are what open deals should bring: the amount multiplied by its probability."),
        do: async (p, l, h) => { await lift(p, h, "main [data-tour-id='reports-forecast']"); await h.holdUntil(0.4); await h.moveTo(["main [data-tour-id='reports-forecast']"]); },
      },
    ],
  },

  // ── 3. Hesabatı addımlarla qurmaq ─────────────────────────────────
  "report-builder": {
    route: "/reports/builder", title: v("Hesabatı addımlarla qurmaq", "Собрать отчёт по шагам", "Build a Report Step by Step"),
    posterAfterScene: 5,
    scenes: [
      {
        ready: TILE("deals"),
        voice: v(
          "Hesabatı burada özünüz qurursunuz. Ən asan yol hazır sualdır. «Bu ay kim daha çox satıb?» sualına basaq.",
          "Здесь вы собираете отчёт сами. Проще всего начать с готового вопроса. Нажмём «Кто больше продал в этом месяце?».",
          "Here you build a report yourself. The easiest start is a ready question. Let's press the one that asks who sold the most this month."),
        do: async (p, l, h) => { await h.holdUntil(0.6); await press(p, h, QUESTION(l, "bestSeller")); await waitFor(p, T("report-total")); },
      },
      {
        voice: v(
          "Cavab hazırdır: menecerlər və hər birinin satışı. Yuxarıdakı cümlə hesabatın nəyi saydığını deyir.",
          "Ответ готов: менеджеры и продажи каждого. Фраза наверху говорит, что именно посчитано.",
          "The answer is ready: the managers and how much each of them sold. The sentence above it says exactly what was counted."),
        do: async (p, l, h) => { await h.moveTo([`${T("report-result")} li >> nth=0`]); await h.holdUntil(0.55); await h.moveTo([T("report-sentence")]); },
      },
      {
        voice: v(
          "İndi öz hesabatımızı quraq. Qayıdaq və bölmə seçək: sövdələşmələr.",
          "Теперь соберём свой отчёт. Вернёмся и выберем раздел: сделки.",
          "Now let's build a report of our own. We go back to the start and choose a section: deals."),
        do: async (p, l, h) => {
          await press(p, h, button(l, "reportBuilder.allReports"));
          await waitFor(p, TILE("deals"));
          await h.holdUntil(0.6);
          await press(p, h, TILE("deals"));
          await waitFor(p, T("report-step"));
        },
      },
      {
        voice: v(
          "Nəyi sayırıq? Məbləği. Nə üzrə bölürük? Şirkətin öz sahəsi də buradadır. «Məhsul» seçək və hansı məhsulun daha çox satıldığını görək.",
          "Что считаем? Сумму. Ниже выбираем, как её разделить. Здесь есть и собственные поля компании. Выберем «Товар» и увидим, что продаётся лучше.",
          "What do we count? The amount. Divided by what? The company's own fields are here too. Let's choose the product and see which one sells best."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await h.moveTo([`${T("report-step")} button[aria-pressed='true'] >> nth=0`]); await h.holdUntil(0.55); await press(p, h, `${T("report-step")} button:has-text(${quoted(GOODS[l])})`); },
      },
      {
        voice: v(
          "«Davam et» basın. Dövrü seçin: bu il. Şərt də qoymaq olar, məsələn, yalnız qazanılmış sövdələşmələr.",
          "Нажмите «Дальше». Выберите период: этот год. Можно поставить и условие, например только выигранные сделки.",
          "Press the «Next» button. Choose the period: this year. You can add a condition as well, for example only the deals that were won."),
        do: async (p, l, h) => {
          await press(p, h, PRESSED(l, "reportSteps.next"));
          await h.holdUntil(0.32);
          await press(p, h, PRESSED(l, "reportSteps.period.this_year"));
          await h.holdUntil(0.7);
          await press(p, h, `${T("report-step")} [data-condition='stage'] button >> nth=-1`);
        },
      },
      {
        voice: v(
          "Nəticə hər basışdan sonra yenilənir. Görünüşü dəyişin: zolaq, sütun və ya cədvəl.",
          "Результат обновляется после каждого нажатия. Вид можно сменить: полосы, столбцы или таблица.",
          "The result is counted again after every press. You can change how it looks, too: bars, columns or a plain table."),
        do: async (p, l, h) => { await h.holdUntil(0.45); await press(p, h, PRESSED(l, "reportSteps.columns", T("report-result"))); await h.holdUntil(0.78); await press(p, h, PRESSED(l, "reportSteps.table", T("report-result"))); },
      },
      {
        voice: v(
          "Nəyisə dəyişmək istəyirsiniz? Cümlədə altından xətt çəkilmiş sözə basın, lazım olan addım özü açılacaq.",
          "Хотите что-то поменять? Нажмите в фразе на подчёркнутое слово, и нужный шаг откроется сам.",
          "Want to change something? Press an underlined word in the sentence, and the step you need opens by itself."),
        do: async (p, l, h) => { await h.moveTo([`${T("report-sentence")} button >> nth=1`]); await h.holdUntil(0.6); await press(p, h, `${T("report-sentence")} button >> nth=1`); },
      },
    ],
  },

  // ── 4. Saxlamaq, poçta göndərmək, cədvəl ─────────────────────────────────
  "report-builder-table": {
    route: "/reports/builder", title: v("Hesabatı saxlamaq və cədvəl qurmaq", "Сохранить отчёт и собрать таблицу", "Save a Report and Build a Table"),
    posterAfterScene: 5,
    scenes: [
      {
        ready: TILE("deals"),
        voice: v(
          "Lazımlı hesabatı hər dəfə yenidən qurmaq lazım deyil. «Müştərilər haradan gəlir?» hesabatını açaq və saxlayaq.",
          "Нужный отчёт не придётся собирать каждый раз заново. Откроем «Откуда приходят клиенты?» и сохраним его.",
          "You do not have to build a useful report again every time. Let's open the one about where customers come from, and save it."),
        do: async (p, l, h) => { await h.holdUntil(0.5); await press(p, h, QUESTION(l, "whereFrom")); await waitFor(p, T("report-total")); },
      },
      {
        voice: v(
          "«Hesabatı saxla» basın, adını yazın və təsdiqləyin. O, siyahıda qalacaq və hər açanda təzə rəqəmləri göstərəcək.",
          "Нажмите «Сохранить отчёт», напишите название и подтвердите. Он останется в списке и при каждом открытии покажет свежие цифры.",
          "Press the «Save report» button, write a name and confirm. It stays in the list and shows fresh figures every time you open it."),
        do: async (p, l, h) => {
          await press(p, h, button(l, "reportSteps.save", T("report-result")));
          await write(p, h, "#step-report-name", v("Müştərilərin mənbəyi", "Источники клиентов", "Sources of customers")[l], 0.5);
          await press(p, h, `${T("report-result")} form button[type='submit']`);
        },
      },
      {
        voice: v(
          "İstəsəniz, hesabat e-poçtunuza özü gəlsin. «E-poçtuma göndər» basın və seçin: hər gün, hər həftə və ya hər ay. Məktub səhər gəlir.",
          "Отчёт может приходить на почту сам. Нажмите «Присылать на почту» и выберите: каждый день, неделю или месяц. Письмо приходит утром.",
          "The report can also come to your e-mail by itself. Press the «E-mail it to me» button and choose: every day, week or month. The letter comes in the morning."),
        do: async (p, l, h) => { await h.holdUntil(0.25); await press(p, h, button(l, "reportSteps.mail", T("report-result"))); await h.holdUntil(0.7); await press(p, h, PRESSED(l, "reportSteps.weekly", T("report-result"))); },
      },
      {
        voice: v(
          "Bütün hesabatlara qayıdaq. Saxlanmış hesabat siyahıdadır, yanında nə vaxt göndərildiyi yazılıb. «Aç» onu yenidən açır.",
          "Вернёмся ко всем отчётам. Сохранённый отчёт уже в списке, рядом написано, как часто он уходит. «Открыть» откроет его снова.",
          "Let's go back to all the reports. The saved one is in the list, with a note of how often it is sent. The «Open» button opens it again."),
        do: async (p, l, h) => { await press(p, h, button(l, "reportBuilder.allReports")); await waitFor(p, `${T("saved-reports")} li`); await show(p, h, `${T("saved-reports")} li >> nth=0`); await h.holdUntil(0.75); await h.moveTo([`${T("saved-reports")} li button >> nth=0`]); },
      },
      {
        voice: v(
          "Daha dəqiq siyahı lazımdırsa, «Cədvəl qur» basın. Burada bölməni və sütunları özünüz seçirsiniz.",
          "Нужен более точный список? Нажмите «Собрать таблицу». Здесь вы сами выбираете раздел и столбцы.",
          "Need a more exact list? Press the «Build a table» button. Here you choose the section and the columns yourself."),
        do: async (p, l, h) => {
          await press(p, h, button(l, "reportSteps.ownTable"));
          await waitFor(p, "main select");
          await h.holdUntil(0.6);
          await press(p, h, `main button:text-is(${quoted(GOODS[l])})`);
        },
      },
      {
        voice: v(
          "Şərt əlavə edin: məsələn, yalnız mətbəx sifarişləri. Cədvəl dərhal dəyişir. Onu da saxlamaq və Excel-ə yükləmək olar.",
          "Добавьте условие, например только заказы на кухни. Таблица сразу изменится. Её тоже можно сохранить и выгрузить в Excel.",
          "Add a condition, for example only the kitchen orders. The table changes at once. It can be saved as well, and downloaded to Excel."),
        do: async (p, l, h) => {
          await press(p, h, `main button:text-is(${quoted(say(l, "reportBuilder.add"))})`);
          await p.locator("main select >> nth=1").selectOption("own:goods", { timeout: 4000 }).catch(() => console.log("    ! not on the screen: the condition's field"));
          await h.moveTo(["main select >> nth=1"]);
          const value = `main select[aria-label=${quoted(say(l, "reportBuilder.valuePlaceholder"))}]`;
          await waitFor(p, value);
          await h.moveTo([value]);
          await p.locator(value).selectOption(KITCHEN[l], { timeout: 4000 }).catch(() => console.log("    ! not on the screen: the condition's value"));
          await h.holdUntil(0.82);
          await h.moveTo([button(l, "reportBuilder.export")]);
        },
      },
    ],
  },
};
