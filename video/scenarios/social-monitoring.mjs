/**
 * «Sosial Monitorinq» (owner 2026-12-26: «Давай» to films of the new screens): five films, one for each section. Recorded on
 * a stand with a made-up maker of tea and sweets (scripts/help-video/social-monitoring-film-seed.ts), nothing sent or searched
 * outside (social-monitoring-film-net.cjs). «ИИ» is spelled out: the voice says the letters as «и».
 *
 * Every press is really done: a post is answered, a task given, a brand saved. Seed again before every film.
 */
import { lift, press, show, waitFor, write } from "./events-surveys.mjs";

const T = (id) => `main [data-testid='${id}']`;
const view = (name) => `/social-monitoring?scope=all&view=${name}`;
const say = (az, ru, en) => ({ az, ru, en });
const CARD = `${T("finding")} >> nth=0`;

export default {
  // ── 1. Panel ─────────────────────────────────
  "social-monitoring": {
    route: view("overview"), title: { az: "Sosial Monitorinq: Panel", ru: "Соцмониторинг: Панель", en: "Social Monitoring: Panel" },
    scenes: [
      {
        ready: T("panel-step"),
        voice: say("Bu səhifə brendiniz haqqında nə yazıldığını göstərir. Ən yuxarıda əsas addım durur: qərar gözləyən narazı yazı.",
          "На этой странице видно, что пишут о вашем бренде. Вверху стоит главное дело: негативная запись, которая ждёт решения.",
          "This page shows what is written about your brand. The main step stands at the top: an unhappy post that waits for a decision."),
        do: async (p, l, h) => { await h.holdUntil(0.4); await h.moveTo([`${T("panel-step")} h2`]); },
      },
      {
        voice: say("Sağda insanların nə düşündüyü yazılıb: narazılar, neytral yazılar və razı qalanlar. Aşağıdakı cümlə narazıları əvvəlki yeddi günlə müqayisə edir.",
          "Справа видно, что думают люди: недовольные, нейтральные и довольные записи. Фраза ниже сравнивает недовольных с прошлыми семью днями.",
          "On the right is what people think: unhappy, neutral and happy posts. The sentence below compares the unhappy ones with the seven days before."),
        do: async (p, l, h) => { await h.holdUntil(0.15); await h.moveTo([T("tone-bad")]); await h.holdUntil(0.45); await h.moveTo([T("tone-good")]); await h.holdUntil(0.65); await h.moveTo([T("panel-before")]); },
      },
      {
        voice: say("Sarı zolaq harada axtarılmadığını deyir. Orada yazı görünməməsi heç nə yazılmayıb demək deyil.",
          "Жёлтая полоса говорит, где мы сейчас не ищем. Если записей оттуда нет, это не значит, что там ничего не написали.",
          "The yellow strip says where we are not looking now. No posts from there does not mean that nothing was written."),
        do: async (p, l, h) => { await show(p, h, T("panel-silent")); },
      },
      {
        voice: say("«Harada yazırlar» hissəsində hər yerin öz rəqəmi var: neçə yazı tapılıb və neçəsi narazıdır.",
          "В части «Где пишут» у каждого места своя цифра: сколько записей найдено и сколько из них недовольных.",
          "In «Where they write» each place has its own figure: how many posts were found and how many of them are unhappy."),
        do: async (p, l, h) => { await show(p, h, T("place-instagram")); await h.holdUntil(0.6); await h.moveTo([T("place-tiktok")]); },
      },
      {
        voice: say("Sütunlar günləri göstərir, qırmızı hissə narazılardır. Yanında narazıların ən çox təkrar etdiyi sözlər durur.",
          "Столбцы показывают дни, красная часть это недовольные. Рядом слова, которые недовольные повторяют чаще всего.",
          "The bars show the days, the red part is the unhappy posts. Beside them are the words the unhappy repeat most."),
        do: async (p, l, h) => { await lift(p, h, `main h2:has-text("${{ az: "Günlər üzrə", ru: "По дням", en: "By day" }[l]}")`); await h.moveTo([`${T("panel-day")} >> nth=-1`]); await h.holdUntil(0.6); await h.moveTo([`${T("panel-topic")} >> nth=0`]); },
      },
      {
        voice: say("İstənilən rəqəmə və ya sözə basın. Məhz həmin yazılar açılacaq.",
          "Нажмите на любую цифру или слово. Откроются именно эти записи.",
          "Press any figure or word. Exactly those posts will open."),
        do: async (p, l, h) => { await h.holdUntil(0.35); await press(p, h, `${T("panel-topic")} >> nth=0`); await waitFor(p, T("findings-filter")); },
      },
    ],
  },

  // ── 2. Tapıntılar ─────────────────────────────────
  "social-monitoring-findings": {
    route: view("mentions"), title: { az: "Tapıntılar: yazıya qərar vermək", ru: "Находки: что делать с записью", en: "Findings: Decide on a Post" },
    scenes: [
      {
        ready: CARD,
        voice: say("Tapılan yazılar burada toplanır. Əvvəlcə baxılmamışlar görünür, narazılar ən yuxarıdadır. Hər bölmənin yanında yazıların sayı var.",
          "Найденные записи собираются здесь. Сначала видны неразобранные, недовольные стоят первыми. Рядом с каждым разделом написано число записей.",
          "The posts we find are collected here. Those not reviewed come first, with the unhappy ones on top. Each shelf shows how many posts it holds."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.moveTo([T("shelf-new")]); await h.holdUntil(0.75); await h.moveTo([T("shelf-done")]); },
      },
      {
        voice: say("Hər yazıda kimin, harada və nə vaxt yazdığı göstərilir. Brendinizin adı mətndə rənglənir.",
          "В каждой записи видно, кто, где и когда её написал. Название вашего бренда в тексте выделено цветом.",
          "Each post shows who wrote it, where and when. The name of your brand is highlighted in the text."),
        do: async (p, l, h) => { await show(p, h, `${CARD} >> [data-testid='finding-text']`); },
      },
      {
        voice: say("«Qərar ver» düyməsini basın. Cavab hazırlamaq, tapşırıq vermək və ya yazını dəstəyə ötürmək olar.",
          "Нажмите «Решить». Можно подготовить ответ, поручить запись коллеге или передать её в поддержку.",
          "Press «Decide». You can prepare a reply, give the post to a colleague or pass it to support."),
        do: async (p, l, h) => { await press(p, h, `${CARD} >> [data-testid='finding-toggle']`); await h.holdUntil(0.45); await h.moveTo([T("act-reply")]); await h.holdUntil(0.65); await h.moveTo([T("act-task")]); await h.holdUntil(0.82); await h.moveTo([T("act-ticket")]); },
      },
      {
        voice: say("«Cavab hazırla» basın: mətni süni intellekt yazır. Onu düzəldin, kopyalayın və paylaşımın altında özünüz göndərin. Proqram özü heç nə yazmır.",
          "Нажмите «Подготовить ответ»: текст напишет искусственный интеллект. Поправьте его, скопируйте и сами отправьте под записью. Программа ничего не пишет за вас.",
          "Press «Prepare a reply»: the text is written by artificial intelligence. Correct it, copy it and post it yourself. The program never writes for you."),
        do: async (p, l, h) => { await press(p, h, T("act-reply")); await waitFor(p, `${T("reply-done")}:enabled`); await h.holdUntil(0.4); await show(p, h, T("reply-text")); },
      },
      {
        voice: say("Cavabı göndərəndən sonra «Cavab yazdım» basın. Yazı baxılmışlar bölməsinə keçir.",
          "Когда ответ отправлен, нажмите «Ответ написан». Запись перейдёт к разобранным.",
          "Once the reply is posted, press «I have replied». The post moves to the reviewed ones."),
        do: async (p, l, h) => { await h.holdUntil(0.25); await press(p, h, T("reply-done")); await h.holdUntil(0.75); await h.moveTo([T("shelf-done")]); },
      },
      {
        voice: say("Növbəti yazını həmkarımıza tapşıraq. «Tapşırıq ver» basın və adı seçin. İş bitənə qədər yazı «İşdədir» bölməsində qalır.",
          "Следующую запись отдадим коллеге. Нажмите «Поручить» и выберите имя. Пока дело не закончено, запись стоит в разделе «В работе».",
          "Let us give the next post to a colleague. Press «Give to a colleague» and choose a name. Until the work is done, the post stays in «In progress»."),
        do: async (p, l, h) => { await press(p, h, `${CARD} >> [data-testid='finding-toggle']`); await press(p, h, T("act-task")); await waitFor(p, T("task-person")); await press(p, h, `${T("task-person")} >> nth=0`); await h.holdUntil(0.7); await show(p, h, T("shelf-work")); },
      },
      {
        voice: say("Narazı olmayan yazıları bir düymə ilə bağlamaq olar. Narazılara o toxunmur.",
          "Спокойные записи можно закрыть одной кнопкой. Недовольных она не трогает.",
          "Calm posts can be closed with one button. It does not touch the unhappy ones."),
        do: async (p, l, h) => { await press(p, h, T("shelf-new")); await waitFor(p, T("all-calm-seen")); await press(p, h, T("all-calm-seen")); },
      },
    ],
  },

  // ── 3. Brendlər ─────────────────────────────────
  "social-monitoring-brands": {
    route: "/social-monitoring?view=monitors", title: { az: "Brendlər: kimi və harada axtarırıq", ru: "Бренды: кого и где ищем", en: "Brands: Whom We Look for and Where" },
    posterAfterScene: 2,
    scenes: [
      {
        ready: T("brands-list"),
        voice: say("Burada izlədiyiniz brendlər durur. Hər birində son yeddi günün yazıları görünür. Brendi açaq.",
          "Здесь стоят бренды, за которыми вы следите. У каждого видны записи за последние семь дней. Откроем бренд.",
          "Here are the brands you follow. Each one shows its posts of the last seven days. Let us open a brand."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.moveTo([`${T("brand-week")} >> nth=0`]); await h.holdUntil(0.75); await press(p, h, `${T("brand-open")} >> nth=0`); },
      },
      {
        ready: T("brand-editor"),
        voice: say("İnsanlar adı fərqli yazır: Azərbaycan hərfləri olmadan, rusca, bitişik. Başqa yazılışı yazın və «Əlavə et» basın.",
          "Люди пишут название по-разному: без азербайджанских букв, по-русски, слитно. Впишите другое написание и нажмите «Добавить».",
          "People write the name in different ways: without Azerbaijani letters, in Russian, as one word. Type another spelling and press «Add»."),
        do: async (p, l, h) => { await show(p, h, T("words")); await h.holdUntil(0.4); await write(p, h, T("type-words"), "Numune Cay", 0.75); await press(p, h, T("add-words")); },
      },
      {
        voice: say("Oxşar, amma sizə aid olmayan sözləri «Bunlar sizin haqda deyil» siyahısına yazın. Bu sözlər olan yeni yazılar göstərilmir.",
          "Похожие слова, которые к вам не относятся, впишите в список «Это не о вас». Новые записи с этими словами показываться не будут.",
          "Put similar words that have nothing to do with you on the list «Not about you». New posts with these words will not be shown."),
        do: async (p, l, h) => { await write(p, h, T("type-not"), "çay dəsgahı", 0.5); await press(p, h, T("add-not")); },
      },
      {
        voice: say("Sağda harada axtarılacağını seçirsiniz. Hər yerin altında indi axtarılıb-axtarılmadığı yazılıb.",
          "Справа вы выбираете, где искать. Под каждым местом написано, ищем ли мы там сейчас.",
          "On the right you choose where to look. Under each place it says whether we are looking there now."),
        do: async (p, l, h) => { await show(p, h, T("place-instagram")); await h.holdUntil(0.6); await h.moveTo([T("place-youtube")]); },
      },
      {
        voice: say("Paylaşımların altındakı şərhlərin axtarışı ödənişlidir. Siz özünüz yandırmasanız, o işləmir.",
          "Поиск по комментариям под записями платный. Пока вы сами его не включите, он не работает.",
          "Searching the comments under posts costs money. It does not run until you switch it on yourself."),
        do: async (p, l, h) => { await show(p, h, T("comments-price")); },
      },
      {
        voice: say("Sonda «Yadda saxla» basın. Növbəti axtarış yeni sözlərlə gedəcək.",
          "В конце нажмите «Сохранить». Следующий поиск пойдёт уже с новыми словами.",
          "At the end press «Save». The next search will use the new words."),
        do: async (p, l, h) => { await press(p, h, T("brand-save")); },
      },
      {
        voice: say("Brendi müvəqqəti dayandırmaq lazımdırsa, yuxarıda «Dayandır» düyməsi var. Tapılan yazılar yerində qalır.",
          "Если бренд нужно ненадолго остановить, вверху есть кнопка «Остановить». Найденные записи останутся на месте.",
          "If a brand has to rest for a while, there is a «Stop» button at the top. The posts already found stay where they are."),
        do: async (p, l, h) => { await show(p, h, T("brand-turn")); },
      },
    ],
  },

  // ── 4. Hesabat ─────────────────────────────────
  "social-monitoring-report": {
    route: view("reports"), title: { az: "Hesabat: PDF və həftəlik məktub", ru: "Отчёт: PDF и письмо раз в неделю", en: "Report: PDF and a Weekly Letter" },
    scenes: [
      {
        ready: T("report-sheet"),
        voice: say("Solda brendi və dövrü seçin: son günləri, ya da öz tarixlərinizi. Sağda nəticə dərhal görünür. Son on dörd günü götürək.",
          "Слева выберите бренд и период: последние дни или свои даты. Справа сразу видно, что получилось. Возьмём последние четырнадцать дней.",
          "On the left choose the brand and the period: the last days or your own dates. The result is on the right at once. Let us take the last fourteen days."),
        do: async (p, l, h) => { await h.holdUntil(0.25); await h.moveTo([T("report-from")]); await h.holdUntil(0.75); await press(p, h, T("days-14")); },
      },
      {
        voice: say("Vərəq ən vacibi ilə başlayır: neçə yazı tapılıb və neçəsi mənfidir. Rəqəmə basanda həmin yazılar açılır.",
          "Отчёт начинается с главного: сколько записей найдено и сколько из них негативных. Нажмите на цифру, и откроются эти записи.",
          "The report starts with the main thing: how many posts were found and how many are negative. Press a figure and those posts open."),
        do: async (p, l, h) => { await h.moveTo([T("report-lead")]); await h.holdUntil(0.6); await h.moveTo([T("report-bad")]); },
      },
      {
        voice: say("Sonra günlər üzrə qrafik və yazıldığı yerlər gəlir, qırmızı hissə mənfilərdir. Ən aşağıda diqqət tələb edən yazılar və onlara verilən qərarlar durur.",
          "Дальше идут график по дням и места, где писали, красная часть это негативные. В самом низу записи, которые требуют внимания, и решения по ним.",
          "Then come the days and the places people wrote in, the red part is the negative posts. At the bottom are the posts that need attention and what was decided."),
        do: async (p, l, h) => { await h.moveTo([T("report-days")]); await h.holdUntil(0.3); await h.moveTo([T("where-tiktok")]); await h.holdUntil(0.6); await p.locator(T("report-sheet")).first().evaluate((el) => el.scrollIntoView({ block: "end", behavior: "smooth" })).catch(() => {}); await h.sleep(700); await h.moveTo([`${T("report-sheet")} a >> nth=-1`]); },
      },
      {
        voice: say("«PDF endir» bu vərəqi fayl kimi verir. «Excel endir» isə dövrün bütün yazılarını.",
          "«Скачать PDF» отдаёт этот отчёт файлом. А «Скачать Excel» отдаёт все записи за период.",
          "«Download PDF» gives this report as a file. «Download Excel» gives every post of the period."),
        do: async (p, l, h) => { await press(p, h, T("take-pdf")); await h.holdUntil(0.6); await h.moveTo([T("take-xlsx")]); },
      },
      {
        voice: say("İstəsəniz, hesabat hər bazar ertəsi e-poçtla özü gəlsin. Onu yandırın və kimin alacağını seçin. Məktubda bitən həftə olur.",
          "Если хотите, отчёт будет сам приходить на почту каждый понедельник. Включите его и выберите, кто получает. В письме будет прошедшая неделя.",
          "If you like, the report can come by e-mail every Monday. Switch it on and choose who gets it. The letter covers the week that has ended."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await press(p, h, T("mail-switch")); await h.holdUntil(0.62); await press(p, h, `${T("report-mail")} [data-testid^='gets-'] >> nth=-1`); },
      },
    ],
  },

  // ── 5. Parametrlər ─────────────────────────────────
  "social-monitoring-settings": {
    route: view("settings"), title: { az: "Parametrlər: kimə xəbər getsin", ru: "Настройки: кому сообщать", en: "Settings: Who Is Told" },
    posterAfterScene: 3,
    scenes: [
      {
        ready: T("tile-notice"),
        voice: say("Parametrlərdə hər plitə indi necə qurulduğunu yazır. Plitəyə basanda ayarı açılır, hər seçim dərhal yadda saxlanılır.",
          "В настройках каждая плитка говорит, как всё устроено сейчас. Нажмите на плитку, и настройка откроется. Каждый выбор сохраняется сразу.",
          "In the settings each tile says how things stand now. Press a tile and its setting opens. Every choice is saved at once."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await h.moveTo([T("now-notice")]); await h.holdUntil(0.55); await h.moveTo([T("now-tone")]); },
      },
      {
        voice: say("Birinci plitə narazı yazı çıxanda kimə xəbər getdiyini göstərir. Açaq və yandıraq.",
          "Первая плитка показывает, кому сообщать о недовольной записи. Откроем её и включим.",
          "The first tile shows who is told about an unhappy post. Let us open it and switch it on."),
        do: async (p, l, h) => { await h.holdUntil(0.5); await press(p, h, T("tile-notice")); await press(p, h, T("notice-switch")); },
      },
      {
        voice: say("Adamları seçin. Xəbər on dəqiqə ərzində, ya da hər səhər gəlir. İstəsəniz, e-poçtla da göndərilir.",
          "Выберите людей. Сообщение придёт в течение десяти минут или каждое утро. При желании ещё и письмом.",
          "Choose the people. The message comes within ten minutes, or every morning. If you like, by e-mail as well."),
        do: async (p, l, h) => { await press(p, h, `${T("open-notice")} [data-testid^='told-'] >> nth=-1`); await h.holdUntil(0.5); await press(p, h, T("when-morning")); await h.holdUntil(0.78); await press(p, h, T("notice-mail")); },
      },
      {
        voice: say("«Harada axtarırıq» hər yerin vəziyyətini göstərir: axtarılır, yoxsa yox. Xəbər saytlarının və Telegram kanallarının siyahısı da buradadır. İstənilənini söndürün, özünüzünkünü əlavə edin.",
          "«Где ищем» показывает каждое место: ищем мы там или нет. Здесь же список новостных сайтов и Telegram-каналов. Любой можно выключить, а свой добавить.",
          "«Where we look» shows each place: whether we are looking there or not. The list of news sites and Telegram channels is here too. Switch any of them off, or add your own."),
        do: async (p, l, h) => { await press(p, h, T("tile-where")); await show(p, h, T("where-tiktok")); await h.holdUntil(0.35); await press(p, h, T("news-open")); await waitFor(p, T("news-places")); await h.holdUntil(0.65); await show(p, h, `${T("news-switch")} >> nth=1`); await h.holdUntil(0.85); await show(p, h, T("news-address")); },
      },
      {
        voice: say("«Cavabların tonu» süni intellektin hazırladığı yeni qaralamalara aiddir. Tonu seçin və nümunəyə baxın. Cavab öz-özünə göndərilmir.",
          "«Тон ответов» относится к новым черновикам, которые готовит искусственный интеллект. Выберите тон и посмотрите пример. Сам по себе ответ не отправляется.",
          "«Tone of the replies» is for the new drafts prepared by artificial intelligence. Choose a tone and look at the sample. A reply is never sent by itself."),
        do: async (p, l, h) => { await press(p, h, T("tile-tone")); await h.holdUntil(0.45); await press(p, h, T("tone-warm")); await h.holdUntil(0.7); await h.moveTo([T("tone-sample")]); },
      },
      {
        voice: say("Aşağıda mütəxəssis üçün səhifələr var: axtarış mənbələri və qoşulmalar. Gündəlik işdə onlara ehtiyac yoxdur.",
          "Внизу страницы для специалиста: источники поиска и подключения. В ежедневной работе они не нужны.",
          "At the bottom are pages for a specialist: search sources and connections. You do not need them in daily work."),
        do: async (p, l, h) => { await show(p, h, T("expert-sources")); },
      },
    ],
  },
};
