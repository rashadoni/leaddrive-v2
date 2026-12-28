/**
 * «Dəstək» / Service Desk (owner 2026-12-27: «интерактивные, интуитивные, с виджетами», then «сниму 18 уроков на новом виде»):
 * six films — the requests, one request's card, the complaints, the deadlines, who takes what, and the customer's portal.
 * Recorded on a stand with a made-up appliance shop (scripts/help-video/service-desk-film-seed.ts, the outside kept away by
 * service-desk-film-net.cjs).
 *
 * Everything pressed is really done by the application, so the shop is seeded again before every take.
 * FILM_SEED_PASSWORD is the made-up shop's password: the customer signs in to the portal with it in the frame, as dots.
 */
import { lift, press, quoted, say, show, v, waitFor, write } from "./events-surveys.mjs";

const T = (id) => `main [data-testid='${id}']`;
const DIALOG = "[role='dialog']";
const D = (id) => `${DIALOG} [data-testid='${id}']`;
/** A native list opens outside the page and is never in the frame: the cursor comes to it and the choice changes. */
const choose = async (p, h, selector, value) => { await show(p, h, selector); await p.locator(selector).first().selectOption(value, { timeout: 4000 }).catch(() => console.log(`    ! not on the screen: ${selector} = ${value}`)); };
/** A message that slid in covers the buttons in the corner: the hand waits until it has gone. */
const toastGone = (p) => p.locator("[data-sonner-toast]").first().waitFor({ state: "hidden", timeout: 6000 }).catch(() => {});
const REQUEST = (number) => `main [data-request='film-sd-ticket-${number}']`;
const MACRO = "main button[data-testid^='case-macro-']";

const CARD = "/tickets/film-sd-ticket-142";
const NOTE = v("Kuryerlə danışdım, maşın yoldadır.", "Поговорил с курьером, машина в пути.", "I spoke to the courier, it is on its way.");
const FRIDGE = v("Soyuducu işləmir", "Холодильник не работает", "The fridge does not work");
const FRIDGE_TEXT = v("Dünən alınıb, bu gün soyutmur.", "Куплен вчера, сегодня не холодит.", "Bought yesterday, not cooling today.");
const RUDE = v("Çatdırılma iki dəfə ləğv olundu, heç kim xəbər vermədi.", "Доставку дважды отменили и никто не предупредил.", "The delivery was cancelled twice and nobody told me.");
const DEPARTMENT = v("Çatdırılma şöbəsi", "Отдел доставки", "Delivery department");
const DRAFT = v("Soyuducunu necə yerləşdirmək olar?", "Как поставить холодильник?", "How to place a fridge");
const ASK = v("Zəmanət kartını itirmişəm. Çek qalıb, bu kifayətdir?", "Потеряла гарантийный талон. Чек остался, этого достаточно?", "I have lost my warranty card. I still have the receipt, is that enough?");

