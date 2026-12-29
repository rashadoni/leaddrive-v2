/**
 * The cards of a quote, a purchase request and a supplier's order as they are since 2026-12-28: a dark band that says what
 * is going on and what to press. Recorded on a stand with a made-up supplier of office furniture
 * (scripts/help-video/cards-film-seed.ts), letters kept on the stand by events-surveys-film-net.cjs.
 *
 * Everything pressed is really done by the application, so the company is seeded again before every take.
 */
import { film, lift, press, quoted, say, show, v, visible, waitFor, write } from "./events-surveys.mjs";

const T = (id) => `main [data-testid='${id}']`;
const DIALOG = "[role='dialog']";
const D = (id) => `${DIALOG} [data-testid='${id}']`;
const row = (text) => `main table tbody tr:has-text(${quoted(text)})`;
const missing = (what) => console.log(`    ! not on the screen: ${what}`);
/** A native list opens outside the page and is never in the frame: the cursor comes to it and the choice changes. */
const choose = async (p, h, selector, value) => { await show(p, h, selector); await p.locator(selector).first().selectOption(value, { timeout: 4000 }).catch(() => missing(selector)); };
/** A message that slid in covers the buttons in the corner: the hand waits until it has gone. */
const toastGone = (p) => p.locator("[data-sonner-toast]").first().waitFor({ state: "hidden", timeout: 6000 }).catch(() => {});
const top = async (p, h) => { await p.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" })); await h.sleep(600); };
const inDays = (days) => new Date(Date.now() + 4 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);

// ── quotes ───────────────────────────────────────────────────────────────────
const CLINICS = v("Yeni Üfüq Klinikaları", "Клиники «Новый горизонт»", "New Horizon Clinics");
const HOTEL = v("Sahil Otelləri", "Отели «Побережье»", "Seaside Hotels");
const COUNTER = v("Qeydiyyat masası", "Стойка регистрации", "Reception desk");
const PARTS = v("Bəli, mümkündür. Yarısını indi, qalanını quraşdırmadan sonra ödəyin.", "Да, можно. Половину оплатите сейчас, остальное после сборки.", "Yes, you can. Pay half now and the rest after the assembly.");
const PERSON = v("Sevda Hüseynova", "Севда Гусейнова", "Sevda Huseynova");
const CHIP = (l, status) => `main button:has-text(${quoted(say(l, `quotes.status.${status}`))})`;
const CLIENT = (id) => `[data-testid='quote-client-${id}']`;

// ── procurement ──────────────────────────────────────────────────────────────
const NEED = "/procurement/requests/film-kp-r-clinics";
const WOOD = "film-kp-wood";
const ACT = (id) => T(`request-act-${id}`);
const ORDER = (id) => T(`order-act-${id}`);
const PRICES = ["205", "96", "148"];

export default {
  quotes: {
    route: "/quotes", title: v("Kommersiya təklifləri", "Коммерческие предложения", "Quotes"), posterAfterScene: 5,
    scenes: [
      {
        ready: "main table tbody tr",
        voice: v(
          "Burada müştərilərə göndərdiyiniz bütün kommersiya təklifləri var. Hər sətirdə müştəri, nə təklif olunduğu, məbləğ və son tarix görünür.",
          "Здесь все коммерческие предложения вашим клиентам. В каждой строке видно клиента, что ему предлагают, сумму и последний день.",
          "Here are all the quotes for your customers. Every row shows the customer, what is offered, the amount and the last day."),
        do: async (p, l, h) => {
          await h.holdUntil(0.3);
          await h.moveTo([row(CLINICS[l])]);
          await h.holdUntil(0.7);
          await h.moveTo([`${row(HOTEL[l])} td:last-child`]);
        },
      },
      {
        voice: v(
          "«Baxıldı» düyməsinə basın: müştərinin açdığı, amma hələ cavab vermədiyi təkliflər qalır. Birini açaq.",
          "Нажмите «Просмотрено»: останутся предложения, которые клиент открыл, но ещё не ответил. Откроем одно.",
          "Press «Viewed»: only the quotes the customer has opened but not answered yet are left. Let us open one."),
        do: async (p, l, h) => {
          await press(p, h, CHIP(l, "viewed"));
          await h.holdUntil(0.75);
          await press(p, h, row(HOTEL[l]));
          await waitFor(p, T("quote-hero"));
        },
      },
      {
        voice: v(
          "Kart indi nə baş verdiyini iri yazır: müştəri sual verib. «Cavab ver» basın, yazın və göndərin. Müştəri cavabı öz səhifəsində görəcək.",
          "Карточка крупно говорит, что сейчас происходит: клиент задал вопрос. Нажмите «Ответить», напишите и отправьте. Клиент увидит ответ на своей странице.",
          "The card says in large type what is going on: the customer has asked a question. Press «Answer», write and send. The customer will see it on their own page."),
        do: async (p, l, h) => {
          await h.moveTo([T("quote-state")]);
          await h.holdUntil(0.3);
          await press(p, h, T("quote-hero-answer"));
          await h.sleep(500);
          if (!await visible(p, T("quote-question-answer-text"))) await press(p, h, T("quote-question-answer"));
          await write(p, h, T("quote-question-answer-text"), PARTS[l], 0.8);
          await press(p, h, T("quote-question-answer-send"));
        },
      },
      {
        route: "/quotes/film-kp-q-clinics", ready: T("quote-hero"),
        voice: v(
          "İndi yeni təklifi hazırlayaq. Üç klinika filialı üçün mebel. Kart deyir ki, onu göndərmək olar. Yanında məbləğ və neçə gün qaldığı yazılıb.",
          "Теперь подготовим новое предложение: мебель для трёх филиалов клиники. Карточка говорит, что его можно отправлять. Рядом сумма и сколько дней осталось.",
          "Now let us prepare a new quote: furniture for three branches of a clinic. The card says it is ready to send. Beside it are the amount and the days left."),
        do: async (p, l, h) => {
          await h.holdUntil(0.4);
          await h.moveTo([T("quote-state")]);
          await h.holdUntil(0.75);
          await h.moveTo([T("quote-total")]);
          await h.holdUntil(0.9);
          await h.moveTo([T("quote-valid")]);
        },
      },
      {
        voice: v(
          "Sətirlər özləri bloklara ayrılır: bir dəfəlik ödəniş və hər ay. Kataloqdan məhsul əlavə edin: qiyməti özü gələcək, yekun özü hesablanacaq.",
          "Строки сами делятся на блоки: разовая оплата и каждый месяц. Добавьте товар из каталога: цена подставится сама, итог посчитается сам.",
          "The lines sort themselves into blocks: paid once and paid every month. Add a product from the catalogue: its price comes by itself, and so does the total."),
        do: async (p, l, h) => {
          await lift(p, h, T("quote-who"));
          await h.holdUntil(0.4);
          await show(p, h, "#quote-add-line");
          await write(p, h, "#quote-add-line input", COUNTER[l].slice(0, 6), 0.6);
          const found = `[role='option']:has-text(${quoted(COUNTER[l])}), li button:has-text(${quoted(COUNTER[l])})`;
          await waitFor(p, found, 4000);
          await press(p, h, found);
        },
      },
      {
        voice: v(
          "Endirim vermək istəyirsinizsə, faizi seçin: o, bütün təklifə düşəcək. Sonra «Yadda saxla» basın.",
          "Хотите дать скидку — выберите процент: он ляжет на всё предложение. Потом нажмите «Сохранить».",
          "To give a discount, choose the percent: it applies to the whole quote. Then press «Save»."),
        do: async (p, l, h) => {
          await press(p, h, `${T("quote-whole-discount")} button:text-is('5%')`);
          await h.holdUntil(0.7);
          await press(p, h, `${T("quote-unsaved-bar")} button:has-text(${quoted(say(l, "quotesDetail.actions.save"))})`);
          await p.locator(T("quote-unsaved-bar")).waitFor({ state: "hidden", timeout: 8000 }).catch(() => missing("saved"));
        },
      },
      {
        voice: v(
          "«Müştəriyə göndər» basın. Ünvan, mövzu və məktub artıq hazırdır. Məktubla, WhatsApp ilə və ya keçidlə göndərmək olar. Biz məktubu göndəririk.",
          "Нажмите «Отправить клиенту». Адрес, тема и письмо уже готовы. Отправить можно письмом, в WhatsApp или ссылкой. Мы отправим письмо.",
          "Press «Send to the customer». The address, the subject and the letter are ready. You can send it by e-mail, by WhatsApp or as a link. We send the letter."),
        do: async (p, l, h) => {
          await top(p, h); await toastGone(p);
          await press(p, h, T("quote-send-open"));
          await waitFor(p, "#quote-send-to");
          await h.holdUntil(0.35);
          await h.moveTo(["#quote-send-to"]);
          await h.holdUntil(0.6);
          await h.moveTo(["[data-quote-send-tab='whatsapp']"]);
          await h.holdUntil(0.85);
          await press(p, h, T("quote-send-submit"));
          await waitFor(p, `${T("quote-hero")}[data-group='sent']`);
        },
      },
      {
        voice: v(
          "Göndərildiyini CRM özü qeyd edir. Müştəri açanda bunu da burada görəcəksiniz.",
          "Что предложение отправлено, CRM отмечает сама. Когда клиент его откроет, вы тоже увидите это здесь.",
          "The CRM marks the quote as sent by itself. When the customer opens it, you will see that here too."),
        do: async (p, l, h) => {
          await top(p, h);
          await h.moveTo([T("quote-state")]);
          await h.holdUntil(0.6);
          await h.moveTo([T("quote-opens")]);
        },
      },
      {
        get route() { return film().customerPage; }, ready: CLIENT("heading"),
        voice: v(
          "Müştəri isə bu səhifəni görür. Təklifi oxuyur, PDF-i yükləyir, sual verir. Razıdırsa, düyməni basır və adını yazır.",
          "А клиент видит вот эту страницу. Он читает предложение, скачивает PDF, задаёт вопрос. Если согласен, нажимает кнопку и пишет своё имя.",
          "And this is the page the customer sees. They read the quote, download the PDF and ask a question. If they agree, they press the button and write their name."),
        do: async (p, l, h) => {
          await h.holdUntil(0.15);
          await h.moveTo([CLIENT("total")]);
          await h.holdUntil(0.55);
          await press(p, h, CLIENT("accept"));
          await write(p, h, CLIENT("name"), PERSON[l], 0.85);
          await press(p, h, CLIENT("confirm"));
          await waitFor(p, CLIENT("accepted"));
        },
      },
      {
        route: "/quotes/film-kp-q-clinics", ready: T("quote-hero"),
        voice: v(
          "Kartda dərhal yazılır: müştəri razılaşdı. Müqavilənin qaralaması da qiymətlərlə birlikdə hazırdır. Qalır onu açıb imzaya göndərmək.",
          "В карточке сразу написано: клиент согласился. И черновик договора с ценами уже готов. Осталось открыть его и отправить на подпись.",
          "The card says at once: the customer agreed. The contract draft with the prices is ready too. All that is left is to open it and send it for signature."),
        do: async (p, l, h) => {
          await h.moveTo([T("quote-state")]);
          await h.holdUntil(0.5);
          await h.moveTo([T("quote-hero-contract")]);
        },
      },
    ],
  },

  // ── The whole way of a purchase: what sales need → prices → the choice → the order → the goods ────────────
  procurement: {
    route: "/procurement/requests", title: v("Satınalma: sorğudan malın qəbuluna", "Закупка: от заявки до приёмки", "Purchasing: from the request to the goods"), posterAfterScene: 3,
    scenes: [
      {
        ready: "main table tbody tr",
        voice: v(
          "Satış nə almaq lazım olduğunu buraya yazır, təchizat isə buradan işə başlayır. Üç klinika filialının mebeli üçün gələn sorğunu açaq.",
          "Продажи пишут сюда, что нужно купить, а снабжение начинает отсюда. Откроем заявку на мебель для трёх филиалов клиники.",
          "Sales write here what has to be bought, and purchasing starts from here. Let us open the request for the furniture of three clinic branches."),
        do: async (p, l, h) => {
          await h.holdUntil(0.35);
          await h.moveTo(["main table tbody tr >> nth=1"]);
          await h.holdUntil(0.85);
          await press(p, h, "main table a[href$='film-kp-r-clinics']");
          await waitFor(p, T("request-hero"));
        },
      },
      {
        route: NEED, ready: T("request-hero"),
        voice: v(
          "Kart nə baş verdiyini və nə basmaq lazım olduğunu iri yazır. Sağda malın nə vaxta lazım olduğu görünür. «İşə götür» basın.",
          "Карточка крупно пишет, что происходит и что нажать. Справа видно, к какому дню нужен товар. Нажмите «Взять в работу».",
          "The card says in large type what is going on and what to press. On the right is the day the goods are needed. Press «Take»."),
        do: async (p, l, h) => {
          await h.moveTo([T("request-state")]);
          await h.holdUntil(0.45);
          await h.moveTo([T("request-needed")]);
          await h.holdUntil(0.8);
          await press(p, h, ACT("take"));
        },
      },
      {
        voice: v(
          "İki təchizatçının qiyməti artıq burada yan-yana durur. Hər sətirdə ən aşağı qiymət yaşıldır. Ankara ucuzdur, amma otuz günə gətirir.",
          "Цены двух поставщиков уже стоят рядом. В каждой строке самая низкая цена зелёная. Анкара дешевле, но везёт тридцать дней.",
          "The prices of two suppliers already stand side by side. The lowest price in every row is green. Ankara is cheaper but takes thirty days."),
        do: async (p, l, h) => {
          await toastGone(p);
          await lift(p, h, T("request-quotes"));
          await h.moveTo([`${T("request-quotes")} tbody tr >> nth=0`]);
          await h.holdUntil(0.6);
          await h.moveTo([`${T("request-quotes")} th:has-text('Ankara')`, `${T("request-quotes")} th >> nth=1`]);
        },
      },
      {
        voice: v(
          "Üçüncü təchizatçı zəng edib qiymət verdi. «Təklif əlavə et» basın, onu seçin, neçə günə gətirəcəyini və şərtini yazın.",
          "Третий поставщик позвонил и назвал цены. Нажмите «Добавить предложение», выберите его, впишите срок и условия.",
          "A third supplier has called with prices. Press «Add quote», choose them, and write the days and the terms."),
        do: async (p, l, h) => {
          await h.holdUntil(0.25);
          await top(p, h);
          await press(p, h, ACT("quote"));
          await waitFor(p, "#quote-supplier");
          await choose(p, h, "#quote-supplier", WOOD);
          await write(p, h, "#quote-lead", "10", 0.7);
          await write(p, h, "#quote-terms", v("Ödəniş çatdırılmadan sonra", "Оплата после доставки", "Payment on delivery")[l], 0.95);
        },
      },
      {
        voice: v(
          "Hər mövqenin vahid qiymətini yazın və yadda saxlayın. Təklif o birilərin yanına düşür.",
          "Впишите цену за единицу по каждой позиции и сохраните. Предложение встанет рядом с остальными.",
          "Write the unit price of every line and save. The quote takes its place beside the others."),
        do: async (p, l, h) => {
          const cell = `${DIALOG} input[aria-label=${quoted(say(l, "procurement.requestDetail.pricePerLine"))}]`;
          for (const [index, price] of PRICES.entries()) await write(p, h, `${cell} >> nth=${index}`, price, 0.2 + index * 0.17);
          await h.holdUntil(0.65);
          await press(p, h, `${DIALOG} button[type='submit']`);
          await p.locator(DIALOG).first().waitFor({ state: "hidden", timeout: 8000 }).catch(() => missing("the quote is saved"));
        },
      },
      {
        voice: v(
          "Palıd Mebel bir az bahadır, amma on günə gətirir və ödənişi sonra alır. Onun altında «Sifariş et» basın və təsdiqləyin. Bu, hələ qaralamadır: təchizatçıya özü getmir.",
          "«Дуб Мебель» чуть дороже, зато привезёт за десять дней и деньги возьмёт потом. Нажмите под ним «Сделать заказ» и подтвердите. Это пока черновик: поставщику он сам не уходит.",
          "Oak Furniture costs a little more but delivers in ten days and is paid later. Press «Make order» under it and confirm. It is a draft for now: nothing goes to the supplier by itself."),
        do: async (p, l, h) => {
          await toastGone(p);
          const mine = `${T("request-quotes")} table [data-testid^='quote-order-'] >> nth=-1`;
          await waitFor(p, mine);
          await h.holdUntil(0.35);
          await press(p, h, mine);
          await waitFor(p, T("request-ask"));
          await h.holdUntil(0.65);
          await h.moveTo([T("request-ask")]);
          await h.holdUntil(0.88);
          await press(p, h, T("request-ask-yes"));
          await waitFor(p, T("order-hero"));
        },
      },
      {
        voice: v(
          "Sifariş açıldı: mövqelər və qiymətlər təklifdən gəldi. «Təsdiqə göndər» basın. Kimin qərar verəcəyi sifarişin məbləğindən asılıdır.",
          "Открылся заказ: позиции и цены пришли из предложения. Нажмите «Отправить на согласование». Кто решает, зависит от суммы заказа.",
          "The order is open: the lines and the prices came from the quote. Press «Send for approval». Who decides depends on the amount of the order."),
        do: async (p, l, h) => {
          await toastGone(p);
          await h.moveTo([T("order-state")]);
          await h.holdUntil(0.2);
          await show(p, h, T("order-lines"));
          await h.holdUntil(0.45);
          await top(p, h);
          await press(p, h, ORDER("submit"));
          await waitFor(p, `${T("order-hero")}[data-group='decide']`);
        },
      },
      {
        voice: v(
          "Rəhbər eyni kartda təchizatçını, məbləği və çatdırılma gününü görür və «Təsdiqlə» basır.",
          "Руководитель видит в этой же карточке поставщика, сумму и день доставки и нажимает «Согласовать».",
          "The manager sees the supplier, the amount and the delivery day on the same card, and presses «Approve»."),
        do: async (p, l, h) => {
          await h.moveTo([T("order-sub")]);
          await h.holdUntil(0.7);
          await press(p, h, ORDER("approve"));
          await waitFor(p, `${T("order-hero")}[data-group='approved']`);
        },
      },
      {
        voice: v(
          "İndi təchizatçıya göndərin. Sifarişin PDF-i məktuba özü əlavə olunur, ünvan isə təchizatçının kartından gəlir.",
          "Теперь отправьте поставщику. PDF заказа приложится к письму сам, а адрес возьмётся из карточки поставщика.",
          "Now send it to the supplier. The PDF of the order is attached to the letter by itself, and the address comes from the supplier's card."),
        do: async (p, l, h) => {
          await press(p, h, ORDER("send"));
          await waitFor(p, D("order-send"));
          await h.holdUntil(0.5);
          if (await visible(p, "#po-email-to")) await h.moveTo(["#po-email-to"]);
          else await press(p, h, D("order-send-mail"));
          await h.holdUntil(0.85);
          await press(p, h, `${DIALOG} [data-testid='order-send-yes']`);
          await waitFor(p, `${T("order-hero")}[data-group='sent']`);
        },
      },
      {
        voice: v(
          "Mal gələndə «Malı qəbul et» basın. Hamısı gəlibsə, bir düymə bəs edir. Sifariş bağlanır, sorğuda isə hər şeyin gəldiyi yazılır.",
          "Когда товар приедет, нажмите «Принять товар». Если приехало всё, хватит одной кнопки. Заказ закроется, а в заявке будет написано, что всё пришло.",
          "When the goods arrive, press «Receive goods». If everything has come, one button is enough. The order closes, and the request says that everything has arrived."),
        do: async (p, l, h) => {
          await press(p, h, ORDER("receive"));
          await waitFor(p, D("order-receive"));
          await h.holdUntil(0.35);
          await press(p, h, D("order-receive-all"));
          await h.holdUntil(0.6);
          await press(p, h, `${DIALOG} [data-testid='order-receive-yes']`);
          await waitFor(p, `${T("order-hero")}[data-group='received']`);
          await h.moveTo([T("order-state")]);
        },
      },
    ],
  },

  // ── The supplier's order: from the decision to goods that came in two parts ────────────
  "procurement-orders": {
    route: "/procurement/orders", title: v("Təchizatçı sifarişi", "Заказ поставщику", "A Supplier's Order"), posterAfterScene: 2,
    scenes: [
      {
        ready: "main table tbody tr",
        voice: v(
          "Təchizatçılara bütün sifarişlər buradadır. Gecikənlər qırmızı işarə ilə seçilir. Qərarınızı gözləyən sifarişi açaq.",
          "Здесь все заказы поставщикам. Опаздывающие отмечены красным. Откроем заказ, который ждёт вашего решения.",
          "Here are all the orders to suppliers. The late ones carry a red mark. Let us open the order waiting for your decision."),
        do: async (p, l, h) => {
          await h.holdUntil(0.35);
          await h.moveTo(["main table tbody tr:has(a[href$='film-kp-o-late'])"]);
          await h.holdUntil(0.8);
          await press(p, h, "main table tbody tr:has(a[href$='film-kp-o-decide'])");
          await waitFor(p, T("order-hero"));
        },
      },
      {
        route: "/procurement/orders/film-kp-o-decide", ready: T("order-hero"),
        voice: v(
          "Yuxarıda sifarişin yeri, məbləği və çatdırılma günü yazılıb. Aşağıdakı xətt onun bütün yolunu göstərir. Hər şey düzdürsə, «Təsdiqlə» basın.",
          "Сверху написано, на каком шаге заказ, его сумма и день доставки. Линия ниже показывает весь путь. Если всё верно, нажмите «Согласовать».",
          "At the top you see where the order stands, its amount and the delivery day. The line below shows its whole way. If all is right, press «Approve»."),
        do: async (p, l, h) => {
          await h.moveTo([T("order-state")]);
          await h.holdUntil(0.25);
          await h.moveTo([T("order-expected")]);
          await h.holdUntil(0.5);
          await h.moveTo([`${T("order-hero")} ol li[aria-current]`, `${T("order-hero")} ol`]);
          await h.holdUntil(0.85);
          await press(p, h, ORDER("approve"));
          await waitFor(p, `${T("order-hero")}[data-group='approved']`);
        },
      },
      {
        voice: v(
          "Sonra sifarişi təchizatçıya məktubla göndərin. PDF özü əlavə olunur, istəsəniz bir neçə söz də yaza bilərsiniz.",
          "Затем отправьте заказ поставщику письмом. PDF приложится сам, а при желании можно добавить пару слов.",
          "Then send the order to the supplier by e-mail. The PDF is attached by itself, and you can add a few words if you like."),
        do: async (p, l, h) => {
          await press(p, h, ORDER("send"));
          await waitFor(p, D("order-send"));
          if (!await visible(p, "#po-email-to")) await press(p, h, D("order-send-mail"));
          await h.holdUntil(0.75);
          await press(p, h, `${DIALOG} [data-testid='order-send-yes']`);
          await waitFor(p, `${T("order-hero")}[data-group='sent']`);
        },
      },
      {
        voice: v(
          "Kart malın yolunu da göstərir. Təchizatçı hazırlamağa başlayanda və sonra malı yola salanda bunu bir düymə ilə qeyd edin.",
          "Карточка показывает и путь товара. Когда поставщик начал готовить заказ и когда потом отправил его, отметьте это одной кнопкой.",
          "The card also shows the way of the goods. When the supplier starts making the order, and later when the goods leave, mark it with one button."),
        do: async (p, l, h) => {
          await h.holdUntil(0.25);
          await press(p, h, ORDER("in_production"));
          await waitFor(p, `${T("order-hero")}[data-group='in_production']`);
          await h.holdUntil(0.65);
          await press(p, h, ORDER("in_transit"));
          await waitFor(p, `${T("order-hero")}[data-group='in_transit']`);
        },
      },
      {
        voice: v(
          "Təchizatçı gün dəyişirsə, «Daha çox» düyməsində «Müddəti dəyiş» seçin, yeni günü və səbəbi yazın. Dəyişiklik tarixçədə qalacaq, satış da bundan xəbər tutacaq.",
          "Если поставщик перенёс день, выберите в «Ещё» «Изменить срок», впишите новый день и причину. Перенос останется в истории, и продажи тоже о нём узнают.",
          "If the supplier moves the day, choose «Change date» under «More» and write the new day and the reason. The change stays in the history, and sales will hear about it too."),
        do: async (p, l, h) => {
          await toastGone(p);
          await h.holdUntil(0.2);
          await press(p, h, T("record-more"));
          await press(p, h, T("order-more-date"));
          await waitFor(p, T("order-ask-day"));
          await p.locator(T("order-ask-day")).fill(inDays(14)).catch(() => missing("the new day"));
          await write(p, h, T("order-ask-text"), v("Yol iki gün uzandı", "Дорога заняла на два дня больше", "The road took two days longer")[l], 0.75);
          await press(p, h, T("order-ask-yes"));
          await waitFor(p, ORDER("receive"));
        },
      },
      {
        voice: v(
          "Mal hissə-hissə gəlibsə, yalnız gələni yazın. Masalar tam gəlib, kreslolardan isə qırx səkkizi. Qalanını kart özü sayacaq.",
          "Если товар приехал частями, впишите только то, что пришло. Столы приехали все, а кресел пока сорок восемь. Остаток карточка посчитает сама.",
          "If the goods come in parts, write only what has come. All the tables are here, and forty-eight of the chairs. The card counts the rest by itself."),
        do: async (p, l, h) => {
          await press(p, h, ORDER("receive"));
          await waitFor(p, D("order-receive"));
          await write(p, h, "#receive-film-kp-o-decide-0", "6", 0.5);
          await write(p, h, "#receive-film-kp-o-decide-1", "48", 0.75);
          await h.holdUntil(0.88);
          await press(p, h, `${DIALOG} [data-testid='order-receive-yes']`);
          await waitFor(p, `${T("order-hero")}[data-group='partial']`);
        },
      },
      {
        voice: v(
          "Kart nəyin çatmadığını yadda saxlayır. Qalanı gələndə yenə qəbul edin. Kim nə vaxt nə edib, hamısı tarixçədədir.",
          "Карточка помнит, чего не хватает. Когда придёт остальное, примите и его. Кто, когда и что сделал — всё в истории.",
          "The card remembers what is missing. When the rest comes, receive it too. Who did what and when is all in the history."),
        do: async (p, l, h) => {
          await h.moveTo([T("order-sub")]);
          await h.holdUntil(0.35);
          await show(p, h, T("order-line-film-kp-o-decide-1"));
          await h.holdUntil(0.7);
          await show(p, h, T("order-event-receipt"));
        },
      },
    ],
  },
};
