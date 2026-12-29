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

};
