/**
 * «Kadr uçotu» films (owner 2026-12-21: «начинай делать видео гайды по делу… с примерами… кейсы сохраняй»):
 * the personal file, documents for signature, «Kabinetim» and announcements. Loaded by overrides.mjs, so
 * scripts/produce-guides.mjs records them like any other hand-authored scenario.
 *
 * NOT RECORDED YET. Written in a cloud session that had no stand, no voice keys and no bucket: every selector
 * below is a data-testid or an id read from the components on 2026-12-21, not probed live. Probe each one on
 * the stand before the first take (the recorder's rule). What to create before recording, what to put back
 * between the three languages, and where each film plays — docs/help-video-scripts/personnel-kadr-ucotu.md.
 *
 * Only what is on the screen is said. Two things the task promised are not there, so the narration does not
 * promise them either: the «Show» journal line is not on the card's «Tarixçə» (that tab is the hire/leave
 * history; the journal line exists only server-side), and a template preview opens in a new tab the recorder
 * does not film.
 *
 * Every take really changes the demo company (ALLOW_MUTATIONS=1): that is the point — the case stays. Texts that
 * must be unique (a template's name, an announcement) are per language, and so are the leave dates.
 *
 * Env:
 *   GUIDE_EMPLOYEE         the employee of the case            (default «Aynur Məmmədova»)
 *   GUIDE_EMPTY_EMPLOYEE   the one whose file is empty         (default «Rauf Əliyev»)
 *   GUIDE_LEAD             her manager                         (default «Kamran Hüseynov»)
 *   GUIDE_KABINET_COMPANY  the company's code in /kabinet/<code> — its slug (default «demo», the owner's choice)
 *   GUIDE_KABINET_PHONE / GUIDE_KABINET_PASSWORD   the employee's Time login
 *   GUIDE_LEAD_PHONE / GUIDE_LEAD_PASSWORD         the manager's Time login
 *   GUIDE_RULES_PDF        a demo PDF «Daxili intizam qaydaları» (the documents film saves it as a template)
 *   GUIDE_FIN              the FİN typed into the file         (default «1ABCD2E», shown back as ••••D2E)
 */
const env = (name, fallback = "") => process.env[name] || fallback;
const EMPLOYEE = env("GUIDE_EMPLOYEE", "Aynur Məmmədova");
const EMPTY_EMPLOYEE = env("GUIDE_EMPTY_EMPLOYEE", "Rauf Əliyev");
const LEAD = env("GUIDE_LEAD", "Kamran Hüseynov");
const FIN = env("GUIDE_FIN", "1ABCD2E");
// Whoever «Bizim rekvizitlər» names as the director signs for the company; in `demo` that is Nərgiz Məmmədova.

const tid = (id) => `[data-testid='${id}']`;
const sel = (...list) => [...list, "main"];
const visible = (p, selector) => p.locator(selector).first().isVisible().catch(() => false);
const waitFor = (p, selector, ms = 15000) => p.locator(selector).first().waitFor({ state: "visible", timeout: ms }).catch(() => {});
// h.click falls back to the middle of <main> when a selector misses; on these screens that would press a
// random button, so a scene clicks only what is really there.
const clickIf = async (p, h, selector) => { if (await visible(p, selector)) await h.click([selector]); };
// Date inputs: Playwright's fill takes ISO whatever the browser's locale shows.
const setValue = async (p, h, selector, value) => { await h.moveTo([selector]); await p.locator(selector).first().fill(value).catch(() => {}); };
const choose = async (p, h, selector, option) => { await h.moveTo([selector]); await p.locator(selector).first().selectOption(option).catch(() => {}); };
const centre = (p, selector) => p.locator(selector).first().evaluate((el) => el.scrollIntoView({ block: "center" }), null, { timeout: 4000 }).catch(() => {});
// The recorder re-injects its cursor only when a scene's `route` differs from the page it is on, so every page
// change is a scene with a route. A route that depends on the take (the kabinet's language, the signing link
// the kabinet handed out) is a getter: the recorder reads `unit.route` when it reaches the scene, after the
// earlier scenes' `do` have run and set these.
// The case's sign-in numbers and e-mails are real ones the owner controls (the takes send real WhatsApp messages
// on prod, docs/help-video-scripts/personnel-kadr-ucotu.md): they must never be readable in a film. The card's
// «Vəzifə və əlaqə» section shows the sign-in phone and e-mail, the kabinet's sign-in form the typed phone. A style tag lives
// until the page reloads, so it is added again after every page load a scene makes.
const hidePrivate = (p) => p.addStyleTag({ content:
  "#employee-phone, #employee-email, [data-testid='employee-view-main'] dd, [data-testid='kabinet-phone'], [data-testid='kabinet-password'] { filter: blur(7px) !important; }" }).catch(() => {});
let takeLang = "az";
let signPath = null;
const remember = (lang) => { takeLang = ["az", "ru", "en"].includes(lang) ? lang : "az"; };

// ── Personnel → Employees → one card ───────────────────────────────────────
const EMPLOYEES = "/mtm/attendance/people?tab=employees";
const ROW = (name) => `${tid("employee-row")}:has-text('${name}')`;
const ROW_LINK = (name) => `${ROW(name)} a`;
// The card is a wall of tiles since 2026-12-22 (PR 2317): a section opens as text, «Dəyiş» turns it into fields.
const CARD_TILE = (name) => tid(`employee-tile-${name}`);
const CARD_PANEL = (name) => tid(`employee-panel-${name}`);
const EDIT = tid("employee-edit");
const ASK = tid("dossier-ask");
const ANSWER = "#dossier-answer";
const ANSWER_SAVE = tid("dossier-answer-save");
const openSection = async (p, h, name) => { await centre(p, CARD_TILE(name)); await h.click([CARD_TILE(name)]); await waitFor(p, CARD_PANEL(name)); };
const SUMMARY = tid("dossier-summary");
const SAVE = tid("dossier-save");
const PROBLEM = tid("dossier-problem");
const FIN_VALUE = tid("dossier-fact-fin");
const FIN_SHOW = tid("dossier-reveal"); // «Nömrələri göstər», then «Nömrələri gizlət»
const CHILDREN = tid("dossier-children");
const HISTORY = tid("employees-history");
const openCard = async (p, h, name) => {
  await hidePrivate(p);
  await waitFor(p, ROW(name));
  await centre(p, ROW(name));
  await h.click([ROW_LINK(name)]);
  await waitFor(p, SUMMARY);
};

// ── Personnel → Documents ──────────────────────────────────────────────────
// The page is a wall of tiles since 2026-12-22 (PR 2334): a paper opens as three steps with the sheet beside them.
const WALL = tid("document-wall");
const DOC_TILE = (name) => tid(`document-tile-${name}`);
const SAVED_TILE = (title) => `[data-testid^='document-tile-saved-']:has-text('${title}')`;
const SEND_FORM = tid("document-send");
const PAPER = tid("document-paper");
const NEXT = tid("send-next");
const SEND_SUBMIT = tid("send-submit");
const SEND_SEARCH = tid("send-search");
const SEND_PERSON = (name) => `${tid("send-person")}:has-text('${name}')`;
const SIGNERS = tid("send-signers");
const SHELF = (name) => tid(`documents-shelf-${name}`);
const DOC_ROW = tid("document-row");
const BATCH_ROW = tid("batch-row");
const TEMPLATE_FORM = tid("template-add-form");
const TEMPLATE_NAME = tid("template-name");
const TEMPLATE_ADD = tid("template-add");
// The order is an Azerbaijani paper whatever the narration speaks.
const TRIP = { destination: "Gəncə", purpose: "Filialda təlim keçirmək" };
const RULES_TITLE = { az: "Daxili intizam qaydaları", ru: "Правила внутреннего распорядка", en: "Internal rules" };

