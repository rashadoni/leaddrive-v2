/**
 * «Dəstək» / Service Desk (owner 2026-12-27): six films — the requests, one request's card, the complaints, the deadlines, who
 * takes what, and the customer's portal. Recorded on a stand with a made-up appliance shop
 * (scripts/help-video/service-desk-film-seed.ts, the outside kept away by service-desk-film-net.cjs).
 *
 * Everything pressed is really done by the application, so the shop is seeded again before every take.
 * FILM_SEED_PASSWORD is the made-up shop's password: the customer signs in to the portal with it in the frame, as dots.
 */
import { button, lift, press, quoted, say, show, v, waitFor, write } from "./events-surveys.mjs";

const T = (id) => `main [data-testid='${id}']`;
const DIALOG = "[role='dialog']";
const D = (id) => `${DIALOG} [data-testid='${id}']`;
const ROW = (text) => `main tr:has-text(${JSON.stringify(text)})`;
const HAS = (text, tag = "button", inside = "main") => `${inside} ${tag}:has-text(${JSON.stringify(text)})`;
/** A native list opens outside the page and is never in the frame: the cursor comes to it and the choice changes. */
const choose = async (p, h, selector, value) => { await show(p, h, selector); await p.locator(selector).first().selectOption(value, { timeout: 4000 }).catch(() => console.log(`    ! not on the screen: ${selector} = ${value}`)); };
/** The number field is written over, not added to. */
const number = async (p, h, selector, value) => { await show(p, h, selector); await p.locator(selector).first().fill(String(value), { timeout: 4000 }).catch(() => console.log(`    ! not on the screen: ${selector}`)); };

/** A scene is awaited before its language is known to it: whichever of the three stands on the screen. */
const ANY = (text) => Object.values(text).map(ROW).join(", ");

/** A message that slid in covers the buttons in the corner: the hand waits until it has gone. */
const toastGone = (p) => p.locator("[data-sonner-toast]").first().waitFor({ state: "hidden", timeout: 6000 }).catch(() => {});

const CARD = "/tickets/film-sd-ticket-142";
const WASHER = v("Paltaryuyan maşın gəlməyib", "Стиральную машину не привезли", "The washing machine has not arrived");
const FRIDGE = v("Soyuducu işləmir", "Холодильник не работает", "The fridge does not work");
const FRIDGE_TEXT = v("Dünən alınıb, bu gün soyutmur.", "Куплен вчера, сегодня не холодит.", "Bought yesterday, not cooling today.");
const NOTE = v("Kuryerlə danışdım, maşın yoldadır.", "Поговорил с курьером, машина в пути.", "I spoke to the courier, it is on its way.");
const MACRO = v("Kuryerə verildi", "Передано курьеру", "Handed to the courier");
const SMOKE = v("Elektrik sobası tüstüləndi", "Электроплита задымилась", "The electric stove gave off smoke");
const RUDE = v("Çatdırılma iki dəfə ləğv olundu, heç kim xəbər vermədi.", "Доставку дважды отменили и никто не предупредил.", "The delivery was cancelled twice and nobody told me.");
const DEPARTMENT = v("Çatdırılma şöbəsi", "Отдел доставки", "Delivery department");
const ANSWER = v("Üzr istəyirik. Sobanı bu gün yenisi ilə əvəz edirik.", "Приносим извинения. Сегодня заменим плиту на новую.", "We are sorry. We are replacing the stove with a new one today.");
const RULE = v("İlk cavab gecikir", "Первый ответ опаздывает", "The first reply is late");
const QUEUE = v("Quraşdırma növbəsi", "Очередь установки", "Installation queue");
const DRAFT = v("Soyuducunu necə yerləşdirmək olar?", "Как поставить холодильник?", "How to place a fridge");
const ASK = v("Zəmanət kartını itirmişəm", "Потеряла гарантийный талон", "I have lost my warranty card");
const ASK_TEXT = v("Çek qalıb. Bu, kifayətdir?", "Чек остался. Этого достаточно?", "I still have the receipt. Is that enough?");

