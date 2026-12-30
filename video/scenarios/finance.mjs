/**
 * «Maliyyə» filmed anew on the screens of December 2026 (owner 2026-12-27: «пересними видеоуроки «Финансов»»): the panel, the
 * invoices, who owes us, what repeats every month, what we pay, the director's consent, the bank, the money set aside, the settings — and two whole
 * ways, a customer's and a supplier's.
 *
 * Recorded on a made-up advertising firm (scripts/help-video/finance-film-seed.mjs). The films press the real buttons: a
 * letter is sent, a bill is read from its PDF, a payment is written, a statement is uploaded — so the stand goes back to
 * its saved state before every film. Names and sums in the selectors are the seed's.
 */
import { execFile } from "node:child_process";
import { SINCE, openChrome, openFiles, openSignIn } from "./eqaime-install.mjs";
import { openPortal, withExtension } from "./eqaime-portal.mjs";

const tid = (id) => `[data-testid='${id}']`;
const missing = (selector) => console.log(`    ! not on the screen: ${selector}`);
const waitFor = (p, selector, ms = 12000) => p.locator(selector).first().waitFor({ state: "visible", timeout: ms }).catch(() => missing(selector));
const visible = (p, selector) => p.locator(selector).first().isVisible().catch(() => false);
const centre = (p, selector) => p.locator(selector).first().evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" }), null, { timeout: 4000 }).catch(() => {});
const top = (p) => p.evaluate(() => { for (const el of document.querySelectorAll("main, main *")) if (el.scrollTop > 0) el.scrollTo({ top: 0, behavior: "smooth" }); window.scrollTo({ top: 0, behavior: "smooth" }); }).catch(() => {});
// h.click falls back to the middle of the page when nothing matches: here that would press a random button.
const press = async (p, h, selector) => { await centre(p, selector); await h.sleep(420); if (await visible(p, selector)) await h.click([selector]); else missing(selector); };
const show = async (p, h, selector) => { await centre(p, selector); await h.sleep(420); if (await visible(p, selector)) await h.moveTo([selector]); else missing(selector); };
const type = async (p, h, selector, text, until) => { await centre(p, selector); await h.sleep(300); if (await visible(p, selector)) await h.typeIn([selector], text, until); else missing(selector); };
const file = async (p, h, near, input, path) => { await show(p, h, near); await p.locator(input).first().setInputFiles(path, { timeout: 6000 }).catch(() => missing(`${input} ← ${path}`)); };
const v = (az, ru, en) => ({ az, ru, en });

const FILES = process.env.FILM_FILES_DIR || "video/.tmp-guides/files";
const STATEMENT = `${FILES}/cixaris-son-hefte.csv`, ONE_TRANSFER = `${FILES}/cixaris-bir-kocurme.csv`, PAPER = `${FILES}/hesab-RC-0931.pdf`, LOGO = `${FILES}/loqo.png`;
/** No such bot: the stand answers for Telegram (events-surveys-film-net.cjs). */
const BOT_KEY = "7000000001:FILM-the-bot-of-the-made-up-firm-0001";
const NOTE = v("Ödəniş təyinatında hesabın nömrəsini yazın.", "Укажите номер счёта в назначении платежа.", "Please write the invoice number in the payment details.");
/** The month before the day of the take: the whole of it stands in the panel. */
const now = new Date(Date.now() + 4 * 3600_000);
const LAST_MONTH = tid(`month-${((now.getUTCMonth() + 11) % 12) + 1}`);
const LINES = (name) => `${tid("form-product")}:has-text('${name}')`;
const PAYMENT = (name) => `${tid("pay-row")}:has-text('${name}')`;
const INVOICE = (name) => `${tid("invoice-row")}:has-text('${name}')`;
const ENVELOPE = (name) => `${tid("envelope")}:has-text('${name}')`;
const dayAfter = (days) => new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);
const BUTTON = (l, words) => `button:has-text('${words[l]}')`;
/** A customer in the form of an invoice, found by the first letters. */
const customer = async (p, h, letters, until) => {
  await type(p, h, "#invoice-company", letters, until);
  await waitFor(p, tid("company-picker-option"));
  await h.click([`${tid("company-picker-option")}:has-text('${letters}')`]);
};
/** The last week's statement, read by the program. */
const upload = async (p, h) => { await file(p, h, tid("choose-file"), tid("statement-file"), STATEMENT); await waitFor(p, tid("hero-check"), 20000); };

/** The link the customer got, on this stand and in the language of the film. */
const customerLink = async (p, l) => {
  const href = await p.locator(`${tid("card-link-block")} a`).first().getAttribute("href", { timeout: 8000 }).catch(() => null);
  if (!href) { missing("the customer's link"); return null; }
  const at = new URL(href, "http://localhost");
  return `${at.pathname}?lang=${l}`;
};

/** A month passes between two scenes: Meta has approved the texts, reminders have gone, a customer has answered. */
const seed = (p, part, called) => new Promise((done) => execFile(process.execPath, ["scripts/help-video/finance-more-film-seed.mjs", new URL(p.url()).origin, part], (error, out, told) => { if (error) missing(`${called}: ${String(told || error.message).slice(0, 400)}`); done(); }));
const aMonthLater = (p) => seed(p, "later", "a month later");
/** A night passes: the customers have answered the acts of reconciliation, each in their own way. */
const theNextDay = (p) => seed(p, "answers", "the next day");
/** The page of the act this customer was sent, on this stand and in the language of the film. */
const actPage = (name) => async (p, l) => {
  const url = await p.evaluate(async (name) => {
    const read = async (path) => (await (await fetch(path)).json()).data;
    const row = (await read("/api/v1/invoices/reconcile")).rows.find((one) => one.customer.startsWith(name));
    return row ? (await read(`/api/v1/invoices/reconcile/act-${row.act.id}`)).sent.url : null;
  }, name).catch(() => null);
  if (!url) { missing(`the act of ${name}`); return null; }
  return `${new URL(url, "http://localhost").pathname}?lang=${l}`;
};
/** A note drawn on the lesson's own page (eqaime-install.mjs). */
const reveal = (p, id) => p.locator(tid(id)).evaluate((note) => { note.hidden = false; }, null, { timeout: 3000 }).catch(() => missing(id));
const E_ROW = (name, what) => `${tid("eqaime-row")}:has-text('${name}'):has(${tid(what)})`;

const OWN = { name: "Nümunə Reklam MMC", voen: "1700987651" };
/** The page of the invoice being sent, where the film comes back to from the portal. */
let sendPage = null;
const E_SEND = (group, name) => `${tid(`send-${group}`)} ${tid("send-row")}:has-text('${name}')`;