// ── Kabinet ────────────────────────────────────────────────────────────────
const KABINET = (l) => `/kabinet/${env("GUIDE_KABINET_COMPANY", "demo")}${l === "az" ? "" : `?lang=${l}`}`;
const SIGN_IN = tid("kabinet-sign-in");
const PANEL = tid("kabinet-panel");
const TODAY = tid("kabinet-today");
const TILE = (id) => tid(`kabinet-tile-${id}`);
const SECTION = (id) => tid(`kabinet-section-${id}`);
const TO_SIGN = tid("kabinet-to-sign");
const SIGN_BUTTON = `${TO_SIGN} [data-testid^='kabinet-sign-']`;
// Signs in as this person whoever the kabinet holds now: its cookie outlives a film within one language's
// browser (the kabinet film ends as the manager), so a panel already open is signed out of first.
// Long texts and the sign-in are put in at once: typed letter by letter they outlast the ru and en voices by seconds.
const put = async (p, h, selector, text) => { await h.click([selector]); await p.locator(selector).first().fill(String(text), { timeout: 6000 }).catch(() => {}); };
const signIn = async (p, h, phone, password) => {
  await hidePrivate(p);
  await waitFor(p, `${SIGN_IN}, ${PANEL}`);
  if (await visible(p, PANEL)) await clickIf(p, h, tid("kabinet-sign-out"));
  await waitFor(p, SIGN_IN);
  await hidePrivate(p); // signing out may have reloaded the page
  await put(p, h, tid("kabinet-phone"), phone);
  await put(p, h, tid("kabinet-password"), password);
  await h.click([tid("kabinet-sign-in-submit")]);
  await waitFor(p, PANEL);
};
// A section opens on «Açılır…» and fetches its rows: the next step waits for them, otherwise the recorder finds no
// field yet, points at <main> and types into nothing (the colleague search stayed empty, 22.12).
const openTile = async (p, h, id) => {
  await centre(p, TILE(id)); await h.click([TILE(id)]); await waitFor(p, SECTION(id));
  await p.locator(`${SECTION(id)} p.kb-empty[role=status]`).first().waitFor({ state: "detached", timeout: 10000 }).catch(() => {});
};
// Leave dates per language: a take sends a real application, and a second one over the same days is refused.
const LEAVE_DAYS = env("GUIDE_LEAVE_DAYS") // «2027-04-05,2027-04-09» — a rehearsal's own days, so the takes keep theirs
  ? Object.fromEntries(["az", "ru", "en"].map((l) => [l, env("GUIDE_LEAVE_DAYS").split(",")]))
  : { az: ["2027-02-01", "2027-02-05"], ru: ["2027-02-08", "2027-02-12"], en: ["2027-02-15", "2027-02-19"] };

// ── Personnel → Announcements ──────────────────────────────────────────────
const ANNOUNCEMENTS = "/mtm/attendance/announcements";
const NEWS = {
  az: {
    title: "Yeni il tətili: 31 dekabr – 4 yanvar",
    body: "31 dekabrdan 4 yanvaradək ofis bağlıdır. Təcili sual olsa, kadrlar şöbəsinə yazın.",
    sales: "Satış: ilin yekun hesabatı 27 dekabradək",
    salesBody: "Dekabr satışlarının yekununu 27 dekabradək rəhbərinizə göndərin.",
  },
  ru: {
    title: "Новогодние выходные: 31 декабря – 4 января",
    body: "С 31 декабря по 4 января офис закрыт. Срочный вопрос — пишите в отдел кадров.",
    sales: "Продажи: итоговый отчёт за год до 27 декабря",
    salesBody: "Итоги продаж за декабрь отправьте руководителю до 27 декабря.",
  },
  en: {
    title: "New Year days off: 31 December – 4 January",
    body: "The office is closed from 31 December to 4 January. Anything urgent — write to HR.",
    sales: "Sales: the year's closing report by 27 December",
    salesBody: "Send your December sales results to your manager by 27 December.",
  },
};
const SALES_UNTIL = "2026-12-27";