export default {
  // ── 1. Müraciətlər ────────────────────────────────────────────
  tickets: {
    route: "/tickets", title: v("Müraciətlər: siyahı və növbə", "Обращения: список и очередь", "Requests: the list and the queue"),
    scenes: [
      {
        ready: ROW("TK-0142"),
        voice: v(
          "Müştərilərin bütün müraciətləri burada toplanır: e-poçtdan, saytdan, portaldan və WhatsApp-dan. Hər sətir bir müştərinin bir sualıdır.",
          "Здесь собираются все обращения клиентов: из почты, с сайта, из портала и из WhatsApp. Каждая строка — один вопрос одного клиента.",
          "All customer requests come together here: from email, the website, the portal and WhatsApp. Each line is one question from one customer."),
        do: async (p, l, h) => { await h.holdUntil(0.35); await h.moveTo([ROW("TK-0142")]); await h.holdUntil(0.75); await h.moveTo([ROW("TK-0137")]); },
      },
      {
        voice: v(
          "Yuxarıda üç rəqəm var: neçə yeni müraciət gəlib, neçəsinin məsul şəxsi yoxdur və neçəsinin vaxtı keçib. Rəqəmə basın, siyahıda yalnız onlar qalır.",
          "Наверху три цифры: сколько пришло новых, у скольких нет ответственного и у скольких срок прошёл. Нажмите на цифру, и в списке останутся только они.",
          "There are three figures at the top: how many are new, how many have nobody on them, and how many are past the deadline. Press a figure, and only those stay in the list."),
        do: async (p, l, h) => {
          const tile = (n) => `main [data-tour-id='tickets-list'] button >> nth=${n}`;
          await h.moveTo([tile(0)]); await h.holdUntil(0.34); await h.moveTo([tile(1)]); await h.holdUntil(0.6);
          await press(p, h, tile(2)); await h.holdUntil(0.95); await press(p, h, tile(2));
        },
      },
      {
        voice: v(
          "SLA sütunu həll üçün nə qədər vaxt qaldığını göstərir. Yaşıl — vaxt var, narıncı — az qalıb, qırmızı — müddət keçib.",
          "Столбец SLA показывает, сколько времени осталось на решение. Зелёный — время есть, оранжевый — осталось мало, красный — срок прошёл.",
          "The SLA column shows how much time is left to solve it. Green means there is time, orange means little is left, red means the deadline has passed."),
        do: async (p, l, h) => {
          const cell = (n) => `${ROW(n)} td >> nth=7`;
          await h.holdUntil(0.35); await h.moveTo([cell("TK-0137")]); await h.holdUntil(0.6); await h.moveTo([cell("TK-0142")]); await h.holdUntil(0.8); await h.moveTo([cell("TK-0140")]);
        },
      },
      {
        voice: v(
          "Axtarış nömrə, mövzu və müştəri üzrə işləyir. Yanındakı siyahılar statusu, prioriteti və məsul şəxsi seçir.",
          "Поиск работает по номеру, теме и клиенту. Списки рядом выбирают статус, приоритет и ответственного.",
          "The search works by number, subject and customer. The lists beside it choose the status, the priority and who is responsible."),
        do: async (p, l, h) => {
          await write(p, h, T("tickets-search"), v("soyuducu", "холодильник", "fridge")[l], 0.5);
          await h.holdUntil(0.6); await show(p, h, `${T("tickets-filter-scroller")} select >> nth=1`);
          await h.holdUntil(0.92); await p.locator(T("tickets-search")).first().fill("");
        },
      },
      {
        voice: v(
          "Eyni müraciətləri lövhə kimi də görmək olar: hər sütun bir statusdur. Kartı növbəti sütuna çəkin, status dəyişəcək.",
          "Те же обращения можно увидеть доской: каждый столбец — это статус. Перетащите карточку в другой столбец, и статус изменится.",
          "The same requests can be seen as a board: each column is a status. Drag a card to another column, and the status changes."),
        do: async (p, l, h) => {
          const view = (n) => `main [data-tour-id='tickets-kanban-toggle'] button >> nth=${n}`;
          await press(p, h, view(1)); await waitFor(p, T("tickets-kanban-viewport")); await h.holdUntil(0.5);
          await h.moveTo([`${T("tickets-kanban-viewport")} >> text=TK-0137`]); await h.holdUntil(0.93); await press(p, h, view(0));
        },
      },
      {
        voice: v(
          "Müştəri zəng edibsə, müraciəti özünüz yazın. «Yeni müraciət» düyməsini basın, mövzunu, kateqoriyanı və prioriteti göstərin, problemi öz sözləri ilə yazın.",
          "Если клиент позвонил, запишите обращение сами. Нажмите «Новый тикет», укажите тему, категорию и приоритет и опишите проблему его словами.",
          "If a customer calls, write the request yourself. Press «New Ticket», give the subject, the category and the priority, and describe the problem in their words."),
        do: async (p, l, h) => {
          await press(p, h, "main [data-tour-id='tickets-new']"); await waitFor(p, D("ticket-form-submit"));
          await write(p, h, `${DIALOG} input[id$='-subject']`, FRIDGE[l], 0.5);
          await choose(p, h, `${DIALOG} select[id$='-category']`, "warranty"); await choose(p, h, D("ticket-form-priority"), "medium");
          await write(p, h, `${DIALOG} textarea[id$='-description']`, FRIDGE_TEXT[l], 0.95);
        },
      },
      {
        voice: v(
          "«Yarat» basın. Müraciət nömrəsini alır və siyahıya düşür, həll müddəti isə prioritetinə görə özü hesablanır.",
          "Нажмите «Создать». Обращение получает номер и встаёт в список, а срок решения считается сам, по приоритету.",
          "Press «Create». The request gets its number and joins the list, and its deadline is counted by itself from the priority."),
        do: async (p, l, h) => { await press(p, h, D("ticket-form-submit")); await waitFor(p, ROW(FRIDGE[l])); await h.holdUntil(0.5); await show(p, h, ROW(FRIDGE[l])); },
      },
      {
        voice: v(
          "Nədən başlamaq lazım olduğunu bilmirsinizsə, «Növbətini götür» basın. CRM ən təcili sahibsiz müraciəti sizə təyin edir və kartını açır.",
          "Не знаете, с чего начать, — нажмите «Взять следующий». CRM назначит вам самое срочное обращение без ответственного и откроет его карточку.",
          "If you do not know where to start, press «Take next». The CRM gives you the most urgent request nobody has taken, and opens its card."),
        do: async (p, l, h) => {
          await p.evaluate(() => document.querySelector("main [data-tour-id='tickets-list']")?.scrollIntoView({ block: "center", behavior: "smooth" }));
          await show(p, h, T("tickets-take-next")); await h.holdUntil(0.45); await press(p, h, T("tickets-take-next")); await waitFor(p, T("ticket-detail-workspace"));
        },
      },
    ],
  },

  // ── 2. Bir müraciətin kartı ───────────────────────────────────
  "ticket-detail": {
    route: CARD, title: v("Müraciətin kartı: cavab və həll", "Карточка обращения: ответ и решение", "A request's card: reply and resolve"),
    scenes: [
      {
        ready: T("ticket-quick-assign-self"),
        voice: v(
          "Müraciətin kartı. Yuxarıda onun yolu durur: yeni, açıq, icrada, gözləyir, həll edildi. Aşağıda müştəri, kanal və həllə qalan vaxt.",
          "Карточка обращения. Наверху его путь: новый, открыт, в работе, ожидание, решён. Ниже — клиент, канал и сколько осталось до срока.",
          "This is a request's card. At the top is its path: new, open, in progress, waiting, resolved. Below are the customer, the channel and the time left."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.moveTo([HAS(say(l, "tickets.statusInProgress"))]); await h.holdUntil(0.75); await h.moveTo([`main >> text=${quoted(say(l, "tickets.slaResolution"))}`]); },
      },
      {
        voice: v(
          "Müraciətin məsul şəxsi yoxdur. «Mənə təyin et» basın: indi hamı görür ki, onunla siz məşğulsunuz.",
          "У обращения нет ответственного. Нажмите «Назначить мне»: теперь все видят, что им занимаетесь вы.",
          "Nobody is responsible for this request yet. Press «Assign to me»: now everyone sees that you are on it."),
        do: async (p, l, h) => { await h.holdUntil(0.25); await press(p, h, T("ticket-quick-assign-self")); },
      },
      {
        voice: v(
          "Müştərinin öz sözləri «Müraciət detalları» bölməsindədir. Kəmalə xanım üç gündür paltaryuyan maşını gözləyir və ikinci dəfə yazır.",
          "Слова самого клиента — в разделе с деталями. Кямаля три дня ждёт стиральную машину и пишет уже второй раз.",
          "The customer's own words are in the details section. Kamala has waited three days for a washing machine and is writing for the second time."),
        do: async (p, l, h) => { await press(p, h, "main details.order-2 > summary"); await h.holdUntil(0.45); await lift(p, h, "main details.order-2"); },
      },
      {
        voice: v(
          "Yazışma uzundursa, «Xülasə» basın. Da Vinci bir neçə cümlə ilə deyir: nə baş verib və müştəri nə istəyir.",
          "Если переписка длинная, нажмите «Резюме». Da Vinci в двух-трёх фразах скажет, что случилось и чего хочет клиент.",
          "If the conversation is long, press «Summary». Da Vinci says in a few sentences what happened and what the customer wants."),
        do: async (p, l, h) => { await press(p, h, "main [data-tour-id='ticket-ai-summary']"); await h.holdUntil(0.6); await show(p, h, `main p.whitespace-pre-wrap:has-text(${JSON.stringify(v("üç gündür", "три дня", "three days")[l])}) >> nth=-1`); },
      },
      {
        voice: v(
          "«Da Vinci Cavab» isə cavabın qaralamasını yazır. O, özü heç nə göndərmir: mətni oxuyun, vaxtı yoxlayın, lazım olsa düzəldin.",
          "А «Da Vinci Ответ» пишет черновик ответа. Сам он ничего не отправляет: прочитайте текст, проверьте время и поправьте, если нужно.",
          "And «Da Vinci Reply» writes a draft. It sends nothing by itself: read the text, check the time, and correct it if needed."),
        do: async (p, l, h) => { await press(p, h, "main [data-tour-id='ticket-ai-draft']"); await h.holdUntil(0.55); await show(p, h, T("ticket-comment-composer")); },
      },
      {
        voice: v(
          "Sonra «Cavab ver» basın. Cavab yazışmada qalır, müştəri onu öz portalında görür. Müraciət WhatsApp-dan gəlibsə, cavab da oraya gedir.",
          "Затем отправьте ответ. Он остаётся в переписке, и клиент видит его в своём портале. Если обращение пришло из WhatsApp, ответ уходит туда же.",
          "Then send the reply. It stays in the conversation, and the customer sees it in their portal. If the request came from WhatsApp, the reply goes there."),
        do: async (p, l, h) => { await press(p, h, T("ticket-send-message")); await h.holdUntil(0.4); await show(p, h, `main [data-tour-id='ticket-comments'] p:has-text("18:00") >> nth=-1`); },
      },
      {
        voice: v(
          "Həmkarlara nəsə demək lazımdırsa, «Daxili qeyd» seçin. Onu yalnız komandanız görür, müştəri heç vaxt görmür.",
          "Если нужно что-то сказать коллегам, выберите внутреннюю заметку. Её видит только ваша команда, клиент — никогда.",
          "If you need to tell your colleagues something, choose «Internal note». Only your team sees it, never the customer."),
        do: async (p, l, h) => { await press(p, h, T("ticket-compose-internal")); await write(p, h, T("ticket-comment-composer"), NOTE[l], 0.7); await press(p, h, T("ticket-send-message")); },
      },
      {
        voice: v(
          "Tez-tez təkrarlanan addımları makro edir. Birini seçin: CRM əvvəlcə nə dəyişəcəyini göstərir, siz təsdiqləyəndən sonra hamısını birdən edir.",
          "Частые шаги делает макрос. Выберите его: CRM сначала покажет, что изменится, и сделает всё разом, когда вы подтвердите.",
          "A macro does the steps you repeat often. Choose one: the CRM first shows what will change, and does it all at once when you confirm."),
        do: async (p, l, h) => {
          await p.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" })); await h.moveTo(["main [data-tour-id='ticket-comments'] h2, main [data-tour-id='ticket-comments']"]);
          await toastGone(p); await press(p, h, "main [data-tour-id='ticket-macros']"); await h.holdUntil(0.45); await press(p, h, `[role='menuitem']:has-text(${JSON.stringify(MACRO[l])})`);
          await waitFor(p, DIALOG); await h.holdUntil(0.84); await press(p, h, HAS(say(l, "macrosPage.confirmApply"), "button", DIALOG));
        },
      },
      {
        voice: v(
          "Problem bitəndə «Həll edildi» basın. Müştəri portalda xidməti beş ulduzla qiymətləndirə bilər, yenidən yazsa, müraciət yenə açılır.",
          "Когда вопрос закрыт, нажмите «Решён». Клиент сможет в портале оценить помощь от одной до пяти звёзд, а если напишет снова, обращение откроется опять.",
          "When it is done, press «Resolved». The customer can rate the help in the portal with up to five stars, and if they write again, the request opens again."),
        do: async (p, l, h) => { await p.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" })); await p.locator(HAS(say(l, "tickets.statusResolved"))).first().scrollIntoViewIfNeeded().catch(() => {}); await h.sleep(500); await press(p, h, HAS(say(l, "tickets.statusResolved"))); },
      },
    ],
  },

  // ── 3. Şikayət reyestri ───────────────────────────────────────
  complaints: {
    route: "/complaints", title: v("Şikayət reyestri", "Реестр жалоб", "The complaints register"),
    scenes: [
      {
        ready: ANY(SMOKE),
        voice: v(
          "Şikayətlər adi suallardan ayrı saxlanır. Hər birinin öz nömrəsi, məsul şəxsi, risk səviyyəsi və son tarixi var.",
          "Жалобы хранятся отдельно от обычных вопросов. У каждой свой номер, ответственный, уровень риска и последний срок.",
          "Complaints are kept apart from ordinary questions. Each has its own number, a responsible person, a risk level and a deadline."),
        do: async (p, l, h) => { await h.holdUntil(0.35); await h.moveTo([ROW(SMOKE[l])]); await h.holdUntil(0.7); await h.moveTo([`${ROW(SMOKE[l])} td >> nth=3`]); },
      },
      {
        voice: v(
          "Ən təhlükəlilərini tapmaq üçün «Filtrlər» açın və yüksək riski seçin. Marka, məhsul və status üzrə də seçmək olar.",
          "Чтобы найти самые опасные, откройте фильтры и выберите высокий риск. Можно отобрать и по марке, товару и статусу.",
          "To find the most dangerous ones, open the filters and choose high risk. You can also choose by brand, product and status."),
        do: async (p, l, h) => {
          await press(p, h, T("complaints-filter-trigger")); await h.holdUntil(0.35);
          const risk = `[aria-labelledby='complaints-filter-title'] select >> nth=0`;
          await choose(p, h, risk, "high"); await h.holdUntil(0.85); await p.keyboard.press("Escape");
        },
      },
      {
        voice: v(
          "Yeni şikayəti «Yeni şikayət» düyməsi açır. Müştərinin adını və telefonunu yazın, sonra nə baş verdiyini onun dediyi kimi qeyd edin.",
          "Новую жалобу открывает кнопка «Новая жалоба». Впишите имя и телефон клиента, затем запишите, что случилось, как он это сказал.",
          "«New complaint» opens a new one. Enter the customer's name and phone, then write down what happened, the way they said it."),
        route: "/complaints/new", ready: T("complaint-new-form"),
        do: async (p, l, h) => {
          await write(p, h, T("complaint-new-customer"), "Rauf Kərimov", 0.3);
          await write(p, h, `${T("complaint-new-form")} input[placeholder*='055']`, "055 000 11 22", 0.5);
          await write(p, h, T("complaint-new-content"), RUDE[l], 0.92);
        },
      },
      {
        voice: v(
          "Aşağıda məsul şöbəni və risk səviyyəsini seçin. Risk şikayətin prioritetini müəyyən edir, prioritet isə cavab müddətini. «Yarat» basın.",
          "Ниже выберите ответственный отдел и уровень риска. Риск задаёт приоритет жалобы, а приоритет — срок ответа. Нажмите «Создать».",
          "Below, choose the responsible department and the risk level. The risk sets the complaint's priority, and the priority sets the deadline. Press «Create»."),
        do: async (p, l, h) => {
          await write(p, h, `${T("complaint-new-form")} input[list='dept-list']`, DEPARTMENT[l], 0.4);
          await choose(p, h, `${T("complaint-new-form")} select:has(option[value='high'])`, "high");
          await h.holdUntil(0.78); await press(p, h, T("complaint-new-submit"));
        },
      },
      {
        route: "/complaints/film-sd-ticket-120", ready: T("complaint-detail-workspace"),
        voice: v(
          "Şikayətin kartı. Elektrik sobası tüstülənib, risk yüksəkdir. Yuxarıda son tarix və şöbə, aşağıda müştəri və məhsul haqqında təfərrüatlar.",
          "Карточка жалобы. Электроплита задымилась, риск высокий. Наверху срок и отдел, ниже — подробности о клиенте и товаре.",
          "A complaint's card. An electric stove gave off smoke, and the risk is high. The deadline and department are at the top, details of the customer and the product below."),
        do: async (p, l, h) => { await h.holdUntil(0.45); await press(p, h, "main details > summary"); await h.holdUntil(0.6); await lift(p, h, "main details"); },
      },
      {
        voice: v(
          "Məsul şəxsi burada dəyişmək olar: adı seçin və «Məsul şəxsi saxla» basın.",
          "Ответственного можно сменить здесь: выберите имя и сохраните.",
          "The responsible person can be changed here: choose a name and save."),
        do: async (p, l, h) => { await choose(p, h, T("complaint-assignee-select"), { label: "Aysel Məmmədova" }); await h.holdUntil(0.6); await press(p, h, T("complaint-assignee-save")); },
      },
      {
        voice: v(
          "Müştəriyə cavabı yazın və göndərin. O, şikayətin tarixçəsində qalır: sonra kim nə vəd etdiyini görmək olur.",
          "Напишите ответ клиенту и отправьте. Он остаётся в истории жалобы: потом видно, кто и что обещал.",
          "Write the answer to the customer and send it. It stays in the complaint's history, so later you can see who promised what."),
        do: async (p, l, h) => { await write(p, h, T("complaint-response-composer"), ANSWER[l], 0.5); await press(p, h, T("complaint-response-send")); },
      },
      {
        voice: v(
          "Məsələ bağlanıbsa, «Həll olundu» basın. Qərar sizdən yuxarıdadırsa, «Eskalasiya et» basın. Reyestrin hamısını Excel-ə yükləmək də olar.",
          "Вопрос закрыт — нажмите «Решено». Если решать не вам, нажмите «Передать выше». Весь реестр можно выгрузить в Excel.",
          "If it is settled, press «Resolved». If the decision is above you, press «Escalate». The whole register can also be downloaded to Excel."),
        do: async (p, l, h) => { await show(p, h, T("complaint-status-escalated")); await h.holdUntil(0.12); await h.moveTo([T("complaint-status-resolved")]); await h.holdUntil(0.3); await h.moveTo([T("complaint-status-escalated")]); await h.holdUntil(0.6); await press(p, h, T("complaint-status-resolved")); },
      },
    ],
  },

  // ── 4. Müddətlər ──────────────────────────────────────────────
  "sla-policies": {
    route: "/settings/sla-policies", title: v("Cavab müddətləri və gecikmələr", "Сроки ответа и просрочки", "Reply deadlines and delays"),
    scenes: [
      {
        ready: T("sla-policy-row"),
        voice: v(
          "Burada şirkət özünə söz verir: müştəriyə nə vaxta qədər cavab verilir və problem nə vaxta qədər həll olunur. Buna SLA deyilir.",
          "Здесь компания даёт себе слово: за сколько ответить клиенту и за сколько решить вопрос. Это и называется SLA.",
          "Here the company sets its promise: how soon a customer gets a reply, and how soon the problem is solved. This is called an SLA."),
        do: async (p, l, h) => { await h.holdUntil(0.4); await h.moveTo([`${T("sla-policy-row")} >> nth=0`]); await h.holdUntil(0.75); await h.moveTo([`${T("sla-policy-row")} >> nth=2`]); },
      },
      {
        voice: v(
          "Hər prioritetin öz müddəti var. Kritik müraciətə yarım saata cavab verilir, aşağı prioritet isə səkkiz saat gözləyə bilər.",
          "У каждого приоритета свои сроки. На критическое обращение отвечают за полчаса, а низкий приоритет может подождать восемь часов.",
          "Each priority has its own deadlines. A critical request is answered within half an hour, while a low one can wait eight hours."),
        do: async (p, l, h) => { await h.moveTo([`${T("sla-policy-row")} >> nth=0`]); await h.holdUntil(0.55); await h.moveTo([`${T("sla-policy-row")} >> nth=3`]); },
      },
      {
        voice: v(
          "Müddəti dəyişmək üçün sətrin sonundakı üç nöqtəyə basın və redaktəni açın. Yüksək prioritetdə ilk cavab yarım saat olsun.",
          "Чтобы изменить срок, нажмите три точки в конце строки и откройте правку. Пусть при высоком приоритете первый ответ будет за полчаса.",
          "To change a deadline, press the three dots at the end of the line and open editing. Let the first reply for high priority be half an hour."),
        do: async (p, l, h) => {
          await press(p, h, `${T("sla-policy-row")} >> nth=1 >> button >> nth=-1`); await h.holdUntil(0.35);
          await press(p, h, "[role='menuitem'][data-testid^='sla-policy-edit-']"); await waitFor(p, D("sla-policy-submit"));
          await number(p, h, D("sla-response-hours"), 0); await h.holdUntil(0.8); await number(p, h, D("sla-response-minutes"), 30);
        },
      },
      {
        voice: v(
          "Diqqət edin: vaxt gecə və həftəsonu da gedir. Yalnız iş saatları sayılsın istəyirsinizsə, aşağıda iş təqvimini seçin. Sonra yadda saxlayın.",
          "Обратите внимание: время идёт и ночью, и в выходные. Если нужно считать только рабочие часы, выберите ниже рабочий календарь. Затем сохраните.",
          "Note that the clock runs at night and at weekends too. To count working hours only, choose a working calendar below. Then save."),
        do: async (p, l, h) => { await h.holdUntil(0.35); await show(p, h, `${DIALOG} #sla-calendar-selection`); await h.holdUntil(0.85); await press(p, h, D("sla-policy-submit")); },
      },
      {
        route: "/settings/escalation", ready: T("escalation-rule-row"),
        voice: v(
          "Müddət yaxınlaşanda CRM özü xəbər verir. Bunu «Gecikəndə kimə xəbər verilir» səhifəsi idarə edir. Bu qayda müddətə yarım saat qalmış menecerə xəbər verir.",
          "Когда срок подходит, CRM предупреждает сама. Этим управляет страница «Кому сообщать о просрочке». Вот правило: за полчаса до срока сообщить менеджеру.",
          "When a deadline is near, the CRM warns by itself. The page «Who is told about a delay» controls that. This rule tells the manager half an hour before."),
        do: async (p, l, h) => { await h.holdUntil(0.6); await h.moveTo([`${T("escalation-rule-row")} >> nth=0`]); },
      },
      {
        voice: v(
          "Yeni qayda əlavə edək: ilk cavab on beş dəqiqə gecikibsə, menecerlərə bildiriş getsin. Ad verin və vaxtı yazın.",
          "Добавим правило: если первый ответ опоздал на пятнадцать минут, менеджеры получают уведомление. Дайте название и впишите время.",
          "Let us add a rule: if the first reply is fifteen minutes late, managers are notified. Give it a name and enter the time."),
        do: async (p, l, h) => {
          await press(p, h, "main [data-tour-id='escalation-new']"); await waitFor(p, D("escalation-rule-save"));
          await write(p, h, `${DIALOG} #escalation-name`, RULE[l], 0.75); await number(p, h, `${DIALOG} #escalation-offset`, 15);
        },
      },
      {
        voice: v(
          "Aşağıda CRM qaydanı sadə cümlə ilə oxuyur və nümunədə nə vaxt işləyəcəyini göstərir. Hər şey düzdürsə, yaradın.",
          "Ниже CRM пересказывает правило обычной фразой и на примере показывает, когда оно сработает. Всё верно — создайте.",
          "Below, the CRM reads the rule back as a plain sentence and shows on an example when it will fire. If it is right, create it."),
        do: async (p, l, h) => { await show(p, h, D("escalation-rule-preview")); await h.holdUntil(0.75); await press(p, h, D("escalation-rule-save")); await waitFor(p, `${T("escalation-rule-row")}:has-text(${JSON.stringify(RULE[l])})`); },
      },
      {
        route: "/tickets", ready: ROW("TK-0140"),
        voice: v(
          "Nəticə müraciətlər siyahısında görünür. Bu müraciətin müddəti keçib: o, qırmızıdır və eskalasiya səviyyəsi yanında yazılıb.",
          "Результат виден в списке обращений. У этого срок прошёл: он красный, а рядом стоит уровень эскалации.",
          "The result shows in the list of requests. This one is past its deadline: it is red, and the escalation level stands beside it."),
        do: async (p, l, h) => { await h.holdUntil(0.35); await show(p, h, `${ROW("TK-0140")} td >> nth=7`); await h.holdUntil(0.75); await h.moveTo([`${ROW("TK-0140")} td >> nth=8`]); },
      },
    ],
  },

  // ── 5. Kim nəyə baxır ─────────────────────────────────────────
  "skill-routing": {
    route: "/support/skill-routing", title: v("Kim hansı müraciətə baxır", "Кто берёт какое обращение", "Who takes which request"),
    scenes: [
      {
        ready: T("routing-queue-row"),
        voice: v(
          "Müraciəti bilən adam almalıdır: çatdırılmanı bir əməkdaş, zəmanəti başqası. Bu səhifə CRM-ə bunu öyrədir.",
          "Обращение должен получать тот, кто в нём разбирается: доставку один сотрудник, гарантию другой. Эта страница учит этому CRM.",
          "A request should go to the person who knows the matter: delivery to one colleague, warranty to another. This page teaches the CRM that."),
        do: async (p, l, h) => { await h.holdUntil(0.4); await h.moveTo([`${T("routing-queue-row")} >> nth=0`]); await h.holdUntil(0.75); await h.moveTo([`${T("routing-agent-row")} >> nth=0`]); },
      },
      {
        voice: v(
          "Solda növbələr durur, sağda əməkdaşlar. Növbəyə basın: kimin bacarığı uyğun gəlir, sağda «Uyğundur» yazılır.",
          "Слева очереди, справа сотрудники. Нажмите на очередь, и справа будет видно, чьи навыки ей подходят.",
          "Queues are on the left, people on the right. Press a queue, and on the right you see whose skills fit it."),
        do: async (p, l, h) => { await press(p, h, `${T("routing-queue-row")} >> nth=1 >> button >> nth=0`); await h.holdUntil(0.6); await show(p, h, `${T("routing-agent-row")}:has-text("Nigar")`); },
      },
      {
        voice: v(
          "Quraşdırma üçün növbə yoxdur, onu yaradaq. Ad verin və bacarığı əlavə edin. Bacarıq müraciət kateqoriyasının kodu ilə eyni yazılmalıdır.",
          "Для установки очереди нет, создадим её. Дайте название и добавьте навык. Навык пишется так же, как код категории обращения.",
          "There is no queue for installation, so let us create one. Name it and add the skill. The skill is written exactly like the code of the request's category."),
        do: async (p, l, h) => {
          await press(p, h, T("routing-queue-create")); await waitFor(p, D("routing-queue-form-submit"));
          await write(p, h, `${DIALOG} #routing-queue-name`, QUEUE[l], 0.45);
          await h.holdUntil(0.6); await press(p, h, `${DIALOG} button:text-is("installation")`);
        },
      },
      {
        voice: v(
          "Təyinat üsulu: ən az yüklü əməkdaşa və ya növbə ilə hamıya. Avtomatik təyinatı açıq saxlayın və növbəni yaradın.",
          "Способ назначения: тому, у кого меньше работы, или всем по очереди. Оставьте автоматическое назначение включённым и создайте очередь.",
          "The way to assign: to whoever has the least work, or to everyone in turn. Leave automatic assignment on, and create the queue."),
        do: async (p, l, h) => { await show(p, h, `${DIALOG} select`); await h.holdUntil(0.6); await show(p, h, `${DIALOG} [role='switch']`); await h.holdUntil(0.85); await press(p, h, D("routing-queue-form-submit")); await waitFor(p, `${T("routing-queue-row")}:has-text(${JSON.stringify(QUEUE[l])})`); },
      },
      {
        voice: v(
          "Aysel quraşdırmanı bilir. Orxana da bu bacarığı verək: adının altında bacarıqları açın və birinə basın. Yadda saxlamaq lazım deyil.",
          "Айсель умеет устанавливать. Дадим этот навык и Орхану: откройте навыки под его именем и нажмите нужный. Сохранять отдельно не надо.",
          "Aysel knows installation. Let us give Orxan the same skill: open the skills under his name and press the one you need. There is nothing else to save."),
        do: async (p, l, h) => {
          const orxan = `${T("routing-agent-row")}:has-text("Orxan")`;
          await h.holdUntil(0.2); await press(p, h, `${orxan} button[aria-expanded]`); await h.holdUntil(0.65); await press(p, h, `${orxan} button:text-is("installation")`);
        },
      },
      {
        route: CARD, ready: T("ticket-detail-workspace"),
        voice: v(
          "İndi sahibsiz bir müraciət açaq. «Avto-təyin et» basın: CRM çatdırılma növbəsini tapır və müraciəti Orxana verir.",
          "Откроем обращение без ответственного. Нажмите автоназначение: CRM находит очередь доставки и отдаёт обращение Орхану.",
          "Now open a request nobody has taken. Press auto-assign: the CRM finds the delivery queue and gives the request to Orxan."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await press(p, h, HAS(say(l, "tickets.autoAssign"))); await h.holdUntil(0.75); await h.moveTo([`main >> text="Orxan Quliyev"`]); },
      },
      {
        route: "/support/agent-desktop", ready: T("agent-desktop-workspace"),
        voice: v(
          "Əməkdaşın öz səhifəsi «Operatorun iş yeri»dir. Burada yalnız ona təyin edilənlər və ən təcilisi yuxarıda durur.",
          "У сотрудника есть своя страница — «Рабочее место оператора». Здесь только назначенное ему, и самое срочное стоит первым.",
          "Each person has a page of their own, the «Operator workspace». It holds only what is assigned to them, with the most urgent first."),
        do: async (p, l, h) => { await h.holdUntil(0.5); await h.moveTo([T("agent-desktop-next-case")]); },
      },
      {
        voice: v(
          "Fasiləyə gedəndə «Əlçatandır» düyməsini söndürün: yeni müraciətlər sizə gəlməyəcək. Qayıdanda yandırın.",
          "Уходите на перерыв — выключите «Доступен»: новые обращения к вам не придут. Вернулись — включите снова.",
          "When you take a break, switch availability off, and no new requests will come to you. Switch it on again when you are back."),
        do: async (p, l, h) => { await show(p, h, T("agent-desktop-availability")); await h.holdUntil(0.25); await press(p, h, T("agent-desktop-availability")); await h.holdUntil(0.8); await press(p, h, T("agent-desktop-availability")); },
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
          await h.click(["button[type='submit']"]); await waitFor(p, "[data-testid='portal-tickets-list']", 15_000);
        },
      },
      {
        route: "/portal/knowledge-base", ready: "[data-testid='portal-knowledge-article-row']",
        voice: v(
          "Bilik bazasında indicə nəşr etdiyimiz məqalə artıq var. Müştəri açır, oxuyur və cavabı özü tapır.",
          "В базе знаний уже есть статья, которую мы только что опубликовали. Клиент открывает её, читает и сам находит ответ.",
          "The article we have just published is already in the knowledge base. The customer opens it, reads it and finds the answer alone."),
        do: async (p, l, h) => { const row = `[data-testid='portal-knowledge-article-row']:has-text(${JSON.stringify(DRAFT[l])})`; await h.holdUntil(0.3); await show(p, h, row); await h.holdUntil(0.55); await press(p, h, row); },
      },
      {
        route: "/portal/tickets", ready: "[data-testid='portal-new-ticket-toggle']",
        voice: v(
          "Cavab yoxdursa, müştəri yeni müraciət yazır: mövzu və təfərrüat. Göndərən kimi o, sizin siyahınıza düşür.",
          "Если ответа нет, клиент пишет новое обращение: тему и подробности. Как только он отправит, оно появится в вашем списке.",
          "If there is no answer, the customer writes a new request: a subject and the details. As soon as it is sent, it is in your list."),
        do: async (p, l, h) => {
          await press(p, h, "[data-testid='portal-new-ticket-toggle']");
          await write(p, h, "[data-testid='portal-new-ticket-subject']", ASK[l], 0.45); await write(p, h, "[data-testid='portal-new-ticket-description']", ASK_TEXT[l], 0.75);
          await press(p, h, "[data-testid='portal-new-ticket-submit']"); await waitFor(p, "[data-testid='portal-ticket-workspace']");
        },
      },
      {
        route: "/portal/tickets/film-sd-ticket-129", ready: "#portal-rating-title",
        voice: v(
          "Həll olunmuş müraciəti müştəri qiymətləndirir: ulduz seçir və göndərir. Bu qiymətlər əməkdaşın göstəricilərində görünür.",
          "Решённое обращение клиент оценивает: выбирает звёзды и отправляет. Эти оценки видны в показателях сотрудника.",
          "The customer rates a solved request: they choose the stars and send. These ratings show in the colleague's figures."),
        do: async (p, l, h) => {
          const rating = "section[aria-labelledby='portal-rating-title']";
          await show(p, h, `${rating} h2`); await h.holdUntil(0.35);
          await press(p, h, `${rating} label:has(input[value='5'])`); await h.holdUntil(0.6);
          await press(p, h, `${rating} > button`); await waitFor(p, "main >> text=/5\\/5/");
        },
      },
      {
        route: "/tickets", ready: ANY(ASK),
        voice: v(
          "CRM-ə qayıdaq. Müştərinin yeni müraciəti artıq siyahıdadır və cavabını gözləyir.",
          "Вернёмся в CRM. Новое обращение клиента уже в списке и ждёт ответа.",
          "Back to the CRM. The customer's new request is already in the list, waiting for a reply."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await show(p, h, ROW(ASK[l])); },
      },
    ],
  },
};