export default {
  // ── 1. Müraciətlər ────────────────────────────────────────────
  tickets: {
    route: "/tickets", title: v("Müraciətlər: kim cavab gözləyir", "Обращения: кто ждёт ответа", "Requests: who is waiting for an answer"),
    scenes: [
      {
        ready: T("desk-main"),
        voice: v(
          "Müştərilərin bütün müraciətləri burada toplanır: e-poçtdan, saytdan, portaldan və WhatsApp-dan. Ən çox gözləyən müştəri həmişə yuxarıdadır.",
          "Здесь собираются все обращения клиентов: из почты, с сайта, из портала и из WhatsApp. Клиент, который ждёт дольше всех, всегда наверху.",
          "All customer requests come together here: from email, the website, the portal and WhatsApp. The customer who has waited longest is always on top."),
        do: async (p, l, h) => { await h.holdUntil(0.6); await h.moveTo([`${T("desk-main")} h2`]); },
      },
      {
        voice: v(
          "Nə yazıb, nə qədər gecikmişik və müraciətə kim baxır, hamısı görünür. «Sonrakı» düyməsi növbəti müştərini gətirir.",
          "Видно, что он написал, насколько мы опоздали и кто этим занимается. Кнопка «Следующее» показывает следующего клиента.",
          "You see what they wrote, how late we are and who is on it. The «Next» button brings the next customer."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.moveTo([`${T("desk-main")} [data-tone]`]); await h.holdUntil(0.62); await press(p, h, T("desk-next")); },
      },
      {
        voice: v(
          "Yandakı halqa sözümüzü necə tutduğumuzu göstərir: on açıq müraciətdən neçəsi vaxtında gedir və neçəsi gecikib.",
          "Кольцо рядом показывает, как мы держим слово: сколько из открытых обращений идут в срок и сколько опоздали.",
          "The ring beside it shows how we keep our word: how many of the open requests are on time and how many are late."),
        do: async (p, l, h) => { await h.holdUntil(0.15); await show(p, h, T("desk-promise")); },
      },
      {
        voice: v(
          "Aşağıda dörd rəf var: əvvəlcə bunlar, bizdən cavab gözləyənlər, bizim müştəridən cavab gözlədiklərimiz və həll olunanlar. Rəfə basın, yalnız onun müraciətləri qalır.",
          "Ниже четыре полки: сначала эти, ждут нашего ответа, ждём ответа клиента и решённые. Нажмите на полку, и останутся только её обращения.",
          "Below are four shelves: these first, waiting for our answer, we wait for the customer, and solved. Press a shelf, and only its requests stay."),
        do: async (p, l, h) => {
          await h.moveTo([T("desk-shelf-first")]); await h.holdUntil(0.3); await h.moveTo([T("desk-shelf-us")]); await h.holdUntil(0.48); await h.moveTo([T("desk-shelf-them")]);
          await h.holdUntil(0.72); await press(p, h, T("desk-shelf-them")); await h.holdUntil(0.95); await press(p, h, T("desk-shelf-us"));
        },
      },
      {
        voice: v(
          "Kartdakı zolaq qalan vaxtdır. Yaşıl: vaxt var. Narıncı: iki saatdan az qalıb. Qırmızı: vaxt keçib.",
          "Полоса на карточке это оставшееся время. Зелёная: время есть. Оранжевая: меньше двух часов. Красная: срок прошёл.",
          "The bar on a card is the time that is left. Green: there is time. Orange: under two hours. Red: the time has passed."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await show(p, h, `${REQUEST(137)} [data-tone]`); await h.holdUntil(0.55); await show(p, h, `${REQUEST(142)} [data-tone]`); await h.holdUntil(0.8); await show(p, h, `${REQUEST(140)} [data-tone]`); },
      },
      {
        voice: v(
          "Müraciətə hələ heç kim baxmırsa, «Götür» basın. Adınız dərhal kartda və komandanın siyahısında görünür.",
          "Если обращением никто не занимается, нажмите «Взять». Ваше имя сразу появится на карточке и в списке команды.",
          "If nobody is on a request, press «Take». Your name shows at once on the card and in the team's list."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await press(p, h, `${REQUEST(142)} [data-testid^='desk-take-']`); await h.holdUntil(0.72); await show(p, h, T("desk-team")); },
      },
      {
        voice: v(
          "Eyni müraciətləri siyahı və ya lövhə kimi də görmək olar. Lövhədə kartı başqa sütuna çəkin, status dəyişəcək.",
          "Те же обращения можно увидеть списком или доской. На доске перетащите карточку в другой столбец, и статус изменится.",
          "The same requests can be seen as a list or a board. On the board, drag a card to another column, and the status changes."),
        do: async (p, l, h) => {
          const view = (n) => `main [data-tour-id='tickets-kanban-toggle'] button >> nth=${n}`;
          await h.holdUntil(0.15); await press(p, h, view(1)); await h.holdUntil(0.45); await press(p, h, view(2)); await waitFor(p, T("tickets-kanban-viewport"));
          await h.holdUntil(0.62); await h.moveTo([`${T("tickets-kanban-viewport")} >> text=TK-0137`]); await h.holdUntil(0.86); await press(p, h, view(0));
        },
      },
      {
        voice: v(
          "Müştəri zəng edibsə, müraciəti özünüz yazın. «Yeni müraciət» basın, mövzunu və problemi onun sözləri ilə yazın.",
          "Если клиент позвонил, запишите обращение сами. Нажмите «Новое обращение», впишите тему и опишите проблему его словами.",
          "If a customer calls, write the request down yourself. Press «New request», give the subject and describe the problem in their words."),
        do: async (p, l, h) => {
          await press(p, h, "main [data-tour-id='tickets-new']"); await waitFor(p, D("ticket-form-submit"));
          await write(p, h, `${DIALOG} input[id$='-subject']`, FRIDGE[l], 0.45); await choose(p, h, `${DIALOG} select[id$='-category']`, "warranty");
          await write(p, h, `${DIALOG} textarea[id$='-description']`, FRIDGE_TEXT[l], 0.88);
        },
      },
      {
        voice: v(
          "«Yarat» basın. Müraciət rəfinə düşür, həll müddəti isə özü hesablanır.",
          "Нажмите «Создать». Обращение встаёт на свою полку, а срок решения считается сам.",
          "Press «Create». The request goes to its shelf, and its deadline is counted by itself."),
        do: async (p, l, h) => { await press(p, h, D("ticket-form-submit")); const made = `main [data-testid='desk-card']:has-text(${JSON.stringify(FRIDGE[l])})`; await p.locator(DIALOG).first().waitFor({ state: "hidden", timeout: 15000 }).catch(() => {}); await press(p, h, T("desk-shelf-us")); await waitFor(p, made); await h.holdUntil(0.6); await show(p, h, made); },
      },
    ],
  },

  // ── 2. Bir müraciətin kartı ───────────────────────────────────
  "ticket-detail": {
    route: CARD, title: v("Müraciətin kartı: cavab və həll", "Карточка обращения: ответ и решение", "A request's card: answer and solve"),
    scenes: [
      {
        ready: T("case-path"),
        voice: v(
          "Müraciətin kartı. Yuxarıda onun yolu var: gəldi, kimsə baxır, cavab verildi, həll olundu. Rəngli addım indi harada olduğumuzu göstərir.",
          "Карточка обращения. Наверху его путь: пришло, взяли, ответили, решено. Цветной шаг показывает, где мы сейчас.",
          "This is a request's card. At the top is its way: came in, taken, answered, solved. The coloured step is where we are now."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.moveTo([`${T("case-path")} li >> nth=0`]); await h.holdUntil(0.55); await h.moveTo([`${T("case-path")} li >> nth=3`]); await h.holdUntil(0.8); await h.moveTo([`${T("case-path")} li >> nth=0`]); },
      },
      {
        voice: v(
          "Söhbət mesajlaşma kimi görünür. Kəmalə xanım paltaryuyan maşını üç gündür gözləyir və ikinci dəfə yazır.",
          "Разговор выглядит как переписка в мессенджере. Кямаля три дня ждёт стиральную машину и пишет уже второй раз.",
          "The talk looks like a messenger. Kamala has waited three days for a washing machine and is writing for the second time."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.moveTo([`${T("case-chat")} > div`]); },
      },
      {
        voice: v(
          "Sağda vaxt və kimin baxdığı görünür. Orxanın adına basın, müraciət ona keçir.",
          "Справа видно, сколько осталось времени и кто этим занимается. Нажмите на имя Орхана, и обращение перейдёт ему.",
          "On the right you see the time that is left and who is on it. Press Orxan's name, and the request goes to him."),
        do: async (p, l, h) => { await h.moveTo([T("case-time")]); await h.holdUntil(0.45); await press(p, h, `${T("case-people")} button:text-is("Orxan")`); },
      },
      {
        voice: v(
          "Yazışma uzundursa, «Qısaca danış» basın. Da Vinci bir neçə cümlə ilə deyir: nə baş verib və müştəri nə istəyir.",
          "Если переписка длинная, нажмите «Расскажи коротко». Da Vinci в двух-трёх фразах скажет, что случилось и чего хочет клиент.",
          "If the conversation is long, press «Tell it briefly». Da Vinci says in a few sentences what happened and what the customer wants."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await press(p, h, "main [data-tour-id='ticket-ai-summary']"); await waitFor(p, T("case-helper-says")); await h.holdUntil(0.6); await show(p, h, T("case-helper-says")); },
      },
      {
        voice: v(
          "«Da Vinci yazsın» cavabın qaralamasını hazırlayır. O özü heç nə göndərmir: oxuyun, düzəldin və «Göndər» basın.",
          "«Пусть напишет Da Vinci» готовит черновик ответа. Сам он ничего не отправляет: прочитайте, поправьте и нажмите «Отправить».",
          "«Let Da Vinci write» prepares a draft. It sends nothing by itself: read it, correct it and press «Send»."),
        do: async (p, l, h) => { await toastGone(p); await press(p, h, "main [data-tour-id='ticket-ai-draft']"); await h.holdUntil(0.55); await show(p, h, T("ticket-comment-composer")); await h.holdUntil(0.85); await press(p, h, T("ticket-send-message")); },
      },
      {
        voice: v(
          "«Komandaya qeyd» sarı rəngdədir. Onu yalnız əməkdaşlar görür, müştəriyə getmir.",
          "«Заметка команде» жёлтая. Её видят только сотрудники, клиенту она не уходит.",
          "«A note to the team» is yellow. Only colleagues see it, it does not go to the customer."),
        do: async (p, l, h) => { await press(p, h, T("ticket-compose-internal")); await write(p, h, T("ticket-comment-composer"), NOTE[l], 0.5); await press(p, h, T("ticket-send-message")); },
      },
      {
        voice: v(
          "Tez-tez təkrarlanan işlər plitələrdədir. «Kuryerə verildi» basın: CRM əvvəlcə nə dəyişəcəyini göstərir, sonra təsdiq edirsiniz.",
          "Частые действия собраны плитками. Нажмите «Передано курьеру»: CRM сначала покажет, что изменится, потом вы подтвердите.",
          "Things you do often are tiles. Press «Handed to the courier»: the CRM first shows what will change, then you confirm."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await press(p, h, `${MACRO} >> nth=0`); await waitFor(p, DIALOG); await h.holdUntil(l === "en" ? 0.36 : 0.52); await press(p, h, `${DIALOG} button:has-text(${quoted(say(l, "macrosPage.confirmApply"))})`); },
      },
      {
        voice: v(
          "Problem həll olunanda yuxarıda «Həll olundu» basın. Müştəri yenə yazsa, müraciəti yenidən açmaq olar.",
          "Когда вопрос решён, нажмите наверху «Решено». Если клиент напишет снова, обращение можно открыть ещё раз.",
          "When the problem is solved, press «Solved» at the top. If the customer writes again, the request can be opened again."),
        do: async (p, l, h) => { await p.locator(DIALOG).first().waitFor({ state: "hidden", timeout: 15000 }).catch(() => {}); await p.evaluate(() => document.querySelector("main")?.scrollTo({ top: 0, behavior: "smooth" })); await toastGone(p); await press(p, h, T("case-solve")); await waitFor(p, T("case-reopen")); await h.moveTo([T("case-time")]); await toastGone(p); await h.moveTo([T("case-reopen")]); },
      },
    ],
  },

  // ── 3. Şikayətlər ─────────────────────────────────────────────
  complaints: {
    route: "/complaints", title: v("Şikayətlər: ən təhlükəlisi birinci", "Жалобы: самая опасная первой", "Complaints: the most dangerous first"),
    scenes: [
      {
        ready: T("complaint-card"),
        voice: v(
          "Şikayət adi sualdan ağırdır, ona görə ayrıca reyestrdə durur. Hər birinin nömrəsi və riski var. Ən təhlükəlisi yuxarıdadır.",
          "Жалоба весомее обычного вопроса, поэтому стоит в отдельном реестре. У каждой есть номер и риск. Самая опасная наверху.",
          "A complaint weighs more than an ordinary question, so it stands in a register of its own. Each has a number and a risk. The most dangerous one is on top."),
        do: async (p, l, h) => { await h.holdUntil(0.45); await h.moveTo([`${T("complaint-card")} >> nth=0`]); },
      },
      {
        voice: v(
          "Rəflər riskə görədir: yüksək, orta, aşağı. Birinə basın, yalnız onlar qalır. Bir də basın, hamısı qayıdır.",
          "Полки разложены по риску: высокий, средний, низкий. Нажмите на одну, и останутся только эти жалобы. Нажмите ещё раз, и вернутся все.",
          "The shelves go by risk: high, medium, low. Press one, and only those stay. Press it again, and all come back."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await press(p, h, T("complaint-shelf-medium")); await h.holdUntil(0.8); await press(p, h, T("complaint-shelf-medium")); },
      },
      {
        route: "/complaints/new", ready: T("complaint-new-form"),
        voice: v(
          "Yeni şikayət üç sualdır. Birinci: nə baş verib? Müştərinin adını və sözlərini olduğu kimi yazın.",
          "Новая жалоба это три вопроса. Первый: что случилось? Впишите имя клиента и его слова как есть.",
          "A new complaint is three questions. The first: what happened? Write the customer's name and their words as they are."),
        do: async (p, l, h) => { await write(p, h, T("complaint-new-customer"), "Rauf Kərimov", 0.45); await write(p, h, T("complaint-new-content"), RUDE[l], 0.86); await press(p, h, T("complaint-new-submit")); },
      },
      {
        voice: v(
          "İkinci: nə dərəcədə ciddidir? Sağlamlıq, yanğın və qanun yüksək riskdir, pul və gecikmə orta.",
          "Второй: насколько это серьёзно? Здоровье, пожар и закон это высокий риск, деньги и задержка средний.",
          "The second: how serious is it? Health, fire and the law are a high risk, money and a delay are medium."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.moveTo([T("complaint-risk-high")]); await h.holdUntil(0.66); await press(p, h, T("complaint-risk-medium")); await h.holdUntil(0.88); await press(p, h, T("complaint-new-submit")); },
      },
      {
        voice: v(
          "Üçüncü: kim araşdırsın? Şöbəni seçin və şikayəti yazın. O, dərhal nömrə alır.",
          "Третий: кто разберётся? Выберите отдел и запишите жалобу. Она сразу получит номер.",
          "The third: who looks into it? Choose the department and record the complaint. It gets its number at once."),
        do: async (p, l, h) => { await h.holdUntil(0.35); await press(p, h, `${T("complaint-new-question")} button:has-text(${JSON.stringify(DEPARTMENT[l])})`); await h.holdUntil(0.75); await press(p, h, T("complaint-new-submit")); await waitFor(p, T("complaint-detail-workspace")); },
      },
      {
        route: "/complaints", ready: T("complaint-card"),
        voice: v(
          "Şikayət həll olunubsa, kartda «Həll olundu» basın. Özünüz qərar verə bilmirsinizsə, «Rəhbərə ötür»: status dəyişir və bu, hamıya görünür.",
          "Если жалоба решена, нажмите на карточке «Решено». Не можете решить сами, «Передать руководителю»: статус изменится, и это увидят все.",
          "If a complaint is solved, press «Solved» on its card. If you cannot decide it yourself, «Pass to a manager»: the status changes, and everyone sees it."),
        do: async (p, l, h) => { await h.holdUntil(0.15); await show(p, h, T("complaint-solve-film-sd-ticket-120")); await h.holdUntil(0.5); await press(p, h, T("complaint-raise-film-sd-ticket-120")); },
      },
      {
        voice: v(
          "Bütün sütunlar və filtrlər «Cədvəl» görünüşündədir. Reyestri Excel faylı kimi yükləmək də olar.",
          "Все столбцы и фильтры есть в виде «Таблица». Реестр можно выгрузить и в Excel.",
          "All the columns and filters are in the «Table» view. The register can also be saved as an Excel file."),
        do: async (p, l, h) => { await press(p, h, `main button:text-is(${quoted(say(l, "serviceDesk.complaints.table"))})`); await h.holdUntil(0.5); await toastGone(p); await press(p, h, T("complaints-secondary-actions")); await h.holdUntil(0.8); await h.moveTo(["[data-testid='complaints-export']"]); await h.holdUntil(0.97); await p.keyboard.press("Escape"); },
      },
    ],
  },

  // ── 4. Müddətlər ──────────────────────────────────────────────
  "sla-policies": {
    route: "/settings/sla-policies", title: v("Müştəriyə nə vaxt cavab veririk", "Когда мы отвечаем клиенту", "When we answer the customer"),
    scenes: [
      {
        ready: T("deadline-high"),
        voice: v(
          "Müştəriyə nə vaxt cavab verəcəyinizi burada söz verirsiniz. Hər prioritetin öz plitəsi var: kritik, yüksək, orta və aşağı.",
          "Здесь вы обещаете, когда клиент получит ответ. У каждого приоритета своя плитка: критический, высокий, средний и низкий.",
          "Here you promise when a customer gets an answer. Each priority has its own tile: critical, high, medium and low."),
        do: async (p, l, h) => { await h.holdUntil(0.5); await h.moveTo([`${T("deadline-critical")} h2`]); await h.holdUntil(0.7); await h.moveTo([`${T("deadline-high")} h2`]); },
      },
      {
        voice: v(
          "Plitədə iki rəqəm var: ilk cavab və həll. Altındakı xətt nümunədir: müştəri saat onda yazıbsa, nə vaxt cavab, nə vaxt həll alacaq.",
          "На плитке два числа: первый ответ и решение. Линия под ними это пример: клиент написал в десять, когда он получит ответ и когда решение.",
          "A tile has two figures: the first answer and the solution. The line below is an example: a customer wrote at ten, when is the answer and when the solution."),
        do: async (p, l, h) => { await h.moveTo([T("deadline-high-first")]); await h.holdUntil(0.3); await h.moveTo([T("deadline-high-solve")]); await h.holdUntil(0.5); await show(p, h, `${T("deadline-high")} [role='img']`); },
      },
      {
        voice: v(
          "Yüksək prioritetdə müştəri tez cavab gözləyir. Minusa basın: nümunə dərhal dəyişir. Söz isə yalnız «Yadda saxla» basandan sonra işləyir.",
          "При высоком приоритете клиент ждёт быстрого ответа. Нажмите минус: пример сразу изменится. А обещание начнёт действовать только после «Сохранить».",
          "With a high priority the customer expects a quick answer. Press minus: the example changes at once. The promise starts to work only after «Save»."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await press(p, h, T("deadline-high-first-less")); await h.holdUntil(0.85); await press(p, h, T("deadline-high-save")); },
      },
      {
        voice: v(
          "Aşağıda yazılıb: gecikəndə nə olur. Müddətə yarım saat qalanda menecerlər xəbər tutur, müddət keçəndə prioritet qalxır. Açar qaydanı söndürür və yandırır.",
          "Ниже написано, что будет при опоздании. За полчаса до срока узнают менеджеры, после срока поднимается приоритет. Переключатель выключает и включает правило.",
          "Below is what happens when it is late. Half an hour before the deadline the managers hear of it, after it the priority goes up. The switch turns a rule off and on."),
        do: async (p, l, h) => { await toastGone(p); await lift(p, h, T("late-rules")); await h.holdUntil(0.3); await h.moveTo([`${T("late-rules")} [role='switch'] >> nth=0`]); await h.holdUntil(0.58); await h.moveTo([`${T("late-rules")} [role='switch'] >> nth=1`]); },
      },
      {
        voice: v(
          "Adətən vaxt gecə və həftəsonu da gedir. Yalnız iş saatlarını saymaq üçün «Cədvəl» görünüşündə qaydanı açın və iş təqvimini seçin.",
          "Обычно время идёт и ночью, и в выходные. Чтобы считать только рабочие часы, в виде «Таблица» откройте правило и выберите рабочий календарь.",
          "Normally time runs at night and at weekends too. To count only working hours, open a policy in the «Table» view and choose a working calendar."),
        do: async (p, l, h) => {
          await h.holdUntil(0.35); await press(p, h, `main button:text-is(${quoted(say(l, "serviceDesk.deadlines.table"))})`); await waitFor(p, T("sla-policy-row"));
          await press(p, h, `${T("sla-policy-row")} >> nth=1 >> button >> nth=-1`); await press(p, h, "[role='menuitem'][data-testid^='sla-policy-edit-']"); await waitFor(p, D("sla-policy-submit")); await show(p, h, `${DIALOG} #sla-calendar-selection`);
        },
      },
      {
        route: "/tickets", ready: T("desk-main"),
        voice: v(
          "Nəticəni müraciətlər səhifəsində görürsünüz: hər kartda qalan vaxt, yuxarıda isə ən çox gözləyən müştəri.",
          "Результат виден на странице обращений: на каждой карточке оставшееся время, а наверху клиент, который ждёт дольше всех.",
          "You see the result on the requests page: the time left on every card, and the customer who has waited longest on top."),
        do: async (p, l, h) => { await h.holdUntil(0.4); await show(p, h, `${REQUEST(142)} [data-tone]`); await h.holdUntil(0.75); await show(p, h, `${T("desk-main")} h2`); },
      },
    ],
  },

  // ── 5. Kim nəyə baxır ─────────────────────────────────────────
  "skill-routing": {
    route: "/support/skill-routing", title: v("Kim nəyə baxır", "Кто чем занимается", "Who does what"),
    scenes: [
      {
        ready: T("who-asks"),
        voice: v(
          "Müraciəti bilən adam almalıdır. Əvvəlcə yoxlayın: çatdırılma ilə bağlı müraciət gəlsə, kimə gedəcək? Səhifə dərhal deyir: Orxana.",
          "Обращение должен получать тот, кто разбирается. Сначала проверьте: придёт обращение о доставке, кому оно уйдёт? Страница сразу отвечает: Орхану.",
          "A request should go to somebody who knows. Try it first: a request about delivery comes, who gets it? The page answers at once: Orxan."),
        do: async (p, l, h) => { await h.holdUntil(0.4); await press(p, h, T("who-kind-delivery")); await h.holdUntil(0.8); await h.moveTo([T("who-answer")]); },
      },
      {
        voice: v(
          "Hər adamın kartında bildiyi işlər qeyd olunub. Nigara da çatdırılmanı verək: bir dəfə basın. Yadda saxlamaq lazım deyil.",
          "На карточке каждого отмечено, чем он занимается. Дадим доставку и Нигяр: одно нажатие. Сохранять отдельно не нужно.",
          "Each person's card is marked with what they do. Let us give delivery to this colleague too: one press. There is nothing else to save."),
        do: async (p, l, h) => { const nigar = `${T("who-person")}:has-text("Nigar")`; await h.holdUntil(0.25); await show(p, h, nigar); await h.holdUntil(0.6); await press(p, h, `${nigar} [data-testid$='-delivery']`); await h.holdUntil(0.85); await show(p, h, T("who-answer")); },
      },
      {
        voice: v(
          "Quraşdırmanı yoxlayaq. Ayseldə bu iş qeyd olunub, amma belə müraciətlər üçün növbə yoxdur. Düyməyə basın, CRM növbəni özü yaradır.",
          "Проверим установку. У Айсель это отмечено, но очереди для таких обращений нет. Нажмите кнопку, и CRM создаст её сама.",
          "Let us try installation. Aysel is marked for it, but there is no queue for such requests. Press the button, and the CRM makes one."),
        do: async (p, l, h) => { await press(p, h, T("who-kind-installation")); await h.holdUntil(0.75); await press(p, h, T("who-make-queue")); await h.holdUntil(0.97); await h.moveTo([T("who-answer")]); },
      },
      {
        voice: v(
          "Kimsə fasilədədirsə, açarını söndürün: ona yeni müraciət düşmür. Götürdükləri isə onda qalır.",
          "Кто-то на перерыве, выключите его переключатель: новых обращений он не получит. Взятые остаются у него.",
          "If somebody is away, turn their switch off: they get no new requests. The ones they have stay with them."),
        do: async (p, l, h) => { const orxan = `${T("who-person")}:has-text("Orxan") [role='switch']`; await h.holdUntil(0.2); await press(p, h, orxan); await h.holdUntil(0.85); await press(p, h, orxan); },
      },
      {
        route: CARD, ready: T("case-people"),
        voice: v(
          "İndi sahibsiz bir müraciət açaq. «Uyğun adamı tap» basın: CRM çatdırılmanı bilənlərdən birini seçir.",
          "Откроем обращение, которым никто не занят. Нажмите «Подобрать подходящего»: CRM выберет одного из тех, кто знает доставку.",
          "Now open a request nobody is on. Press «Find the right person»: the CRM picks one of those who know delivery."),
        do: async (p, l, h) => { await h.holdUntil(0.35); await press(p, h, T("case-find")); await h.holdUntil(0.85); await h.moveTo([`${T("case-people")} p`]); },
      },
      {
        route: "/support/agent-desktop", ready: T("agent-desktop-workspace"),
        voice: v(
          "Əməkdaşın öz səhifəsi də var: «Operatorun iş yeri». Burada yalnız ona verilənlər durur, ən təcilisi birinci.",
          "У сотрудника есть и своя страница, «Рабочее место оператора». Здесь только назначенное ему, самое срочное первым.",
          "Each person also has a page of their own, the «Operator workspace». It holds only what was given to them, the most urgent first."),
        do: async (p, l, h) => { await h.holdUntil(0.5); await h.moveTo([T("agent-desktop-next-case")]); },
      },
    ],
  },

  // ── 6. Bilik bazası və müştəri portalı ────────────────────────
  "knowledge-base": {
    route: "/knowledge-base", title: v("Bilik bazası və müştəri portalı", "База знаний и портал клиента", "The knowledge base and the customer portal"),
    scenes: [
      {
        ready: T("knowledge-base-article-row"),
        voice: v(
          "Eyni suala hər gün cavab yazmamaq üçün məqalə yazın. Müştəri onu portalda özü oxuyur, sizə isə daha az müraciət gəlir.",
          "Чтобы не отвечать каждый день на один и тот же вопрос, напишите статью. Клиент сам прочтёт её в портале, а вам придёт меньше обращений.",
          "Instead of answering the same question every day, write an article. Customers read it themselves in the portal, and you get fewer requests."),
        do: async (p, l, h) => { await h.holdUntil(0.4); await h.moveTo([`${T("knowledge-base-article-row")} >> nth=1`]); },
      },
      {
        voice: v(
          "Bu məqalə hələ qaralamadır, müştərilər onu görmür. Redaktəni açın, status kimi «Nəşr edildi» seçin və yadda saxlayın.",
          "Эта статья пока черновик, клиенты её не видят. Откройте правку, смените статус на «Опубликовано» и сохраните.",
          "This article is still a draft, and customers cannot see it. Open editing, change the status to published, and save."),
        do: async (p, l, h) => {
          await press(p, h, `${T("knowledge-base-article-row")}:has-text(${JSON.stringify(DRAFT[l])}) >> [data-testid='knowledge-base-article-actions']`); await h.holdUntil(0.4);
          await press(p, h, `[role='menuitem']:has-text(${quoted(say(l, "common.edit"))})`); await waitFor(p, D("knowledge-article-submit"));
          await choose(p, h, `${DIALOG} #status`, "published"); await h.holdUntil(0.88); await press(p, h, D("knowledge-article-submit"));
        },
      },
      {
        route: "/settings/portal-users", ready: T("portal-user-row"),
        voice: v(
          "Portala giriş «Portal istifadəçiləri» səhifəsində verilir. Müştərinin sətrində «Girişi aç» basın: o, e-poçtu və öz şifrəsi ilə daxil olur.",
          "Доступ в портал выдаётся на странице «Пользователи портала». Нажмите «Включить доступ» в строке клиента: он входит по своей почте и паролю.",
          "Access to the portal is given on the «Portal users» page. Press «Enable access» in the customer's line: they sign in with their email and their own password."),
        do: async (p, l, h) => { await h.holdUntil(0.45); await show(p, h, `${T("portal-user-row")}:has-text("Anar") [data-testid='portal-user-access']`); },
      },
      {
        route: "/portal/login", ready: "input[type='password']",
        voice: v(
          "İndi müştərinin gözü ilə baxaq. Kəmalə xanım portala daxil olur.",
          "Теперь посмотрим глазами клиента. Кямаля входит в портал.",
          "Now let us look through the customer's eyes. Kamala signs in to the portal."),
        do: async (p, l, h) => {
          await write(p, h, "input[type='email']", "kamala@musteri.example", 0.5); await write(p, h, "input[type='password']", process.env.FILM_SEED_PASSWORD ?? "", 0.8);
          await h.click(["button[type='submit']"]); await waitFor(p, "[data-testid='portal-kinds']", 15_000);
        },
      },
      {
        route: "/portal/tickets", ready: "[data-testid='portal-kinds']",
        voice: v(
          "Portal onu adı ilə salamlayır. Yuxarıda mövzular şəkillə durur, aşağıda öz müraciətləri: hər birinin yolu bağlama kimi görünür.",
          "Портал здоровается с ней по имени. Наверху темы картинками, ниже её обращения: путь каждого виден, как у посылки.",
          "The portal greets her by name. At the top are the topics as pictures, below are her own requests: the way of each is seen like a parcel's."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.moveTo(["[data-testid='portal-kind-delivery']"]); await h.holdUntil(0.65); await show(p, h, "[data-testid='portal-ticket-row']"); },
      },
      {
        voice: v(
          "Zəmanəti seçir. Əvvəlcə bilik bazasındakı hazır cavab çıxır. Kömək etdisə, yazmağa ehtiyac yoxdur.",
          "Она выбирает гарантию. Сначала появляется готовый ответ из базы знаний. Если он помог, писать не нужно.",
          "She chooses warranty. First comes the ready answer from the knowledge base. If it helps, there is no need to write."),
        do: async (p, l, h) => { await press(p, h, "[data-testid='portal-kind-warranty']"); await h.holdUntil(0.4); await press(p, h, "[data-testid='portal-ready-answers'] button >> nth=0"); await h.holdUntil(0.8); await h.moveTo(["[data-testid='portal-answer-helped']"]); },
      },
      {
        voice: v(
          "Cavab yoxdursa, bir sahəyə öz sözləri ilə yazır və göndərir. Mövzunu və formanı doldurmaq lazım deyil.",
          "Если ответа нет, она пишет своими словами в одно поле и отправляет. Тему и анкету заполнять не нужно.",
          "If there is no answer, she writes in one field in her own words and sends it. There is no subject and no form to fill in."),
        do: async (p, l, h) => { await write(p, h, "[data-testid='portal-new-ticket-description']", ASK[l], 0.75); await press(p, h, "[data-testid='portal-new-ticket-submit']"); await waitFor(p, "[data-testid='portal-ticket-workspace'] [data-testid='portal-path']"); },
      },
      {
        route: "/portal/tickets/film-sd-ticket-129", ready: "#portal-rating-title",
        voice: v(
          "Həll olunmuş müraciəti müştəri qiymətləndirir: beş üzdən birini seçir və göndərir.",
          "Решённое обращение клиент оценивает: выбирает одно из пяти лиц и отправляет.",
          "The customer rates a solved request: they choose one of five faces and send it."),
        do: async (p, l, h) => {
          const rating = "section[aria-labelledby='portal-rating-title']";
          await show(p, h, `${rating} h2`); await h.holdUntil(0.4); await press(p, h, "[data-testid='portal-rate-5']"); await h.holdUntil(0.75);
          await press(p, h, `${rating} > button`); await waitFor(p, "main >> text=/5\\/5/");
        },
      },
      {
        route: "/tickets", ready: T("desk-main"),
        voice: v(
          "CRM-ə qayıdaq. Müştərinin yeni müraciəti artıq sizdədir və cavab gözləyir.",
          "Вернёмся в CRM. Новое обращение клиента уже у вас и ждёт ответа.",
          "Back to the CRM. The customer's new request is already with you, waiting for an answer."),
        do: async (p, l, h) => { await press(p, h, T("desk-shelf-us")); const made = `main [data-testid='desk-card']:has-text(${JSON.stringify(ASK[l].slice(0, 18))})`; await waitFor(p, made); await h.holdUntil(0.45); await show(p, h, made); },
      },
    ],
  },
};