export default {
  // ════════════════════════════════════════════════════════════════════════
  // 1. «Şəxsi iş» — the personal file on an employee's card
  // Before each take: the employee's file has everything except the FİN and the contract number (78 %), no
  // family members; the empty employee's file is empty. See the doc for the exact state.
  // ════════════════════════════════════════════════════════════════════════
  "personnel-dossier": {
    route: EMPLOYEES,
    title: { az: "Şəxsi iş", ru: "Личное дело", en: "Personal file" },
    scenes: [
      {
        voice: {
          az: "Kadr uçotunda hər əməkdaşın kartı var, kartın içində isə onun şəxsi işi: sənəd, ünvan, ailə, təhsil və əmək müqaviləsi. Marketinq şöbəsindən Aynur Məmmədovanın kartını açırıq.",
          ru: "В кадровом учёте у каждого сотрудника есть карточка, а в ней — его личное дело: документ, адрес, семья, образование и трудовой договор. Откроем карточку Айнур Мамедовой из отдела маркетинга.",
          en: "In Personnel every employee has a card, and inside it their personal file: the document, the address, family, education and the labour contract. Let's open the card of Aynur Məmmədova from Marketing.",
        },
        ready: [ROW(EMPLOYEE)],
        do: async (p, l, h) => { remember(l); await centre(p, ROW(EMPLOYEE)); await h.hover([ROW(EMPLOYEE)]); await h.holdUntil(0.75); await openCard(p, h, EMPLOYEE); },
      },
      {
        voice: {
          az: "Kart iki blokdan ibarətdir: solda şəxsi məlumatlar, sağda iş. Hər plitə içində nə olduğunu deyir. Nəsə çatmırsa, narıncı ilə yazılır: burada FİN və müqavilənin nömrəsi yoxdur. Yuxarıdakı sətir də eynisini deyir: iki məlumat çatmır.",
          ru: "Карточка — это два блока: слева личные данные, справа работа. Каждая плитка говорит, что внутри. Если чего-то не хватает, это написано оранжевым: здесь нет FİN и номера договора. О том же говорит полоса наверху: не хватает двух полей.",
          en: "The card is two blocks: personal details on the left, work on the right. Every tile says what is inside. If something is missing, it says so in orange: here it is the FİN and the contract number. The strip at the top says the same: two details are missing.",
        },
        do: async (p, l, h) => { await h.hover([CARD_TILE("address")]); await h.holdUntil(0.4); await h.hover([CARD_TILE("person")]); await h.holdUntil(0.6); await h.hover([CARD_TILE("contract")]); await h.holdUntil(0.75); await h.hover([SUMMARY]); },
      },
      {
        voice: {
          az: "Hansı bölməyə yazmaq lazım olduğunu axtarmırıq — «İndi doldur» basırıq. CRM bir-bir soruşur və cavabı harada tapmağı deyir. FİN vəsiqənin üstündədir: yeddi işarə, latın hərfləri və rəqəmlər.",
          ru: "Искать, в каком разделе это пишут, не нужно — нажимаем «Заполнить сейчас». CRM спрашивает по одному и подсказывает, где найти ответ. FİN — на удостоверении: семь знаков, латинские буквы и цифры.",
          en: "No need to look for the right section — press «Fill in now». The CRM asks one question at a time and tells you where to find the answer. The FİN is on the identity card: seven characters, Latin letters and digits.",
        },
        do: async (p, l, h) => { await h.click([tid("dossier-ask-start")]); await waitFor(p, ASK); await h.holdUntil(0.55); await h.fill([ANSWER], FIN); },
      },
      {
        voice: {
          az: "«Yadda saxla və davam et» — cavab dərhal yadda saxlanır və növbəti sual açılır: müqavilənin nömrəsi. Onu da yazırıq. İndi şəxsi iş tam doludur, narıncı yazılar yoxa çıxdı.",
          ru: "«Сохранить и дальше» — ответ сохранён сразу, и открывается следующий вопрос: номер договора. Пишем и его. Теперь личное дело заполнено полностью, оранжевые надписи исчезли.",
          en: "«Save and continue» — the answer is saved at once and the next question opens: the contract number. We type that too. Now the personal file is complete, and the orange notes are gone.",
        },
        do: async (p, l, h) => {
          await h.click([ANSWER_SAVE]);
          await p.waitForFunction((q) => document.querySelector(q)?.value === "", ANSWER, { timeout: 8000 }).catch(() => {});
          await h.holdUntil(0.45);
          await h.fill([ANSWER], "ƏM-2026/014");
          await h.click([ANSWER_SAVE]);
          await waitFor(p, SUMMARY);
          await h.hover([SUMMARY]);
        },
      },
      {
        voice: {
          az: "İstənilən plitəyə basanda bölmə aşağıda açılır, əvvəlcə sadə mətn kimi. Dəyişmək üçün «Dəyiş» basırıq. Ailəyə uşaq əlavə edək: adı və doğum tarixi. Tutaq ki, tələsik ili səhv yazdıq — iki min iyirmi yeddi.",
          ru: "Нажимаете на любую плитку — раздел открывается ниже, сначала простым текстом. Чтобы поправить, нажимаем «Изменить». Добавим в семью ребёнка: имя и дата рождения. Допустим, второпях ошиблись в годе — две тысячи двадцать седьмой.",
          en: "Press any tile and its section opens below, first as plain text. To change it, press «Change». Let's add a child to the family: the name and the date of birth. Say we typed the year wrong in a hurry — twenty twenty-seven.",
        },
        do: async (p, l, h) => {
          await openSection(p, h, "family");
          await h.holdUntil(0.35);
          await h.click([EDIT]);
          await h.click(["#dossier-family-add"]);
          await h.fill(["#dossier-family-members-0-name"], "Məmmədova Leyla");
          await setValue(p, h, "#dossier-family-members-0-birthDate", "2027-03-10");
        },
      },
      {
        voice: {
          az: "«Yadda saxla». Tarix qırmızı çərçivədədir, altında isə səbəb: tarix bu gündən sonra ola bilməz. Heç nə yadda saxlanmayıb, yazdıqlarınız yerindədir.",
          ru: "«Сохранить». Дата в красной рамке, под ней причина: дата не может быть позже сегодняшней. Ничего не сохранено, набранное на месте.",
          en: "«Save». The date is outlined in red, with the reason under it: the date cannot be later than today. Nothing is saved, and what you typed is still there.",
        },
        do: async (p, l, h) => { await h.click([SAVE]); await waitFor(p, PROBLEM, 5000); await h.holdUntil(0.4); await h.hover([PROBLEM]); },
      },
      {
        voice: {
          az: "İli düzəldib yenidən yadda saxlayırıq, və bölmə yenə sadə mətnə çevrilir. On dörd yaşadək bir uşaq görünür: uşaqlara görə əlavə məzuniyyət günləri «Məzuniyyət» bölməsində əməkdaşın normasına yazılır.",
          ru: "Исправляем год и сохраняем снова — раздел опять становится простым текстом. Виден один ребёнок до четырнадцати лет: дополнительные дни отпуска за детей записываются в норму сотрудника в разделе «Отпуск».",
          en: "We fix the year and save again, and the section turns back into plain text. One child under fourteen shows: extra leave days for children are written into the employee's norm under «Leave».",
        },
        do: async (p, l, h) => {
          await setValue(p, h, "#dossier-family-members-0-birthDate", "2017-03-10");
          await h.click([SAVE]);
          await waitFor(p, tid("dossier-view-family"));
          await h.holdUntil(0.5);
          await h.hover([CHILDREN]);
        },
      },
      {
        voice: {
          az: "Şəxsiyyət sənədində FİN və sənədin nömrəsi nöqtələrlə görünür — yalnız son üç işarə. Tam nömrə lazım olanda «Nömrələri göstər» basılır, və kimin baxdığı jurnala yazılır. «Nömrələri gizlət» — və nömrə yenə bağlıdır.",
          ru: "В удостоверении личности FİN и номер документа видны точками — только последние три знака. Когда нужен весь номер, нажимают «Показать номера», и кто смотрел, записывается в журнал. «Скрыть номера» — и номер снова закрыт.",
          en: "In the identity document the FİN and the document number show as dots — only the last three characters. When the whole number is needed, press «Show the numbers», and who looked is written to the journal. «Hide the numbers» — and they are closed again.",
        },
        do: async (p, l, h) => {
          await openSection(p, h, "person");
          await h.hover([FIN_VALUE]);
          await h.holdUntil(0.45);
          await h.click([FIN_SHOW]);
          await h.holdUntil(0.85);
          await h.click([FIN_SHOW]);
        },
      },
      {
        voice: {
          az: "Nadir lazım olanlar «Daha çox» düyməsinin altındadır: qeyd və tətbiq, əmək tarixçəsi, əməkdaşın silinməsi. Əmək tarixçəsi işə qəbul və işdən çıxma tarixlərini saxlayır, məzuniyyət ili də işə qəbul tarixindən sayılır.",
          ru: "То, что нужно редко, — под кнопкой «Ещё»: отметки и приложение, трудовая история, удаление сотрудника. Трудовая история хранит даты приёма и увольнения, и рабочий год для отпуска тоже считается от даты приёма.",
          en: "What is rarely needed is under «More»: check-in and the app, employment history, deleting the employee. The employment history keeps the hire and leaving dates, and the work year for leave is counted from the hire date, too.",
        },
        do: async (p, l, h) => { await h.click([tid("employee-more")]); await h.holdUntil(0.5); await h.click([tid("employee-more-history")]); await waitFor(p, HISTORY); await h.hover([HISTORY]); },
      },
      {
        voice: {
          az: "Satış şöbəsindən Rauf Əliyevin şəxsi işi isə hələ boşdur: doqquz məlumat çatmır. Hamısını bir gündə yazmaq lazım deyil. «İndi doldur» basın, bilmədiyiniz sualda «Sonra» deyin — CRM qalanını növbəti dəfə soruşacaq.",
          ru: "А личное дело Рауфа Алиева из отдела продаж пока пустое: не хватает девяти полей. Заполнять всё за один день не нужно. Нажмите «Заполнить сейчас», а на вопросе без ответа — «Потом»: остальное CRM спросит в следующий раз.",
          en: "Rauf Əliyev from Sales, on the other hand, has an empty file: nine details are missing. There's no need to fill it all in one day. Press «Fill in now», and on a question you cannot answer press «Later» — the CRM will ask the rest next time.",
        },
        // Not EMPLOYEES itself: the recorder thinks it is still there (the card opened by a click), and would not move.
        route: `${EMPLOYEES}#rauf`,
        ready: [ROW(EMPTY_EMPLOYEE)],
        do: async (p, l, h) => { await openCard(p, h, EMPTY_EMPLOYEE); await h.holdUntil(0.3); await h.hover([SUMMARY]); },
      },
      {
        voice: {
          az: "Şəxsi iş şirkətin açarı ilə şifrələnmiş saxlanılır. Onu kadrlar şöbəsi və administrator aparır; öz şəxsi işinizi isə siz yox, administrator dəyişir. Əməkdaş öz məlumatlarını «Kabinetim»də, «Mənim məlumatlarım» bölməsində görür — gizli nömrələr orada da nöqtələrlədir.",
          ru: "Личное дело хранится зашифрованным ключом компании. Его ведут отдел кадров и администратор, а своё личное дело меняете не вы, а администратор. Сотрудник видит свои данные в «Моём кабинете», в разделе «Мои данные», — скрытые номера там тоже точками.",
          en: "The personal file is kept encrypted with the company's key. HR and administrators keep it; your own file is changed by an administrator, not by you. The employee sees their details in «My kabinet» under «My details» — the hidden numbers are dots there too.",
        },
        do: async (p, l, h) => { await h.hover([CARD_TILE("person")]); await h.holdUntil(0.5); await h.hover([SUMMARY]); },
      },
    ],
  },

  // ════════════════════════════════════════════════════════════════════════
  // 2. «Sənədlər» — documents for signature
  // Before each take: the employee has an issued leave order that is not in signing (recall the previous take's), and
  // «Bizim rekvizitlər» names a director who works in the CRM. No template named RULES_TITLE[lang] yet.
  // ════════════════════════════════════════════════════════════════════════
  "personnel-documents": {
    route: "/mtm/attendance/documents",
    title: { az: "Sənədlər", ru: "Документы", en: "Documents" },
    scenes: [
      {
        voice: {
          az: "«Sənədlər» bölməsi bir sualla başlayır: nə göndərək? Hər sənəd bir plitədir: əmrlər, tanışlıq vərəqi, öz PDF faylınız. Aşağıda isə artıq göndərilənlər.",
          ru: "Раздел «Документы» начинается с одного вопроса: что отправим? Каждый документ — это плитка: приказы, лист ознакомления, свой PDF-файл. А ниже — всё, что уже отправлено.",
          en: "«Documents» starts with one question: what shall we send? Every paper is a tile: orders, an acknowledgement sheet, a PDF of your own. Below is everything already sent.",
        },
        ready: [WALL],
        do: async (p, l, h) => { await h.hover([WALL]); await h.holdUntil(0.35); await h.hover([DOC_TILE("template-acquaintance")]); await h.holdUntil(0.55); await h.hover([DOC_TILE("pdf")]); await h.holdUntil(0.8); await h.hover([SHELF("waiting")]); },
      },
      {
        voice: {
          az: "Məzuniyyət əmri artıq verilib, və plitə özü deyir: Aynur üçün hazırdır. Basırıq. Solda qısa məlumat, sağda isə əmrin özü, imzalanacağı kimi. Hər şey doğrudursa, davam edirik.",
          ru: "Приказ об отпуске уже выдан, и плитка сама говорит: готов для Айнур. Нажимаем. Слева — коротко главное, справа — сам приказ, каким его подпишут. Если всё верно, идём дальше.",
          en: "The leave order has already been issued, and the tile says so itself: ready for Aynur. We press it. On the left, the essentials; on the right, the order itself, just as it will be signed. If everything is right, we go on.",
        },
        do: async (p, l, h) => {
          await h.hover([DOC_TILE("leave")]); await h.holdUntil(0.28);
          await h.click([DOC_TILE("leave")]); await waitFor(p, PAPER, 8000);
          await h.holdUntil(0.6); await h.hover([PAPER]); await h.holdUntil(0.88); await h.hover([NEXT]);
        },
      },
      {
        voice: {
          az: "Kim imzalayır: əvvəl şirkət adından direktor, sonra əməkdaş. Direktoru CRM özü qoyub, onu çıxarmaq da olar. Keçid WhatsApp-a gedir, imza kodla təsdiqlənir. Göndəririk.",
          ru: "Кто подписывает: сначала директор от имени компании, потом сотрудник. Директора CRM поставила сама, его можно и убрать. Ссылка придёт в WhatsApp, а подпись подтверждается кодом. Отправляем.",
          en: "Who signs: first the director for the company, then the employee. The CRM put the director there itself, and you can remove them. The link goes to WhatsApp, and a code confirms the signature. We send it.",
        },
        do: async (p, l, h) => {
          await h.click([NEXT]); await waitFor(p, SIGNERS, 6000); await h.hover([SIGNERS]);
          await h.holdUntil(0.55); await h.hover([tid("send-how")]); await h.holdUntil(0.9);
          await h.click([SEND_SUBMIT]); await waitFor(p, tid("documents-page-notice"), 12000);
        },
      },
      {
        voice: {
          az: "Sənəd siyahıdadır. İmzalayanların üzləri növbə ilə düzülüb: yaşıl işarə imzalayıb, saat isə gözlənilir. Gecikirsə, «Xatırlat» basın: yeni keçid gedəcək. Səhv göndərilibsə, «Daha çox» altında «Geri götür» var.",
          ru: "Документ в списке. Лица подписывающих стоят по очереди: зелёная галочка — подписал, часы — ждём. Если кто-то тянет, нажмите «Напомнить»: уйдёт новая ссылка. Отправили по ошибке — под «Ещё» есть «Отозвать».",
          en: "The paper is in the list. The signers' faces stand in order: a green tick means signed, a clock means we are waiting. If somebody is slow, press «Remind» and a new link goes out. Sent by mistake? «Recall» is under «More».",
        },
        do: async (p, l, h) => {
          await centre(p, DOC_ROW); await h.hover([`${DOC_ROW} ${tid("document-chain")}`]); await h.holdUntil(0.5);
          await h.hover([tid("document-remind")]); await h.holdUntil(0.76);
          await h.click([`${tid("document-more")} > button`]); await h.hover([tid("document-recall")]);
          await h.holdUntil(0.97); await p.keyboard.press("Escape").catch(() => {});
        },
      },
      {
        voice: {
          az: "İndi ezamiyyət əmri. Əməkdaşı seçirik: Kamran Hüseynov. CRM yalnız bilmədiyini soruşur: hara, nə vaxt və nə üçün. Yazdıqca sağdakı vərəq dolur. Əmrin nömrəsi və tarixi isə artıq yerindədir.",
          ru: "Теперь приказ о командировке. Выбираем сотрудника: Кямран Гусейнов. CRM спрашивает только то, чего не знает: куда, когда и зачем. Пока мы пишем, лист справа заполняется. А номер и дата приказа уже на месте.",
          en: "Now a business trip order. We choose the employee: Kamran Hüseynov. The CRM asks only what it doesn't know: where, when and what for. As we type, the sheet on the right fills in. The order's number and date are already there.",
        },
        do: async (p, l, h) => {
          await p.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" })).catch(() => {});
          await h.click([DOC_TILE("template-trip")]); await waitFor(p, SEND_PERSON(LEAD), 8000); await h.click([SEND_PERSON(LEAD)]);
          await waitFor(p, tid("template-form-trip"), 8000);
          const year = new Date().getFullYear() + 1;
          await put(p, h, "#template-destination", TRIP.destination);
          await p.locator("#template-from").fill(`${year}-02-08`, { timeout: 4000 }).catch(() => {});
          await p.locator("#template-to").fill(`${year}-02-10`, { timeout: 4000 }).catch(() => {});
          await put(p, h, "#template-purpose", TRIP.purpose);
          await h.holdUntil(0.7); await h.hover([PAPER]); await h.holdUntil(0.86); await h.hover([tid("template-fact-number")]);
        },
      },
      {
        voice: {
          az: "Bu əmri indi göndərmirik, plitələrə qayıdırıq. Tez-tez göndərdiyiniz sənədi şablon edin: «Şablon əlavə et», PDF faylı seçin, ad verin. Daxili qaydalar indi ayrıca plitədir.",
          ru: "Этот приказ сейчас не отправляем, возвращаемся к плиткам. Документ, который уходит часто, сделайте шаблоном: «Добавить шаблон», выберите PDF-файл, дайте название. Внутренние правила теперь — отдельная плитка.",
          en: "We won't send this order now, so back to the tiles. A paper you send often can be a template: «Add template», choose the PDF file, give it a name. The internal rules are now a tile of their own.",
        },
        do: async (p, l, h) => {
          await h.click([tid("send-cancel")]); await waitFor(p, WALL, 5000); await h.holdUntil(0.3);
          await h.click([DOC_TILE("add")]); await waitFor(p, TEMPLATE_FORM, 5000);
          if (env("GUIDE_RULES_PDF")) await p.locator(`${TEMPLATE_FORM} input[type=file]`).first().setInputFiles(env("GUIDE_RULES_PDF")).catch(() => {});
          await put(p, h, TEMPLATE_NAME, RULES_TITLE[l] ?? RULES_TITLE.az); await h.holdUntil(0.74);
          await h.click([TEMPLATE_ADD]); await waitFor(p, SAVED_TILE(RULES_TITLE[l] ?? RULES_TITLE.az), 10000);
          await h.hover([SAVED_TILE(RULES_TITLE[l] ?? RULES_TITLE.az)]);
        },
      },
      {
        voice: {
          az: "Şablonu bir nəfərə də, hamıya da göndərmək olar. Plitəni basırıq və adamları seçirik. Hər kəs öz nüsxəsini alacaq və yalnız onu imzalayacaq. Kartında nə nömrə, nə e-poçt olan əməkdaşı seçmək olmur: yanında kartına keçid var.",
          ru: "Шаблон можно отправить и одному, и сразу всем. Нажимаем плитку и отмечаем людей. Каждый получит свою копию и подпишет только её. Сотрудника, у которого в карточке нет ни номера, ни почты, отметить нельзя: рядом ссылка на его карточку.",
          en: "A template can go to one person or to everyone. We press the tile and tick people. Each gets a copy of their own and signs only that. An employee with neither a number nor an e-mail on the card can't be ticked: a link to their card stands beside the name.",
        },
        do: async (p, l, h) => {
          await h.click([SAVED_TILE(RULES_TITLE[l] ?? RULES_TITLE.az)]); await waitFor(p, SEND_PERSON(EMPLOYEE), 8000); await h.holdUntil(0.25);
          for (const name of [EMPLOYEE, EMPTY_EMPLOYEE, LEAD]) await clickIf(p, h, SEND_PERSON(name));
          await h.holdUntil(0.6); await h.hover([NEXT]);
        },
      },
      {
        voice: {
          az: "Göndəririk. Siyahıda bu, bir sətirdir: neçə nəfər imzalayıb, kimlər qalır. «Daha çox» altında «Kimlər» hər kəsi ayrıca göstərir, «Xatırlat» isə yalnız imzalamayanlara gedir.",
          ru: "Отправляем. В списке это одна строка: сколько подписали и кто остался. Под «Ещё» пункт «Кто» показывает каждого отдельно, а «Напомнить» уходит только тем, кто не подписал.",
          en: "We send it. In the list it is one line: how many have signed and who is left. Under «More», «People» shows each person, and «Remind» goes only to those who haven't signed.",
        },
        do: async (p, l, h) => {
          await h.click([NEXT]); await waitFor(p, SEND_SUBMIT, 6000);
          await h.click([SEND_SUBMIT]); await waitFor(p, tid("documents-page-notice"), 20000); await waitFor(p, BATCH_ROW, 8000);
          await centre(p, BATCH_ROW); await h.hover([`${BATCH_ROW} ${tid("document-say")}`]); await h.holdUntil(0.55);
          await h.click([`${BATCH_ROW} ${tid("batch-more")} > button`]); await h.click([`${BATCH_ROW} ${tid("batch-open")}`]);
          await waitFor(p, tid("batch-copies"), 6000); await centre(p, tid("batch-copies")); await h.holdUntil(0.82); await h.hover([tid("batch-remind")]);
        },
      },
      {
        voice: {
          az: "Dörd plitə sənədləri ayırır: imza gözləyir, sizin köməyiniz lazımdır, imzalanıb və arxiv. Kömək lazım olan sənəd özü yerində qalmır: imtina, vaxtı bitmiş və ya çatmayan keçid burada toplanır, yanında isə nə etmək lazım olduğu yazılıb.",
          ru: "Четыре плитки раскладывают документы: ждут подписи, нужна ваша помощь, подписаны и архив. То, что само не подпишется, собирается во второй: отказ, истёкший срок или недошедшая ссылка, и рядом — что с этим сделать.",
          en: "Four tiles sort the papers: waiting for signature, needs your help, signed and archive. What will not get signed by itself gathers in the second one: a refusal, an expired term or a link that never arrived, with what to do beside it.",
        },
        do: async (p, l, h) => {
          await centre(p, SHELF("waiting")); await h.hover([SHELF("waiting")]); await h.holdUntil(0.22); await h.click([SHELF("help")]);
          await h.holdUntil(0.45); await h.click([SHELF("signed")]); await h.holdUntil(0.7); await h.click([SHELF("archive")]); await h.holdUntil(0.9); await h.click([SHELF("waiting")]);
        },
      },
      {
        voice: {
          az: "İmzalanmış nüsxə həm burada, həm də əməkdaşın kabinetində qalır. Əmrin nömrəsi il ərzində təkrarlanmır. Hazır mətnlər nümunədir: göndərməzdən əvvəl hüquqşünasınıza göstərin.",
          ru: "Подписанный экземпляр остаётся и здесь, и в кабинете сотрудника. Номер приказа в течение года не повторяется. Готовые тексты — образцы: перед отправкой покажите их своему юристу.",
          en: "The signed copy stays both here and in the employee's kabinet. An order number never repeats within the year. The ready texts are samples: show them to your lawyer before you send them.",
        },
        do: async (p, l, h) => { await p.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" })).catch(() => {}); await h.hover([WALL]); },
      },
    ],
  },

  // ════════════════════════════════════════════════════════════════════════
  // 3. «Kabinetim» — the employee's own page, and the manager's block
  // Before each take: the employee has a Time password, one copy of the internal rules waiting for her (the
  // documents film sends it), one signed document, marks for this month; the manager has a CRM login and
  // she is in his team. The leave dates are per language (LEAVE_DAYS).
  // ════════════════════════════════════════════════════════════════════════
  "personnel-kabinet": {
    route: EMPLOYEES,
    title: { az: "Kabinetim", ru: "Мой кабинет", en: "My kabinet" },
    scenes: [
      {
        voice: {
          az: "«Kabinetim» — əməkdaşın öz səhifəsi: iş vaxtı, məzuniyyət, sənədlər və məlumatlar bir yerdə, kompüterdən. Keçidi kadrlar şöbəsi əməkdaşlar siyahısının üstündəki «Kim artıq Time-dadır» blokundan götürür və əməkdaşlara göndərir.",
          ru: "«Мой кабинет» — собственная страница сотрудника: рабочее время, отпуск, документы и данные в одном месте, с компьютера. Ссылку отдел кадров берёт в блоке «Кто уже в Time» над списком сотрудников и отправляет сотрудникам.",
          en: "«My kabinet» is the employee's own page: work time, leave, documents and details in one place, from a computer. HR takes its link from the «Who is in Time already» block above the employee list and sends it to employees.",
        },
        ready: [tid("attendance-kabinet-link")],
        do: async (p, l, h) => { remember(l); await centre(p, tid("attendance-kabinet-link")); await h.hover([tid("attendance-kabinet-link")]); },
      },
      {
        voice: {
          az: "Keçidlə açanda şirkət artıq yazılıb. Aynur Time tətbiqindəki nömrə və parolla daxil olur. İlk dəfədirsə və ya parolu unudubsa, WhatsApp kodu ilə parolu özü qoyur — kadrlar şöbəsi onu bilməyəcək.",
          ru: "Если открыть по ссылке, компания уже указана. Айнур входит с тем же номером и паролем, что в приложении Time. Если впервые или забыла пароль — ставит его сама по коду из WhatsApp, и отдел кадров его не узнает.",
          en: "Opened from the link, the company is already filled in. Aynur signs in with the number and password she uses in the Time app. The first time, or if she forgot it, she sets the password herself with a WhatsApp code — HR will never know it.",
        },
        get route() { return KABINET(takeLang); },
        ready: [SIGN_IN, PANEL],
        do: async (p, l, h) => {
          await h.hover([tid("kabinet-forgot")]);
          await h.holdUntil(0.5);
          await signIn(p, h, env("GUIDE_KABINET_PHONE"), env("GUIDE_KABINET_PASSWORD"));
        },
      },
      {
        voice: {
          az: "Panel — bölmə plitələri. Yuxarıda «Bu gün»: iş günü necə gedir, neçə sənəd imza gözləyir və məzuniyyət qalığı. Aşağıda iki blok: «İş vaxtım» və «Sənədlər və məlumatlar».",
          ru: "Панель — плитки разделов. Наверху «Сегодня»: как идёт рабочий день, сколько документов ждут подписи и остаток отпуска. Ниже два блока: «Моё рабочее время» и «Документы и данные».",
          en: "The panel is a wall of section tiles. At the top, «Today»: how the work day is going, how many documents wait for her signature, and her leave balance. Below, two blocks: «My work time» and «Documents and details».",
        },
        ready: [TODAY],
        do: async (p, l, h) => { await h.hover([TODAY]); await h.holdUntil(0.6); await h.moveTo([tid("kabinet-block-work")]); await h.holdUntil(0.85); await h.moveTo([tid("kabinet-block-papers")]); },
      },
      {
        voice: {
          az: "«İmzalanacaq sənədlər»: kadrlar şöbəsinin göndərdiyi daxili qaydalar. Onun növbəsidir — «İmzala» basırıq.",
          ru: "«Документы на подпись»: правила распорядка, которые прислал отдел кадров. Сейчас её очередь — нажимаем «Подписать».",
          en: "«Documents to sign»: the internal rules HR sent. It is her turn — we press «Sign».",
        },
        do: async (p, l, h) => {
          await openTile(p, h, "sign");
          await h.hover([TO_SIGN]);
          await h.holdUntil(0.5);
          // The signing page opens in a new window, which the recorder does not film: keep its address for the
          // next scene, which opens it in this one.
          signPath = null;
          const popup = p.context().waitForEvent("page", { timeout: 10000 }).catch(() => null);
          await h.click([SIGN_BUTTON]);
          const opened = await popup;
          if (opened) {
            await opened.waitForURL((url) => url.href !== "about:blank", { timeout: 10000 }).catch(() => {});
            const url = new URL(opened.url());
            if (url.protocol.startsWith("http")) signPath = `${url.pathname}${url.search}`;
            await opened.close().catch(() => {});
          }
        },
      },
      {
        voice: {
          az: "İmza səhifəsi açılır — «İmzalar» bölməsindəki eyni səhifə. Kabinetdən açılan keçid köhnəsini əvəz edir: WhatsApp-dakı keçid bundan sonra işləmir, imzanı buradan davam etdirir.",
          ru: "Открывается страница подписи — та же, что в разделе «Подписи». Ссылка из кабинета заменяет прежнюю: ссылка из WhatsApp после этого не работает, подписывать — отсюда.",
          en: "The signing page opens — the same page as in «Signatures». The link from the kabinet replaces the old one: the WhatsApp link stops working, and she signs from here.",
        },
        // Without the address (the window did not open) the scene stays on the kabinet and only the voice plays.
        get route() { return signPath ?? KABINET(takeLang); },
        ready: [tid("sign-go"), PANEL],
        do: async (p, l, h) => { await h.moveTo(["main", "body"]); },
      },
      {
        voice: {
          az: "Kabinetə qayıdırıq. «Sənədlərim» — imzaladığı və ona göndərilmiş sənədlər. İmzalanmış nüsxəni istənilən vaxt yükləyə bilər.",
          ru: "Возвращаемся в кабинет. «Мои документы» — что она подписала и что ей присылали. Подписанный экземпляр можно скачать в любой момент.",
          en: "Back in the kabinet. «My documents» — what she signed and what was sent to her. The signed copy can be downloaded at any time.",
        },
        // `#back`: a route of its own, so the recorder leaves the signing page even when the previous scene stayed here.
        get route() { return `${KABINET(takeLang)}#back`; },
        ready: [PANEL],
        do: async (p, l, h) => { await waitFor(p, PANEL); await openTile(p, h, "docs"); await h.hover([tid("kabinet-documents")]); },
      },
      {
        voice: {
          az: "«Tabelim» — ay üzrə hər günü, kadrlar şöbəsinin tabelində necə sayılırsa, elə: işlənmiş günlər və saatlar, gecikmələr, məzuniyyət. Günə basanda təfsilat açılır; səhv varsa, oradan düzəliş istəmək olar.",
          ru: "«Мой табель» — каждый день месяца так, как его считает табель отдела кадров: отработанные дни и часы, опоздания, отпуск. Нажмите на день — откроются подробности; если что-то не так, оттуда же можно попросить исправить.",
          en: "«My timesheet» shows every day of the month exactly as HR's timesheet counts it: days and hours worked, lateness, leave. Press a day to see its details; if something is wrong, ask for a correction right there.",
        },
        do: async (p, l, h) => {
          await openTile(p, h, "tabel");
          await h.hover([tid("kabinet-tabel-totals")]);
          await h.holdUntil(0.6);
          await h.click(["[data-testid^='kabinet-day-']:not([data-testid='kabinet-day-detail'])"]);
          await h.hover([tid("kabinet-day-detail")]);
        },
      },
      {
        voice: {
          az: "«Əməkdaşlar» — şöbələr və iş telefonları. Axtarış azərbaycan hərfləri olmadan da tapır: «huseyn» yazırıq — Kamran Hüseynov. Burada yalnız kadrlar şöbəsinin yazdığı iş telefonu görünür, şəxsi nömrə heç kimə göstərilmir.",
          ru: "«Сотрудники» — отделы и рабочие телефоны. Поиск находит и без азербайджанских букв: пишем «huseyn» — Камран Гусейнов. Здесь виден только рабочий телефон, который записал отдел кадров; личный номер не показывается никому.",
          en: "«Colleagues» lists departments and work phones. The search finds people without the Azerbaijani letters too: we type «huseyn» and get Kamran Hüseynov. Only the work phone HR wrote down is shown here; a personal number is never shown to anyone.",
        },
        do: async (p, l, h) => { await openTile(p, h, "colleagues"); await h.fill([tid("kabinet-colleagues-search")], "huseyn"); await h.holdUntil(0.6); await h.hover([tid("kabinet-colleagues")]); },
      },
      {
        voice: {
          az: "«Məzuniyyət»: qalıq, iş ili və ərizə. Tarixləri seçəndə kabinet dərhal deyir, neçə gün çıxılacaq və nə qalacaq. «Göndər» — ərizə rəhbərə gedir. Aşağıda komandanın təqvimi: kim nə vaxt məzuniyyətdədir. Orada yalnız təsdiqlənmiş məzuniyyətlər görünür, xəstəlik və digər səbəblər iş yoldaşlarına göstərilmir.",
          ru: "«Отпуск»: остаток, рабочий год и заявление. Выбрали даты — кабинет сразу говорит, сколько дней спишется и сколько останется. «Отправить» — заявление уходит руководителю. Ниже календарь команды: кто когда в отпуске. Там только одобренные отпуска, больничные и другие причины коллегам не показываются.",
          en: "«Leave»: the balance, the work year and the application. Pick the dates and the kabinet says at once how many days will be charged and what will be left. «Send» — the application goes to the manager. Below is the team calendar: who is on leave and when. It shows only approved leave; sick days and other reasons are not shown to colleagues.",
        },
        do: async (p, l, h) => {
          const [from, to] = LEAVE_DAYS[l] ?? LEAVE_DAYS.az;
          await openTile(p, h, "leave");
          await h.hover([tid("kabinet-leave-balance")]);
          await setValue(p, h, tid("kabinet-leave-from"), from);
          await setValue(p, h, tid("kabinet-leave-to"), to);
          await h.holdUntil(0.45);
          await h.click([`${tid("kabinet-leave-form")} button[type=submit]`, `${tid("kabinet-leave-form")} button`]);
          await h.holdUntil(0.7);
          await centre(p, tid("kabinet-team-leave"));
          await h.hover([tid("kabinet-team-leave")]);
        },
      },
      {
        voice: {
          az: "İndi rəhbər — Kamran Hüseynov — öz kabinetinə daxil olur. Onda üçüncü blok da var: «Rəhbərlər üçün». «Təsdiq gözləyənlər»də Aynurun ərizəsi: günlər və qalıq. «Təsdiqlə» — və Aynur bildiriş alır. CRM və Time-dakı ilə eyni növbədir: harada həll etsə, hər yerdə həll olunub.",
          ru: "Теперь в свой кабинет входит руководитель — Камран Гусейнов. У него есть третий блок: «Для руководителей». В «Ждут решения» — заявление Айнур: дни и остаток. «Одобрить» — и Айнур получит уведомление. Это та же очередь, что в CRM и в Time: решил в одном месте — решено везде.",
          en: "Now the manager, Kamran Hüseynov, signs in to his kabinet. He has a third block: «For managers». «Waiting for you» holds Aynur's application: the days and the balance. «Approve» — and Aynur gets a notification. It is the same queue as in the CRM and in Time: decided in one place, decided everywhere.",
        },
        do: async (p, l, h) => {
          await signIn(p, h, env("GUIDE_LEAD_PHONE"), env("GUIDE_LEAD_PASSWORD"));
          await centre(p, tid("kabinet-block-lead"));
          await h.holdUntil(0.3);
          await openTile(p, h, "approvals");
          await h.hover(["[data-testid^='kabinet-approval-']"]);
          await h.holdUntil(0.7);
          await h.click(["[data-testid^='kabinet-approve-']"]);
        },
      },
      {
        voice: {
          az: "«Komandam bu gün» — kim işdədir, kim gecikib, kim gəlməyib, kadrlar şöbəsinin «Bu gün» səhifəsindəki kimi. Kabinet Time tətbiqinin brauzerdəki halıdır: eyni nömrə, eyni parol, eyni rəqəmlər — heç nə ikinci dəfə yazılmır.",
          ru: "«Моя команда сегодня» — кто на работе, кто опоздал, кто не пришёл, как на странице «Сегодня» у отдела кадров. Кабинет — это приложение Time в браузере: тот же номер, тот же пароль, те же цифры, ничего не заводится второй раз.",
          en: "«My team today» — who is at work, who is late and who hasn't come, just like HR's «Today» page. The kabinet is the Time app in a browser: the same number, the same password, the same numbers — nothing is entered twice.",
        },
        do: async (p, l, h) => { await openTile(p, h, "team"); await h.hover([tid("kabinet-team-today")]); },
      },
    ],
  },

  // ════════════════════════════════════════════════════════════════════════
  // 4. «Elanlar» — announcements and birthdays
  // Before each take: the employee's file has a birth date a few days ahead; «Show birthdays to employees» on.
  // The announcement texts are per language, so each take adds its own.
  // ════════════════════════════════════════════════════════════════════════
  "personnel-announcements": {
    route: ANNOUNCEMENTS,
    title: { az: "Elanlar", ru: "Объявления", en: "Announcements" },
    scenes: [
      {
        voice: {
          az: "«Elanlar»: kadrlar şöbəsi elanı bütün şirkətə və ya bir şöbəyə yazır, əməkdaşlar onu «Kabinetim»də və Time tətbiqində görür. Yanında — yaxın ad günləri.",
          ru: "«Объявления»: отдел кадров пишет объявление всей компании или одному отделу, сотрудники видят его в «Моём кабинете» и в приложении Time. Рядом — ближайшие дни рождения.",
          en: "«Announcements»: HR writes an announcement to the whole company or to one department, and employees see it in «My kabinet» and in the Time app. Beside it are the coming birthdays.",
        },
        ready: [tid("announcements-page")],
        do: async (p, l, h) => { remember(l); await h.moveTo([tid("announcements-list")]); await h.holdUntil(0.7); await h.hover([tid("birthdays-card")]); },
      },
      {
        voice: {
          az: "«Yeni elan»: başlıq və mətn. Kimə — bütün şirkət. «Sabitlə» — elan həmişə siyahının başında qalır. «Əməkdaşlara bildiriş göndər» — Time tətbiqi olanlara telefonda yalnız başlıq görünür.",
          ru: "«Новое объявление»: заголовок и текст. Кому — вся компания. «Закрепить» — объявление всегда наверху списка. «Отправить сотрудникам уведомление» — у кого есть Time, на телефоне виден только заголовок.",
          en: "«New announcement»: a title and the text. For — the whole company. «Pin» keeps it at the top of the list. «Send employees a notification» — those with Time see only the title on their phone.",
        },
        do: async (p, l, h) => {
          const words = NEWS[l] ?? NEWS.az;
          await h.click([tid("announcement-new")]);
          await waitFor(p, tid("announcement-form"));
          await h.fill([tid("announcement-title")], words.title);
          await put(p, h, tid("announcement-body"), words.body);
          await h.holdUntil(0.6);
          await h.click([tid("announcement-pinned")]);
          await h.holdUntil(0.8);
          await h.click([tid("announcement-notify")]);
        },
      },
      {
        voice: {
          az: "«Dərc et». Elan dərc olundu və əməkdaşlara bildiriş getdi — bir dəfə. Elanı sonra dəyişmək olar, bildiriş isə ikinci dəfə getmir.",
          ru: "«Опубликовать». Объявление опубликовано, сотрудникам ушло уведомление — один раз. Объявление потом можно изменить, но уведомление второй раз не уйдёт.",
          en: "«Publish». The announcement is out and employees were notified — once. You can change it later, but the notification does not go out a second time.",
        },
        do: async (p, l, h) => { await h.click([tid("announcement-save")]); await waitFor(p, tid("announcements-notice"), 8000); await h.hover([tid("announcement-row")]); },
      },
      {
        voice: {
          az: "İkinci elan yalnız Satış şöbəsinə: ilin yekun hesabatı barədə. Son göstərilmə günü — iyirmi yeddi dekabr; ondan sonra elan özü gizlənir. Bu dəfə bildirişsiz.",
          ru: "Второе объявление — только отделу продаж: об итоговом отчёте за год. Последний день показа — двадцать седьмое декабря, после него объявление скроется само. В этот раз без уведомления.",
          en: "A second announcement goes to Sales only, about the year's closing report. The last day shown is the twenty-seventh of December; after that it hides itself. No notification this time.",
        },
        do: async (p, l, h) => {
          const words = NEWS[l] ?? NEWS.az;
          await h.click([tid("announcement-new")]);
          await waitFor(p, tid("announcement-form"));
          await h.fill([tid("announcement-title")], words.sales);
          await put(p, h, tid("announcement-body"), words.salesBody);
          await choose(p, h, tid("announcement-department"), { label: "Satış" });
          await setValue(p, h, tid("announcement-until"), SALES_UNTIL);
          await h.holdUntil(0.8);
          await h.click([tid("announcement-save")]);
        },
      },
      {
        voice: {
          az: "«Yaxın ad günləri»: Aynurun ad günü bir neçə gündən sonradır. Doğum tarixi şəxsi işdən götürülür, amma «Kabinetim»də və Time-da yalnız gün və ay görünür — il heç vaxt. Ad günlərini göstərmək bütövlükdə şirkətin seçimidir, bu düymə ilə söndürülür.",
          ru: "«Ближайшие дни рождения»: у Айнур через несколько дней. Дата берётся из личного дела, но в «Кабинете» и в Time видны только день и месяц — год никогда. Показывать дни рождения или нет, решает компания — этим переключателем.",
          en: "«Coming birthdays»: Aynur's is a few days away. The date comes from the personal file, but «My kabinet» and Time show only the day and the month — never the year. Whether birthdays are shown at all is the company's choice, made with this switch.",
        },
        do: async (p, l, h) => { await centre(p, tid("birthdays-card")); await h.hover([tid("birthdays-list")]); await h.holdUntil(0.75); await h.hover([tid("birthdays-shown")]); },
      },
      {
        voice: {
          az: "Aynurun kabinetində elanlar paneldədir: sabitlənmiş elan yuxarıda, yanında yaxın ad günləri. Satış şöbəsinin elanını Aynur görmür — o, marketinqdədir.",
          ru: "В кабинете Айнур объявления прямо на панели: закреплённое наверху, рядом ближайшие дни рождения. Объявление отдела продаж Айнур не видит — она в маркетинге.",
          en: "In Aynur's kabinet the announcements are right on the panel: the pinned one at the top, the coming birthdays beside it. She does not see the Sales announcement — she is in Marketing.",
        },
        get route() { return KABINET(takeLang); },
        ready: [SIGN_IN, PANEL],
        do: async (p, l, h) => {
          await signIn(p, h, env("GUIDE_KABINET_PHONE"), env("GUIDE_KABINET_PASSWORD"));
          await centre(p, tid("kabinet-news"));
          await h.hover([tid("kabinet-announcements")]);
          await h.holdUntil(0.7);
          await h.hover([tid("kabinet-birthdays")]);
        },
      },
      {
        voice: {
          az: "«Bütün elanlar»da hamısı bir yerdədir. Əməkdaş öz ad gününü iş yoldaşlarından gizlədə bilər — «Gizlət»; fikrini dəyişsə, «Göstər». Kadrlar şöbəsi tarixi şəxsi işdə görməyə davam edir.",
          ru: "В «Все объявления» — всё в одном месте. Сотрудник может скрыть свой день рождения от коллег — «Скрыть»; передумает — «Показать». Отдел кадров по-прежнему видит дату в личном деле.",
          en: "«All announcements» has them all in one place. An employee can hide their own birthday from colleagues — «Hide»; changed their mind — «Show». HR still sees the date in the personal file.",
        },
        do: async (p, l, h) => {
          await h.click([tid("kabinet-news-all")]);
          await waitFor(p, tid("kabinet-own-birthday"), 8000);
          await h.hover([tid("kabinet-own-birthday")]);
          await h.holdUntil(0.5);
          await h.click([tid("kabinet-own-birthday-toggle")]);
          await h.holdUntil(0.8);
          await h.click([tid("kabinet-own-birthday-toggle")]);
        },
      },
    ],
  },
};