export default {
  // ── The panel ─────────────────────────────────────────────────────────────
  "finance": {
    route: "/finance", title: v("Maliyyə paneli", "Панель финансов", "Finance Panel"),
    posterAfterScene: 1,
    scenes: [
      {
        ready: tid("money-today"),
        voice: v("Maliyyə paneli bir suala cavab verir: pulunuz nə vəziyyətdədir? Yuxarıda bankda və kassada nə qədər olduğu, bunun nə qədərinin sərbəst olduğu, kimin sizə, sizin kimə borclu olduğunuz yazılıb.",
          "Панель финансов отвечает на один вопрос: что с вашими деньгами? Сверху видно, сколько лежит в банке и в кассе, сколько из этого свободно, кто должен вам и кому должны вы.",
          "The finance panel answers one question: how is your money doing? At the top you see what is in the bank and in the cash desk, how much of it is free, who owes you, and whom you owe."),
        do: async (p, l, h) => { await h.holdUntil(0.38); await h.moveTo([tid("today-cash")]); await h.holdUntil(0.56); await h.moveTo([tid("today-free")]); await h.holdUntil(0.72); await h.moveTo([tid("today-owed")]); await h.holdUntil(0.84); await h.moveTo([tid("today-owe")]); },
      },
      {
        voice: v("«Qalacaq» hesabı sizin yerinizə aparır: hamı sizə ödəsə, siz də hamıya ödəsəniz, əlinizdə nə qədər pul qalar.",
          "«Останется» считает за вас: сколько денег будет у вас на руках, если все заплатят вам, а вы заплатите всем.",
          "Will be left does the sum for you: how much you would have if everybody paid you and you paid everybody."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await h.moveTo([tid("today-left")]); await h.holdUntil(0.9); },
      },
      {
        voice: v("«Bu gün sizi gözləyir» günün işləridir. Hər növdən bir sətir, hər sətirdə bir düymə: gecikən müştəriyə xatırlat, təchizatçıya ödə, ödənişə razılıq ver.",
          "«Сегодня ждут вас» — это дела на день. По одной строке на каждый вид, и у строки одна кнопка: напомнить клиенту, оплатить поставщику, дать согласие на платёж.",
          "Waiting for you today is the day's work. One line for each kind of thing, with one button: remind a late customer, pay a supplier, agree to a payment."),
        do: async (p, l, h) => { await show(p, h, tid("panel-todo")); await h.holdUntil(0.5); await h.moveTo([tid("todo-late")]); await h.holdUntil(0.68); await h.moveTo([tid("todo-pay")]); await h.holdUntil(0.85); await h.moveTo([tid("todo-agree")]); },
      },
      {
        voice: v("Aşağıda aylar durur: yaşıl gələn puldur, narıncı gedən. Ötən ayın üstünə basaq.",
          "Ниже стоят месяцы: зелёное — деньги пришли, оранжевое — ушли. Нажмём на прошлый месяц.",
          "Below are the months: green is money that came in, orange is money that went out. Let us press last month."),
        do: async (p, l, h) => { await show(p, h, tid("money-months")); await h.holdUntil(0.62); await press(p, h, LAST_MONTH); },
      },
      {
        voice: v("Solda ayın nəticəsi, sağda pulun nəyə getdiyi: əmək haqqı, kirayə, çap. Rəqəmin haradan gəldiyini bilmək istəyirsinizsə, «Ödənişlərin özünü göstər» basın.",
          "Слева итог месяца, справа — на что ушли деньги: зарплата, аренда, печать. Хотите знать, откуда взялась цифра, — нажмите «Показать сами платежи».",
          "On the left is the month's result, on the right what the money went on: salaries, rent, printing. To see where a figure comes from, press Show the payments."),
        do: async (p, l, h) => { await show(p, h, tid("month-left")); await h.holdUntil(0.3); await h.moveTo([tid("went-on")]); await h.holdUntil(0.76); await press(p, h, tid("month-payments")); await waitFor(p, tid("money-row"), 15000); },
      },
      {
        voice: v("Həmin ayın bütün ödənişləri bir siyahıdadır, cəmi də paneldəki ilə eynidir. Hər birinin yanında yazılıb: bank təsdiqləyib, yoxsa əllə yazılıb.",
          "Все платежи этого месяца в одном списке, и сумма та же, что на панели. У каждого написано: подтвердил его банк или он записан вручную.",
          "All the payments of that month are in one list, and the total is the same as on the panel. Each one says whether the bank confirmed it or it was written by hand."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await h.moveTo([tid("money-figures")]); await h.holdUntil(0.55); await h.moveTo([`${tid("money-row")} >> nth=0`]); await h.holdUntil(0.75); await h.moveTo([`${tid("money-row")} >> nth=2`]); },
      },
      {
        voice: v("Panelin sonunda bölmələr var: hesab-fakturalar, ödənişlər, bank, məqsədli fondlar. Hər plitə içində indi nə olduğunu deyir. İlin cədvəlini isə yuxarıdakı Excel düyməsi verir.",
          "В конце панели стоят разделы: счета, платежи, банк, целевые фонды. Каждая плитка говорит, что в ней сейчас. А таблицу за год даёт кнопка Excel наверху.",
          "At the end of the panel are the sections: invoices, payments, bank, designated funds. Each tile says what is in it now. The table for the whole year comes from the Excel button at the top."),
        do: async (p, l, h) => { await press(p, h, tid("bank-back")); await waitFor(p, LAST_MONTH, 15000); await show(p, h, tid("panel-wall")); await h.moveTo([tid("panel-tile-invoices")]); await h.holdUntil(0.32); await h.moveTo([tid("panel-tile-pay")]); await h.holdUntil(0.42); await h.moveTo([tid("panel-tile-bank")]); await h.holdUntil(0.66); await top(p); await h.sleep(500); await h.moveTo([tid("panel-excel")]); },
      },
    ],
  },

  // ── An invoice ────────────────────────────────────────────────────────────
  "invoices": {
    route: "/invoices", title: v("Müştəriyə hesab yazmaq", "Счёт клиенту", "An Invoice to a Customer"),
    posterAfterScene: 3,
    scenes: [
      {
        ready: tid("board-hero"),
        voice: v("Hesab-fakturalar iki suala cavab verir: müştərilər sizə nə qədər borcludur və bunun nə qədəri gecikir. Gecikənlər siyahıda birinci durur. Yeni hesab yazaq.",
          "Раздел счетов отвечает на два вопроса: сколько вам должны клиенты и сколько из этого просрочено. Просроченные стоят в списке первыми. Напишем новый счёт.",
          "The invoices answer two questions: how much your customers owe you, and how much of it is late. The late ones stand first in the list. Let us write a new invoice."),
        do: async (p, l, h) => { await h.holdUntil(0.24); await h.moveTo([tid("hero-total")]); await h.holdUntil(0.6); await h.moveTo([`${tid("invoice-row")} >> nth=0`]); await h.holdUntil(0.8); await press(p, h, "[data-tour-id='invoices-new']"); },
      },
      {
        ready: "#invoice-company",
        voice: v("Burada üç sual var. Birincisi: kimə? Şirkətin adından bir neçə hərf yazmaq bəsdir. Siyahıda yoxdursa, elə buradaca yaradılır.",
          "Здесь три вопроса. Первый: кому? Хватит нескольких букв названия. Если компании ещё нет, её можно создать прямо здесь.",
          "There are three questions here. The first: for whom? A few letters of the name are enough. A company that is not there yet can be created right here."),
        do: async (p, l, h) => { await h.holdUntil(0.32); await customer(p, h, "Nərgiz", 0.62); },
      },
      {
        voice: v("İkincisi: nəyə görə? Kataloqdan xidmətin üstünə basırıq, adı və qiyməti özü yazılır. İkinci sətri də əlavə edirik. Sayı artırmaq üçün düymə var.",
          "Второй: за что? Нажимаем услугу из каталога, название и цена встают сами. Добавляем и вторую строку. Количество меняется кнопкой.",
          "The second: what for? We press a service from the catalogue, and its name and price are filled in. We add a second line too. A button changes the quantity."),
        do: async (p, l, h) => { await show(p, h, tid("form-catalogue")); await h.holdUntil(0.26); await press(p, h, LINES("Loqo dizaynı")); await h.holdUntil(0.6); await press(p, h, LINES("Vizit kart")); await h.holdUntil(0.76); await press(p, h, `${tid("form-line")}:last-child span button >> nth=1`); },
      },
      {
        voice: v("ƏDV-ni yandırırıq. Yan tərəfdə hesab elə müştərinin görəcəyi kimi yığılır: rekvizitlər, sətirlər, vergi və yekun.",
          "Включаем НДС. Рядом счёт складывается таким, каким его увидит клиент: реквизиты, строки, налог и итог.",
          "We switch on VAT. Beside the form the invoice takes shape just as the customer will see it: the details, the lines, the tax and the total."),
        do: async (p, l, h) => { await press(p, h, "#form-vat"); await h.holdUntil(0.38); await h.moveTo([tid("form-sheet")]); await h.holdUntil(0.92); },
      },
      {
        voice: v("Üçüncüsü: nə vaxta qədər ödəsin? On beş gün seçilib, son günü proqram özü hesablayır. Başqa gün də yazmaq olar.",
          "Третий: до какого дня оплатить? Выбрано пятнадцать дней, последний день программа считает сама. Можно указать и другой.",
          "The third: by when should it be paid? Fifteen days are chosen, and the program works out the last day itself. You can name another day too."),
        do: async (p, l, h) => { await show(p, h, "#form-part-due [data-choice='net15']"); await h.holdUntil(0.78); await h.moveTo(["#form-part-due [data-choice='custom']"]); },
      },
      {
        voice: v("«Yoxla və göndər» hesabı yazır və məktubu açır. Ünvan müştərinin kartından gəlib, hesabın linki və PDF-i məktuba özü əlavə olunur.",
          "«Проверить и отправить» записывает счёт и открывает письмо. Адрес взят из карточки клиента, ссылка на счёт и PDF добавятся сами.",
          "Check and send keeps the invoice and opens the letter. The address comes from the customer's card; the link to the invoice and its PDF are added by themselves."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await press(p, h, tid("form-send")); await waitFor(p, tid("write-to"), 20000); await h.holdUntil(0.55); await h.moveTo([tid("write-to")]); await h.holdUntil(0.8); await h.moveTo([tid("write-text")]); },
      },
      {
        voice: v("Göndəririk. Kartda hesabın yolu görünür: göndərilib, müştəri açıb, ödənilib. Müştəri linki açan kimi bunu burada görəcəksiniz.",
          "Отправляем. В карточке виден путь счёта: отправлен, клиент открыл, оплачен. Как только клиент откроет ссылку, вы увидите это здесь.",
          "We send it. The card shows the invoice's way: sent, opened by the customer, paid. The moment the customer opens the link, you will see it here."),
        do: async (p, l, h) => { await h.holdUntil(0.05); await press(p, h, tid("write-go")); await h.holdUntil(0.4); await top(p); await h.moveTo([tid("card-state")]); await h.holdUntil(0.75); await h.moveTo([`${tid("card-hero")} ol li >> nth=1`, tid("card-hero")]); },
      },
      {
        voice: v("Pul gələndə «Ödənildi» basırsınız. Məbləğ hazır yazılıb; müştəri bir hissəsini veribsə, onu dəyişin, qalanı borc kimi qalacaq.",
          "Когда пришли деньги, нажмите «Оплатили». Сумма уже вписана; если клиент заплатил часть, измените её, остальное останется долгом.",
          "When the money comes, press Paid. The amount is already there; if the customer paid a part, change it, and the rest stays as a debt."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await press(p, h, tid("card-pay")); await waitFor(p, tid("pay-sum")); await h.holdUntil(0.45); await h.moveTo([tid("pay-sum")]); await h.holdUntil(0.66); await press(p, h, tid("pay-go")); await h.sleep(600); await top(p); },
      },
    ],
  },

  // ── Who owes us ───────────────────────────────────────────────────────────
  "finance-receivables": {
    route: "/invoices?view=customers", title: v("Debitor borcları", "Дебиторская задолженность", "Accounts Receivable"),
    posterAfterScene: 1,
    scenes: [
      {
        ready: tid("customer-row"),
        voice: v("«Debitor borcları» görünüşü borcu hesab-hesab yox, adam-adam göstərir: kim, cəmi nə qədər borcludur və ən köhnə hesabı neçə gün gecikib.",
          "Вид «Дебиторская задолженность» показывает долг не по счетам, а по людям: кто, сколько всего должен и на сколько дней просрочен самый давний счёт.",
          "The Accounts receivable view shows the debt by customer, not by invoice: who owes you, how much in all, and how many days late the oldest invoice is."),
        do: async (p, l, h) => { await h.holdUntil(0.4); await show(p, h, `${tid("customer-row")} >> nth=0`); await h.holdUntil(0.75); await h.moveTo([`${tid("customer-row")} >> nth=1`]); },
      },
      {
        voice: v("«Hesabları» basın, həmin müştərinin ödənilməmiş hesabları elə burada açılır: hansı gecikib, hansının vaxtı hələ gəlməyib.",
          "Нажмите «Его счета», и неоплаченные счета клиента откроются прямо здесь: какой просрочен, а какому срок ещё не настал.",
          "Press Invoices, and that customer's unpaid invoices open right here: which one is late, and which is not due yet."),
        do: async (p, l, h) => { await h.holdUntil(0.06); await press(p, h, `${tid("customer-open")} >> nth=0`); await h.holdUntil(0.6); await h.moveTo([`${tid("customers")} a[href^='/invoices/'] >> nth=0`]); await h.holdUntil(0.8); await h.moveTo([`${tid("customers")} a[href^='/invoices/'] >> nth=1`]); },
      },
      {
        voice: v("Yuxarıda borc yaşına görə bölünüb: vaxtı gəlməyib, bir aya qədər gecikib, daha köhnədir. Sütuna basın, siyahıda yalnız onlar qalsın.",
          "Наверху долг разделён по возрасту: срок не настал, просрочен до месяца, ещё старше. Нажмите на столбец, и в списке останутся только эти счета.",
          "At the top the debt is split by age: not due yet, up to a month late, older. Press a column, and only those invoices stay in the list."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.2); await h.moveTo([tid("age-0")]); await h.holdUntil(0.4); await h.moveTo([tid("age-1")]); await h.holdUntil(0.6); await h.click([tid("age-1")]); await h.sleep(600); await show(p, h, `${tid("invoice-row")} >> nth=0`); },
      },
      {
        voice: v("Hamıya ayrıca yazmaq lazım deyil. «Gecikənlərə xatırlat» gecikən müştəriləri bir yerə yığır. Kimə yazmaq istəmirsinizsə, işarəsini götürün.",
          "Писать каждому отдельно не нужно. «Напомнить просрочившим» собирает всех, кто опаздывает. Кому писать не хотите — снимите галочку.",
          "You do not have to write to each of them. Remind the late ones gathers every late customer. If there is somebody you would rather not write to, take off the tick."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.26); await press(p, h, tid("remind-late")); await waitFor(p, tid("pick-late")); await h.holdUntil(0.7); await h.moveTo([`${tid("pick-one")} >> nth=0`]); },
      },
      {
        voice: v("Göndəririk: hər müştəriyə hesabın linki və PDF-i ilə bir məktub gedir. Bu gün yazılana ikinci dəfə yazılmır, siyahıda da görünür ki, xatırladılıb.",
          "Отправляем: каждому уходит одно письмо со ссылкой и PDF счёта. Тому, кому сегодня уже писали, второе письмо не уйдёт, а в списке видно, что напомнили.",
          "We send: each customer gets one letter with the link and the PDF of the invoice. Nobody gets a second letter on the same day, and the list shows who was reminded."),
        do: async (p, l, h) => { await h.holdUntil(0.04); await press(p, h, tid("pick-go")); await h.holdUntil(0.6); await show(p, h, `${tid("invoice-row")} >> nth=0`); },
      },
      {
        voice: v("Bunu yadda saxlamaq da lazım deyil. Hesabın kartını açın və «CRM özü xatırladır» yandırın: hansı günlər yazacağı görünür, hesab ödəniləndə dayanır.",
          "Помнить об этом тоже не обязательно. Откройте карточку счёта и включите «CRM напоминает сама»: видно, в какие дни она напишет, а после оплаты остановится.",
          "You do not even have to remember it. Open an invoice and switch on The CRM reminds by itself: you see on which days it will write, and it stops once the invoice is paid."),
        do: async (p, l, h) => { await h.holdUntil(0.16); await press(p, h, `${tid("invoice-row")} >> nth=0 >> a >> nth=0`); await waitFor(p, tid("card-plan"), 15000); await show(p, h, tid("card-plan")); await h.holdUntil(0.52); await press(p, h, tid("plan-switch")); await h.holdUntil(0.74); await h.moveTo([`${tid("card-plan")} li >> nth=1`, tid("card-plan")]); },
      },
      {
        route: "/invoices", ready: tid("board-whatsapp"),
        voice: v("İndi xatırlatmalar məktubla gedir. Şirkətin WhatsApp nömrəsindən getsin deyə hesabların üstündəki «WhatsApp xatırlatmaları»nı açın. Bunun ayrıca dərsi var.",
          "Сейчас напоминания уходят письмом. Чтобы они шли с WhatsApp-номера компании, откройте над счетами «Напоминания в WhatsApp». Про это есть отдельный урок.",
          "For now the reminders go by letter. To send them from the company's WhatsApp number, open WhatsApp reminders above the invoices. There is a separate lesson about it."),
        do: async (p, l, h) => { await h.holdUntil(0.45); await show(p, h, tid("board-whatsapp")); await h.holdUntil(0.92); },
      },
    ],
  },

  // ── Reminders from the company's own WhatsApp number ───────────────────────
  "finance-whatsapp": {
    route: "/invoices", title: v("WhatsApp ilə ödəniş xatırlatmaları", "Напоминания об оплате в WhatsApp", "Payment Reminders in WhatsApp"),
    posterAfterScene: 4,
    scenes: [
      {
        ready: tid("board-whatsapp"),
        voice: v("Müştəri ödənişi unudanda ona hər dəfə yazmaq lazım deyil. CRM bunu şirkətin öz WhatsApp nömrəsindən özü edir. Hesabların üstündəki «WhatsApp xatırlatmaları» düyməsini basırıq.",
          "Когда клиент забывает заплатить, писать ему каждый раз не нужно. CRM делает это сама, с WhatsApp-номера компании. Нажимаем над счетами «Напоминания в WhatsApp».",
          "When a customer forgets to pay, you do not have to write every time. The CRM does it by itself, from the company's own WhatsApp number. We press WhatsApp reminders above the invoices."),
        do: async (p, l, h) => { await h.holdUntil(0.18); await show(p, h, `${tid("invoice-row")} >> nth=0`); await h.holdUntil(0.7); await press(p, h, tid("board-whatsapp")); await waitFor(p, tid("whatsapp-headline"), 20000); },
      },
      {
        voice: v("Telefonda müştərinin alacağı mesaj görünür: kim yazır, hansı hesab, nə qədər və hansı günə. Düymə hesabı telefonda açır. Gecikən müştəriyə mətn bir az başqadır.",
          "В телефоне видно сообщение, которое получит клиент: кто пишет, какой счёт, сколько и к какому дню. Кнопка открывает счёт прямо в телефоне. Тому, кто опоздал, текст немного другой.",
          "The phone shows the message your customer will get: who is writing, which invoice, how much and by what day. The button opens the invoice on their phone. For a late customer the words are a little different."),
        do: async (p, l, h) => { await h.holdUntil(0.06); await show(p, h, tid("phone-text")); await h.holdUntil(0.72); await press(p, h, "[data-choice='late']"); },
      },
      {
        voice: v("Nə vaxt yazılacağını siz deyirsiniz. Günü bir gün irəli və ya geri çəkmək olar, yenisini də əlavə etmək olar. Mesajın hansı nömrədən gedəcəyini də burada seçirsiniz.",
          "Когда писать, решаете вы. День можно сдвинуть вперёд или назад и добавить новый. Здесь же выбираете, с какого номера уйдёт сообщение.",
          "You say when it writes. A day can be moved earlier or later, and another one added. The number the message goes from is chosen here too."),
        do: async (p, l, h) => { await show(p, h, tid("when--3")); await h.holdUntil(0.3); await press(p, h, `${tid("when--3")} ${tid("when-earlier")}`); await h.holdUntil(0.5); await show(p, h, tid("when-add")); await h.holdUntil(0.76); await show(p, h, `${tid("whatsapp-number")} >> nth=0`); },
      },
      {
        voice: v("«Yandır» basırıq. İndi Meta mətni yoxlayır: adətən bir neçə dəqiqə, bəzən bir gün. O vaxta qədər xatırlatmalar məktubla gedir, heç nə itmir.",
          "Нажимаем «Включить». Теперь Meta проверяет текст: обычно несколько минут, иногда день. До этого напоминания уходят письмом, ничего не потеряется.",
          "We press Switch on. Now Meta checks the text: usually a few minutes, sometimes a day. Until then the reminders go by letter, so nothing is lost."),
        do: async (p, l, h) => { await top(p); await press(p, h, tid("whatsapp-on")); await waitFor(p, `${tid("whatsapp-reminders")}[data-state='waiting']`, 20000); const month = aMonthLater(p); await show(p, h, tid("whatsapp-headline")); await month; },
      },
      {
        route: "/invoices/whatsapp", ready: tid("month-title"),
        voice: v("Mətn təsdiqlənəndə sizə bildiriş gəlir. Bir ay sonra bu səhifə belə görünür: neçə mesaj gedib, neçəsi oxunub və ondan sonra neçə hesab ödənilib.",
          "Когда текст одобрят, вам придёт уведомление. Через месяц страница выглядит так: сколько сообщений ушло, сколько прочитано и по скольким счетам после этого пришла оплата.",
          "When the text is approved, you are told. A month later the page looks like this: how many messages went, how many were read, and how many invoices were paid after them."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await show(p, h, tid("month-title")); await h.holdUntil(0.5); await h.moveTo([tid("month-sent")]); await h.holdUntil(0.64); await h.moveTo([tid("month-read")]); await h.holdUntil(0.8); await h.moveTo([tid("month-paid")]); },
      },
      {
        voice: v("Müştəri cavab yazanda CRM dayanır, qərar sizindir. Hesabı açırıq: müştərinin sözü yuxarıdadır, üç günə köçürəcək. Ona görə «3 gün sonra» basırıq.",
          "Когда клиент отвечает, CRM останавливается, решение за вами. Открываем счёт: слова клиента стоят наверху, он переведёт через три дня. Поэтому нажимаем «Через 3 дня».",
          "When a customer answers, the CRM stops, and the decision is yours. We open the invoice: the customer's words are at the top, they will pay in three days. So we press In 3 days."),
        do: async (p, l, h) => { await show(p, h, `${tid("whatsapp-answered")} ${tid("whatsapp-row")}`); await h.holdUntil(0.26); await press(p, h, `${tid("whatsapp-answered")} ${tid("whatsapp-row")} a >> nth=0`); await waitFor(p, tid("card-said"), 20000); await show(p, h, tid("card-said")); await h.holdUntil(0.78); await press(p, h, tid("hold-3")); await waitFor(p, tid("plan-again")); await h.holdUntil(0.96); },
      },
      // Writing to all the late ones at once is not here (owner 2026-12-29: the films repeat): «Debitor borcları» shows it.
    ],
  },

  // ── The same invoice every month ──────────────────────────────────────────
  "finance-recurring": {
    route: "/invoices?view=monthly", title: v("Hər ay eyni hesab", "Один и тот же счёт каждый месяц", "The Same Invoice Every Month"),
    posterAfterScene: 4,
    scenes: [
      {
        ready: tid("monthly-row"),
        voice: v("Eyni müştəriyə hər ay eyni hesabı yazırsınızsa, onu bir dəfə qurmaq bəsdir. Yuxarıda növbəti ayda özü yazılan hesablar durur: cəmi nə qədər və hansı günlər. Aşağıda isə müştərilər.",
          "Если каждый месяц выставляете одному клиенту один и тот же счёт, настройте его один раз. Сверху стоят счета, которые в следующем месяце создадутся сами: сколько всего и в какие дни. Ниже клиенты.",
          "If you send the same customer the same invoice every month, set it up once. At the top are the invoices that will write themselves next month: how much in all, and on which days. Below are the customers."),
        do: async (p, l, h) => { await h.holdUntil(0.36); await h.moveTo([tid("monthly-total")]); await h.holdUntil(0.78); await show(p, h, `${tid("monthly-row")} >> nth=0`); await h.holdUntil(0.95); },
      },
      {
        route: "/invoices/recurring/new", ready: "#monthly-company",
        voice: v("Yenisini quraq. Müştərini tapırıq, kataloqdan xidməti seçirik, yanda hesab dərhal çəkilir. Hansı gün lazımdır? Ayın beşi.",
          "Настроим новый. Находим клиента, выбираем услугу из каталога, и рядом сразу рисуется счёт. В какой день он нужен? Пятого числа.",
          "Let us set up a new one. We find the customer, choose a service from the catalogue, and the invoice is drawn beside it at once. Which day do we need it on? The fifth."),
        do: async (p, l, h) => {
          await type(p, h, "#monthly-company", "Bərəkət", 0.3);
          await waitFor(p, tid("company-picker-option"));
          await h.click([`${tid("company-picker-option")}:has-text('Bərəkət')`]);
          await h.holdUntil(0.46); await press(p, h, LINES("Sosial şəbəkə idarəsi"));
          await h.holdUntil(0.8); await press(p, h, "#monthly-part-day [data-choice='5']");
        },
      },
      {
        voice: v("Hesab necə getsin? «Özü getsin» seçsəniz, məktub həmin gün müştəriyə gedir. «Əvvəl mən baxım» isə qaralama yaradır və sizə bildiriş göndərir. Yanda yaxın tarixlər də yazılıb. Yaradırıq.",
          "Как отправлять? «Пусть уходит сам»: в свой день письмо уходит клиенту. «Сначала посмотрю я»: появляется черновик, а вам приходит уведомление. Рядом стоят ближайшие даты. Создаём.",
          "How does it go out? Let it go by itself: on its day the letter goes to the customer. I look first: a draft appears, and you are notified. The nearest dates stand beside it. We create it."),
        do: async (p, l, h) => {
          await h.holdUntil(0.12); await press(p, h, tid("send-goes")); await h.holdUntil(0.4); await h.moveTo([tid("send-waits")]);
          await h.holdUntil(0.68); await show(p, h, tid("monthly-ahead")); await h.holdUntil(0.88); await press(p, h, tid("monthly-save"));
          await waitFor(p, `${tid("monthly-row")}:has-text('Bərəkət')`, 20000);
        },
      },
      {
        route: "/invoices?view=monthly", ready: tid("monthly-row"),
        voice: v("Müştərinin sətrində «Aç» basaq. Hər ay bir xanadır: yaşıl ödənilib, qırmızı gecikir, qabaqdakılar hələ yaranmayıb. Gecikən aya basanda «Xatırlat» düyməsi çıxır.",
          "Нажмём «Открыть» в строке клиента. Каждый месяц стоит плиткой: зелёный оплачен, красный просрочен, а те, что впереди, ещё не созданы. У просроченного месяца есть кнопка «Напомнить».",
          "Press Open in a customer's row. Every month is a tile: green is paid, red is late, and the ones ahead are not made yet. A late month has a Remind button."),
        do: async (p, l, h) => {
          await h.holdUntil(0.08); await press(p, h, `${tid("monthly-row")}:has-text('Nərgiz') ${tid("monthly-open")}`); await waitFor(p, tid("monthly-tiles"), 15000);
          await h.holdUntil(0.34); await show(p, h, `${tid("monthly-tiles")} [data-state='paid'] >> nth=0`); await h.holdUntil(0.52); await press(p, h, `${tid("monthly-tiles")} [data-state='late'] >> nth=0`);
          await h.holdUntil(0.84); await h.moveTo([tid("tile-remind")]); await h.holdUntil(0.96);
        },
      },
      {
        voice: v("Qiymət dəyişir? «Qiyməti dəyiş» basırıq, yeni məbləği və hansı aydan işlədiyini yazırıq. O aya qədər hesablar əvvəlki qiymətlə gedir.",
          "Меняется цена? Нажимаем «Изменить цену», пишем новую сумму и с какого месяца она действует. До этого месяца счета идут по прежней цене.",
          "Is the price changing? Press Change the price, write the new sum and the month it holds from. Until that month the invoices keep the old price."),
        do: async (p, l, h) => {
          await top(p); await h.holdUntil(0.16); await press(p, h, tid("monthly-price")); await h.holdUntil(0.4); await type(p, h, "#monthly-new-price", "400", 0.56);
          await press(p, h, `${tid("monthly-price-form")} [data-choice] >> nth=1`); await h.holdUntil(0.72); await press(p, h, tid("monthly-price-save")); await h.holdUntil(0.95);
        },
      },
      {
        voice: v("Bir ay iş yoxdursa, yalnız o ayı buraxırıq, növbəti hesab öz günündə gələcək. Tam dayandırmaq da bir düymədir, yaranmış hesablar yerində qalır.",
          "Если месяц без работы, пропускаем только его, следующий счёт придёт в свой день. Остановить совсем тоже можно одной кнопкой, созданные счета остаются.",
          "If there is no work for a month, we skip only that month, and the next invoice comes on its day. Stopping it altogether is one button too, and the invoices already made stay."),
        do: async (p, l, h) => { await h.holdUntil(0.14); await press(p, h, tid("monthly-skip")); await h.holdUntil(0.62); await h.moveTo([tid("monthly-stop")]); await h.holdUntil(0.95); },
      },
      {
        voice: v("Qiymətləri hamıya birdən qaldırmaq üçün siyahıya qayıdırıq. Faizi və ayı seçirik, hər müştərinin əvvəlki və yeni məbləği görünür. İstəsəniz, müştərilərə məktub da gedir. Tətbiq edirik.",
          "Чтобы поднять цены сразу всем, возвращаемся к списку. Выбираем процент и месяц: у каждого клиента видны прежняя и новая сумма. Если хотите, клиентам уйдёт и письмо. Применяем.",
          "To raise prices for everybody at once, we go back to the list. We choose the per cent and the month: each customer shows the old sum and the new one. If you wish, a letter goes to the customers too. We apply it."),
        do: async (p, l, h) => {
          await top(p); await h.holdUntil(0.06); await press(p, h, tid("monthly-back")); await waitFor(p, tid("monthly-raise"), 15000);
          await h.holdUntil(0.24); await press(p, h, tid("monthly-raise")); await waitFor(p, tid("raise")); await h.holdUntil(0.4); await show(p, h, `${tid("raise")} label >> nth=1`);
          await h.holdUntil(0.66); await show(p, h, tid("raise-tell")); await h.holdUntil(0.88); await press(p, h, tid("raise-go")); await h.holdUntil(0.98);
        },
      },
    ],
  },

  // ── Do they see the same debt ─────────────────────────────────────────────
  "finance-reconcile": {
    route: "/invoices?view=reconcile", title: v("Müştərilərlə üzləşmə", "Сверка с клиентами", "Checking the Accounts With Customers"),
    posterAfterScene: 4,
    scenes: [
      {
        ready: tid("reconcile-row"),
        voice: v("Müştəri sizinlə eyni borcu görürmü? «Üzləşmə» bu suala cavab verir. Yuxarıda dövr, müştərilərin borcu və neçəsinin razı olduğu durur. Hesablar və ödənişlər proqramdadır, ona görə akt özü yığılır.",
          "Видит ли клиент тот же долг, что и вы? На это отвечает «Сверка». Сверху стоят период, долг клиентов и сколько из них согласны. Счета и оплаты уже в программе, поэтому акт собирается сам.",
          "Does the customer see the same debt as you do? Statements answers that. At the top are the period, what the customers owe, and how many of them agree. Invoices and payments are in the program already, so the statement writes itself."),
        do: async (p, l, h) => { await h.holdUntil(0.32); await h.moveTo([tid("reconcile-title")]); await h.holdUntil(0.55); await h.moveTo([tid("state-agreed")]); await h.holdUntil(0.78); await show(p, h, `${tid("reconcile-row")} >> nth=0`); await h.holdUntil(0.95); },
      },
      {
        voice: v("«Hamıya göndər» basırıq. Kimə lazım deyilsə, işarəsini götürmək olar. Hər müştəriyə öz aktı gedir: məktubda PDF və cavab düyməsi var. Göndəririk.",
          "Нажимаем «Отправить всем». С тех, кому не нужно, отметку можно снять. Каждому клиенту уходит его акт: в письме PDF и кнопка ответа. Отправляем.",
          "We press Send to all. You can untick anyone who does not need it. Each customer gets their own statement: the letter has the PDF and a button to answer. We send it."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.06); await press(p, h, tid("reconcile-send")); await waitFor(p, tid("send-panel")); await h.holdUntil(0.3); await show(p, h, `${tid("send-panel")} label >> nth=1`); await h.holdUntil(0.62); await press(p, h, tid("send-go")); await p.locator(tid("send-panel")).waitFor({ state: "hidden", timeout: 40000 }).catch(() => missing("every letter gone")); },
      },
      {
        route: actPage("Nərgiz"), ready: tid("act-sum"),
        voice: v("Müştəri linki açanda bunu görür: borcu nə qədərdir, hansı hesablar və ödənişlər yazılıb. Giriş lazım deyil. Hər şey düzdürsə, bir düymə basır, adını yazır və təsdiq edir.",
          "Вот что видит клиент, когда открывает ссылку: сколько он должен, какие счета и оплаты записаны. Входить никуда не нужно. Если всё верно, он нажимает одну кнопку, пишет имя и подтверждает.",
          "This is what the customer sees on opening the link: how much they owe, and which invoices and payments are on record. There is nothing to sign in to. If everything is right, they press one button, write their name and confirm."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await h.moveTo([tid("act-sum")]); await h.holdUntil(0.3); await show(p, h, tid("act-lines")); await h.holdUntil(0.56); await press(p, h, tid("act-yes")); await type(p, h, "#act-name", l === "ru" ? "Наргиз Алиева, директор" : "Nərgiz Əliyeva, direktor", 0.86); await press(p, h, tid("act-send")); await waitFor(p, tid("act-said"), 15000); await theNextDay(p); },
      },
      {
        route: "/invoices?view=reconcile", ready: tid("reconcile-row"),
        voice: v("Bir gün sonra siyahı belə görünür: kim razıdır, kim hələ susur. Susanlara bir düymə ilə xatırladırıq, amma gündə bir dəfədən çox yox. Birinci isə razı olmayan durur. Fərqinə baxaq.",
          "На следующий день список выглядит так: кто согласен, кто ещё молчит. Молчащим напоминаем одной кнопкой, но не чаще раза в день. А первым стоит тот, у кого не сходится. Посмотрим, в чём разница.",
          "The next day the list looks like this: who agrees, and who is still silent. We remind the silent ones with one button, but no more than once a day. The one who does not agree stands first. Let us see the difference."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await h.moveTo([tid("state-agreed")]); await h.holdUntil(0.42); await h.moveTo([tid("reconcile-remind")]); await h.holdUntil(0.72); await show(p, h, tid("row-find")); await h.holdUntil(0.94); await press(p, h, tid("row-find")); await waitFor(p, tid("gap"), 15000); },
      },
      {
        ready: tid("gap"),
        voice: v("Üç rəqəm yan-yanadır: sizdə, müştəridə və fərq. Müştəri yazır ki, min manat ödəyib. Proqram həmin ödənişi bank çıxarışında özü tapıb, o, heç bir hesaba yazılmayıb. «Hesaba yaz» basırıq, və qalıqlar eyni olur.",
          "Три цифры рядом: у вас, у клиента и разница. Клиент пишет, что оплатил тысячу манатов. Программа сама нашла этот платёж в выписке банка, ни к одному счёту он не записан. Нажимаем «Записать в счёт», и остатки сходятся.",
          "Three figures stand side by side: yours, theirs and the difference. The customer writes that they paid a thousand manats. The program has found that payment in the bank statement by itself, and it is on no invoice. We press Write it on the invoice, and the balances match."),
        do: async (p, l, h) => { await show(p, h, tid("gap-ours")); await h.holdUntil(0.14); await h.moveTo([tid("gap-difference")]); await h.holdUntil(0.3); await show(p, h, tid("gap-said")); await h.holdUntil(0.54); await show(p, h, tid("gap-found")); await h.holdUntil(0.8); await press(p, h, tid("gap-write")); await waitFor(p, tid("card-send"), 15000); await show(p, h, tid("gap-difference")); await h.holdUntil(0.97); },
      },
      {
        voice: v("Qalır yeni aktı göndərmək: köhnə link də artıq onu açacaq. Linkdəki cavab razılıqdır, imza deyil. Kağız lazımdırsa, PDF-i çap edin: orada hər iki tərəfin imza və möhür yeri var.",
          "Осталось отправить новый акт: прежняя ссылка теперь тоже откроет его. Ответ по ссылке означает согласие, но это не подпись. Нужна бумага — распечатайте PDF: там есть место для подписи и печати обеих сторон.",
          "All that is left is to send the new statement: the old link will open it too. An answer by the link means they agree, but it is not a signature. If you need paper, print the PDF: it has places for the signature and stamp of both sides."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.08); await press(p, h, tid("card-send")); await h.holdUntil(0.5); await h.moveTo([tid("card-pdf")]); await h.holdUntil(0.66); await show(p, h, `${tid("act-sheet")} footer`); await h.holdUntil(0.96); },
      },
    ],
  },

  // ── What we pay ───────────────────────────────────────────────────────────
  "finance-bills": {
    route: "/finance/pay", title: v("Kreditor borcları", "Кредиторская задолженность", "Accounts Payable"),
    posterAfterScene: 3,
    scenes: [
      {
        ready: tid("money-ahead"),
        voice: v("«Kreditor borcları» sizin təchizatçılara borcunuzdur: cəmi nə qədərdir və nə gecikir. Yanındakı şəkil isə əsas suala cavab verir: pul çatırmı?",
          "«Кредиторская задолженность» — это ваш долг поставщикам: сколько всего и что просрочено. А картинка рядом отвечает на главный вопрос: хватит ли денег?",
          "Accounts payable is what you owe your suppliers: how much in all, and what is late. The picture beside it answers the main question: is there enough money?"),
        do: async (p, l, h) => { await h.holdUntil(0.22); await h.moveTo([`${tid("pay-hero")} ${tid("hero-total")}`, tid("hero-total")]); await h.holdUntil(0.62); await h.moveTo([tid("money-ahead")]); },
      },
      {
        voice: v("Yaşıl sütun hesablardakı puldur. Gecikən, bu həftəki, sonrakı ödənişlər onu addım-addım azaldır. Sütuna basın, siyahıda yalnız həmin ödənişlər qalsın.",
          "Зелёный столбец — деньги на счетах. Просроченные, потом платежи этой недели и следующие шаг за шагом его уменьшают. Нажмите на столбец, и в списке останутся только эти платежи.",
          "The green column is the money on your accounts. What is late, what is due this week and what comes later take it down step by step. Press a column, and only those payments stay in the list."),
        do: async (p, l, h) => { await h.moveTo([tid("ahead-cash")]); await h.holdUntil(0.3); await h.moveTo([tid("bucket-0")]); await h.holdUntil(0.44); await h.moveTo([tid("bucket-1")]); await h.holdUntil(0.62); await h.click([tid("bucket-1")]); await h.sleep(600); await show(p, h, `${tid("pay-row")} >> nth=0`); },
      },
      {
        voice: v("Təchizatçı hesab göndərib. «Yeni ödəniş» basırıq və faylı veririk: PDF və ya şəkil. Oxumağı Da Vinci-yə həvalə edirik.",
          "Поставщик прислал счёт. Нажимаем «Новый платёж» и даём файл: PDF или фото. Читать его будет Да Винчи.",
          "A supplier has sent a bill. We press New payment and give the file, a PDF or a photo. Da Vinci will read it."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.24); await press(p, h, tid("pay-new")); await waitFor(p, tid("read-file"), 15000); await h.holdUntil(0.6); await file(p, h, tid("choose-file"), tid("file-input"), PAPER); await waitFor(p, tid("form-supplier"), 20000); },
      },
      {
        voice: v("Hamısı doldu: kimə, nəyə görə, nə qədər və hansı günə. Yaşıl işarəli xanaları yandakı sənədlə tutuşdurun. Sənəddə olmayan şey uydurulmur, xana boş qalır.",
          "Всё заполнено: кому, за что, сколько и до какого дня. Поля с зелёной меткой сверьте с документом рядом. Чего в документе нет, то не придумывается: поле останется пустым.",
          "It is all filled in: to whom, what for, how much and by when. Check the fields with the green mark against the document beside them. What the document does not say is not made up: the field stays empty."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await show(p, h, tid("form-supplier")); await h.holdUntil(0.24); await show(p, h, "#pay-amount"); await h.holdUntil(0.5); await h.moveTo([tid("pay-document")]); await h.holdUntil(0.8); await show(p, h, tid("pay-number")); },
      },
      {
        voice: v("«Siyahıya əlavə et» basırıq. Ödənişin öz kartı var: hansı mərhələdədir, sənədi haradadır, kimə köçürmək lazımdır.",
          "Нажимаем «Добавить в список». У платежа своя карточка: на каком он шаге, где документ и кому переводить.",
          "We press Add to the list. The payment has a card of its own: which step it is at, where its document is, and whom to pay."),
        do: async (p, l, h) => { await h.holdUntil(0.05); await press(p, h, tid("form-save")); await waitFor(p, tid("card-hero"), 20000); await top(p); await h.holdUntil(0.56); await h.moveTo([`${tid("card-hero")} ol li >> nth=0`, tid("card-hero")]); await h.holdUntil(0.75); await show(p, h, tid("requisites")); },
      },
      {
        voice: v("Hesab nömrəsi və VÖEN bir düymə ilə kopyalanır. Pulu bankınızda siz göndərirsiniz, proqram banka girmir.",
          "Номер счёта и ВОЕН копируются одной кнопкой. Деньги отправляете вы в своём банке, программа в банк не заходит.",
          "The account number and the tax number are copied with one button. You send the money in your own bank; the program does not go into the bank."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await h.moveTo([`${tid("requisites")} button >> nth=0`]); await h.holdUntil(0.3); await h.click([`${tid("requisites")} button >> nth=0`]); await h.holdUntil(0.92); },
      },
      {
        voice: v("Göndərdinizsə, «Ödə» basın və hansı hesabdan getdiyini seçin. «Ödədim, yaz» deyəndə qalıq dərhal azalır, bank çıxarışı gələndə isə ödəniş təsdiqlənir.",
          "Отправили — нажмите «Оплатить» и выберите, с какого счёта. После «Оплатил, записать» остаток сразу уменьшится, а когда придёт выписка, банк подтвердит платёж.",
          "Once it is sent, press Pay and choose which account it left. After Paid, write it down, the balance goes down at once, and when the statement comes, the bank confirms the payment."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.1); await press(p, h, tid("card-pay")); await waitFor(p, tid("pay-now")); await h.holdUntil(0.3); await h.moveTo([`${tid("pay-now")} [data-choice] >> nth=0`]); await h.holdUntil(0.5); await press(p, h, tid("pay-go")); await h.sleep(1000); await top(p); await h.holdUntil(0.86); await h.moveTo([tid("card-state")]); },
      },
      {
        route: "/finance/pay?view=monthly", ready: tid("monthly"),
        voice: v("Kirayəni və interneti hər ay yazmayın: ödənişi yazanda «Hər ay təkrarlansın» yandırın. Sonra o, vaxtından bir həftə əvvəl siyahıya özü düşür.",
          "Аренду и интернет не вписывайте каждый месяц: включите у платежа «Повторять каждый месяц». Дальше он сам встаёт в список за неделю до срока.",
          "Do not write the rent and the internet every month: switch on Repeat every month in the payment. From then on it joins the list by itself, a week before it is due."),
        do: async (p, l, h) => { await h.holdUntil(0.14); await show(p, h, `${tid("monthly-row")} >> nth=0`); await h.holdUntil(0.55); await h.moveTo([`${tid("monthly-row")} >> nth=1`]); await h.holdUntil(0.92); },
      },
    ],
  },

  // ── The director's consent ────────────────────────────────────────────────
  "finance-payment-orders": {
    route: "/finance/pay", title: v("Rəhbərin razılığı", "Согласие руководителя", "The Director's Consent"),
    posterAfterScene: 3,
    scenes: [
      {
        ready: tid("pay-rule"),
        voice: v("Böyük ödənişi bir nəfər yazır, başqası razılıq verir. Qayda burada yazılıb: beş min manatdan başlayaraq hər ödənişə rəhbərin razılığı lazımdır.",
          "Крупный платёж один человек записывает, другой даёт согласие. Правило написано здесь: на каждый платёж от пяти тысяч манатов нужно согласие руководителя.",
          "One person writes a large payment, another agrees to it. The rule is written here: every payment from five thousand manats up needs the director's consent."),
        do: async (p, l, h) => { await h.holdUntil(0.4); await show(p, h, tid("pay-rule")); await h.holdUntil(0.94); },
      },
      {
        voice: v("Qaydanı rəhbər «Dəyiş» düyməsi ilə qurur: razılıq lazım deyil, müəyyən məbləğdən və ya hamısına. Kiçik ödənişlər heç kimi gözləmir.",
          "Правило руководитель ставит кнопкой «Изменить»: согласие не нужно, нужно от какой-то суммы или на всё. Мелкие платежи никого не ждут.",
          "The director sets the rule with Change: no consent, consent from a certain sum, or consent to everything. Small payments wait for nobody."),
        do: async (p, l, h) => { await h.holdUntil(0.14); await press(p, h, tid("rule-change")); await h.holdUntil(0.36); await h.moveTo([`${tid("pay-rule")} [data-choice='none']`]); await h.holdUntil(0.5); await h.moveTo([`${tid("pay-rule")} [data-choice='5000']`]); await h.holdUntil(0.64); await h.moveTo([`${tid("pay-rule")} [data-choice='0']`]); await h.holdUntil(0.8); await press(p, h, tid("rule-change")); },
      },
      {
        voice: v("Mühasib yeni printerlərin hesabını yazıb. Məbləğ böyükdür, ona görə ödəniş razılıq gözləyir, rəhbərə də dərhal bildiriş gedib.",
          "Бухгалтер записал счёт за новые принтеры. Сумма большая, поэтому платёж ждёт согласия, а руководителю сразу ушло уведомление.",
          "The accountant wrote down a bill for new printers. The sum is large, so the payment waits for consent, and the director was told at once."),
        do: async (p, l, h) => { await show(p, h, PAYMENT("Texno Anbar")); await h.holdUntil(0.7); await h.moveTo([`${PAYMENT("Texno Anbar")} ${tid("row-agree")}`]); await h.holdUntil(0.94); },
      },
      {
        voice: v("Kartı açırıq. Kim göndərib, nəyə görədir və bu təchizatçıya əvvəl nə qədər ödənilib: qərar üçün lazım olan hər şey bir yerdədir.",
          "Открываем карточку. Кто отправил, за что и сколько этому поставщику платили раньше: всё, что нужно для решения, в одном месте.",
          "We open the card. Who sent it, what it is for, and how much this supplier was paid before: everything the decision needs is in one place."),
        do: async (p, l, h) => { await h.holdUntil(0.06); await press(p, h, `${PAYMENT("Texno Anbar")} >> a >> nth=0`); await waitFor(p, tid("card-hero"), 15000); await h.holdUntil(0.4); await h.moveTo([tid("card-sub")]); await h.holdUntil(0.92); },
      },
      {
        voice: v("«İmtina et» səbəbi soruşur: büdcədə yoxdur, bahadır, hesab səhvdir. Göndərən bunu oxuyur, düzəldir və yenidən göndərir.",
          "«Отказать» спрашивает причину: нет в бюджете, дорого, счёт неверный. Отправивший читает её, исправляет и отправляет снова.",
          "Refuse asks for the reason: not in the budget, too expensive, the bill is wrong. The person who sent it reads the reason, corrects the payment and sends it again."),
        do: async (p, l, h) => { await h.holdUntil(0.05); await press(p, h, tid("card-refuse")); await waitFor(p, tid("refuse-form")); await h.holdUntil(0.34); await h.moveTo([`${tid("refuse-form")} [data-choice='budget']`]); await h.holdUntil(0.45); await h.moveTo([`${tid("refuse-form")} [data-choice='price']`]); await h.holdUntil(0.55); await h.moveTo([`${tid("refuse-form")} [data-choice='wrong']`]); await h.holdUntil(0.8); await press(p, h, `${tid("refuse-form")} ${BUTTON(l, { az: "Bağla", ru: "Закрыть", en: "Close" })}`); },
      },
      {
        voice: v("Hər şey düzdürsə, «Razıyam» basırıq. Kimin və nə vaxt razılıq verdiyi kartda qalır, indi ödəmək olar.",
          "Если всё верно, нажимаем «Согласен». Кто и когда дал согласие, остаётся в карточке, теперь можно платить.",
          "If everything is right, we press I agree. The card keeps who agreed and when, and now it can be paid."),
        do: async (p, l, h) => { await h.holdUntil(0.18); await press(p, h, tid("card-agree")); await waitFor(p, tid("card-pay"), 15000); await h.holdUntil(0.6); await h.moveTo([tid("card-sub"), tid("card-state")]); await h.holdUntil(0.92); },
      },
      {
        voice: v("Əməkdaş öz yazdığı ödənişə özü razılıq verə bilməz. Razılıqdan sonra məbləğ artarsa, sual yenidən verilir. Tarixçə bütün addımları saxlayır.",
          "Сотрудник не может согласиться на платёж, который записал сам. А если после согласия сумма выросла, вопрос задаётся снова. История хранит все шаги.",
          "An employee cannot agree to a payment they wrote themselves. And if the sum grows after the consent, the question is asked again. The history keeps every step."),
        do: async (p, l, h) => { await show(p, h, tid("card-history")); await h.holdUntil(0.94); },
      },
    ],
  },

  // ── The bank ──────────────────────────────────────────────────────────────
  "finance-bank": {
    route: "/finance/bank", title: v("Bank çıxarışı", "Выписка банка", "The Bank Statement"),
    posterAfterScene: 2,
    scenes: [
      {
        ready: tid("bank-hero"),
        voice: v("Pulun həqiqətən gəlib-getdiyini yalnız bank deyir. Çıxarışı internet-bankdan fayl kimi götürürsünüz, sonra «Çıxarış yüklə» basırsınız.",
          "Пришли деньги или ушли, точно знает только банк. Выписку берёте в интернет-банке файлом и нажимаете «Загрузить выписку».",
          "Only the bank really knows what came in and what went out. You take the statement from your internet bank as a file, then press Upload a statement."),
        do: async (p, l, h) => { await h.holdUntil(0.74); await press(p, h, tid("bank-upload")); await waitFor(p, tid("statement-upload")); },
      },
      {
        voice: v("Excel və ya CSV faylı yarayır. Hər əməliyyat bir dəfə yazılır: eyni çıxarışı təkrar versəniz də, heç nə ikiqat olmur.",
          "Подойдёт файл Excel или CSV. Каждая операция записывается один раз: даже если дать ту же выписку снова, ничего не задвоится.",
          "An Excel or CSV file will do. Every movement is written once: even if you give the same statement again, nothing is doubled."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await h.moveTo([tid("choose-file")]); await h.holdUntil(0.4); await upload(p, h); },
      },
      {
        voice: v("Proqram iki ödənişi özü tanıdı. «Baxıb təsdiqlə» basırıq: hər sətirdə hansı sənədin ödənildiyi və proqramın niyə belə düşündüyü yazılıb.",
          "Два платежа программа узнала сама. Нажимаем «Посмотреть и подтвердить»: в каждой строке написано, какой документ оплачен и почему программа так думает.",
          "The program recognised two payments by itself. We press Look and confirm: each line says which document was paid and why the program thinks so."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await press(p, h, tid("hero-check")); await waitFor(p, tid("bank-pick")); await h.holdUntil(0.55); await h.moveTo([`${tid("bank-pick")} li >> nth=0`]); await h.holdUntil(0.8); await h.moveTo([`${tid("bank-pick")} li >> nth=1`]); },
      },
      {
        voice: v("«Təsdiqlə» basırıq. Müştərinin hesabı ödənildi. Əvvəl əllə yazdığınız ödənişi isə bank təsdiqlədi, o, ikinci dəfə yazılmadı.",
          "Нажимаем «Подтвердить». Счёт клиента оплачен. А платёж, который вы раньше записали вручную, банк подтвердил, и второй раз он не записался.",
          "We press Confirm. The customer's invoice is paid. And the payment you had written by hand is now confirmed by the bank; it was not written twice."),
        do: async (p, l, h) => { await h.holdUntil(0.05); await press(p, h, tid("pick-go")); await h.sleep(1200); await h.holdUntil(0.94); },
      },
      {
        voice: v("Qalanını bir-bir soruşur. Müştəridən pul gəlib, amma bank hesabın nömrəsini yazmayıb. Məbləğ və ad uyğun gəlir: «Hə, odur».",
          "Об остальном спрашивает по одному. От клиента пришли деньги, но номера счёта банк не написал. Сумма и имя совпали: «Да, это он».",
          "It asks about the rest one by one. Money came from a customer, but the bank gave no invoice number. The sum and the name match: Yes, it is."),
        do: async (p, l, h) => { await press(p, h, tid("hero-answer")); await waitFor(p, tid("bank-slip")); await show(p, h, tid("bank-slip")); await h.holdUntil(0.5); await h.moveTo([tid("question-guess")]); await h.holdUntil(0.76); await press(p, h, tid("question-yes")); },
      },
      {
        voice: v("Bankın xidmət haqqına keçən ay cavab vermişdiniz, proqram onu yadda saxlayıb. İndi bir düymə bəsdir.",
          "Про комиссию банка вы отвечали в прошлом месяце, и программа это запомнила. Теперь хватит одной кнопки.",
          "You answered about the bank's fee last month, and the program remembers it. Now one button is enough."),
        do: async (p, l, h) => { await waitFor(p, tid("question-again")); await h.holdUntil(0.4); await h.moveTo([tid("question-again")]); await h.holdUntil(0.76); await press(p, h, tid("question-again")); },
      },
      {
        voice: v("Yanacaq üçün hesab yoxdur. Onda sadəcə deyirik, pul nəyə gedib: başqa xərc.",
          "На бензин счёта нет. Тогда просто говорим, на что ушли деньги: другой расход.",
          "There is no bill for the petrol. Then we simply say what the money went on: other expense."),
        do: async (p, l, h) => { await waitFor(p, tid("answer-expense")); await h.holdUntil(0.3); await h.moveTo([tid("answer-expense")]); await h.holdUntil(0.76); await press(p, h, tid("answer-expense")); },
      },
      {
        voice: v("Bu müştəri borcun bir hissəsini ödəyib. Proqram nə qədər yazılacağını və nə qədər borc qalacağını əvvəlcədən göstərir. Səhv etsəniz, cavabı geri almaq olar.",
          "Этот клиент заплатил часть долга. Программа заранее показывает, сколько запишется и сколько останется. Ошиблись — ответ можно вернуть.",
          "This customer paid a part of the debt. The program shows beforehand how much will be written and how much stays owed. If you make a mistake, the answer can be taken back."),
        do: async (p, l, h) => { await waitFor(p, tid("question-guess")); await h.holdUntil(0.3); await h.moveTo([tid("question-guess")]); await h.holdUntil(0.7); await press(p, h, tid("question-yes")); },
      },
      {
        voice: v("«Mədaxil və məxaric» bütün ödənişlərin siyahısıdır. Hər sətrin üstünə basmaq olar: hansı sənəddir, kim təsdiqləyib.",
          "«Поступления и выплаты» — это список всех платежей. Любую строку можно нажать: что за документ и кто подтвердил.",
          "Receipts and payments is the list of all payments. You can press any line: which document it is and who confirmed it."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.06); await press(p, h, tid("view-money")); await waitFor(p, tid("money-row"), 15000); await h.holdUntil(0.56); await press(p, h, `${tid("money-row")} >> nth=0 >> ${tid("row-open")}`); await h.holdUntil(0.94); },
      },
      {
        voice: v("Kassanı isə özünüz sayırsınız: «Hesablar», sonra «Qalığı yaz». Nağd ödəniş yazanda rəqəm özü dəyişir.",
          "А кассу считаете вы сами: «Счета в банке», потом «Пересчитать». Когда записываете оплату наличными, цифра меняется сама.",
          "The cash desk you count yourself: Accounts, then Count it. When you write a payment in cash, the figure changes by itself."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.12); await press(p, h, tid("view-accounts")); await waitFor(p, tid("desk-count")); await h.holdUntil(0.32); await press(p, h, tid("desk-count")); await h.holdUntil(0.42); await p.locator("#desk-sum").first().fill("", { timeout: 4000 }).catch(() => missing("#desk-sum")); await type(p, h, "#desk-sum", "520", 0.6); await press(p, h, tid("desk-save")); await h.holdUntil(0.94); },
      },
    ],
  },

  // ── One transfer for several invoices ─────────────────────────────────────
  "finance-bank-many": {
    route: "/finance/bank", title: v("Bir köçürmə, bir neçə hesab", "Один перевод за несколько счетов", "One Transfer, Several Invoices"),
    posterAfterScene: 2,
    scenes: [
      {
        ready: tid("bank-hero"),
        voice: v("Müştəri iki hesabı bir köçürmə ilə ödəyəndə pulu hesablara əllə bölmək lazım deyil. Bank çıxarışını yükləyirik.",
          "Когда клиент оплатил два счёта одним переводом, делить деньги вручную не нужно. Загружаем выписку банка.",
          "When a customer pays two invoices with one transfer, you do not have to divide the money by hand. We upload the bank statement."),
        do: async (p, l, h) => { await h.holdUntil(0.6); await press(p, h, tid("bank-upload")); await waitFor(p, tid("choose-file")); await file(p, h, tid("choose-file"), tid("statement-file"), ONE_TRANSFER); await waitFor(p, tid("hero-answer"), 20000); },
      },
      {
        voice: v("Pulu bir kafe göndərib. Bank təyinatda iki hesabın nömrəsini yazıb, ona görə proqram ikisini də özü işarələdi.",
          "Деньги прислало кафе. Банк написал в назначении номера двух счетов, поэтому программа сама отметила оба.",
          "The money came from a café. The bank wrote two invoice numbers in the purpose, so the program ticked both of them itself."),
        do: async (p, l, h) => { await press(p, h, tid("hero-answer")); await waitFor(p, tid("split-ask")); await show(p, h, tid("bank-slip")); await h.holdUntil(0.6); await h.moveTo([`${tid("split-doc")} >> nth=0`]); await h.holdUntil(0.8); await h.moveTo([`${tid("split-doc")} >> nth=1`]); },
      },
      {
        voice: v("Rəngli zolaq pulun necə bölündüyünü göstərir. Hər iki hesab tam bağlanır, zolağın sonundakı pul isə artıq qalır. İşarələri özünüz də dəyişə bilərsiniz.",
          "Цветная полоса показывает, как делятся деньги. Оба счёта закрываются полностью, а деньги в конце полосы остаются лишними. Галочки можно менять самому.",
          "The coloured bar shows how the money is divided. Both invoices are paid in full, and the money at the end of the bar is left over. You can change the ticks yourself."),
        do: async (p, l, h) => { await show(p, h, tid("split-bar")); await h.holdUntil(0.34); await h.moveTo([`${tid("split-share")} >> nth=0`]); await h.holdUntil(0.56); await h.moveTo([tid("split-left")]); await h.holdUntil(0.92); },
      },
      {
        voice: v("Artıq pulun nə olduğunu siz deyirsiniz: avans, başqa gəlir və ya geri qaytarılacaq pul. Biz avans seçirik.",
          "Что это за лишние деньги, говорите вы: аванс, другой доход или то, что вернёте. Выбираем аванс.",
          "You say what the extra money is: an advance, other income, or money to be returned. We choose the advance."),
        do: async (p, l, h) => { await show(p, h, tid("split-rest")); await h.holdUntil(0.44); await h.moveTo([tid("split-rest-income")]); await h.holdUntil(0.6); await h.moveTo([tid("split-rest-surplus")]); await h.holdUntil(0.82); await press(p, h, tid("split-rest-advance")); },
      },
      {
        voice: v("Bir düymə, və hər hesab öz ödənişini aldı, günü də bankdakı gündür. Səhv etmisinizsə, «Səhvdir, hamısını geri al» hər şeyi əvvəlki yerinə qaytarır.",
          "Одна кнопка, и каждый счёт получил свою оплату тем днём, что стоит в банке. Ошиблись — «Ошибка, вернуть всё» вернёт всё как было.",
          "One button, and each invoice has got its own payment, on the bank's day. If you made a mistake, A mistake, take it all back puts everything as it was."),
        do: async (p, l, h) => { await h.holdUntil(0.04); await press(p, h, tid("split-save")); await waitFor(p, tid("split-done")); await top(p); await show(p, h, tid("split-done")); await h.holdUntil(0.7); await h.moveTo([tid("split-undo")]); },
      },
      {
        route: "/invoices/create", ready: "#invoice-company",
        voice: v("Avans itmir. Həmin müştəriyə növbəti hesabı yazırıq: müştərini seçirik, kataloqdan xidməti əlavə edirik, məktuba baxırıq və göndəririk.",
          "Аванс не потеряется. Пишем этому же клиенту следующий счёт: выбираем клиента, добавляем услугу из каталога, просматриваем письмо и отправляем.",
          "The advance is not lost. We write the same customer the next invoice: we choose the customer, add a service from the catalogue, look at the letter and send it."),
        do: async (p, l, h) => { await customer(p, h, "Sahil", 0.26); await press(p, h, LINES("Vizit kart")); await h.holdUntil(0.6); await press(p, h, tid("form-send")); await waitFor(p, tid("write-go"), 20000); await press(p, h, tid("write-go")); await h.sleep(900); },
      },
      {
        voice: v("Hesabın kartı avansı özü xatırladır. Avansdan yazırıq: hesab ödənildi, qalan avans isə növbəti hesabı gözləyir. Bankda heç nə dəyişmir, bu pul artıq gəlmişdi.",
          "Карточка счёта сама напоминает об авансе. Записываем из аванса: счёт оплачен, а остаток аванса ждёт следующего. В банке ничего не меняется, эти деньги уже пришли.",
          "The invoice's card reminds you of the advance itself. We use it: the invoice is paid, and what is left of the advance waits for the next one. Nothing changes in the bank; this money had already come."),
        do: async (p, l, h) => { await waitFor(p, tid("advance-strip"), 15000); await show(p, h, tid("advance-strip")); await h.holdUntil(0.3); await press(p, h, tid("advance-use")); await h.sleep(1200); await top(p); await h.moveTo([tid("card-state")]); await h.holdUntil(0.94); },
      },
    ],
  },

  // ── Funds ─────────────────────────────────────────────────────────────────
  "finance-e-qaime": {
    route: "/finance/e-qaime", title: v("E-qaimə: cavab, ödəniş, yoxlama", "E-qaimə: ответ, оплата, проверка", "E-qaimə: Answer, Pay, Check"),
    posterAfterScene: 0,
    scenes: [
      {
        ready: tid("eqaime-hero"),
        voice: v("Elektron qaimələr bir səhifədədir və nə etmək lazım olduğuna görə düzülüb. Onları portaldan Chrome genişlənməsi sizin adınızdan oxuyur. Yuxarıda bu ay nə qədər alıb-satdığınız durur.",
          "Электронные накладные стоят на одной странице, по тому, что с ними нужно сделать. С портала их читает расширение Chrome от вашего имени. Наверху — сколько вы купили и продали за месяц.",
          "Your electronic invoices are on one page, in the order of what there is to do. A Chrome extension reads them from the tax portal in your name. At the top is what you bought and sold this month."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await show(p, h, `${tid("eqaime-rows")} >> nth=0`); await top(p); await h.holdUntil(0.7); await h.moveTo([tid("hero-bought"), tid("eqaime-hero")]); await h.holdUntil(0.86); await h.moveTo([tid("hero-sold"), tid("eqaime-hero")]); },
      },
      {
        voice: v("Genişlənmə bir dəfə quraşdırılır. «Yenilə» basın: fayl və dörd addım açılır. Faylı «Sənədlər» qovluğuna çıxarın və o qovluğu silməyin, genişlənmə oradan işləyir. Yeni versiya çıxanda səhifə özü deyəcək.",
          "Расширение ставят один раз. Нажмите «Обновить»: откроются файл и четыре шага. Распакуйте файл в «Документы» и папку потом не удаляйте, расширение работает из неё. Когда выйдет новая версия, страница скажет сама.",
          "You install the extension once. Press Refresh: the file and four steps open. Unpack the file into Documents and do not delete that folder, the extension runs from it. When a new version comes out, the page tells you itself."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await press(p, h, tid("hero-refresh")); await waitFor(p, tid("install-steps")); await show(p, h, tid("install-steps")); await h.holdUntil(0.36); await h.moveTo([tid("install-get")]); await h.holdUntil(0.5); await h.moveTo([`${tid("install-steps")} li >> nth=0`]); await h.holdUntil(0.94); await press(p, h, tid("install-close")); },
      },
      {
        voice: v("Birinci sizin cavabınızı gözləyənlərdir. Təsdiq və imtina yalnız portalın özündə edilir. Düymə sizi ora aparır, qayıdanda siyahı yenilənir.",
          "Первыми стоят те, что ждут вашего ответа. Подтверждают и отклоняют только на самом портале. Кнопка ведёт туда, а когда вернётесь, список обновится.",
          "First come the ones waiting for your answer. You approve or refuse only on the portal itself. The button takes you there, and the list is refreshed when you come back."),
        do: async (p, l, h) => { await show(p, h, tid("group-answer")); await h.holdUntil(0.5); await h.moveTo([`${tid("row-portal")} >> nth=0`]); await h.holdUntil(0.92); },
      },
      {
        voice: v("Təsdiqlənmiş qaiməni ödənişə yazmaq üçün bir düymə bəsdir. Son günü seçirik, qaimə öz məbləği ilə «Kreditor borcları» bölməsinə düşür. Səhv etmisinizsə, «Geri al» basın.",
          "Чтобы записать подтверждённую накладную в платежи, хватит одной кнопки. Выбираем срок, и она встаёт в раздел «Кредиторская задолженность» со своей суммой. Ошиблись — нажмите «Вернуть».",
          "One button writes an approved invoice to the payments. We choose the day, and it goes to Accounts payable with its own sum. If you made a mistake, press Undo."),
        do: async (p, l, h) => { await press(p, h, `${E_ROW("Rəngli Çap", "row-pay")} ${tid("row-pay")}`); await waitFor(p, tid("pay-box")); await h.holdUntil(0.42); await press(p, h, `${tid("pay-box")} [data-choice='30']`); await h.holdUntil(0.62); await press(p, h, tid("pay-go")); await h.holdUntil(0.96); },
      },
      {
        voice: v("Bu printerləri isə artıq əllə yazmışdıq. Proqram bunu özü görür: təchizatçı və məbləğ eynidir. «Hə, budur» basırıq, qaimə həmin hesaba bağlanır və borc iki dəfə yazılmır.",
          "А эти принтеры мы уже записали руками. Программа видит это сама: поставщик и сумма те же. Нажимаем «Да, это она», накладная привязывается к тому счёту, и долг не записан дважды.",
          "These printers were already written by hand. The program sees it itself: the supplier and the sum are the same. We press Yes, this is it, the invoice is tied to that bill, and the debt is not written twice."),
        do: async (p, l, h) => { await press(p, h, `${E_ROW("Texno Anbar", "row-pay")} ${tid("row-pay")}`); await waitFor(p, tid("similar")); await show(p, h, tid("similar")); await h.holdUntil(0.6); await press(p, h, tid("similar-same")); await h.holdUntil(0.96); },
      },
      {
        voice: v("Qaimənin öz səhifəsi var: mallar, yolu və şirkət. Eyni kağızı keçən ay ucuz almışdıq. Proqram qiymətin nə qədər qalxdığını özü deyir.",
          "У накладной есть своя страница: товары, её путь и компания. Ту же бумагу в прошлом месяце мы купили дешевле. На сколько выросла цена, программа говорит сама.",
          "Each invoice has a page of its own: the goods, its way and the company. We bought the same paper cheaper last month. The program tells you itself how much the price has gone up."),
        do: async (p, l, h) => { await press(p, h, `${tid("eqaime-row")}[data-group='done']:has-text('Rəngli Çap') a >> nth=0`); await waitFor(p, tid("eqaime-card"), 20000); await h.holdUntil(0.24); await h.moveTo([tid("eqaime-way")]); await h.holdUntil(0.38); await show(p, h, tid("card-company")); await h.holdUntil(0.56); await show(p, h, tid("card-prices")); await h.holdUntil(0.95); },
      },
      {
        route: "/finance/e-qaime?view=checks", ready: tid("checks-title"),
        voice: v("«Yoxlama» kimlə işlədiyinizi göstərir. Vergi orqanının açıq reyestrindən yalnız siz basanda soruşulur. Burada bir təchizatçının vaxtı keçmiş vergi borcu tapılıb: bu, baxmaq üçün səbəbdir, ittiham deyil.",
          "«Проверка» показывает, с кем вы работаете. Открытый реестр налоговой спрашивают, только когда нажмёте вы. Здесь у одного поставщика нашёлся просроченный налоговый долг: это повод посмотреть, а не обвинение.",
          "The checks show who you work with. The open tax registry is asked only when you press. Here one supplier turned out to have an overdue tax debt: a reason to look, not an accusation."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await show(p, h, tid("checks-title")); await h.holdUntil(0.34); await show(p, h, tid("check-next")); await h.holdUntil(0.56); await show(p, h, `${tid("risk-group-bad")} >> nth=0`); await h.holdUntil(0.96); },
      },
      {
        route: "/finance/e-qaime?view=sums", ready: tid("eqaime-sums"),
        voice: v("«Alış və satış» ayları yan-yana qoyur: kimdən nə qədər almısınız, kimə satmısınız və nəyin qiyməti dəyişib. Ləğv edilmiş qaimələr hesaba düşmür.",
          "«Закупки и продажи» ставят месяцы рядом: у кого и на сколько купили, кому продали и на что изменилась цена. Отменённые накладные в счёт не идут.",
          "Purchases and sales puts the months side by side: whom you bought from and for how much, whom you sold to, and which prices changed. Cancelled invoices are not counted."),
        do: async (p, l, h) => { await h.holdUntil(0.14); await show(p, h, `${tid("sums-net")} >> nth=0`); await h.holdUntil(0.52); await show(p, h, tid("sums-prices")); await h.holdUntil(0.95); },
      },
    ],
  },

  // The extension from its file to the first invoices, for somebody who has never done it (owner 2026-12-29: «видео гайде написано подробно?» — «Да, снимай»).
  // The folder, Chrome and the portal are drawn for the lesson (eqaime-install.mjs); what the extension does is real.
  "finance-e-qaime-install": {
    route: "/finance/e-qaime", title: v("Genişlənməni quraşdırmaq: addım-addım", "Установить расширение: шаг за шагом", "Installing the Extension, Step by Step"),
    posterAfterScene: 6,
    scenes: [
      {
        ready: tid("first-go"),
        voice: v("Elektron qaimələr LeadDrive-a özü gəlsin deyə kompüterə kiçik bir əlavə qurulur: Chrome genişlənməsi. Bunu bir dəfə edirsiniz, bir neçə dəqiqə çəkir. Telefon yox, kompüter lazımdır, brauzer isə Google Chrome.",
          "Чтобы электронные накладные сами приходили в LeadDrive, на компьютер ставят небольшое дополнение: расширение для Chrome. Это делают один раз, за несколько минут. Нужен компьютер, не телефон, и браузер Google Chrome.",
          "For your electronic invoices to come to LeadDrive by themselves, a small add-on is put on the computer: a Chrome extension. You do it once, and it takes a few minutes. You need a computer, not a phone, and the Google Chrome browser."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.moveTo([`${tid("first-day")} li >> nth=0`]); await h.holdUntil(0.6); await h.moveTo([`${tid("first-day")} li >> nth=1`]); await h.holdUntil(0.82); await h.moveTo([tid("first-go")]); await h.holdUntil(0.96); },
      },
      {
        voice: v("«Genişlənməni quraşdır» basırıq. Dörd addım açılır, onlar həmişə burada yazılı qalır. Birinci addım: «Faylı yüklə». Kompüterə bir zip faylı düşür.",
          "Нажимаем «Установить расширение». Открываются четыре шага, они всегда остаются здесь текстом. Первый шаг: «Скачать файл». На компьютер приходит zip-файл.",
          "We press Install the extension. Four steps open, and they always stay here in writing. The first step is Download the file. A zip file comes to the computer."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await press(p, h, tid("first-go")); await waitFor(p, tid("install-steps")); await show(p, h, tid("install-steps")); await h.holdUntil(0.62); await press(p, h, tid("install-get")); await h.holdUntil(0.96); },
      },
      {
        route: openFiles, ready: tid("zip"),
        voice: v("Fayl yükləmələr qovluğundadır. Ekranda dərs üçün çəkilmiş nümunədir, sizdə rənglər başqa ola bilər. Faylın üstündə siçanın sağ düyməsini basın və «Extract All» seçin. Mac kompüterində isə faylı iki dəfə basmaq kifayətdir.",
          "Файл лежит в папке «Загрузки». На экране пример, нарисованный для урока, у вас цвета могут быть другими. Нажмите на файл правой кнопкой мыши и выберите «Извлечь все». На компьютере Mac достаточно нажать на файл дважды.",
          "The file is in the Downloads folder. On the screen is a sample drawn for this lesson, your colours may differ. Press the file with the right mouse button and choose Extract All. On a Mac it is enough to press the file twice."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await h.moveTo([tid("zip")]); await h.holdUntil(0.52); await p.locator(tid("zip")).click({ button: "right", timeout: 4000 }).catch(() => missing("zip")); await waitFor(p, tid("zip-menu"), 4000); await h.holdUntil(0.66); await h.moveTo([tid("zip-extract")]); await h.holdUntil(0.96); },
      },
      {
        voice: v("Yer kimi sənədlər qovluğunu seçin. Orada «leaddrive-e-qaime» adlı qovluq yaranır. Onu silməyin və başqa yerə köçürməyin: genişlənmə hər dəfə oradan işləyir. Qovluq olmasa, Chrome genişlənməni tapmayacaq.",
          "Местом выберите папку «Документы». Там появится папка «leaddrive-e-qaime». Не удаляйте её и не переносите: расширение каждый раз работает из неё. Не будет папки, и Chrome не найдёт расширение.",
          "Choose the Documents folder as the place. A folder called leaddrive-e-qaime appears there. Do not delete it and do not move it: the extension runs from it every time. Without the folder, Chrome will not find the extension."),
        do: async (p, l, h) => { await press(p, h, tid("zip-extract")); await waitFor(p, tid("where"), 4000); await press(p, h, tid("to-documents")); await h.holdUntil(0.28); await press(p, h, tid("where-go")); await waitFor(p, tid("unpacked"), 4000); await h.holdUntil(0.5); await h.moveTo([tid("unpacked")]); await h.holdUntil(0.96); },
      },
      {
        route: openChrome, ready: tid("address"),
        voice: v("İndi Chrome-u açın. Yuxarıdakı ünvan sətrinə ekranda gördüyünüz ünvanı yazın və Enter basın. Yazmaq istəmirsinizsə, sağdakı üç nöqtəni basın, «Extensions», sonra «Manage Extensions» seçin: eyni səhifə açılır.",
          "Теперь откройте Chrome. В адресной строке наверху напишите адрес, который видите на экране, и нажмите Enter. Не хотите писать: нажмите три точки справа, «Расширения», потом «Управление расширениями». Откроется та же страница.",
          "Now open Chrome. In the address bar at the top, type the address you see on the screen and press Enter. If you would rather not type, press the three dots on the right, Extensions, then Manage extensions: the same page opens."),
        do: async (p, l, h) => { await h.holdUntil(0.08); await h.typeIn([tid("address")], "chrome://extensions", 0.4); await h.holdUntil(0.46); await p.keyboard.press("Enter").catch(() => {}); await waitFor(p, tid("extensions"), 4000); await h.holdUntil(0.6); await press(p, h, tid("dots")); await waitFor(p, tid("chrome-menu"), 4000); await h.holdUntil(0.78); await press(p, h, tid("menu-manage")); await h.holdUntil(0.96); },
      },
      {
        voice: v("Sağ yuxarıda «Developer mode» açarını yandırın. Solda yeni düymələr görünür. Bu açar həmişə yanılı qalsın: söndürsəniz, Chrome genişlənməni dayandırır.",
          "Справа наверху включите «Режим разработчика». Слева появятся новые кнопки. Этот переключатель оставьте включённым: если выключить, Chrome остановит расширение.",
          "At the top right, turn on Developer mode. New buttons appear on the left. Leave this switch on: if you turn it off, Chrome stops the extension."),
        do: async (p, l, h) => { await h.holdUntil(0.14); await press(p, h, tid("mode")); await waitFor(p, tid("tools"), 4000); await h.holdUntil(0.42); await h.moveTo([tid("load")]); await h.holdUntil(0.6); await h.moveTo([tid("mode")]); await reveal(p, "keep"); await h.holdUntil(0.8); await h.moveTo([tid("keep")]); await h.holdUntil(0.96); },
      },
      {
        voice: v("Solda «Load unpacked» basın. Qovluq seçmək üçün pəncərə açılır. Sənədlərə keçin, «leaddrive-e-qaime» qovluğunu bir dəfə basıb seçin və aşağıdakı düymə ilə təsdiqləyin.",
          "Слева нажмите «Загрузить распакованное расширение». Откроется окно выбора папки. Перейдите в «Документы», выберите папку «leaddrive-e-qaime» одним нажатием и подтвердите кнопкой внизу.",
          "On the left, press Load unpacked. A window for choosing a folder opens. Go to Documents, pick the folder leaddrive-e-qaime with one press, and confirm with the button at the bottom."),
        do: async (p, l, h) => { await h.holdUntil(0.06); await press(p, h, tid("load")); await waitFor(p, tid("picker"), 4000); await h.holdUntil(0.42); await press(p, h, tid("pick-documents")); await waitFor(p, tid("pick-list"), 4000); await h.holdUntil(0.6); await press(p, h, tid("pick-folder")); await h.holdUntil(0.82); await h.moveTo([tid("pick-go")]); await h.holdUntil(0.96); },
      },
      {
        voice: v("Siyahıda «LeadDrive e-Qaimə» göründüsə, alındı. Sağ aşağıdakı açarı yanılı olmalıdır. Chrome manifest faylını tapmadığını yazırsa, seçdiyiniz qovluğun içində eyni adlı bir qovluq da var: onu seçin.",
          "Если в списке появилось «LeadDrive e-Qaimə», всё получилось. Переключатель справа внизу должен быть включён. Если Chrome пишет, что не нашёл файл манифеста, внутри выбранной папки есть ещё одна с тем же именем: выберите её.",
          "If LeadDrive e-Qaimə has appeared in the list, it worked. The switch at its bottom right must be on. If Chrome says the manifest file is missing, there is one more folder of the same name inside the one you picked: pick that one."),
        do: async (p, l, h) => { await press(p, h, tid("pick-go")); await waitFor(p, tid("installed"), 4000); await h.moveTo([`${tid("installed")} b`]); await h.holdUntil(0.3); await h.moveTo([tid("installed-on")]); await h.holdUntil(0.46); await reveal(p, "trouble"); await h.holdUntil(0.76); await h.moveTo([tid("inner")]); await h.holdUntil(0.96); },
      },
      {
        route: async (p) => { await withExtension(p); return "/finance/e-qaime"; }, ready: tid("first-go"),
        voice: v("LeadDrive-a qayıdın və səhifəni yeniləyin. Düymə dəyişib, indi orada «e-Taxes-dən yüklə» yazılıb. Deməli, LeadDrive genişlənməni görür. Düyməni basırıq.",
          "Вернитесь в LeadDrive и обновите страницу. Кнопка изменилась, теперь на ней написано «Загрузить с e-Taxes». Значит, LeadDrive видит расширение. Нажимаем её.",
          "Go back to LeadDrive and reload the page. The button has changed, now it says Read from e-Taxes. That means LeadDrive sees the extension. We press it."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.moveTo([tid("first-go")]); await h.holdUntil(0.84); await press(p, h, tid("first-go")); await h.holdUntil(0.96); },
      },
      {
        route: (p, l) => openSignIn(p, l, OWN), ready: tid("portal-sign"),
        voice: v("Vergi portalı açılır. Oraya həmişəki kimi, ASAN İmza ilə və öz şirkətiniz adından daxil olun. LeadDrive şifrənizi soruşmur və görmür. Girişdən sonra sağ aşağıda LeadDrive pəncərəsi özü açılır.",
          "Открывается налоговый портал. Войдите туда как всегда, по ASAN İmza и от имени своей компании. LeadDrive пароль не спрашивает и не видит. После входа справа внизу само откроется окно LeadDrive.",
          "The tax portal opens. Sign in there as you always do, with ASAN İmza and for your own company. LeadDrive does not ask for your password and does not see it. After the sign-in, the LeadDrive window opens by itself at the bottom right."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await press(p, h, tid("portal-sign")); await h.holdUntil(0.66); await waitFor(p, ".card .start", 9000); await h.moveTo([".card .title"]); await h.holdUntil(0.96); },
      },
      {
        voice: v("Pəncərə qaimələri özü oxuyur: gələnləri də, göndərilənləri də, keçən ayın birindən bu günə qədər. Qurtarana qədər bu səhifəni bağlamayın. Daha uzun dövr lazımdırsa, tarixləri dəyişin və düyməni yenidən basın.",
          "Окно само читает накладные: и входящие, и исходящие, с первого числа прошлого месяца по сегодня. Пока оно не закончит, не закрывайте эту страницу. Нужен период подлиннее: поменяйте даты и нажмите кнопку ещё раз.",
          "The window reads the invoices by itself: both the received and the sent ones, from the first day of last month until today. Do not close this page until it is done. If you need a longer period, change the dates and press the button again."),
        do: async (p, l, h) => { await h.moveTo([".card .status"]); await waitFor(p, ".card .status.ok", 20000); await h.holdUntil(0.68); await h.moveTo([".card .from"]); await h.holdUntil(0.84); await h.moveTo([".card .open-ld"]); await h.holdUntil(0.96); },
      },
      {
        route: "/finance/e-qaime?side=inbox", ready: tid("eqaime-rows"),
        voice: v("Hazırdır. Qaimələr LeadDrive-dadır və nə etmək lazım olduğuna görə düzülüb. Genişlənməni bir daha quraşdırmırsınız. Növbəti dəfə «Yenilə» basıb portala daxil olun, yeni qaimələr özü gələcək.",
          "Готово. Накладные в LeadDrive и стоят по тому, что с ними нужно сделать. Второй раз расширение ставить не надо. В следующий раз нажмите «Обновить» и войдите на портал, новые накладные придут сами.",
          "Done. The invoices are in LeadDrive, in the order of what there is to do with them. You do not install the extension again. Next time press Refresh and sign in to the portal, and the new invoices will come by themselves."),
        do: async (p, l, h) => { await h.holdUntil(0.14); await show(p, h, `${tid("eqaime-rows")} >> nth=0`); await h.holdUntil(0.6); await top(p); await h.moveTo([tid("hero-refresh")]); await h.holdUntil(0.96); },
      },
      {
        route: async (p) => { await withExtension(p, "1.0.0"); return "/finance/e-qaime"; }, ready: tid("extension-old"),
        voice: v("Genişlənmə özü yenilənmir. Yeni versiya çıxanda bu səhifədə belə bir xəbər görəcəksiniz. «Necə yeniləməli» basın: yeni faylı yükləyir, köhnə genişlənməni Chrome-dan silir və yenisini eyni qayda ilə qoşursunuz.",
          "Само расширение не обновляется. Когда выйдет новая версия, вы увидите на этой странице такое сообщение. Нажмите «Как обновить»: скачиваете новый файл, удаляете старое расширение из Chrome и подключаете новое так же, как сейчас.",
          "The extension does not renew itself. When a new version comes out, you will see a message like this on the page. Press How to update: you download the new file, remove the old extension from Chrome, and add the new one the same way as now."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await show(p, h, tid("extension-old")); await h.holdUntil(0.48); await press(p, h, tid("extension-renew")); await waitFor(p, tid("renew-steps"), 5000); await show(p, h, tid("renew-steps")); await h.holdUntil(0.96); },
      },
    ],
  },

  // The reading by itself (owner 2026-12-31: «Сначала урок»). The portal is drawn for the lesson, the window on it is the real extension;
  // what a day brings and a sign-in the portal closed are made between the scenes (finance-more-film-seed.mjs).
  "finance-e-qaime-auto": {
    route: "/finance/e-qaime", title: v("Qaimələr özü yenilənir", "Накладные обновляются сами", "Invoices That Refresh by Themselves"),
    posterAfterScene: 6,
    scenes: [
      {
        ready: tid("auto-band"),
        voice: v("Yeni qaimələri görmək üçün hər dəfə «Yenilə» basmağa ehtiyac yoxdur. Portala bir dəfə daxil olursunuz, giriş açıq qaldıqca qaimələr LeadDrive-a özü gəlir. Bunun üçün Chrome genişlənməsi quraşdırılmalıdır, onun ayrıca dərsi var.",
          "Чтобы увидеть новые накладные, не нужно каждый раз нажимать «Обновить». Вы один раз входите на портал, и пока вход открыт, накладные приходят в LeadDrive сами. Для этого нужно расширение для Chrome, о нём есть отдельный урок.",
          "You do not have to press Refresh every time to see new invoices. You sign in on the portal once, and while that sign-in is open, invoices come to LeadDrive by themselves. For this you need the Chrome extension, and it has a lesson of its own."),
        do: async (p, l, h) => { await withExtension(p); await h.holdUntil(0.14); await h.moveTo([tid("hero-refresh")]); await h.holdUntil(0.4); await h.moveTo([tid("auto-title")]); await h.holdUntil(0.96); },
      },
      {
        voice: v("«Tənzimlə» basırıq və özü yenilənməni qoşuruq. Portalın nə qədər tez-tez oxunacağını, saatları və günləri seçirik. Sağda dərhal görünür: gününüz belə keçəcək.",
          "Нажимаем «Настроить» и включаем самообновление. Выбираем, как часто читать портал, в какие часы и дни. Справа сразу видно, как пройдёт ваш день.",
          "We press Settings and switch it on. We choose how often the portal is read, in which hours, and on which days. On the right you see at once how your day will go."),
        do: async (p, l, h) => { await h.holdUntil(0.06); await press(p, h, tid("auto-settings")); await waitFor(p, tid("auto-panel")); await press(p, h, tid("auto-switch")); await h.holdUntil(0.46); await h.moveTo([`${tid("auto-panel")} [data-choice='15']`, tid("auto-panel")]); await h.holdUntil(0.58); await h.moveTo([tid("auto-to")]); await h.holdUntil(0.74); await h.moveTo([tid("auto-day")]); await h.holdUntil(0.96); },
      },
      {
        voice: v("Yeni qaimədən kimin xəbər tutacağını da seçirik. Ona bildiriş gələcək: qaimə kimdəndir və məbləği nə qədərdir. İstəsəniz, telefona da gəlsin. Yadda saxlayırıq.",
          "Выбираем и того, кто узнает о новой накладной. Ему придёт уведомление: от кого накладная и на какую сумму. При желании и на телефон. Сохраняем.",
          "We also choose who hears about a new invoice. They get a notification: whom it is from and for how much. To the phone too, if you like. We save it."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await press(p, h, `${tid("auto-person")}:has-text('Kamran')`); await h.holdUntil(0.62); await show(p, h, tid("auto-push")); await h.holdUntil(0.84); await press(p, h, tid("auto-save")); await waitFor(p, tid("auto-signin")); await top(p); await h.holdUntil(0.97); },
      },
      {
        voice: v("İndi proqram sizdən yalnız bir şey istəyir: portala daxil olmaq. Bu sözlər işdə olduğunuz hər səhər burada olacaq. Narıncı düyməni basırıq, vergi portalı açılır.",
          "Теперь программа просит от вас только одного: войти на портал. Эти слова вы увидите здесь утром каждого рабочего дня. Нажимаем оранжевую кнопку, открывается налоговый портал.",
          "Now the program asks only one thing of you: to sign in on the portal. You will see these words here on the morning of every working day. We press the orange button, and the tax portal opens."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await h.moveTo([tid("auto-title")]); await h.holdUntil(0.7); await press(p, h, tid("auto-signin")); await h.holdUntil(0.96); },
      },
      {
        route: (p, l) => openSignIn(p, l, OWN, SINCE), ready: tid("portal-sign"),
        voice: v("Həmişəki kimi ASAN İmza ilə və öz şirkətiniz adından daxil olursunuz. Ekranda dərs üçün çəkilmiş nümunə səhifədir, LeadDrive pəncərəsi isə əsl pəncərədir. Yeni qaimələri dərhal oxuyur. LeadDrive parolunuzu görmür.",
          "Входите как всегда, по ASAN İmza и от имени своей компании. На экране страница-пример, нарисованная для урока, а окно LeadDrive настоящее. Оно сразу читает новые накладные. Пароль LeadDrive не видит.",
          "You sign in as you always do, with ASAN İmza and for your own company. On the screen is a sample page drawn for this lesson, but the LeadDrive window is the real one. It reads the new invoices at once. LeadDrive does not see your password."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await press(p, h, tid("portal-sign")); await waitFor(p, ".card .start", 9000); await h.holdUntil(0.6); await h.moveTo([".card .title"]); await waitFor(p, ".card .status.ok", 20000); await h.moveTo([".card .status"]); await waitFor(p, ".card .auto:not(.hidden)", 9000); await h.holdUntil(0.97); },
      },
      {
        voice: v("Yaşıl yazı deyir ki, qaimələr bundan sonra özü oxunur. Bu tabı və Chrome-u bağlamayın, başqa tabda rahat işləyin. Bu gün oxunmasını istəmirsinizsə, «Bu gün oxuma» basın. LeadDrive heç nəyi təsdiq etmir və imzalamır, yalnız oxuyur.",
          "Зелёная надпись говорит, что дальше накладные читаются сами. Не закрывайте эту вкладку и Chrome, спокойно работайте в другой. Если сегодня читать не нужно, нажмите «Сегодня не читать». LeadDrive ничего не подтверждает и не подписывает, только читает.",
          "The green note says that from now on invoices are read by themselves. Do not close this tab or Chrome; work in another tab as usual. If you do not want it today, press the button under the note. LeadDrive approves nothing and signs nothing, it only reads."),
        do: async (p, l, h) => { await h.holdUntil(0.06); await h.moveTo([".card .auto-text"]); await h.holdUntil(0.5); await h.moveTo([".card .auto-stop"]); await h.holdUntil(0.96); },
      },
      {
        route: async (p) => { await seed(p, "autoday", "an ordinary day"); return "/finance/e-qaime?side=inbox"; }, ready: tid("auto-line"),
        voice: v("Adi bir gün belə görünür. Yaşıl xətlər portalın nə vaxt oxunduğunu göstərir, üstündəki rəqəm isə neçə yeni qaimə gəldiyini. Növbəti oxunma da yazılıb. Aşağıda, siyahıda yeni qaimənin yanında gəldiyi saat durur.",
          "Обычный день выглядит так. Зелёные чёрточки показывают, когда читали портал, а число над ними, сколько пришло новых накладных. Написано и время следующего чтения. Ниже, в списке, у новой накладной стоит час, когда она пришла.",
          "An ordinary day looks like this. The green lines show when the portal was read, and the number above them, how many new invoices came. The time of the next reading is there too. Below, in the list, a new invoice has the hour it came."),
        do: async (p, l, h) => { await h.holdUntil(0.14); await h.moveTo([`${tid("auto-line")} [data-tick='read'] >> nth=3`]); await h.holdUntil(0.36); await h.moveTo([`${tid("auto-mark")} >> nth=0`]); await h.holdUntil(0.52); await h.moveTo([tid("auto-text")]); await h.holdUntil(0.66); await show(p, h, `${tid("row-new")} >> nth=0`); await h.holdUntil(0.96); },
      },
      {
        route: async (p) => { await seed(p, "autostop", "the portal closed the sign-in"); return "/finance/e-qaime"; }, ready: tid("auto-signin"),
        voice: v("Portal girişi özü bağlasa, bunu burada görəcəksiniz və xatırlatma alacaqsınız. Sarı xətlər oxunmamış vaxtdır. Düyməni basıb yenidən daxil olun: həmin vaxt gələn qaimələr də oxunacaq, heç nə itmir.",
          "Если портал сам закроет вход, вы увидите это здесь и получите напоминание. Жёлтые чёрточки — это время, когда не читали. Нажмите кнопку и войдите снова: накладные за это время тоже прочитаются, ничего не потеряется.",
          "If the portal closes the sign-in by itself, you will see it here and get a reminder. The yellow lines are the time that was not read. Press the button and sign in again: the invoices of that time will be read too, and nothing is lost."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await h.moveTo([tid("auto-title")]); await h.holdUntil(0.36); await h.moveTo([`${tid("auto-line")} [data-tick='missed'] >> nth=2`]); await h.holdUntil(0.58); await h.moveTo([tid("auto-signin")]); await h.holdUntil(0.96); },
      },
    ],
  },

  // An e-qaimə from an invoice: the portal here is a page drawn for the lesson, the window on it is the real extension (eqaime-portal.mjs).
  "finance-e-qaime-send": {
    route: "/invoices", title: v("Hesabdan e-qaimə göndərmək", "Отправить e-qaimə из счёта", "Sending an e-Qaimə From an Invoice"),
    posterAfterScene: 2,
    scenes: [
      {
        ready: tid("invoice-row"),
        voice: v("Müştəriyə hesab göndərmisiniz, indi ona elektron qaimə lazımdır. Hər şeyi portalda yenidən yazmağa ehtiyac yoxdur. Hesabı açın: kartda yazılıb ki, elektron qaiməsi hələ yoxdur.",
          "Вы отправили клиенту счёт, теперь ему нужна электронная накладная. Набирать всё заново на портале не надо. Откройте счёт: на карточке написано, что электронной накладной ещё нет.",
          "You have sent a customer an invoice, and now they need an electronic tax invoice. There is no need to type it all again on the portal. Open the invoice: its card says there is no electronic one yet."),
        do: async (p, l, h) => { await withExtension(p); await h.holdUntil(0.46); await press(p, h, `${tid("invoice-row")}:has-text('Yeni menyu dizaynı') a >> nth=0`); await waitFor(p, tid("eqaime-strip"), 20000); await show(p, h, tid("eqaime-strip")); await h.holdUntil(0.96); },
      },
      {
        voice: v("Düyməni basırıq. Proqram özü yoxlayır: sizin adınız və VÖEN, müştərinin VÖEN-i, məbləğ. Sağda qaimənin necə olacağı görünür: mallar, məbləğ və ƏDV hesabdan keçib.",
          "Нажимаем кнопку. Программа сама проверяет: ваше название и ВОЕН, ВОЕН клиента, сумму. Справа видно, какой будет накладная: товары, сумма и НДС перешли из счёта.",
          "We press the button. The program checks it itself: your name and tax number, the customer's tax number, the sum. On the right you see what the document will say: the goods, the sum and the VAT came from the invoice."),
        do: async (p, l, h) => { await press(p, h, tid("eqaime-send-go")); await waitFor(p, tid("send-check"), 20000); const at = new URL(p.url()); sendPage = at.pathname + at.search; await h.holdUntil(0.3); await h.moveTo([`${tid("send-check")} li >> nth=0`]); await h.holdUntil(0.5); await h.moveTo([`${tid("send-check")} li >> nth=2`]); await h.holdUntil(0.66); await h.moveTo([tid("send-sheet")]); await h.holdUntil(0.95); },
      },
      {
        voice: v("Bir cavab çatmır: bu xidmətin vergi kodu. Proqram əvvəlki qaimələrinizdəki kodları təklif edir. Uyğun olanı seçirik. Kod yadda qalır, növbəti dəfə soruşulmayacaq. Uyğun kod yoxdursa, aşağıda adla axtarın.",
          "Не хватает одного ответа: налогового кода этой услуги. Программа предлагает коды из ваших прежних накладных. Выбираем подходящий. Код запомнится, в следующий раз его не спросят. Если подходящего нет, поищите ниже по названию.",
          "One answer is missing: the tax code of this service. The program offers the codes from your earlier documents. We pick the right one. It is remembered and will not be asked next time. If none of them fits, search below by name."),
        do: async (p, l, h) => { await show(p, h, `${tid("send-check")} [data-code] >> nth=0`); await h.holdUntil(0.44); await press(p, h, `${tid("send-check")} [data-code] >> nth=0`); await h.sleep(900); await h.moveTo([tid("send-sheet")]); await h.holdUntil(0.95); },
      },
      {
        voice: v("Hər şey yerindədir. «Portala yüklə» basırıq. Bu, LeadDrive genişlənməsi olan kompüterdə, Google Chrome-da edilir. Genişlənmə vergi portalını özü açır.",
          "Всё на месте. Нажимаем «Загрузить на портал». Делают это на компьютере, в браузере Google Chrome с расширением LeadDrive. Расширение само откроет налоговый портал.",
          "Everything is in place. We press Upload to the portal. This is done on a computer, in Google Chrome with the LeadDrive extension. The extension opens the tax portal itself."),
        do: async (p, l, h) => { await h.holdUntil(0.14); await press(p, h, tid("send-load")); await h.holdUntil(0.96); },
      },
      {
        route: (p, l) => openPortal(p, l, OWN), ready: ".card .send-list",
        voice: v("Portala həmişəki kimi, öz şirkətiniz adından daxil olursunuz. Ekranda dərs üçün çəkilmiş nümunə səhifədir. Aşağıdakı LeadDrive pəncərəsi isə əsl pəncərədir: qaiməni portala qaralama kimi özü yazır. Müştəriyə hələ heç nə getməyib.",
          "На портал вы входите как всегда, от имени своей компании. На экране страница-пример, нарисованная для урока. А окно LeadDrive внизу настоящее: оно само записывает накладную на портал как черновик. Клиенту пока ничего не ушло.",
          "You sign in to the portal as you always do, for your own company. On the screen is a sample page drawn for this lesson. The LeadDrive window at the bottom is the real one: it writes the document to the portal as a draft by itself. Nothing has gone to the customer yet."),
        do: async (p, l, h) => { await waitFor(p, tid("portal-drafts"), 15000); await h.holdUntil(0.5); await h.moveTo([".card .send-title"]); await h.holdUntil(0.74); await h.moveTo([tid("portal-drafts")]); await waitFor(p, ".send-sign", 15000); await h.holdUntil(0.96); },
      },
      {
        voice: v("Qalır imzanız. «İmzala» basırıq. Pəncərədəki kodu telefondakı ilə tutuşdurun. Eynidirsə, ikinci PİN kodunuzu telefonda yazın. Bu kod LeadDrive-a gəlmir. İmzadan sonra qaimə müştəriyə gedir.",
          "Осталась ваша подпись. Нажимаем «Подписать». Сравните код в окне с кодом в телефоне. Если они совпали, введите второй ПИН-код в телефоне. В LeadDrive этот код не попадает. После подписи накладная уходит клиенту.",
          "What is left is your signature. We press Sign. Compare the code in the window with the one in your phone. If they match, type your second PIN in the phone. That PIN never reaches LeadDrive. Once it is signed, the document goes to the customer."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await press(p, h, ".send-sign"); await waitFor(p, tid("portal-pin"), 8000); await h.moveTo([".card .status"]); await h.holdUntil(0.32); await h.moveTo([tid("portal-code")]); await h.holdUntil(0.44); await press(p, h, tid("portal-pin")); await waitFor(p, ".card .status.ok", 12000); await h.holdUntil(0.96); },
      },
      {
        route: () => sendPage, ready: tid("send-done"),
        voice: v("LeadDrive-a qayıdırıq. Qaimə göndərilib, nömrəsi hesaba özü yazılıb. Hesabın kartında da indi həmin nömrə durur.",
          "Возвращаемся в LeadDrive. Накладная отправлена, её номер сам записан в счёт. На карточке счёта теперь тоже стоит этот номер.",
          "We go back to LeadDrive. The document is sent, and its number is written to the invoice by itself. The card of the invoice shows that number now too."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.moveTo([tid("send-done")]); await h.holdUntil(0.56); await press(p, h, tid("send-return")); await waitFor(p, tid("eqaime-strip"), 20000); await show(p, h, tid("eqaime-strip")); await h.holdUntil(0.95); },
      },
      {
        route: "/finance/e-qaime?side=send", ready: tid("to-send"),
        voice: v("Belə hesablar çoxdursa, «E-qaimə» səhifəsində «Göndəriləcək» bölməsini açın. Hazır olanlar bir yerdə seçilib, nəyisə çatmayanlar ayrıca durur. Seçilmişləri birlikdə göndərin: addımlar eynidir.",
          "Если таких счетов много, откройте на странице «E-qaimə» раздел «К отправке». Готовые уже выбраны вместе, а те, где чего-то не хватает, стоят отдельно. Отправьте выбранные вместе: шаги те же.",
          "If there are many such invoices, open To send on the E-qaimə page. Those that are ready are picked together, and those that lack something stand apart. Send the picked ones together: the steps are the same."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await show(p, h, E_SEND("ready", "Xəzər Otel")); await h.holdUntil(0.54); await show(p, h, E_SEND("asks", "Nərgiz")); await h.holdUntil(0.74); await top(p); await press(p, h, tid("send-picked")); await waitFor(p, tid("send-pile"), 15000); await h.holdUntil(0.95); },
      },
      {
        route: "/finance/e-qaime?side=outbox", ready: tid("eqaime-rows"),
        voice: v("Sonra müştəri qaiməni portalda təsdiqləyir və ya imtina edir. Cavabını «Yenilə» düyməsi gətirir. İmtina edibsə, hesabı düzəldin və yeni qaimə göndərin.",
          "Потом клиент подтверждает накладную на портале или отказывается. Его ответ приносит кнопка «Обновить». Если отказался, исправьте счёт и отправьте новую накладную.",
          "Then the customer approves the document on the portal or refuses it. The Refresh button brings the answer. If they refused, correct the invoice and send a new one."),
        do: async (p, l, h) => { await h.holdUntil(0.14); await show(p, h, `${tid("eqaime-row")}:has-text('Ağ Gəmi') >> nth=0`); await h.holdUntil(0.4); await top(p); await h.moveTo([tid("hero-refresh")]); await h.holdUntil(0.62); await show(p, h, `${tid("eqaime-row")}:has-text('Nərgiz') >> nth=0`); await h.holdUntil(0.95); },
      },
    ],
  },

  // For a partner, not for the help (owner 2026-12-29: «показывая возможность и говоря, что теперь умеет наш модуль финансов»): the
  // file is handed over and is never published among the lessons. What has not been tried with a live company is said to be on trial.
  "finance-presentation": {
    route: "/finance", title: v("LeadDrive: Maliyyə modulu nə bacarır", "LeadDrive: что умеет модуль «Финансы»", "LeadDrive: What the Finance Module Can Do"),
    posterAfterScene: 1,
    scenes: [
      {
        ready: tid("money-today"),
        voice: v("Bu, LeadDrive proqramının Maliyyə moduludur. Şirkət sahibi bir səhifədə görür: bankda və kassada nə qədər pul var, onun nə qədəri sərbəstdir, kim ona borcludur, o özü kimə borcludur.",
          "Это модуль «Финансы» программы LeadDrive. На одной странице владелец компании видит, сколько денег в банке и в кассе, сколько из них свободно, кто должен ему и кому должен он.",
          "This is the Finance module of LeadDrive. On one page the owner of a company sees how much money is in the bank and the cash desk, how much of it is free, who owes them, and whom they owe."),
        do: async (p, l, h) => { await h.holdUntil(0.44); await h.moveTo([tid("today-cash")]); await h.holdUntil(0.6); await h.moveTo([tid("today-free")]); await h.holdUntil(0.74); await h.moveTo([tid("today-owed")]); await h.holdUntil(0.88); await h.moveTo([tid("today-owe")]); },
      },
      {
        voice: v("Altında bu günün işləri durur. Proqram özü deyir: hansı müştəriyə xatırlatmaq, hansı təchizatçıya ödəmək, hansı ödənişə razılıq vermək lazımdır. Hər işin yanında bir düymə var.",
          "Ниже стоят дела на сегодня. Программа сама говорит, какому клиенту напомнить, какому поставщику заплатить, на какой платёж дать согласие. У каждого дела одна кнопка.",
          "Below is the work for today. The program says itself which customer to remind, which supplier to pay, and which payment needs a yes. Each line has one button."),
        do: async (p, l, h) => { await show(p, h, tid("panel-todo")); await h.holdUntil(0.38); await h.moveTo([tid("todo-late")]); await h.holdUntil(0.56); await h.moveTo([tid("todo-pay")]); await h.holdUntil(0.74); await h.moveTo([tid("todo-agree")]); await h.holdUntil(0.95); },
      },
      {
        route: "/invoices", ready: tid("invoice-row"),
        voice: v("Müştəri hesabları. Hesab bir neçə dəqiqəyə yazılır və e-poçtla və ya linklə gedir. Kim gecikir və neçə gün gecikir, dərhal görünür. Gecikənlərin hamısına xatırlatmaq üçün bir düymə bəsdir.",
          "Счета клиентам. Счёт пишется за несколько минут и уходит письмом или ссылкой. Сразу видно, кто опаздывает и на сколько дней. Чтобы напомнить всем опоздавшим, хватит одной кнопки.",
          "Invoices to customers. An invoice takes a few minutes to write and goes by e-mail or as a link. You see at once who is late and by how many days. One button reminds all of the late ones."),
        do: async (p, l, h) => { await h.holdUntil(0.46); await h.moveTo([`${tid("invoice-row")} >> nth=0`]); await h.holdUntil(0.7); await press(p, h, tid("remind-late")); await waitFor(p, tid("pick-late")); await h.holdUntil(0.95); },
      },
      {
        route: "/finance/pay/new", ready: tid("read-file"),
        voice: v("Təchizatçının hesabını əllə köçürmək lazım deyil. Faylı və ya şəklini seçirsiniz, proqram təchizatçını, məbləği və son günü özü oxuyur. Sizə yalnız yoxlamaq qalır.",
          "Счёт поставщика не нужно переписывать руками. Вы выбираете файл или фото, а программа сама читает поставщика, сумму и срок. Вам остаётся только проверить.",
          "There is no need to copy a supplier's bill by hand. You choose the file or a photo, and the program reads the supplier, the sum and the due date itself. All you do is check."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await file(p, h, tid("choose-file"), tid("file-input"), PAPER); await waitFor(p, tid("form-supplier"), 20000); await h.holdUntil(0.6); await h.moveTo([tid("pay-document")]); await h.holdUntil(0.76); await show(p, h, "#pay-amount"); await h.holdUntil(0.95); },
      },
      {
        route: "/finance/bank", ready: tid("bank-hero"),
        voice: v("Bank çıxarışını yükləyirsiniz. Proqram hər sətrə baxır və özü tapır: bu pul hansı hesabın ödənişidir. Siz siyahını yoxlayıb bir düymə ilə təsdiqləyirsiniz.",
          "Вы загружаете выписку банка. Программа смотрит каждую строку и сама находит, за какой счёт эти деньги. Вы проверяете список и подтверждаете одной кнопкой.",
          "You upload the bank statement. The program looks at every line and finds by itself which invoice the money is for. You check the list and confirm it with one button."),
        do: async (p, l, h) => { await h.holdUntil(0.05); await press(p, h, tid("bank-upload")); await waitFor(p, tid("choose-file")); await upload(p, h); await h.holdUntil(0.48); await press(p, h, tid("hero-check")); await waitFor(p, tid("bank-pick")); await h.holdUntil(0.7); await h.moveTo([`${tid("bank-pick")} li >> nth=0`]); await h.holdUntil(0.84); await h.moveTo([tid("pick-go")]); await h.holdUntil(0.95); },
      },
      {
        route: "/finance/forecast", ready: tid("forecast-hero"),
        voice: v("Pul üç həftədən sonra da çatacaqmı? Proqnoz on üç həftə qabağı göstərir: nə gələcək, nə gedəcək və hansı həftə ən çətin olacaq. Problemi əvvəlcədən görürsünüz.",
          "Хватит ли денег через три недели? Прогноз смотрит на тринадцать недель вперёд: что придёт, что уйдёт и какая неделя будет самой трудной. Проблему видно заранее.",
          "Will there be enough money in three weeks? The forecast looks thirteen weeks ahead: what will come, what will go, and which week will be the hardest. You see the trouble in advance."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.moveTo([tid("forecast-headline")]); await h.holdUntil(0.56); await show(p, h, tid("forecast-chart")); await h.holdUntil(0.76); await h.moveTo([tid("week-1")]); await h.holdUntil(0.95); },
      },
      {
        route: "/finance/forecast?view=plan", ready: tid("plan-answer"),
        voice: v("Filial açmaq və ya kredit götürmək istəyirsiniz? Əvvəlcə burada yoxlayın. Məbləği yazırsınız, proqram pulun buna çatıb-çatmayacağını deyir.",
          "Хотите открыть филиал или взять кредит? Сначала проверьте здесь. Вы пишете сумму, а программа говорит, выдержат ли это деньги.",
          "Want to open a branch or take a loan? Try it here first. You type the sum, and the program says whether the money will bear it."),
        do: async (p, l, h) => { await h.holdUntil(0.08); await h.moveTo(["[data-choice='branch']"]); await h.holdUntil(0.26); await type(p, h, tid("plan-once"), "12000", 0.5); await show(p, h, tid("plan-headline")); await h.holdUntil(0.95); },
      },
      {
        route: "/finance/funds", ready: tid("funds-hero"),
        voice: v("Hesabdakı pulun hamısı xərcləmək üçün deyil: vergi və maaş da onun içindədir. Proqram bu pulu ayrıca göstərir və həqiqətən nə qədər sərbəst pulunuz olduğunu deyir.",
          "Не все деньги на счёте можно тратить: в них сидят налоги и зарплата. Программа показывает эти деньги отдельно и говорит, сколько у вас свободно на самом деле.",
          "Not all the money on the account is there to spend: the taxes and the salaries sit in it. The program shows that money apart and tells you how much is really free."),
        do: async (p, l, h) => { await h.holdUntil(0.44); await h.moveTo([`${tid("funds-cut")} a >> nth=0`]); await h.holdUntil(0.74); await h.moveTo([tid("funds-free")]); await h.holdUntil(0.95); },
      },
      {
        route: "/finance/e-qaime", ready: tid("eqaime-hero"),
        voice: v("Elektron qaimələr vergi portalından özü gəlir: Chrome genişlənməsi onları oxuyur. Hansı cavabınızı gözləyir, hansının ödənişi yazılmayıb, burada görünür. Qaimə bir düymə ilə ödənişə yazılır.",
          "Электронные накладные приходят с налогового портала сами: их читает расширение Chrome. Здесь видно, какая ждёт вашего ответа, а какой ещё нет в платежах. Накладная записывается в платежи одной кнопкой.",
          "Electronic invoices come from the tax portal by themselves: a Chrome extension reads them. Here you see which one waits for your answer and which is not in the payments yet. One button writes it to the payments."),
        do: async (p, l, h) => { await h.holdUntil(0.34); await show(p, h, tid("group-answer")); await h.holdUntil(0.7); await show(p, h, E_ROW("Rəngli Çap", "row-pay")); await h.holdUntil(0.95); },
      },
      {
        route: "/finance/e-qaime?view=sums", ready: tid("eqaime-sums"),
        voice: v("Proqram təchizatçıların qiymətlərini də izləyir. Kimdən nə qədər aldığınızı və hansı malın bahalaşdığını göstərir. Bununla qiyməti danışmaq asanlaşır.",
          "Программа следит и за ценами поставщиков. Она показывает, у кого и на сколько вы купили и какой товар подорожал. С этим легче договариваться о цене.",
          "The program watches your suppliers' prices too. It shows how much you bought from whom, and which goods have become dearer. That makes it easier to talk about the price."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await show(p, h, `${tid("sums-net")} >> nth=0`); await h.holdUntil(0.56); await show(p, h, tid("sums-prices")); await h.holdUntil(0.95); },
      },
      {
        route: "/finance/e-qaime?side=send", ready: tid("to-send"),
        voice: v("Ən yeni imkan: hesabdan birbaşa elektron qaimə. Proqram qaiməni özü hazırlayır, siz telefonda ASAN İmza ilə imzalayırsınız. Bu imkan hazırda sınaqdadır.",
          "Самое новое: электронная накладная прямо из счёта. Программа готовит её сама, а вы подписываете в телефоне через ASAN İmza. Эта возможность сейчас на пробе.",
          "The newest of all: an electronic invoice straight from your own invoice. The program prepares it, and you sign it in your phone with ASAN Imza. This one is on trial now."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await h.moveTo([`${tid("send-row")} >> nth=0`]); await h.holdUntil(0.42); await press(p, h, tid("send-picked")); await waitFor(p, tid("send-pile"), 15000); await h.holdUntil(0.95); },
      },
      {
        route: "/finance", ready: tid("money-today"),
        voice: v("Proqram pulu özü köçürmür: qərar həmişə sizindir. O isə hesabları, bankı, borcları və qaimələri bir yerə yığır və pulunuzun haqqında düzgün mənzərəni göstərir. LeadDrive, Maliyyə.",
          "Программа сама не переводит деньги: решение всегда за вами. А она собирает в одном месте счета, банк, долги и накладные и показывает верную картину ваших денег. LeadDrive, «Финансы».",
          "The program never moves money by itself: the decision is always yours. It brings the invoices, the bank, the debts and the tax documents together and shows you a true picture of your money. LeadDrive, Finance."),
        do: async (p, l, h) => { await h.holdUntil(0.34); await show(p, h, tid("money-months")); await h.holdUntil(0.66); await top(p); await h.moveTo([tid("money-today")]); await h.holdUntil(0.96); },
      },
    ],
  },

  "finance-funds": {
    route: "/finance/funds", title: v("Məqsədli fondlar", "Целевые фонды", "Designated Funds"),
    posterAfterScene: 0,
    scenes: [
      {
        ready: tid("funds-hero"),
        voice: v("Hesabdakı pulun hamısı sizin deyil: vergi və maaş da onun içindədir. Burada görünür ki, nə qədər pul həqiqətən sərbəstdir, nə qədəri isə ayrılıb. Pul hesabınızda qalır, proqram heç nə köçürmür.",
          "Не все деньги на счёте ваши: в них сидят налоги и зарплата. Здесь видно, сколько на самом деле свободно, а сколько отложено. Деньги остаются на вашем счёте, программа ничего не переводит.",
          "Not all the money on the account is yours: the taxes and the salaries sit in it. Here you see how much is really free, and how much is set aside. The money stays on your account, the program transfers nothing."),
        do: async (p, l, h) => { await h.holdUntil(0.34); await h.moveTo([tid("funds-free")]); await h.holdUntil(0.6); await h.moveTo([`${tid("funds-cut")} a >> nth=0`]); await h.holdUntil(0.95); },
      },
      {
        voice: v("Bank vergini köçürüb, proqram isə soruşur: bu məbləğ vergi zərfindən götürülsün? «Hə, götür» basırıq. Cavab verməsəniz, özü heç nə götürmür.",
          "Банк перевёл налог, и программа спрашивает: взять эту сумму из конверта с налогами? Нажимаем «Да, взять». Без вашего ответа она ничего не берёт.",
          "The bank has sent a tax, and the program asks: take this sum out of the tax envelope? We press Yes, take it. Without your answer it takes nothing."),
        do: async (p, l, h) => { await waitFor(p, tid("ask-take")); await h.holdUntil(0.3); await h.moveTo([tid("ask-take")]); await h.holdUntil(0.68); await press(p, h, tid("ask-take")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Hər zərf deyir ki, pul vaxtında yığılacaq, yoxsa yox. Maaş üçün çatmır, nə qədər çatmayacağı da yazılıb. Yuxarıdakı düymə bu məbləği sərbəst puldan ayırır.",
          "Каждый конверт говорит, успеет ли собраться сумма. На зарплату не хватает, и написано сколько. Кнопка наверху откладывает эту сумму из свободных денег.",
          "Each envelope says whether the money will be there in time. There is not enough for the salaries, and it says how much is missing. The button at the top sets that sum aside from the free money."),
        do: async (p, l, h) => { await show(p, h, `${ENVELOPE("Maaş")} ${tid("envelope-state")}`); await h.holdUntil(0.56); await top(p); await h.sleep(500); await h.moveTo([tid("funds-add")]); await h.holdUntil(0.8); await press(p, h, tid("funds-add")); await h.holdUntil(0.96); },
      },
      {
        voice: v("Yeni zərf yaradaq. Aşağıda nəyə pul ayırdığımızı seçirik: böyük alış. Sonra adını, məbləği və pulun lazım olduğu günü yazırıq.",
          "Создадим новый конверт. Ниже выбираем, на что откладываем: крупная покупка. Потом пишем название, сумму и день, к которому нужны деньги.",
          "Let us create a new envelope. Below we choose what it is for: a big purchase. Then we write its name, the sum, and the day the money is needed by."),
        do: async (p, l, h) => {
          // Not «Yeni zərf» at the top: the message of the scene before lies over it for some seconds.
          await show(p, h, tid("kind-purchase")); await h.holdUntil(0.3); await press(p, h, tid("kind-purchase")); await waitFor(p, tid("envelope-form"), 15000); await h.holdUntil(0.46);
          await p.locator(tid("form-name")).first().fill("", { timeout: 4000 }).catch(() => missing("form-name")); await type(p, h, tid("form-name"), "Yeni kamera", 0.66);
          await type(p, h, tid("form-goal"), "3000", 0.8); await show(p, h, tid("form-due")); await p.locator(tid("form-due")).first().fill(dayAfter(60), { timeout: 4000 }).catch(() => missing("form-due")); await h.holdUntil(0.96);
        },
      },
      {
        voice: v("Sağda dərhal görünür: belə getsə, pul vaxtında yığılmayacaq. Müştərilərin ödənişinə görə hesablanır. Hər ödənişdən neçə faiz ayırmaq lazım olduğunu proqram özü deyir. Basırıq, indi çatır. Zərfi yaradırıq.",
          "Справа сразу видно: так к сроку не соберётся. Считается по тому, как платят ваши клиенты. Какой процент с каждой оплаты нужен, программа говорит сама. Нажимаем, теперь хватает. Создаём конверт.",
          "On the right you see at once: at this pace it will not be there in time. It is counted from how your customers pay. The program itself says what percentage of every payment is needed. We press it, and now it is enough. We create the envelope."),
        do: async (p, l, h) => { await show(p, h, tid("form-outcome")); await h.holdUntil(0.6); await press(p, h, tid("form-enough")); await h.holdUntil(0.76); await show(p, h, tid("form-share-sum")); await h.holdUntil(0.88); await press(p, h, tid("form-save")); await waitFor(p, tid("funds-hero"), 15000); },
      },
      {
        route: "/finance/pay", ready: tid("pay-row"),
        voice: v("Ödəyəndə bu pul yada düşür. Kataloqun ödənişi altında yazılıb ki, pulu artıq ayrılıb. «Ödə» basırıq, zərf seçilmiş durur. Ödənişi yazırıq, və məbləğ zərfdən özü çıxır.",
          "Когда вы платите, программа об этих деньгах напомнит. Под платежом за каталог написано, что деньги уже отложены. Нажимаем «Оплатить», конверт уже выбран. Записываем оплату, и сумма сама уходит из конверта.",
          "When you pay, the program remembers this money. Under the payment for the catalogue it says the money is already set aside. We press Pay, and the envelope is already chosen. We write the payment, and the sum leaves the envelope by itself."),
        do: async (p, l, h) => { await show(p, h, tid("set-aside")); await h.holdUntil(0.46); await press(p, h, `${PAYMENT("Rəngli Çap")} ${tid("row-pay")}`); await waitFor(p, tid("pay-envelope")); await show(p, h, tid("pay-envelope")); await h.holdUntil(0.76); await press(p, h, tid("pay-go")); await h.holdUntil(0.97); },
      },
      {
        route: "/finance/funds", ready: tid("funds-hero"),
        voice: v("Kataloq alınıb, zərfi «Ödənilib» yazır: ona bir də pul yığmaq lazım deyil. İndi vergi zərfinin adına basaq: necə dolduğu, hər məbləğin haradan gəldiyi orada yazılıb. Özü dolmasını bir düymə ilə söndürmək olar. Zərf daha lazım deyilsə, bağlayırsınız: pul yenidən sərbəst olur, tarixçəsi qalır.",
          "Каталог куплен, на его конверте написано «Оплачено»: копить на него больше не нужно. Теперь нажмём на название конверта с налогами: там видно, как он наполнялся и откуда каждая сумма. Пополнение выключается одной кнопкой. Конверт больше не нужен — закрываете его: деньги снова свободны, история остаётся.",
          "The catalogue is bought, and its envelope says Paid: there is nothing more to save for it. Now we press the name of the tax envelope: there you see how it filled, and where every sum came from. Filling by itself is switched off with one button. When an envelope is no longer needed, you close it: the money is free again, and its history stays."),
        do: async (p, l, h) => { await show(p, h, `${ENVELOPE("Kataloq çapı")} ${tid("envelope-state")}`); await h.holdUntil(0.3); await press(p, h, `${ENVELOPE("Vergilər")} h2 a`); await waitFor(p, tid("envelope-hero"), 15000); await show(p, h, tid("envelope-moves")); await h.holdUntil(0.56); await show(p, h, tid("envelope-rules")); await h.holdUntil(0.76); await show(p, h, tid("envelope-close")); await h.holdUntil(0.96); },
      },
    ],
  },

  // ── The settings: the invoice on its own sheet, its letter, where the notices go ──
  "finance-settings": {
    route: "/finance/settings", title: v("Maliyyə parametrləri", "Настройки финансов", "Finance Settings"),
    posterAfterScene: 1,
    scenes: [
      {
        ready: tid("settings-invoice"),
        voice: v("Müştərinizə gedən hesab buradadır, olduğu kimi. Harasını dəyişmək istəyirsinizsə, ora basırsınız: yanında sual açılır. Nə yazsanız, hesabda dərhal görünür.",
          "Перед вами счёт, который получает клиент, как он есть. Что хотите изменить — на то и нажимаете: рядом откроется вопрос. Всё, что вы пишете, сразу видно на счёте.",
          "Here is the invoice your customer gets, just as it is. Whatever you want to change, you press: a question opens beside it. What you write is seen on the invoice at once."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await h.moveTo([tid("place-company")]); await h.holdUntil(0.44); await h.moveTo([tid("place-due")]); await h.holdUntil(0.66); await h.moveTo([tid("place-bank")]); await h.holdUntil(0.95); },
      },
      {
        voice: v("Şirkətinizin rəngini seçək: yaşıl. Sonra adına basıb loqonu yükləyirik və yadda saxlayırıq. Rəng və loqo PDF-də, məktubda və müştərinin açdığı səhifədə də eyni olacaq.",
          "Выберем цвет компании: зелёный. Потом нажмём на название, загрузим логотип и сохраним. Цвет и логотип будут такими же в PDF, в письме и на странице, которую открывает клиент.",
          "Let us choose the company's colour: green. Then we press the name, upload the logo and save. The colour and the logo will be the same in the PDF, in the letter and on the page the customer opens."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await press(p, h, tid("color-green")); await h.holdUntil(0.3); await press(p, h, tid("place-company")); await waitFor(p, tid("ask-company")); await file(p, h, `label:has(${tid("logo-file")})`, tid("logo-file"), LOGO); await h.holdUntil(0.58); await press(p, h, tid("ask-save")); await waitFor(p, tid("place-list")); await show(p, h, tid("place-company")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Müştərinin ödəməyə neçə günü olsun? Son günə basırıq, otuz gün seçirik: tarix dərhal dəyişdi. Aşağıya bir qeyd də yazaq. Bundan sonrakı hesablar belə gedəcək, göndərdiklərinizin məbləği və son günü isə dəyişmir.",
          "Сколько дней дать клиенту на оплату? Нажимаем на срок, выбираем тридцать дней: дата сразу изменилась. Внизу допишем заметку. Следующие счета уйдут в таком виде, а у отправленных сумма и срок не меняются.",
          "How many days should a customer have to pay? We press the due date and choose thirty days: the date changes at once. Below we add a note. The next invoices go out like this, while the sum and the due date of the sent ones stay."),
        do: async (p, l, h) => { await h.holdUntil(0.14); await press(p, h, tid("place-due")); await waitFor(p, tid("ask-due")); await h.holdUntil(0.28); await press(p, h, "[data-choice='net30']"); await h.holdUntil(0.44); await press(p, h, tid("place-note")); await waitFor(p, tid("ask-note")); await type(p, h, tid("fact-footerNote"), NOTE[l], 0.66); await h.holdUntil(0.7); await press(p, h, tid("ask-save")); await waitFor(p, tid("place-list")); await h.holdUntil(0.95); },
      },
      {
        voice: v("İndi «Məktub». Hesabla birlikdə bu məktub gedir. Mətni elə burada dəyişirsiniz, rəngli yerləri isə proqram hər müştəri üçün özü doldurur: şirkətin adı, hesabın nömrəsi, məbləğ və son gün.",
          "Теперь «Письмо». Оно уходит вместе со счётом. Текст меняете прямо здесь, а цветные места программа заполняет сама для каждого клиента: название компании, номер счёта, сумму и срок.",
          "Now the Letter. It goes together with the invoice. You change the text right here, and the program fills in the coloured places for every customer: the company's name, the invoice number, the sum and the due date."),
        do: async (p, l, h) => { await top(p); await press(p, h, tid("tab-letter")); await waitFor(p, tid("letter-text")); await h.holdUntil(0.34); await show(p, h, tid("letter-text")); await h.holdUntil(0.7); await show(p, h, tid("insert-company")); await h.holdUntil(0.84); await h.moveTo([tid("insert-due")]); await h.holdUntil(0.95); },
      },
      {
        voice: v("Müştəriyə göndərməzdən əvvəl özünüz baxın: «Özümə göndər». Sınaq məktubu sizin ünvanınıza gəlir, müştəriyə heç nə getmir.",
          "Прежде чем писать клиентам, посмотрите сами: «Отправить себе». Пробное письмо придёт на ваш адрес, клиенту ничего не уйдёт.",
          "Before your customers get it, look at it yourself: Send to myself. A trial letter comes to your own address, and nothing goes to a customer."),
        do: async (p, l, h) => { await h.holdUntil(0.34); await press(p, h, tid("letter-self")); await h.holdUntil(0.95); },
      },
      {
        voice: v("«Bildirişlər»: kim gecikir, hansı son gün yaxınlaşır, müştəri hesaba nə cavab yazıb, hansı ödəniş razılıq gözləyir. Hər birinin yanında hara gələcəyini seçirsiniz: proqrama, Telegrama və ya poçta. Sağda bildirişin özü görünür.",
          "«Уведомления»: кто опаздывает, какой срок подходит, что ответил клиент по счёту, какой платёж ждёт согласия. У каждого выбираете, куда оно придёт: в программу, в Telegram или на почту. Справа видно само уведомление.",
          "Notifications: who is late, which due date is near, what a customer answered about an invoice, which payment awaits consent. For each of them you choose where it comes: to the program, to Telegram or to your mailbox. On the right you see the notice itself."),
        do: async (p, l, h) => { await top(p); await press(p, h, tid("tab-notices")); await waitFor(p, tid("notice-overdue")); await h.holdUntil(0.24); await show(p, h, tid("notice-advance")); await h.holdUntil(0.36); await show(p, h, tid("notice-answers")); await h.holdUntil(0.5); await show(p, h, tid("notice-paymentOrders-inApp")); await h.holdUntil(0.8); await show(p, h, tid("notice-preview")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Telegramı qoşaq. Telegramda BotFather sizə bot yaradır və açarını verir, onu bura yapışdırırıq. Sonra botu maliyyə qrupunuza əlavə edirsiniz, proqram isə qrupu özü tapır: heç bir nömrə köçürmək lazım deyil.",
          "Подключим Telegram. В самом Telegram «BotFather» создаёт вам бота и даёт ключ, вставляем его сюда. Потом вы добавляете бота в свою финансовую группу, а программа находит группу сама: никаких номеров переписывать не нужно.",
          "Let us connect Telegram. In Telegram itself, BotFather makes you a bot and gives you its key; we paste it here. Then you add the bot to your finance group, and the program finds the group by itself: there are no numbers to copy."),
        do: async (p, l, h) => { await press(p, h, tid("telegram-connect")); await waitFor(p, tid("telegram-token")); await h.holdUntil(0.18); await type(p, h, tid("telegram-token"), BOT_KEY, 0.34); await press(p, h, tid("telegram-bot-connect")); await waitFor(p, tid("telegram-waiting"), 20000); await h.holdUntil(0.66); await waitFor(p, tid("telegram-take"), 30000); await show(p, h, tid("telegram-group")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Qrupun yanında «Bura göndər» basırıq, qrupa dərhal bir mesaj gəlir. Bundan sonra gecikən ödəniş də, razılıq gözləyən ödəniş də ora yazılır. Botu qrupdan çıxarsalar, bunu burada görəcəksiniz.",
          "Рядом с группой нажимаем «Слать сюда», и в группу сразу приходит сообщение. Теперь туда пишется и об опоздавшей оплате, и о платеже, который ждёт согласия. Если бота уберут из группы, вы увидите это здесь.",
          "Next to the group we press Send here, and a message comes to the group at once. From now on it hears both of a late payment and of one that awaits consent. If the bot is taken out of the group, you will see it here."),
        do: async (p, l, h) => { await h.holdUntil(0.06); await press(p, h, tid("telegram-take")); await waitFor(p, tid("telegram-test"), 20000); await show(p, h, tid("telegram-card")); await h.holdUntil(0.48); await show(p, h, tid("notice-overdue-telegram")); await h.holdUntil(0.66); await show(p, h, tid("notice-paymentOrders-telegram")); await h.holdUntil(0.96); },
      },
    ],
  },

  // ── A customer's whole way ────────────────────────────────────────────────
  "finance-cycle-client": {
    route: "/invoices/create", title: v("Müştəri: hesabdan pula qədər", "Клиент: от счёта до денег", "A Customer: From Invoice to Money"),
    posterAfterScene: 2,
    scenes: [
      {
        ready: "#invoice-company",
        voice: v("Müştəri ilə pulun yolu belədir: hesab yazırsınız, müştəri ödəyir, bank bunu təsdiqləyir. Hesabdan başlayaq: müştəri və xidmət.",
          "Путь денег клиента такой: вы пишете счёт, клиент платит, банк это подтверждает. Начнём со счёта: клиент и услуга.",
          "A customer's money goes like this: you write an invoice, the customer pays, the bank confirms it. We begin with the invoice: the customer and the service."),
        do: async (p, l, h) => { await h.holdUntil(0.5); await customer(p, h, "Sahil", 0.68); await h.holdUntil(0.76); await press(p, h, LINES("Kataloq dizaynı")); },
      },
      {
        voice: v("«Yoxla və göndər», sonra «Hesabı göndər». Müştəriyə link və PDF ilə məktub getdi.",
          "«Проверить и отправить», потом «Отправить счёт». Клиенту ушло письмо со ссылкой и PDF.",
          "Check and send, then Send the invoice. The customer has got a letter with the link and the PDF."),
        do: async (p, l, h) => { await h.holdUntil(0.05); await press(p, h, tid("form-send")); await waitFor(p, tid("write-go"), 20000); await h.holdUntil(0.5); await press(p, h, tid("write-go")); await h.sleep(600); await show(p, h, tid("card-link-block")); },
      },
      {
        route: customerLink, ready: tid("invoice-due"),
        voice: v("Müştəri linki açanda bunu görür: nə qədər, nə vaxta qədər və hara ödəməlidir. Heç bir giriş lazım deyil. Rekvizitə basır, o köçürülür, qalır bankda yapışdırmaq.",
          "Вот что видит клиент, когда открывает ссылку: сколько, до какого дня и куда платить. Входить никуда не нужно. Он нажимает на реквизит, тот копируется, остаётся вставить его в банке.",
          "This is what the customer sees on opening the link: how much, by when and where to pay. There is nothing to sign in to. They press a detail, it is copied, and all that is left is to paste it at the bank."),
        do: async (p, l, h) => { await h.holdUntil(0.14); await h.moveTo([tid("invoice-due")]); await h.holdUntil(0.6); await press(p, h, tid("copy-account")); await h.holdUntil(0.94); },
      },
      {
        voice: v("Ödəyəndən sonra müştəri «Ödəmişik» düyməsinə basır, istəsə, ödəniş tapşırığını da əlavə edir. Sonra ödəyəcəksə, gününü yazır, sualı varsa, elə buradan soruşur.",
          "Заплатив, клиент нажимает «Мы оплатили» и, если хочет, прикладывает платёжку. Если заплатит позже, пишет день, а если есть вопрос, задаёт его прямо здесь.",
          "Once they have paid, they press We have paid and, if they like, attach the payment order. If they will pay later, they name the day, and if they have a question, they ask it right here."),
        do: async (p, l, h) => { await show(p, h, tid("invoice-tell")); await h.holdUntil(0.18); await press(p, h, tid("say-paid")); await h.holdUntil(0.6); await press(p, h, tid("invoice-tell-send")); await waitFor(p, tid("invoice-said"), 15000); await show(p, h, tid("invoice-said")); await h.holdUntil(0.95); },
      },
      {
        route: "/invoices", ready: tid("invoice-row"),
        voice: v("Sizin siyahıda bu dərhal görünür: ödədiyini deyir, bankda yoxlayın. Hesab isə açıq qalır: müştərinin sözü hələ pul deyil. O vaxta qədər proqram ona xatırlatma göndərmir.",
          "У вас в списке это видно сразу: говорит, что оплатил, проверьте в банке. Счёт при этом остаётся открытым: слова клиента ещё не деньги. Напоминаний программа ему пока не шлёт.",
          "In your list you see it at once: says it is paid, check with the bank. The invoice stays open all the same: the customer's word is not money yet. Meanwhile the program sends them no reminders."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await show(p, h, `${tid("invoice-row")}:has-text('900')`); await h.holdUntil(0.95); },
      },
      {
        voice: v("Vaxt keçib, pul gəlməyibsə, hesab siyahının başına qalxır. «Xatırlat» basın: mətn hazırdır, qalır göndərmək.",
          "Срок прошёл, а денег нет — счёт поднимается наверх списка. Нажмите «Напомнить»: текст готов, остаётся отправить.",
          "If the day has passed and the money has not come, the invoice rises to the top of the list. Press Remind: the text is ready, you only have to send it."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.22); await show(p, h, INVOICE("Xəzər Otel")); await h.holdUntil(0.42); await press(p, h, `${INVOICE("Xəzər Otel")} ${tid("row-remind")}`); await waitFor(p, tid("write-go")); await h.holdUntil(0.76); await press(p, h, tid("write-go")); },
      },
      {
        route: "/finance/bank", ready: tid("bank-hero"),
        voice: v("Pul gələndə bank çıxarışını yükləyirik. Bərəkət Market ödəyib: proqram hesabın nömrəsini təyinatda tapdı.",
          "Когда деньги пришли, загружаем выписку банка. Один из клиентов заплатил: программа нашла номер счёта в назначении платежа.",
          "When the money comes, we upload the bank statement. One of the customers has paid: the program found the invoice number in the purpose of the payment."),
        do: async (p, l, h) => { await h.holdUntil(0.08); await press(p, h, tid("bank-upload")); await waitFor(p, tid("choose-file")); await upload(p, h); await h.holdUntil(0.6); await press(p, h, tid("hero-check")); await waitFor(p, tid("bank-pick")); await h.holdUntil(0.8); await h.moveTo([`${tid("bank-pick")} li:has-text('Bərəkət')`]); },
      },
      {
        voice: v("Təsdiqləyirik. Hesabı ayrıca açıb «ödənilib» yazmaq lazım deyil, bunu proqram etdi.",
          "Подтверждаем. Открывать счёт и отмечать его оплаченным не нужно, программа сделала это сама.",
          "We confirm it. There is no need to open the invoice and mark it paid: the program has done it."),
        do: async (p, l, h) => { await h.holdUntil(0.08); await press(p, h, tid("pick-go")); await h.sleep(1200); await h.holdUntil(0.92); },
      },
      {
        route: "/invoices?group=paid", ready: tid("invoice-row"),
        voice: v("Hesab «Ödənilib» siyahısındadır, borc azaldı, pul da panelin bu ayına düşdü. Müştəri ilə yol bağlandı.",
          "Счёт стоит среди оплаченных, долг уменьшился, а деньги попали в этот месяц на панели. Путь с клиентом закончен.",
          "The invoice is among the paid ones, the debt is smaller, and the money is in this month on the panel. The customer's way is complete."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await show(p, h, INVOICE("Bərəkət Market")); await h.holdUntil(0.94); },
      },
    ],
  },

  // ── A supplier's whole way ────────────────────────────────────────────────
  "finance-cycle-supplier": {
    route: "/finance/pay/new", title: v("Təchizatçı: hesabdan ödənişə qədər", "Поставщик: от счёта до оплаты", "A Supplier: From Bill to Payment"),
    posterAfterScene: 1,
    scenes: [
      {
        ready: tid("read-file"),
        voice: v("Təchizatçı ilə pulun yolu belədir: hesab gəlir, siz ödəyirsiniz, bank təsdiqləyir. Hesabı fayldan götürürük.",
          "Путь денег поставщику такой: приходит счёт, вы платите, банк подтверждает. Счёт берём из файла.",
          "A supplier's money goes like this: a bill comes, you pay, the bank confirms it. We take the bill from its file."),
        do: async (p, l, h) => { await h.holdUntil(0.6); await file(p, h, tid("choose-file"), tid("file-input"), PAPER); await waitFor(p, tid("form-supplier"), 20000); },
      },
      {
        voice: v("Oxunanı sənədlə tutuşdururuq və siyahıya əlavə edirik. Məbləğ böyük olsaydı, əvvəlcə rəhbərin razılığı istənilərdi.",
          "Сверяем прочитанное с документом и добавляем в список. Будь сумма крупной, сначала понадобилось бы согласие руководителя.",
          "We check what was read against the document and add it to the list. If the sum were large, the director's consent would be asked first."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await h.moveTo([tid("pay-document")]); await h.holdUntil(0.28); await show(p, h, "#pay-amount"); await h.holdUntil(0.46); await press(p, h, tid("form-save")); await waitFor(p, tid("card-hero"), 20000); await top(p); },
      },
      {
        voice: v("Rekvizitləri kopyalayıb pulu bankda göndəririk, sonra kartda ödənişi yazırıq: hansı hesabdan və nə vaxt.",
          "Копируем реквизиты, отправляем деньги в банке, потом записываем оплату в карточке: с какого счёта и когда.",
          "We copy the details, send the money in the bank, then write the payment in the card: from which account and when."),
        do: async (p, l, h) => { await show(p, h, tid("requisites")); await h.holdUntil(0.28); await top(p); await h.sleep(400); await press(p, h, tid("card-pay")); await waitFor(p, tid("pay-now")); await h.holdUntil(0.72); await press(p, h, tid("pay-go")); await h.sleep(600); },
      },
      {
        voice: v("Ödəniş yazıldı, amma son addım qalıb: bankda təsdiq. Onu çıxarış verir.",
          "Оплата записана, но остался последний шаг: подтверждение банка. Его даёт выписка.",
          "The payment is written, but one step is left: the bank's confirmation. The statement gives it."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.3); await h.moveTo([`${tid("card-hero")} ol li >> nth=3`, tid("card-hero")]); await h.holdUntil(0.92); },
      },
      {
        route: "/finance/bank", ready: tid("bank-hero"),
        voice: v("Çıxarışı yükləyirik. Ötən həftə əllə yazdığımız ödənişi proqram bankda tapdı: nömrə, məbləğ və ad eynidir.",
          "Загружаем выписку. Платёж, который мы записали вручную на прошлой неделе, программа нашла в банке: номер, сумма и имя совпали.",
          "We upload the statement. The program found in the bank the payment we wrote by hand last week: the number, the sum and the name are the same."),
        do: async (p, l, h) => { await h.holdUntil(0.05); await press(p, h, tid("bank-upload")); await waitFor(p, tid("choose-file")); await upload(p, h); await h.holdUntil(0.45); await press(p, h, tid("hero-check")); await waitFor(p, tid("bank-pick")); await h.holdUntil(0.7); await h.moveTo([`${tid("bank-pick")} li:has-text('Rəngli Çap')`]); },
      },
      {
        voice: v("Təsdiqləyirik. Ödəniş ikinci dəfə yazılmadı, yanında isə «Bank təsdiqləyib» göründü.",
          "Подтверждаем. Второй раз оплата не записалась, а рядом с ней появилось «Банк подтвердил».",
          "We confirm it. The payment was not written twice, and beside it now stands Confirmed by the bank."),
        do: async (p, l, h) => { await h.holdUntil(0.04); await press(p, h, tid("pick-go")); await h.sleep(400); await press(p, h, tid("view-money")); await waitFor(p, tid("money-row"), 15000); await show(p, h, `${tid("money-row")}:has-text('Bayram kartları')`); await h.holdUntil(0.94); },
      },
      {
        route: "/finance", ready: tid("money-months"),
        voice: v("Panelə qayıdırıq: xərc artıq bu ayın içindədir. Təchizatçı ilə yol da bağlandı.",
          "Возвращаемся на панель: расход уже стоит в этом месяце. Путь с поставщиком тоже закончен.",
          "Back on the panel, the expense already stands in this month. The supplier's way is complete too."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await press(p, h, tid(`month-${now.getUTCMonth() + 1}`)); await h.holdUntil(0.45); await show(p, h, tid("went-on")); await h.holdUntil(0.94); },
      },
    ],
  },
};
