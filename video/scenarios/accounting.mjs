/**
 * «Mühasibat uçotu» from the first balance to a closed month (owner 2026-12-23: «с реальными примерами работы… человеку, который первый раз
 * будет работать с этими разделами»; «если не делал вообще для какого-то модуля гайд, то также создай»).
 *
 * Recorded on «Nümunə Ticarət MMC» with its books (scripts/help-video/accounting-film-seed.mjs `books`; «accounting-start» — on `begin`). The films
 * press the real buttons, so the stand goes back to its saved state before every one of them. Names and sums in the words are the example's;
 * the months are counted from the day of the films, so a voice says «ötən ay», never its name.
 */
const tid = (id) => `[data-testid='${id}']`;
const missing = (selector) => console.log(`    ! not on the screen: ${selector}`);
const waitFor = (p, selector, ms = 15000) => p.locator(selector).first().waitFor({ state: "visible", timeout: ms }).catch(() => missing(selector));
const visible = (p, selector) => p.locator(selector).first().isVisible().catch(() => false);
const centre = (p, selector) => p.locator(selector).first().evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" }), null, { timeout: 4000 }).catch(() => {});
const top = (p) => p.evaluate(() => { for (const el of document.querySelectorAll("main, main *")) if (el.scrollTop > 0) el.scrollTo({ top: 0, behavior: "smooth" }); window.scrollTo({ top: 0, behavior: "smooth" }); }).catch(() => {});
// h.click falls back to the middle of the page when nothing matches: here that would press a random button.
const press = async (p, h, selector) => { await centre(p, selector); await h.sleep(420); if (await visible(p, selector)) await h.click([selector]); else missing(selector); };
const show = async (p, h, selector) => { await centre(p, selector); await h.sleep(420); if (await visible(p, selector)) await h.moveTo([selector]); else missing(selector); };
const type = async (p, h, selector, text, until) => { await centre(p, selector); await h.sleep(300); if (await visible(p, selector)) await h.typeIn([selector], text, until); else missing(selector); };
const file = async (p, h, near, input, path) => { await show(p, h, near); await p.locator(input).first().setInputFiles(path, { timeout: 6000 }).catch(() => missing(`${input} ← ${path}`)); };
const v = (az, ru, en) => ({ az, ru, en });
/** Another page of the same film, through the site's own router: loaded by its address the page would bring the menu and the lesson's card back. */
const open = async (p, path) => { const moved = await p.evaluate((to) => { if (!window.next?.router?.push) return false; window.next.router.push(to); return true; }, path).catch(() => false); if (!moved) await p.goto(new URL(path, p.url()).href, { waitUntil: "domcontentloaded" }).catch(() => missing(path)); };

const FILES = process.env.FILM_FILES_DIR || "video/.tmp-guides/files";
/** The month so many months back from the day of the take, by the clock of Baku. */
const monthBack = (back) => { const at = new Date(Date.now() + 4 * 3600_000); at.setUTCDate(1); at.setUTCMonth(at.getUTCMonth() - back); return at.toISOString().slice(0, 7); };
const LAST = monthBack(1), BEFORE = monthBack(2);
const OWES = (name) => `${tid("debts-customer")} [data-testid^='debt-']:has-text('${name}')`;
const LINE = (name) => `[data-testid^='line-']:has-text('${name}')`;
const WAITS = (name) => `[data-testid^='vat-waits-']:has-text('${name}')`;
const ROW = (name) => `[data-testid^='money-row-']:has-text('${name}')`;
const DEBTOR = (name) => `[data-testid^='debts-party-']:has-text('${name}')`;

const BILL = (name) => `${tid("eqaime-rows")} [data-testid^='eqaime-']:has-text('${name}')`;
/** A draft opens in its steps, at the check: the button that posts it. */
const POST_DRAFT = `${tid("document-post")}, ${tid("command-post")}, ${tid("step-post")}`;
/** What the express check found, the first of it. */
const FOUND = `${tid("express-found")} li[data-state='look'], ${tid("express-found")} li[data-state='error'], ${tid("express-found")} li[data-state='stops']`;
const SOLD = (name) => `[data-testid^='invoice-']:has-text('${name}')`;
const PERSON = (name) => `${tid("access-list")} button:has-text('${name}')`;

export default {
  // ── The first day: what the company has and what it owes ──────────────────
  "accounting-start": {
    route: "/accounting/settings/opening", title: v("Köhnə proqramdan keçid: başlanğıc qalıqlar", "Переход с прежней программы: остатки на начало", "Moving From the Previous Program: Opening Balances"),
    posterAfterScene: 3,
    scenes: [
      {
        ready: tid("opening-day-choice"),
        voice: v("Uçot bir gündən başlayır: ayın birindən. Köhnə proqramda bir gün əvvəl nə qalıbsa, onu buraya yazırıq. Ayı seçirik və başlayırıq.",
          "Учёт начинается с одного дня: с первого числа месяца. Что осталось в прежней программе днём раньше, записываем сюда. Выбираем месяц и начинаем.",
          "The books begin on one day: the first of a month. Whatever the previous program shows for the day before is written here. We choose the month and begin."),
        do: async (p, l, h) => { await h.holdUntil(0.34); await press(p, h, tid(`start-${monthBack(0)}-01`)); await h.holdUntil(0.6); await h.moveTo([tid("plate-balances")]); await h.holdUntil(0.86); await press(p, h, tid("opening-set-day")); },
      },
      {
        ready: tid("opening-tiles"),
        voice: v("Hər plitə bir sualdır: anbarda nə var, bankda nə qədər pul var, kim bizə borcludur və biz kimə borcluyuq. Puldan başlayaq.",
          "Каждая плитка — один вопрос: что лежит на складе, сколько денег в банке, кто должен нам и кому должны мы. Начнём с денег.",
          "Every tile is one question: what is in the warehouse, how much is in the bank, who owes us and whom we owe. Let us begin with the money."),
        do: async (p, l, h) => { await h.moveTo([tid("open-goods")]); await h.holdUntil(0.42); await show(p, h, tid("open-customers")); await h.holdUntil(0.66); await h.moveTo([tid("open-suppliers")]); await h.holdUntil(0.9); await press(p, h, tid("open-money")); },
      },
      {
        ready: tid("cash-sum"),
        voice: v("Bank çıxarışındakı qalığı və kassadakı pulu yazırıq. Aşağıda proqram uçota nə yazacağını əvvəlcədən göstərir. «Qalıqları yaz» basırıq.",
          "Пишем остаток из выписки банка и деньги в кассе. Ниже программа заранее показывает, что запишет в учёт. Нажимаем «Записать остатки».",
          "We type the balance from the bank statement and the money in the cash desk. Below, the program shows beforehand what it will write in the books. We press Write the balances."),
        do: async (p, l, h) => { await type(p, h, `${tid("opening-money")} [data-testid^='bank-'][data-testid$='-sum'] >> nth=0`, "24000", 0.2); await type(p, h, tid("cash-sum"), "350", 0.36); await h.holdUntil(0.48); await show(p, h, tid("opening-writes")); await h.holdUntil(0.88); await press(p, h, tid("opening-post")); },
      },
      {
        ready: tid("opening-state"),
        voice: v("Sonra borclar. Ödəmədiyimiz hər qaimə ayrıca yazılır: kimindir, nömrəsi, tarixi və nə qədər qalıb. ƏDV-ni proqram özü ayırır.",
          "Потом долги. Каждую неоплаченную накладную записываем отдельно: чья она, номер, дата и сколько осталось. НДС программа выделяет сама.",
          "Then the debts. Every unpaid invoice is written separately. We find the supplier by name and choose it, then type what stands on the invoice: its number, its date and how much we still have to pay. The program works out the VAT itself."),
        do: async (p, l, h) => {
          await press(p, h, tid("opening-back")); await waitFor(p, tid("open-suppliers")); await press(p, h, tid("open-suppliers")); await waitFor(p, tid("add-debt")); await press(p, h, tid("add-debt"));
          await type(p, h, tid("document-counterparty"), "Kofe", 0.4); await waitFor(p, tid("counterparty-results"), 5000); await press(p, h, `${tid("counterparty-results")} :text('Kofe İdxal MMC') >> nth=0`);
          await type(p, h, tid("debt-number"), "214", 0.62); await p.locator(tid("debt-date")).fill(`${LAST}-18`).catch(() => missing("debt-date")); await type(p, h, tid("debt-amount"), "3540", 0.86); await h.holdUntil(0.96);
        },
      },
      {
        voice: v("Üç min beş yüz qırx manatın içində beş yüz qırx manat ƏDV var. Qaiməni ödədiyimiz ay bu ƏDV əvəzləşməyə özü düşəcək. Yazırıq. Çox qaimə varsa, onları Excel faylı ilə birdəfəyə yükləmək olar.",
          "В трёх тысячах пятистах сорока манатах — пятьсот сорок манатов НДС. В месяц, когда мы оплатим накладную, этот НДС сам попадёт в зачёт. Записываем. Если накладных много, их можно загрузить разом файлом Excel.",
          "Three thousand five hundred forty manats hold five hundred forty manats of VAT. In the month we pay the invoice, this VAT comes into the offset by itself. We write it. If there are many invoices, they can be loaded at once from an Excel file."),
        do: async (p, l, h) => { await show(p, h, tid("debt-vat")); await h.holdUntil(0.3); await show(p, h, tid("writes-vat")); await h.holdUntil(0.56); await press(p, h, tid("debt-done")); await press(p, h, tid("opening-post")); await waitFor(p, tid("opening-state")); await h.holdUntil(0.76); await top(p); await show(p, h, tid("open-file")); await h.holdUntil(0.95); },
      },
      {
        voice: v("İkinci addım yoxlamadır. Köhnə proqramdan dövriyyə-saldo cədvəlini götürüb rəqəmlərini yanına yazırıq. Düz gələn sətir yaşıl olur, fərq varsa, nə qədər olduğu görünür.",
          "Второй шаг — сверка. Берём из прежней программы оборотно-сальдовую ведомость и пишем её цифры рядом. Совпавшая строка становится зелёной, а если есть разница, видно какая.",
          "The second step is the check. We take the trial balance from the previous program and type its figures beside ours. A row that agrees turns green; if there is a difference, it says how much."),
        do: async (p, l, h) => {
          await top(p); await press(p, h, tid("opening-back")); await waitFor(p, tid("step-check")); await press(p, h, tid("step-check")); await waitFor(p, tid("check-list")); await h.holdUntil(0.34);
          await type(p, h, tid("check-old-221.01"), "350", 0.42); await type(p, h, tid("check-old-223.01"), "24000", 0.56); await type(p, h, tid("check-old-241.03"), "540", 0.7); await type(p, h, tid("check-old-531.01"), "3540", 0.86); await p.locator(tid("check-old-531.01")).blur().catch(() => {}); await h.holdUntil(0.94);
        },
      },
      {
        voice: v("Hamısı düz gəlir, baş mühasib imzalayır: «Qalıqlar yoxlanıb». Sonra qalığı dəyişsəniz, imza götürülür və yenidən yoxlayırsınız.",
          "Всё сходится, и главный бухгалтер подписывает: «Остатки проверены». Если потом изменить остаток, подпись снимется и проверять придётся заново.",
          "Everything agrees, and the chief accountant signs: Balances checked. If a balance is changed later, the signature is taken away and the check is made again."),
        do: async (p, l, h) => { await top(p); await show(p, h, tid("check-agreement")); await h.holdUntil(0.3); await press(p, h, tid("check-sign")); await waitFor(p, tid("check-signed")); await h.holdUntil(0.62); await show(p, h, tid("check-signed")); await h.holdUntil(0.92); await press(p, h, tid("check-next")); },
      },
      {
        ready: tid("start-press"),
        voice: v("Üçüncü addım başlamaqdır. Bu düyməyə qədər proqram sınaq rejimindədir: sınaq sənədlərini silmək olar. Başlayandan sonra hamısını birdən silmək olmayacaq, ona görə tələsməyin.",
          "Третий шаг — начало работы. До этой кнопки программа в пробном режиме: пробные документы можно стереть. После начала стереть всё разом уже нельзя, поэтому не спешите.",
          "The third step is to begin. Until this button the program is on trial: trial documents can be erased. After it, everything cannot be erased at once any more, so take your time."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await show(p, h, tid("start-fates")); await h.holdUntil(0.58); await show(p, h, tid("start-note")); await h.holdUntil(0.76); await press(p, h, tid("start-press")); await press(p, h, tid("start-yes")); },
      },
      {
        ready: tid("start-working"),
        voice: v("Hazırdır, uçot başladı. Bundan sonra hər gün üç iş var: mal gəldi, mal satdıq, pul gəldi və ya getdi.",
          "Готово, учёт начался. Дальше каждый день три дела: товар пришёл, товар продали, деньги пришли или ушли.",
          "Done, the books have begun. From here every day has three things: goods came, goods were sold, money came or went."),
        do: async (p, l, h) => { await h.holdUntil(0.4); await h.moveTo([tid("work-receipt")]); await h.holdUntil(0.6); await h.moveTo([tid("work-sale")]); await h.holdUntil(0.78); await h.moveTo([tid("work-bank")]); await h.holdUntil(0.96); },
      },
    ],
  },

  // ── Money: what came, what went ───────────────────────────────────────────
  "accounting-bank": {
    route: "/accounting/bank", title: v("Pul gəldi, pul getdi", "Деньги пришли, деньги ушли", "Money In, Money Out"),
    posterAfterScene: 2,
    scenes: [
      {
        ready: tid("money-total"),
        voice: v("Bankdakı pulun uçotu burada aparılır. Yuxarıda bu gün hesablarda nə qədər pul olduğu yazılıb, aşağıda isə günlər: hər gün nə gəlib, nə gedib və axşama nə qalıb.",
          "Здесь ведут учёт денег в банке. Вверху — сколько сегодня на счетах, ниже — дни: сколько пришло, сколько ушло и сколько осталось к вечеру.",
          "This is where the money in the bank is kept. At the top is how much there is today; below are the days: what came, what went, and what was left by the evening."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.moveTo([tid("money-total")]); await h.holdUntil(0.6); await show(p, h, "[data-testid^='money-day-'] >> nth=0"); await h.holdUntil(0.92); },
      },
      {
        voice: v("Yanda iki siyahı var: kim bizə borcludur və biz kimə borcluyuq. Dəniz Otel bir min iki yüz doxsan bir manat ödədi. Onun qarşısında «Pul gəldi» basırıq.",
          "Рядом два списка: кто должен нам и кому должны мы. Дениз Отель заплатил тысячу двести девяносто один манат. Нажимаем напротив него «Деньги пришли».",
          "Beside are two lists: who owes us and whom we owe. Deniz Otel has paid one thousand two hundred ninety-one manats. We press Money came in beside its name."),
        do: async (p, l, h) => { await show(p, h, tid("debts-customer")); await h.holdUntil(0.34); await h.moveTo([tid("debts-supplier")]); await h.holdUntil(0.5); await show(p, h, OWES("Dəniz Otel")); await h.holdUntil(0.88); await press(p, h, `${OWES("Dəniz Otel")} a`); },
      },
      {
        ready: tid("payment-amount"),
        voice: v("Məbləği yazırıq. Proqram dərhal göstərir, bu pul hansı qaiməni bağlayır. Borcdan artıq gəlsə, artığı avans olur.",
          "Пишем сумму. Программа сразу показывает, какую накладную закрывают эти деньги. Если придёт больше долга, лишнее станет авансом.",
          "We type the sum. The program shows at once which invoice this money closes. If more comes than is owed, the rest becomes an advance."),
        do: async (p, l, h) => { await type(p, h, tid("payment-amount"), "1291,51", 0.3); await h.holdUntil(0.5); await show(p, h, "[data-testid^='invoice-'] >> nth=0"); await h.holdUntil(0.92); },
      },
      {
        voice: v("Qaimədə on səkkiz faiz ƏDV varsa, bunu seçirik. Sağda ödəniş sənədi özü yazılır, altında isə nəyin dəyişəcəyi: borc sıfır olacaq, hesabda pul artacaq.",
          "Если в накладной НДС восемнадцать процентов, выбираем его. Справа сам собой пишется платёжный документ, под ним видно, что изменится: долг станет нулём, денег на счёте прибавится.",
          "If the invoice has eighteen percent VAT, we choose it. On the right the payment document writes itself, and below is what will change: the debt becomes zero, the account grows."),
        do: async (p, l, h) => { await press(p, h, tid("vat-vat18")); await h.holdUntil(0.4); await h.moveTo([tid("payment-paper")]); await h.holdUntil(0.68); await show(p, h, tid("payment-change")); await h.holdUntil(0.94); },
      },
      {
        voice: v("«Yoxlamaya keç». Kim ödəyib, nəyə görə, nə qədər — hamısı bir vərəqdədir. Səhv varsa, yanındakı «Dəyiş» düzəldir. «Keçir» basırıq.",
          "«К проверке». Кто заплатил, за что и сколько — всё на одном листе. Если есть ошибка, её исправляет «Изменить» рядом. Нажимаем «Провести».",
          "Go to the check. Who paid, for what and how much is all on one sheet. If something is wrong, Change beside it corrects it. We press Post."),
        do: async (p, l, h) => { await press(p, h, tid("payment-next")); await waitFor(p, tid("payment-facts")); await h.holdUntil(0.28); await h.moveTo([tid("fact-for")]); await h.holdUntil(0.58); await h.moveTo([`${tid("fact-sum")} button`, tid("fact-sum")]); await h.holdUntil(0.88); await press(p, h, tid("payment-post")); },
      },
      {
        ready: tid("payment-done"),
        voice: v("Pul yazıldı, borc bağlandı. Proqram bankda heç nə köçürmür: o, yalnız uçota yazır. Köçürməni əvvəlki kimi internet-bankdan edirsiniz.",
          "Деньги записаны, долг закрыт. Программа ничего не переводит в банке: она только ведёт учёт. Сам перевод вы делаете, как раньше, в интернет-банке.",
          "The money is written, the debt is closed. The program moves nothing in the bank; it only keeps the books. You make the transfer in your online bank, as before."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.12); await h.moveTo([tid("payment-done")]); await h.holdUntil(0.4); await show(p, h, tid("payment-repaid")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Təchizatçıya ödəniş də belədir: «Pul göndərdik», sonra kimə. Kassadakı nağd pul üçün ayrıca «Kassa» bölməsi var, orada addımlar eynidir.",
          "Платёж поставщику — так же: «Деньги ушли», потом кому. Для наличных есть отдельный раздел «Касса», шаги там те же.",
          "Paying a supplier works the same way: Money went out, then to whom. Cash has its own section, and the steps there are the same."),
        do: async (p, l, h) => { await press(p, h, tid("back-to-journal")); await waitFor(p, tid("new-out")); await h.holdUntil(0.3); await show(p, h, tid("new-out")); await h.holdUntil(0.95); },
      },
    ],
  },

  // ── The bank's file ───────────────────────────────────────────────────────
  "accounting-statement": {
    route: "/accounting/bank/statement", title: v("Bank çıxarışını yüklə", "Загрузить выписку банка", "Load the Bank Statement"),
    posterAfterScene: 3,
    scenes: [
      {
        ready: tid("statement-drop"),
        voice: v("Ödənişləri bir-bir yazmaq vacib deyil. İnternet-bankdan çıxarışı fayl kimi endirin və bura atın. Excel və ya mühasibat üçün fayl olar.",
          "Вписывать платежи по одному не обязательно. Скачайте в интернет-банке выписку файлом и перетащите её сюда. Подойдёт Excel или файл для бухгалтерии.",
          "You do not have to type payments one by one. Download the statement from your online bank as a file and drop it here. Excel or an accounting file will do."),
        do: async (p, l, h) => { await h.holdUntil(0.35); await h.moveTo([tid("statement-drop")]); await h.holdUntil(0.8); await file(p, h, tid("statement-choose"), "input[type=file]", `${FILES}/bank-cixarisi.csv`); await waitFor(p, `${tid("statement-ask-account")}, ${tid("statement-shelves")}`); },
      },
      {
        voice: v("Bir neçə hesabınız varsa, proqram çıxarışın hansına aid olduğunu soruşur. Seçirik, fayl oxunur.",
          "Если счетов несколько, программа спросит, чья это выписка. Выбираем, и файл прочитан.",
          "If you have several accounts, the program asks which one the statement belongs to. We choose, and the file is read."),
        do: async (p, l, h) => { await h.holdUntil(0.45); if (await visible(p, tid("statement-ask-account"))) await press(p, h, "[data-testid^='statement-account-']:has-text('Nümunə Bank')"); await waitFor(p, tid("statement-shelves")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Dörd əməliyyat var. Üçünü proqram özü başa düşdü: kimdəndir və hansı borcu bağlayır. Biri sual qalıb: bank dörd manat əlli qəpik haqq tutub.",
          "Операций четыре. Три программа поняла сама: от кого деньги и какой долг они закрывают. Одна осталась вопросом: банк снял четыре маната пятьдесят копеек комиссии.",
          "There are four operations. Three the program understood itself: who paid and which debt it closes. One is left as a question: the bank took a fee of four manats fifty."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.14); await h.moveTo([tid("shelf-ready")]); await h.holdUntil(0.4); await show(p, h, LINE("Dəniz Otel")); await h.holdUntil(0.72); await show(p, h, "[data-testid^='question-'] >> nth=0"); await h.holdUntil(0.95); },
      },
      {
        voice: v("ƏDV-ni bank bilmir, ona görə bunu siz seçirsiniz: hamısında on səkkiz faiz. Alıcıların ƏDV-sini büdcəyə hesablamaq üçün düyməni açırıq.",
          "НДС банк не знает, поэтому его выбираете вы: во всех восемнадцать процентов. Чтобы НДС покупателей начислился в бюджет, включаем переключатель.",
          "The bank does not know the VAT, so you choose it: eighteen percent in all of them. To charge the buyers' VAT to the budget, we turn the switch on."),
        do: async (p, l, h) => { await show(p, h, tid("statement-vat")); await h.holdUntil(0.36); await press(p, h, tid("all-vat18")); await h.holdUntil(0.74); await press(p, h, `${tid("statement-vat-due")}`); await h.holdUntil(0.95); },
      },
      {
        voice: v("«Ödənişləri yaz» basırıq. Üç ödəniş bir dəfəyə yazıldı, borclar bağlandı. Eyni faylı ikinci dəfə atsanız, heç nə təkrarlanmayacaq.",
          "Нажимаем «Записать платежи». Три платежа записаны разом, долги закрыты. Если бросить тот же файл ещё раз, ничего не повторится.",
          "We press Write the payments. Three payments are written at once and the debts are closed. Drop the same file again, and nothing is repeated."),
        do: async (p, l, h) => { await press(p, h, tid("statement-write")); await h.holdUntil(0.45); await top(p); await h.sleep(600); await h.moveTo([tid("shelf-done")]); await h.holdUntil(0.95); },
      },
      {
        voice: v("Aşağıda bankla tutuşdurma durur: bankda nə qədər qalıb və proqramda nə qədər olacaq. Rəqəmlər eynidirsə, heç nə unudulmayıb.",
          "Ниже — сверка с банком: сколько осталось в банке и сколько будет в программе. Если цифры равны, ничего не забыто.",
          "Below is the comparison with the bank: how much is left in the bank and how much the program will have. If the figures are the same, nothing was forgotten."),
        do: async (p, l, h) => { await show(p, h, tid("statement-meets")); await h.holdUntil(0.95); },
      },
    ],
  },

  // ── Debts: who owes us, whom we owe, and the act two sides sign ────────────
  "accounting-debts": {
    route: "/accounting/reports/debts", title: v("Debitor və kreditor borcları", "Дебиторская и кредиторская задолженность", "Receivables and Payables"),
    posterAfterScene: 2,
    scenes: [
      {
        ready: tid("debts-figures"),
        voice: v("Bu səhifə debitor borclarını göstərir: bizə kim borcludur. Cəmi üç min yeddi yüz doxsan altı manat. Bunun iki min altı yüz əlli beş manatının vaxtı artıq keçib.",
          "Эта страница показывает дебиторскую задолженность: кто нам должен. Всего три тысячи семьсот девяносто шесть манатов. Из них у двух тысяч шестисот пятидесяти пяти срок уже прошёл.",
          "This page shows the accounts receivable: who owes us. Three thousand seven hundred ninety-six manats in all, and two thousand six hundred fifty-five of them are already late."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.moveTo([tid("debts-whole")]); await h.holdUntil(0.62); await h.moveTo([tid("debts-late")]); await h.holdUntil(0.94); },
      },
      {
        voice: v("Sütunlar borcun nə qədər gecikdiyini göstərir: bir həftəyə qədər, iki həftəyə qədər, bir aya qədər. Borc sağa getdikcə, onu almaq çətinləşir.",
          "Столбцы показывают, насколько опаздывает долг: до недели, до двух, до месяца. Чем правее долг, тем труднее его получить.",
          "The columns show how late the debt is: up to a week, two weeks, a month. The further right it stands, the harder it is to collect."),
        do: async (p, l, h) => { await show(p, h, tid("debts-ages")); await h.holdUntil(0.34); await h.moveTo([tid("debts-age-0")]); await h.holdUntil(0.5); await h.moveTo([tid("debts-age-1")]); await h.holdUntil(0.66); await h.moveTo([tid("debts-age-2")]); await h.holdUntil(0.94); },
      },
      {
        voice: v("«Kimə zəng edək?» — yalnız gecikənlər qalır, telefonları ilə birlikdə. Zəng etdiniz, pul gəldi — «Ödənişi qəbul et» həmin alıcının ödənişini açır.",
          "«Кому позвонить?» — остаются только опоздавшие, вместе с телефонами. Позвонили, деньги пришли — «Принять оплату» открывает платёж этого покупателя.",
          "Whom to call: only the late ones remain, with their telephones. You called and the money came: Take the payment opens a payment of that customer."),
        do: async (p, l, h) => { await top(p); await press(p, h, tid("debts-call")); await h.holdUntil(0.4); await show(p, h, `${DEBTOR("Bağ Restoranı")} [data-testid^='debts-phone-']`); await h.holdUntil(0.72); await show(p, h, `${DEBTOR("Bağ Restoranı")} [data-testid^='debts-phone-'] ~ a`); await h.holdUntil(0.95); },
      },
      {
        voice: v("Bütün siyahıya qayıdırıq və alıcının adına basırıq: hansı qaimə ödənilməyib, ödəniş günü nə vaxt idi və neçə gün gecikir.",
          "Возвращаемся к полному списку и нажимаем на имя покупателя: какая накладная не оплачена, какой был срок и на сколько дней он прошёл.",
          "We go back to the whole list and press the customer's name: which invoice is not paid, when it was due and how many days late it is."),
        do: async (p, l, h) => { await press(p, h, tid("debts-all")); await h.holdUntil(0.3); await press(p, h, `${DEBTOR("Bağ Restoranı")} button >> nth=0`); await h.holdUntil(0.5); await show(p, h, "[data-testid^='debts-paper-'] >> nth=0"); await h.holdUntil(0.95); },
      },
      {
        voice: v("«Biz borcluyuq» eyni səhifəni o biri tərəfdən göstərir: hansı təchizatçıya, hansı qaimə üzrə və nə vaxta qədər ödəməliyik.",
          "«Мы должны» показывает то же с другой стороны: какому поставщику, по какой накладной и до какого дня надо заплатить.",
          "We owe shows the same from the other side: which supplier, for which invoice and by which day we have to pay."),
        do: async (p, l, h) => { await top(p); await press(p, h, tid("debts-side-supplier")); await waitFor(p, tid("debts-supplier")); await h.holdUntil(0.45); await press(p, h, `${DEBTOR("Kofe İdxal")} button >> nth=0`); await h.holdUntil(0.66); await show(p, h, "[data-testid^='debts-paper-'] >> nth=0"); await h.holdUntil(0.95); },
      },
      {
        voice: v("İl sonunda iki şirkət borcu tutuşdurub akt imzalayır. Üzləşmə aktında alıcını seçirik: əvvəldə nə qədər idi, nə qədər mal verdik, nə qədər ödədi və nə qaldı.",
          "В конце года две компании сверяют долг и подписывают акт. В акте сверки выбираем покупателя: сколько было вначале, сколько товара отдали, сколько он оплатил и что осталось.",
          "At the end of the year two companies compare the debt and sign an act. We choose the customer: how much there was, how much we delivered, how much was paid and what is left."),
        do: async (p, l, h) => { await open(p, "/accounting/reconciliations/new"); await waitFor(p, tid("party-pick")); await h.holdUntil(0.4); await press(p, h, `${tid("party-pick")} button:has-text('Sahil Kafe') >> nth=0`); await waitFor(p, tid("act-flow")); await show(p, h, tid("act-flow")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Onların rəqəmi fərqlidirsə, onu yazırıq: proqram fərqi göstərir, akt isə hər iki rəqəmlə çap olunur. Akt borcu dəyişmir, o, yalnız tutuşdurmaqdır.",
          "Если их цифра другая, пишем её: программа покажет разницу, а акт напечатается с обеими цифрами. Долг акт не меняет, это только сверка.",
          "If their figure is different, we type it: the program shows the difference and the act is printed with both. The act does not change the debt, it only compares."),
        do: async (p, l, h) => { await type(p, h, tid("act-theirs"), "1200", 0.24); await h.holdUntil(0.34); await show(p, h, tid("act-difference")); await h.holdUntil(0.6); await show(p, h, tid("act-paper")); await h.holdUntil(0.95); },
      },
      {
        voice: v("«Aktı saxla», sonra möhürlü və ya möhürsüz PDF. Çap edib qarşı tərəfə göndərirsiniz.",
          "«Сохранить акт», потом PDF с печатью или без. Печатаете и отправляете другой стороне.",
          "Save the act, then a PDF with the stamp or without. You print it and send it to the other side."),
        do: async (p, l, h) => { await press(p, h, tid("act-save")); await h.sleep(1200); await h.holdUntil(0.5); await show(p, h, tid("print-stamped")); await h.holdUntil(0.7); await h.moveTo([tid("print-plain")]); await h.holdUntil(0.95); },
      },
    ],
  },

  // ── VAT of a month ────────────────────────────────────────────────────────
  "accounting-vat": {
    route: `/accounting/vat?month=${LAST}`, title: v("Ayın ƏDV-si", "НДС за месяц", "VAT of the Month"),
    posterAfterScene: 1,
    scenes: [
      {
        ready: tid("vat-equation"),
        voice: v("Bu ay büdcəyə nə qədər ƏDV ödəyəcəyik? Cavab bir sətirdədir: ötən aydan qalan, üstəgəl satışdan hesablanan, çıx əvəzləşdirdiyimiz. Axırda ödəniləcək məbləğ.",
          "Сколько НДС мы заплатим в бюджет за этот месяц? Ответ в одной строке: осталось с прошлого месяца, плюс начислено с продаж, минус зачтено. В конце — сумма к уплате.",
          "How much VAT will we pay to the budget for this month? The answer is one line: what was left from last month, plus what sales charged, minus what we offset. At the end is the sum to pay."),
        do: async (p, l, h) => { await h.holdUntil(0.4); await h.moveTo([tid("sum-opening")]); await h.holdUntil(0.55); await h.moveTo([tid("sum-charged")]); await h.holdUntil(0.7); await h.moveTo([tid("sum-taken")]); await h.holdUntil(0.85); await h.moveTo([tid("sum-due")]); await h.holdUntil(0.96); },
      },
      {
        voice: v("Əvəzləşdirmək o deməkdir ki, təchizatçıya ödədiyiniz ƏDV büdcəyə borcunuzdan çıxılır. Bunun bir şərti var: qaimənin pulu bankla ödənilməlidir. Siyahını proqram özü yığıb.",
          "Зачесть — значит вычесть из долга бюджету тот НДС, что вы заплатили поставщику. Условие одно: накладная оплачена через банк. Список программа собрала сама.",
          "To offset means to take the VAT you paid a supplier off what you owe the budget. There is one condition: the invoice was paid through the bank. The program has made the list itself."),
        do: async (p, l, h) => { await show(p, h, tid("vat-offset")); await h.holdUntil(0.45); await h.moveTo(["[data-testid^='vat-line-'] >> nth=0"]); await h.holdUntil(0.75); await h.moveTo(["[data-testid^='vat-line-'] >> nth=1"]); await h.holdUntil(0.95); },
      },
      {
        voice: v("Bəs qalan qaimələr? Onlar burada gözləyir: pulunu hələ ödəməmisiniz. Bu gün «Ödə» bassanız, ƏDV-si gələn ay əvəzləşəcək.",
          "А остальные накладные? Они ждут здесь: вы их ещё не оплатили. Оплатите сегодня, и их НДС зачтётся в следующем месяце.",
          "And the other invoices? They wait here: you have not paid them yet. Pay today, and their VAT is offset next month."),
        do: async (p, l, h) => { await press(p, h, tid("vat-show-waits")); await waitFor(p, tid("vat-waiting-list")); await h.holdUntil(0.4); await show(p, h, WAITS("Çay Evi")); await h.holdUntil(0.66); await h.moveTo([`${WAITS("Kofe İdxal")} a`, WAITS("Kofe İdxal")]); await h.holdUntil(0.95); },
      },
      {
        voice: v("Siyahı düzdürsə, «Əvəzləşdirməni keçir» basırıq. Sənəd ayın son günü ilə yazılır, ayın yanında isə «keçirilib» sözü görünür.",
          "Если список верный, нажимаем «Провести зачёт». Документ записывается последним днём месяца, а у месяца появляется слово «проведён».",
          "If the list is right, we press Post the offset. The document is dated the last day of the month, and the month is now marked as posted."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await press(p, h, tid("vat-post")); await waitFor(p, tid("vat-done")); await h.holdUntil(0.62); await top(p); await h.sleep(500); await h.moveTo([tid(`month-${LAST}`)]); await h.holdUntil(0.95); },
      },
      {
        voice: v("«Rəqəmlər haradandır?» hər rəqəmin mühasibat hesabını göstərir. Bəyannaməni proqram göndərmir: rəqəmləri buradan götürüb portalda özünüz yazırsınız.",
          "«Откуда цифры?» показывает счёт учёта у каждой цифры. Декларацию программа не отправляет: цифры берёте отсюда и вписываете на портале сами.",
          "Where are the figures from shows the account behind each one. The program does not send the return: you take the figures from here and enter them on the portal yourself."),
        do: async (p, l, h) => { await show(p, h, tid("vat-sources")); await h.holdUntil(0.5); await h.moveTo([tid("vat-source-due")]); await h.holdUntil(0.95); },
      },
    ],
  },

  // ── What a document wrote ─────────────────────────────────────────────────
  "accounting-entries": {
    route: "/accounting/bank", title: v("Sənəd uçotda nə yazıb?", "Что документ записал в учёт?", "What Did the Document Write?"),
    posterAfterScene: 2,
    scenes: [
      {
        ready: tid("money-feed"),
        voice: v("Mühasib yazılışları əl ilə yazmır: onları sənədlər yazır. Hər sənəddən onun nə yazdığını açmaq olar. Bağ Restoranının ödənişini açırıq.",
          "Проводки бухгалтер руками не пишет: их пишут документы. Из любого документа можно открыть, что он записал. Открываем оплату Баг Рестораны.",
          "The accountant does not type the entries: the documents write them. From any document you can open what it wrote. We open the payment from Bagh Restaurant."),
        do: async (p, l, h) => { await h.holdUntil(0.6); await show(p, h, ROW("Bağ Restoranı")); await h.holdUntil(0.92); await press(p, h, ROW("Bağ Restoranı")); },
      },
      {
        ready: tid("document-entries"),
        voice: v("«Uçotda nə yazılıb» qısaca deyir: ödəniş və ondan büdcəyə hesablanan ƏDV. «Aç» basırıq.",
          "«Что записано в учёт» говорит коротко: оплата и НДС, начисленный с неё в бюджет. Нажимаем «Открыть».",
          "What was written says it briefly: the payment and the VAT it charged to the budget. We press Open."),
        do: async (p, l, h) => { await show(p, h, tid("document-entries")); await h.holdUntil(0.86); await press(p, h, tid("document-entries")); },
      },
      {
        ready: tid("entry-groups"),
        voice: v("Hər yazılış sözlə də deyilir: alıcının borcu azaldı, bankda pul artdı. Yanında hesablar var: debet iki yüz iyirmi üç, kredit iki yüz on bir.",
          "Каждая проводка сказана и словами: долг покупателя уменьшился, денег в банке прибавилось. Рядом счета: дебет двести двадцать три, кредит двести одиннадцать.",
          "Each entry is also said in words: the buyer owes less, there is more money in the bank. Beside are the accounts: debit two two three, credit two one one."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await h.moveTo([tid("group-receipt.customer")]); await h.holdUntil(0.5); await show(p, h, tid("entry-receipt.customer-1-dt")); await h.holdUntil(0.76); await h.moveTo([tid("entry-receipt.customer-1-ct")]); await h.holdUntil(0.95); },
      },
      {
        voice: v("Sənədlərin yazmadığı şeylər də olur: maaş, faiz, kiçik düzəliş. Onlar üçün «Əl ilə yazılanlar» bölməsi var. Hara və haradan, məbləğ, bir cümlə izah.",
          "Бывает и то, чего документы не пишут: зарплата, проценты, мелкая поправка. Для этого есть «Записи вручную»: куда, откуда, сумма и одна фраза пояснения.",
          "Some things no document writes: wages, interest, a small correction. For them there is Written by hand: where to, where from, the sum and one sentence of explanation."),
        do: async (p, l, h) => { await open(p, "/accounting/operations/new"); await waitFor(p, tid("operation-content")); await h.holdUntil(0.5); await h.moveTo([tid("debit-1")]); await h.holdUntil(0.62); await h.moveTo([tid("credit-1")]); await h.holdUntil(0.74); await h.moveTo([tid("amount-1")]); await h.holdUntil(0.84); await h.moveTo([tid("operation-content")]); await h.holdUntil(0.96); },
      },
      {
        voice: v("Bir şeyi yadda saxlayın: əl ilə yazılan nə anbarı, nə də borc siyahısını dəyişir. Anbarı və borcu yalnız sənədlər dəyişir. Bunu proqram yanda yazır.",
          "Запомните одно: запись вручную не меняет ни склад, ни список долгов. Склад и долги меняют только документы. Программа пишет об этом сбоку.",
          "Remember one thing: a hand-written entry changes neither the stock nor the list of debts. Only documents change those. The program says so at the side."),
        do: async (p, l, h) => { await show(p, h, tid("operation-keeps")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Səhv keçirilmiş sənədi «Sənədi ləğv et» düzəldir. Sənəd öz günündə qalır, onun yazdıqları isə seçdiyiniz gündə geri çıxılır. Beləcə köhnə ay dəyişmir.",
          "Ошибочно проведённый документ исправляет «Отменить документ». Он остаётся в своём дне, а записанное им вычитается днём, который вы выберете. Так старый месяц не меняется.",
          "A document posted by mistake is put right by Reverse a document. It stays on its own day, and what it wrote is taken back on the day you choose. So the old month does not change."),
        do: async (p, l, h) => { await open(p, "/accounting/operations/reversal"); await waitFor(p, tid("find-document")); await h.holdUntil(0.3); await h.moveTo([tid("document-search")]); await h.holdUntil(0.5); await h.moveTo(["[data-testid^='pick-'] >> nth=1"]); await h.holdUntil(0.95); },
      },
    ],
  },

  // ── The month: looked at, closed, and kept from changes ───────────────────
  "accounting-month": {
    route: "/accounting/month", title: v("Ayı bağlayırıq", "Закрываем месяц", "Closing the Month"),
    posterAfterScene: 2,
    scenes: [
      {
        ready: tid("step-check"),
        voice: v("Ay bitdi, onu bağlamaq lazımdır: rəqəmlər daha dəyişməsin. Yuxarıda aylar durur, bağlanmışlar yaşıldır. Hər ay üç addımdır: yoxla, bağla, düzəlişi qadağan et.",
          "Месяц закончился, его нужно закрыть, чтобы цифры больше не менялись. Вверху стоят месяцы, закрытые — зелёные. У каждого три шага: проверить, закрыть, запретить правки.",
          "The month is over and has to be closed, so that its figures change no more. The months stand at the top, the closed ones are green. Each has three steps: check, close, forbid changes."),
        do: async (p, l, h) => { await h.holdUntil(0.34); await h.moveTo([tid(`month-${BEFORE}`)]); await h.holdUntil(0.6); await h.moveTo([tid("step-check")]); await h.holdUntil(0.74); await h.moveTo([tid("step-close")]); await h.holdUntil(0.88); await h.moveTo([tid("step-ban")]); await h.holdUntil(0.96); },
      },
      {
        voice: v("Birinci addımda proqram özü baxır: hamısı keçirilibmi, bank çıxarışla düz gəlirmi, ƏDV əvəzləşdirilibmi. Yaşıl qaydasındadır, narıncı sizi gözləyir.",
          "На первом шаге программа смотрит сама: всё ли проведено, сходится ли банк с выпиской, зачтён ли НДС. Зелёное — в порядке, оранжевое ждёт вас.",
          "At the first step the program looks by itself: is everything posted, does the bank agree with the statement, is the VAT offset. Green is in order, orange is waiting for you."),
        do: async (p, l, h) => { await show(p, h, tid("check-drafts")); await h.holdUntil(0.46); await show(p, h, tid("check-vat")); await h.holdUntil(0.72); await show(p, h, tid("checks-bar")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Məsələn, bir satış keçirilməyib: o, hesablamaya düşmür. Yanındakı düymə məhz həmin sənədi açır. Baxırıq, hər şey doğrudur, «Keçir» basırıq.",
          "Например, одна продажа не проведена: в расчёт она не попадает. Кнопка рядом открывает именно этот документ. Смотрим, всё верно, нажимаем «Провести».",
          "For example, one sale is not posted, so it is not counted. The button beside it opens exactly that document. We look, everything is right, and press Post."),
        do: async (p, l, h) => { await show(p, h, tid("check-number-drafts")); await h.holdUntil(0.44); await press(p, h, tid("check-go-drafts")); await waitFor(p, POST_DRAFT); await h.holdUntil(0.9); await press(p, h, POST_DRAFT); await h.sleep(900); },
      },
      {
        voice: v("Qayıdırıq: bu sətir artıq yaşıldır. Qalanları da belə: hər sətrin öz düyməsi var və o, sizi düzəldiləcək yerə aparır.",
          "Возвращаемся: эта строка уже зелёная. С остальными так же: у каждой строки своя кнопка, и она ведёт туда, где исправляют.",
          "We come back: this row is green now. The others are the same: every row has its own button, and it takes you to where the thing is put right."),
        do: async (p, l, h) => { await open(p, "/accounting/month"); await waitFor(p, tid("check-drafts")); await show(p, h, tid("check-drafts")); await h.holdUntil(0.56); await show(p, h, tid("check-go-money")); await h.holdUntil(0.76); await show(p, h, tid("check-go-vat")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Narıncı sətirlər xəbərdarlıqdır, ayı belə də bağlamaq olar. Yalnız hesabı olmayan sənəd mane olur. «Bağla» basırıq, proqram ayın sənədlərini sıra ilə yenidən hesablayır.",
          "Оранжевые строки — предупреждения, закрыть месяц можно и так. Мешает только документ без счёта. Нажимаем «Закрыть», и программа пересчитывает документы месяца по порядку.",
          "The orange rows are warnings: the month can be closed as it is. Only a document without an account stands in the way. We press Close, and the program counts the month's documents again in their order."),
        do: async (p, l, h) => { await top(p); await show(p, h, tid("month-state")); await h.holdUntil(0.6); await press(p, h, tid("month-run")); await p.locator(`${tid("month-now")} ${tid("month-report")}, ${tid("month-report")}`).first().waitFor({ timeout: 40000 }).catch(() => missing("month-report")); await h.holdUntil(0.96); },
      },
      {
        voice: v("Ay bağlanıb. Üçüncü addım: bu aya kim toxuna bilər? Bəyannamə hələ verilməyibsə, «Yalnız baş mühasib» seçin. Verilibsə, «Heç kim».",
          "Месяц закрыт. Третий шаг: кто ещё может менять этот месяц? Если декларация пока не сдана, выберите «Только главный бухгалтер». Если сдана — «Никто».",
          "The month is closed. The third step: who may still touch it? If the declaration is not filed yet, choose Only the chief accountant. If it is, choose Nobody."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await press(p, h, tid("step-ban")); await waitFor(p, tid("ban-nobody")); await h.holdUntil(0.6); await press(p, h, tid("ban-chief")); await h.holdUntil(0.84); await press(p, h, tid("ban-nobody")); await h.holdUntil(0.96); },
      },
      {
        voice: v("Qadağanı qoyuruq. İndi bu günədək olan sənədi açmaq olar, dəyişmək yox. Yalnız e-qaimənin nömrəsini sonra da yazmaq olar.",
          "Ставим запрет. Теперь документ до этого дня можно открыть, но не изменить. Только номер э-гайме можно вписать и потом.",
          "We set the ban. Now a document up to this day can be opened but not changed. Only the number of an e-invoice can still be written later."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await press(p, h, tid("ban-set")); await waitFor(p, tid("ban-title")); await h.holdUntil(0.5); await show(p, h, tid("ban-title")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Səhvi sonra tapsanız, narahat olmayın: onu yeni ayın sənədi ilə düzəldirlər. Köhnə ayı açmaq da olar, bu barədə ayrıca dərs var.",
          "Нашли ошибку позже — не страшно: её исправляют документом нового месяца. Можно и открыть закрытый месяц, про это отдельный урок.",
          "If you find a mistake later, do not worry: it is corrected by a document of the new month. A closed month can also be opened, and there is a separate lesson about that."),
        do: async (p, l, h) => { await show(p, h, tid("ban-after")); await h.holdUntil(0.95); },
      },
    ],
  },

  // ── A closed month with a mistake in it ──────────────────────────────────
  "accounting-month-open": {
    route: "/accounting/month", title: v("Bağlı ayda səhv tapdıq", "Нашли ошибку в закрытом месяце", "A Mistake in a Closed Month"),
    posterAfterScene: 1,
    scenes: [
      {
        ready: tid(`month-${BEFORE}`),
        voice: v("Bağlı ayda səhv çıxdı: bir mədaxil yazılmayıb. Yuxarıda həmin ayı seçirik. O bağlıdır, sənədlərini dəyişmək qadağandır.",
          "В закрытом месяце нашлась ошибка: не записан один приход. Выбираем этот месяц вверху. Он закрыт, менять его документы запрещено.",
          "A mistake turned up in a closed month: one receipt was not written. We choose that month at the top. It is closed, and its documents may not be changed."),
        do: async (p, l, h) => { await h.holdUntil(0.44); await press(p, h, tid(`month-${BEFORE}`)); await h.sleep(900); await h.holdUntil(0.66); await press(p, h, tid("step-ban")); await waitFor(p, tid("ban-title")); await show(p, h, tid("ban-title")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Ayı açmağa tələsməyin. Sağda daha asan yollar var: qiymət səhvdirsə, düzəliş yazın, sənəd bütövlükdə səhvdirsə, ləğv edin. Hər ikisi yeni ayda yazılır.",
          "Не спешите открывать месяц. Справа есть пути проще: ошибка в цене — запишите корректировку, неверен весь документ — отмените его. И то и другое пишется новым месяцем.",
          "Do not hurry to open the month. On the right there are easier ways: a wrong price takes a correction, a wholly wrong document is cancelled. Both are written in the new month."),
        do: async (p, l, h) => { await press(p, h, tid("ban-open")); await waitFor(p, tid("open-instead")); await h.holdUntil(0.5); await show(p, h, tid("instead-price")); await h.holdUntil(0.72); await show(p, h, tid("instead-whole")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Bizdə isə mal həqiqətən keçən ay gəlib, ona görə açırıq. Proqram nəyi yenidən edəcəyinizi qabaqcadan deyir: hansı ayları bağlamaq və qadağanı qaytarmaq.",
          "А у нас товар действительно пришёл в том месяце, поэтому открываем. Программа заранее говорит, что придётся повторить: какие месяцы закрыть и вернуть запрет.",
          "In our case the goods really came in that month, so we open it. The program says beforehand what will have to be done again: which months to close, and the ban to put back."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.46); await show(p, h, tid("open-again")); await h.holdUntil(0.84); await show(p, h, tid("open-stays")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Səbəbi yazmaq məcburidir: kim, nə vaxt və niyə açıb, bu, burada həmişəlik qalır. Yazırıq və ayı açırıq.",
          "Причину написать обязательно: кто, когда и почему открыл, остаётся здесь навсегда. Пишем и открываем месяц.",
          "The reason is required: who opened it, when and why stays here for good. We write it and open the month."),
        do: async (p, l, h) => { await type(p, h, "#open-reason", l === "ru" ? "Не записан приход от Kofe İdxal" : l === "en" ? "A receipt from Kofe İdxal was not written" : "Kofe İdxal-dan bir mədaxil yazılmayıb", 0.66); await h.holdUntil(0.84); await press(p, h, tid("open-run")); await waitFor(p, tid("month-run")); await h.holdUntil(0.96); },
      },
      {
        voice: v("Ay açıqdır. Qaiməni anbarda öz tarixi ilə yazırsınız, bunun ayrıca dərsi var. Sonra buraya qayıdıb «Bağla» basırıq: proqram qalan sənədləri özü yenidən hesablayır.",
          "Месяц открыт. Накладную вы записываете на складе её датой, про это есть отдельный урок. Потом возвращаемся сюда и нажимаем «Закрыть»: остальные документы программа пересчитает сама.",
          "The month is open. You write the invoice in the warehouse with its own date, and there is a separate lesson about that. Then we come back here and press Close: the program counts the other documents again by itself."),
        do: async (p, l, h) => { await show(p, h, tid("month-state")); await h.holdUntil(0.52); await press(p, h, tid("month-run")); await p.locator(`${tid("month-now")} ${tid("month-report")}`).first().waitFor({ timeout: 40000 }).catch(() => missing("month-report")); await h.holdUntil(0.96); },
      },
      {
        voice: v("Sonda qadağanı geri qoyuruq. Vergi bəyannaməsi artıq göndərilibsə və ƏDV dəyişibsə, dəqiqləşdirilmiş bəyannamə göndərməyi unutmayın.",
          "В конце возвращаем запрет. Если декларация уже отправлена, а НДС изменился, не забудьте отправить уточнённую.",
          "At the end we put the ban back. If the tax declaration has already been filed and the VAT has changed, do not forget to file a corrected one."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await press(p, h, tid("step-ban")); await waitFor(p, tid("ban-set")); await press(p, h, tid("ban-set")); await waitFor(p, tid("ban-title")); await h.holdUntil(0.6); await show(p, h, tid("ban-title")); await h.holdUntil(0.95); },
      },
    ],
  },

  // ── The month beside the previous program ────────────────────────────────
  "accounting-compare": {
    route: "/accounting/month/compare", title: v("Ayı köhnə proqramla tutuşdururuq", "Сверяем месяц с прежней программой", "The Month Beside the Previous Program"),
    posterAfterScene: 1,
    scenes: [
      {
        ready: tid("compare-title"),
        voice: v("Keçidin ilk aylarını iki proqramda aparırlar. Hər ayın sonunda bir sual qalır: rəqəmlər düz gəlirmi? Bu səhifə məhz buna cavab verir.",
          "Первые месяцы перехода ведут в двух программах. В конце каждого остаётся один вопрос: сходятся ли цифры? На него и отвечает эта страница.",
          "The first months of moving over are kept in two programs. At the end of each one question is left: do the figures agree? This page answers it."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.moveTo([tid("compare-month")]); await h.holdUntil(0.58); await show(p, h, tid("compare-row-205.01")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Solda köhnə proqramın rəqəmi, yanında buradakı. Kassanı yazırıq: 850 manat. Düz gəlir. Əl ilə yazmaq istəmirsinizsə, dövriyyə cədvəlini fayl kimi yükləyin.",
          "Слева цифра прежней программы, рядом здешняя. Пишем кассу: 850 манатов. Сходится. Не хотите набирать руками — загрузите оборотную ведомость файлом.",
          "On the left is the figure of the previous program, beside it the one from here. We type the cash: 850 manats. It agrees. If you would rather not type, load the turnover sheet as a file."),
        do: async (p, l, h) => { await h.holdUntil(0.22); await type(p, h, tid("said-221.01-closing"), "850", 0.42); await p.keyboard.press("Tab"); await h.holdUntil(0.6); await show(p, h, tid("compare-rest")); await h.holdUntil(0.76); await top(p); await show(p, h, `label:has(${tid("compare-file")})`); await h.holdUntil(0.95); },
      },
      {
        voice: v("Bir sətir narıncıdır: təchizatçılara borc köhnə proqramda 1180 manat çoxdur. Səbəbi sağda axtarırıq. Şirkət həmin ay kompüter alıb, belə alış isə burada hələ aparılmır.",
          "Одна строка оранжевая: долг поставщикам в прежней программе на 1180 манатов больше. Причину ищем справа. Фирма купила компьютеры, а такие покупки здесь пока не ведутся.",
          "One row is orange: the debt to suppliers is 1180 manats more in the previous program. We look for the reason on the right. The company bought computers that month, and such purchases are not kept here yet."),
        do: async (p, l, h) => { await show(p, h, tid("state-531.01")); await h.holdUntil(0.5); await show(p, h, tid("where-531.01")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Məbləği yazırıq: borcda 1180, ƏDV-də 180. Fərq izah olundu, sətirlər yaşıllaşdı. İzahı olmayan fərqi isə hesabın kartında sənəd-sənəd axtarırlar.",
          "Пишем сумму: в долге 1180, в НДС 180. Разница объяснена, строки позеленели. А необъяснимую разницу ищут в карточке счёта, документ за документом.",
          "We write the sum: 1180 in the debt, 180 in the VAT. The difference is explained and the rows turn green. A difference with no explanation is looked for in the account's card, document by document."),
        do: async (p, l, h) => {
          await press(p, h, tid("outside-531.01")); await type(p, h, `${tid("where-531.01")} input`, "1180", 0.24); await p.keyboard.press("Tab"); await h.sleep(700);
          await press(p, h, tid("outside-241.03")); await type(p, h, `${tid("where-241.03")} input`, "180", 0.48); await p.keyboard.press("Tab"); await h.holdUntil(0.6); await show(p, h, tid("state-531.01")); await h.holdUntil(0.95);
        },
      },
      {
        voice: v("ƏDV bəyannaməsini göndərmisinizsə, gününü və məbləğini burada qeyd edin. Ay sonradan açılsa, proqram bunu xatırladacaq.",
          "Если декларация по НДС отправлена, отметьте здесь день и сумму. Если месяц потом откроют, программа об этом напомнит.",
          "If the VAT declaration has been filed, note its day and its sum here. If the month is opened later, the program will remind you of it."),
        do: async (p, l, h) => { await show(p, h, tid("compare-filing")); await h.holdUntil(0.4); await type(p, h, tid("filing-sum"), "976,35", 0.6); await press(p, h, tid("filing-save")); await waitFor(p, tid("filing-said")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Hamısı düz gəlir, baş mühasib imzalayır. Bundan sonra malı, pulu, borcları və ƏDV-ni yalnız burada aparırsınız. Rəqəm dəyişsə, imza özü götürülür.",
          "Всё сходится, и главный бухгалтер подписывает. Дальше товар, деньги, долги и НДС ведутся только здесь. Если цифра изменится, подпись снимется сама.",
          "Everything agrees, and the chief accountant signs. From now on the goods, the money, the debts and the VAT are kept only here. If a figure changes, the signature is taken off by itself."),
        do: async (p, l, h) => { await show(p, h, tid("compare-sign")); await h.holdUntil(0.26); await press(p, h, tid("sign-run")); await waitFor(p, tid("compare-signed")); await h.holdUntil(0.6); await show(p, h, tid("compare-signed")); await h.holdUntil(0.95); },
      },
    ],
  },

  // ── Twenty questions to the books, in one press ──────────────────────────
  "accounting-express": {
    route: "/accounting/reports/express", title: v("Ekspress-yoxlama: uçotda hər şey qaydasındadırmı?", "Экспресс-проверка: всё ли в порядке в учёте?", "Express Check: Is Everything in Order?"),
    posterAfterScene: 1,
    scenes: [
      {
        ready: tid("express-title"),
        voice: v("Mühasib hər səhər eyni şeyləri yoxlayır: bir sənəd qalmayıb ki, bank düz gəlir, ƏDV yerindədir? Burada bunu proqram edir. «Yoxla» basırıq.",
          "Бухгалтер каждое утро проверяет одно и то же: не остался ли документ, сходится ли банк, на месте ли НДС. Здесь это делает программа. Нажимаем «Проверить».",
          "An accountant checks the same things every morning: is a document left over, does the bank agree, is the VAT in place. Here the program does it. We press Check."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await show(p, h, tid("express-questions")); await h.holdUntil(0.74); await top(p); await press(p, h, tid("express-run")); await waitFor(p, tid("express-count"), 40000); await h.holdUntil(0.96); },
      },
      {
        voice: v("Yuxarıda neçə yerə baxmalı olduğunuz yazılıb. Hər sətir nə tapıldığını adi sözlə deyir və yanında düymə var. Qalanlar yaşıldır, onları saymağa ehtiyac yoxdur.",
          "Вверху написано, в скольких местах посмотреть. Каждая строка простыми словами говорит, что нашлось, и рядом стоит кнопка. Остальное зелёное, перебирать его не нужно.",
          "At the top it says how many places to look at. Every row says in plain words what was found, with a button beside it. The rest is green, and there is no need to go through it."),
        do: async (p, l, h) => { await show(p, h, tid("express-count")); await h.holdUntil(0.36); await show(p, h, FOUND); await h.holdUntil(0.7); await show(p, h, tid("express-fine-show")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Məsələn, nömrəsi yazılmayan e-qaimələr. Düymə məhz onları açır: nömrəni yazırsınız, qayıdıb yenidən yoxlayırsınız.",
          "Например, э-гайме без номера. Кнопка открывает именно их: вписываете номер, возвращаетесь и проверяете снова.",
          "For example, e-invoices without a number. The button opens exactly those: you write the number, come back and check again."),
        do: async (p, l, h) => { await show(p, h, tid("express-eqaime")); await h.holdUntil(0.46); await press(p, h, tid("express-go-eqaime")); await h.sleep(1200); await h.holdUntil(0.95); },
      },
      {
        voice: v("Bunu hər gün əl ilə etmək lazım deyil. «Hər gecə yoxla» açıq olsa, proqram gecə özü yoxlayır və yeni nəsə tapsa, baş mühasibə yazır.",
          "Делать это каждый день руками не нужно. Включите «Проверять каждую ночь»: программа проверит сама и, если найдёт новое, напишет главному бухгалтеру.",
          "There is no need to do this by hand every day. With Check every night on, the program checks by itself and writes to the chief accountant if it finds anything new."),
        do: async (p, l, h) => { await open(p, "/accounting/reports/express"); await waitFor(p, tid("express-nightly")); await h.holdUntil(0.36); await press(p, h, tid("express-nightly")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Bir yoxlama sizə aid deyilsə, «Nəyi yoxlamağı seç» basın və işarəsini götürün. Siyahını bir dəfə qurursunuz, sonra hər səhər bir baxış kifayətdir.",
          "Если какая-то проверка вам не нужна, нажмите «Выбрать, что проверять» и снимите отметку. Настраивается один раз, а потом каждое утро хватает одного взгляда.",
          "If some check does not concern you, press Choose what to check and take its mark off. You set the list once, and then one look every morning is enough."),
        do: async (p, l, h) => { await h.holdUntil(0.16); await press(p, h, tid("express-choose")); await waitFor(p, tid("express-list")); await show(p, h, tid("express-list")); await h.holdUntil(0.6); await show(p, h, tid("express-count")); await h.holdUntil(0.95); },
      },
    ],
  },

  // ── The accountant's reports, asked as questions ──────────────────────────
  "accounting-reports": {
    route: "/accounting/reports", title: v("Hesabatlar: sualı seçin", "Отчёты: выберите вопрос", "Reports: Choose the Question"),
    posterAfterScene: 2,
    scenes: [
      {
        ready: tid("home-asks"),
        voice: v("Hesabatın adını yadda saxlamaq lazım deyil. Hazır plitələr var: debitor borcları, pul hara getdi, hesablarda indi nə var. Altında hesabatın mühasibat adı da yazılıb.",
          "Названия отчётов помнить не нужно. Есть готовые плитки: дебиторская задолженность, куда ушли деньги, что сейчас на счетах. Под каждым стоит и бухгалтерское название отчёта.",
          "There is no need to remember what a report is called. There are ready tiles: accounts receivable, where the money went, what is on the accounts now. Under each is the report's accounting name."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.moveTo([tid("ask-debts")]); await h.holdUntil(0.46); await h.moveTo([tid("ask-money")]); await h.holdUntil(0.62); await show(p, h, tid("ask-balance")); await h.holdUntil(0.92); await press(p, h, tid("ask-balance")); },
      },
      {
        ready: tid("ledger-widgets"),
        voice: v("«Hesablarda indi nə var». Yuxarıda dörd rəqəm: pul, anbardakı mal, bizə borclu olanlar və bizim borcumuz. Dövrü bir düyməyə basmaqla dəyişirik, keçən ayı seçək.",
          "«Что сейчас на счетах». Вверху четыре цифры: деньги, товар на складе, долги нам и наши долги. Период меняется одной кнопкой, выберем прошлый месяц.",
          "What is on the accounts now. At the top are four figures: money, goods in the warehouse, what is owed to us and what we owe. The period changes with one press; let us take last month."),
        do: async (p, l, h) => { await h.holdUntil(0.24); await h.moveTo([tid("widget-cash")]); await h.holdUntil(0.38); await h.moveTo([tid("widget-goods")]); await h.holdUntil(0.5); await h.moveTo([tid("widget-owe")]); await h.holdUntil(0.84); await press(p, h, tid("period-before")); await h.holdUntil(0.96); },
      },
      {
        voice: v("Aşağıda hər hesab bir sətirdir: əvvəl nə qədər idi, nə qədər artdı, nə qədər azaldı və nə qaldı. Yanında adı sadə sözlə yazılıb.",
          "Ниже каждый счёт — одна строка: сколько было вначале, на сколько выросло, на сколько уменьшилось и что осталось. Рядом его название простыми словами.",
          "Below, every account is one row: how much there was, how much it grew, how much it fell and what is left. Beside it is its name in plain words."),
        do: async (p, l, h) => { await show(p, h, tid("account-211.01")); await h.holdUntil(0.4); await h.moveTo([tid("figure-211.01-open")]); await h.holdUntil(0.55); await h.moveTo([tid("figure-211.01-up")]); await h.holdUntil(0.7); await h.moveTo([tid("figure-211.01-close")]); await h.holdUntil(0.95); },
      },
      {
        voice: v("Rəqəm haradandır? Hesabın adına basırıq və üç yol açılır. «Nədən ibarətdir» seçirik: bu borc hansı alıcılarındır.",
          "Откуда цифра? Нажимаем на название счёта, открываются три пути. Выбираем «Из чего состоит»: чей это долг.",
          "Where does the figure come from? We press the account's name and three ways open. We choose What it is made of: whose debt it is."),
        do: async (p, l, h) => { await h.holdUntil(0.24); await press(p, h, tid("account-211.01-open")); await waitFor(p, tid("report-drill")); await h.holdUntil(0.84); await press(p, h, tid("drill-account")); },
      },
      {
        ready: tid("account-parts"),
        voice: v("Hər alıcı ayrıca durur. Geri qayıtsanız, seçdiyiniz ay və təşkilat yerində qalır.",
          "Каждый покупатель отдельно. Если вернуться назад, выбранный месяц и организация останутся на месте.",
          "Every customer stands separately. If you go back, the month and the organization you chose are still there."),
        do: async (p, l, h) => { await h.holdUntil(0.34); await show(p, h, tid("account-parts")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Bir də «Pul hara getdi?»: dövrün əvvəlində nə qədər idi, haradan gəldi, hara getdi. Maddəyə basanda onun bütün ödənişləri açılır.",
          "И ещё «Куда ушли деньги?»: сколько было вначале, откуда пришло и куда ушло. Нажмёте на статью — откроются все её платежи.",
          "And one more: Where did the money go? How much there was at the start, where it came from and where it went. Press an item and all its payments open."),
        do: async (p, l, h) => { await open(p, "/accounting/reports/money"); await waitFor(p, tid("money-line")); await press(p, h, tid("period-before")); await h.holdUntil(0.44); await show(p, h, tid("money-line")); await h.holdUntil(0.62); await press(p, h, "[data-testid^='money-in-supplied'] >> nth=0"); await waitFor(p, tid("money-article"), 5000); await show(p, h, tid("money-article")); await h.holdUntil(0.96); },
      },
      {
        voice: v("Səhifənin sonunda proqram özünü yoxlayır: debet kreditlə, anbar uçotla düz gəlirmi? Yaşıldırsa, rəqəmlərə inanmaq olar.",
          "В конце страницы программа проверяет себя: сходится ли дебет с кредитом, склад с учётом? Если зелёное, цифрам можно верить.",
          "At the end of the page the program checks itself: does debit agree with credit, the warehouse with the books? If it is green, the figures can be trusted."),
        do: async (p, l, h) => { await open(p, "/accounting/reports"); await waitFor(p, tid("home-agrees")); await show(p, h, tid("home-agrees")); await h.holdUntil(0.4); await h.moveTo([tid("agrees-sides")]); await h.holdUntil(0.66); await h.moveTo([tid("agrees-stock")]); await h.holdUntil(0.95); },
      },
    ],
  },

  // ── Goods received by the supplier's own e-qaimə ──────────────────────────
  "accounting-receive": {
    route: "/warehouse/eqaime", title: v("Malı e-qaimə ilə qəbul edirik", "Принимаем товар по e-qaimə", "Receiving Goods by the e-Invoice"),
    posterAfterScene: 4,
    scenes: [
      {
        ready: tid("eqaime-rows"),
        voice: v("Təchizatçı malı gətirib və e-qaiməsini göndərib. Qaimə artıq proqramdadır, onu əl ilə köçürmək lazım deyil. Mal gözləyən qaimələr burada durur, «Anbara qəbul et» basırıq.",
          "Поставщик привёз товар и прислал э-гайме. Накладная уже в программе, переписывать её руками не нужно. Накладные, по которым ждём товар, стоят здесь, нажимаем «Принять на склад».",
          "The supplier has brought the goods and sent an e-invoice. The invoice is already in the program and need not be copied by hand. Invoices waiting for goods stand here; we press Receive."),
        do: async (p, l, h) => { await h.holdUntil(0.4); await show(p, h, BILL("Kofe İdxal")); await h.holdUntil(0.88); await press(p, h, `${BILL("Kofe İdxal")} [data-testid^='receive-']`); },
      },
      {
        ready: tid("supplier-words"),
        voice: v("Təchizatçı malı öz adı ilə yazır. Proqram soruşur: bu, sizdə hansı maldır? Oxşarını seçirik. Ölçü eynidir, davam edirik.",
          "Поставщик называет товар по-своему. Программа спрашивает: какой это товар у вас? Выбираем похожий. Единица та же, идём дальше.",
          "The supplier calls the goods in its own words. The program asks which of yours this is. We choose the one that looks alike. The unit is the same, so we go on."),
        do: async (p, l, h) => { await h.moveTo([tid("supplier-words")]); await h.holdUntil(0.5); await press(p, h, `${tid("likely-items")} [data-testid^='item-']:has-text('dənəli')`); await h.holdUntil(0.74); await show(p, h, tid("same-unit")); await h.holdUntil(0.92); await press(p, h, tid("line-save")); },
      },
      {
        voice: v("İkinci mal qutu ilə yazılıb, biz isə onu ədədlə sayırıq. Malı seçib deyirik: bir qutuda on iki ədəd var. Proqram hesablayır: beş qutu — altmış ədəd.",
          "Второй товар записан коробками, а мы считаем его штуками. Выбираем товар и говорим: в коробке двенадцать штук. Программа считает: пять коробок — шестьдесят штук.",
          "The second item is written in boxes, and we count it in pieces. We choose the item and say there are twelve pieces in a box. The program works it out: five boxes are sixty pieces."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await press(p, h, `${tid("likely-items")} [data-testid^='item-']:has-text('üyüdülmüş')`); await waitFor(p, tid("factor"), 5000); await type(p, h, tid("factor"), "12", 0.68); await h.holdUntil(0.76); await show(p, h, tid("brings")); await h.holdUntil(0.93); await press(p, h, tid("line-save")); },
      },
      {
        ready: tid("came-lines"),
        voice: v("İndi sayırıq: əslində nə gəlib? Dənəli qəhvə qırx yazılıb, otuz səkkizi gəlib. Rəqəmi dəyişirik, fərq dərhal görünür. Təchizatçıya borc gələn mala görə yazılacaq.",
          "Теперь считаем, что пришло на самом деле. Кофе в зёрнах записано сорок, а пришло тридцать восемь. Меняем цифру, разница сразу видна. Долг поставщику запишется за то, что пришло.",
          "Now we count what has really come. Forty of the coffee beans are written, thirty-eight have come. We change the figure and the difference is seen at once. We will owe the supplier for what has come."),
        do: async (p, l, h) => { await h.holdUntil(0.26); await type(p, h, `${tid("came-lines")} input >> nth=0`, "38", 0.5); await p.keyboard.press("Tab"); await h.holdUntil(0.62); await show(p, h, `${tid("came-lines")} [data-testid^='off-'] >> nth=0`); await h.holdUntil(0.95); },
      },
      {
        voice: v("Yanda anbarda nə dəyişəcəyi görünür: nə qədər idi, nə qədər olacaq. «Qəbul et» basırıq.",
          "Рядом видно, что изменится на складе: сколько было и сколько станет. Нажимаем «Принять».",
          "Beside it is what will change in the warehouse: how much there was and how much there will be. We press Accept."),
        do: async (p, l, h) => { await show(p, h, tid("stock-change")); await h.holdUntil(0.7); await press(p, h, tid("accept")); await h.holdUntil(0.9); },
      },
      {
        ready: tid("eqaime-done"),
        voice: v("Mal anbardadır, borc yazılıb, e-qaimənin nömrəsi sənəddədir. Bu qaiməni ikinci dəfə qəbul etmək olmur.",
          "Товар на складе, долг записан, номер э-гайме стоит в документе. Второй раз принять эту накладную нельзя.",
          "The goods are in the warehouse, the debt is written, and the e-invoice's number is on the document. The same invoice cannot be received twice."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await show(p, h, tid("debt-row")); await h.holdUntil(0.62); await show(p, h, tid("one-debt")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Cavablarınızı proqram yadda saxladı: gələn dəfə bu təchizatçının qaiməsi heç bir sual vermədən açılacaq.",
          "Ответы программа запомнила: в следующий раз накладная этого поставщика откроется без единого вопроса.",
          "The program has remembered your answers: next time this supplier's invoice opens without a single question."),
        do: async (p, l, h) => { await show(p, h, tid("remembered")); await h.holdUntil(0.95); },
      },
    ],
  },

  // ── What went back, and a price that has changed ──────────────────────────
  "accounting-returns": {
    route: "/warehouse/returns", title: v("Mal geri qayıdıb, qiymət dəyişib", "Товар вернули, цена изменилась", "Goods Returned, a Price Changed"),
    posterAfterScene: 3,
    scenes: [
      {
        ready: tid("return-jobs"),
        voice: v("Üç hal var: alıcı malı qaytarıb, biz təchizatçıya qaytarırıq və ya təchizatçı qiyməti dəyişib. Hər birini satışın və ya alışın öz qaiməsindən yazırıq.",
          "Случаев три: покупатель вернул товар, мы возвращаем поставщику или поставщик изменил цену. Каждый записываем из самой накладной продажи или покупки.",
          "There are three cases: a customer has returned goods, we return them to a supplier, or a supplier has changed the price. Each is written from the invoice itself."),
        do: async (p, l, h) => { await h.holdUntil(0.24); await h.moveTo([tid("job-customer_return")]); await h.holdUntil(0.42); await h.moveTo([tid("job-supplier_return")]); await h.holdUntil(0.6); await h.moveTo([tid("job-receipt_correction")]); await h.holdUntil(0.95); },
      },
      {
        voice: v("Dəniz Otel qəhvənin bir hissəsini qaytarıb. Onun satışını tapıb «Seç» basırıq.",
          "Дениз Отель вернул часть кофе. Находим его продажу и нажимаем «Выбрать».",
          "Deniz Otel has returned some of the coffee. We find its sale and press Choose."),
        do: async (p, l, h) => { await show(p, h, SOLD("Dəniz Otel")); await h.holdUntil(0.86); await press(p, h, `${SOLD("Dəniz Otel")} [data-testid^='choose-']`); },
      },
      {
        ready: tid("return-quantity-1"),
        voice: v("Yalnız bir şey yazırıq: neçə ədəd qayıdıb. Beş. Qiyməti, ƏDV-ni və müqaviləni proqram satışdan özü götürüb.",
          "Пишем только одно: сколько вернулось. Пять. Цену, НДС и договор программа сама взяла из продажи.",
          "We type only one thing: how many came back. Five. The price, the VAT and the contract the program has taken from the sale itself."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await type(p, h, tid("return-quantity-1"), "5", 0.42); await h.holdUntil(0.56); await show(p, h, tid("return-total")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Sağda nə dəyişəcəyi yazılıb: mal anbara qayıdır, alıcının borcu azalır. Pul hələ gəlməmişdisə, heç nə qaytarmaq lazım deyil. Gəlmişdisə, proqram qaytarılacaq məbləği deyir.",
          "Справа написано, что изменится: товар вернётся на склад, долг покупателя уменьшится. Если денег ещё не было, возвращать нечего. Если были, программа назовёт сумму к возврату.",
          "On the right is what will change: the goods come back to the warehouse and the customer's debt gets smaller. If no money had come, there is nothing to pay back; if it had, the program names the sum."),
        do: async (p, l, h) => { await show(p, h, tid("effect-stock")); await h.holdUntil(0.36); await show(p, h, tid("effect-debt")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Keçiririk. Qaytarmaya da e-qaimə yazılır: üç gün vaxt var, alıcı isə onu ayın sonuna qədər təsdiqləməlidir. Nömrəni bura yazırsınız, vaxtı proqram sayır.",
          "Проводим. На возврат тоже выписывают э-гайме: на это три дня, а покупатель должен подтвердить её до конца месяца. Номер пишете здесь, срок считает программа.",
          "We post it. A return needs an e-invoice too: there are three days for it, and the customer must confirm it by the end of the month. You type its number here; the program counts the days."),
        do: async (p, l, h) => { await press(p, h, tid("return-post")); await waitFor(p, tid("return-done")); await h.holdUntil(0.4); await show(p, h, tid("return-eqaime-block")); await h.holdUntil(0.95); },
      },
      {
        voice: v("İndi qiymət. Təchizatçı qəhvəni on dörd manatdan yox, on yeddidən hesablayıb. «Təchizatçı qiyməti dəyişib» seçib həmin alışı açırıq.",
          "Теперь цена. Поставщик посчитал кофе не по четырнадцать манатов, а по семнадцать. Выбираем «Поставщик изменил цену» и открываем ту покупку.",
          "Now the price. The supplier has charged seventeen manats for the coffee, not fourteen. We choose The supplier has changed the price and open that purchase."),
        do: async (p, l, h) => { await open(p, "/warehouse/returns"); await waitFor(p, tid("job-receipt_correction")); await h.holdUntil(0.5); await press(p, h, tid("job-receipt_correction")); await h.sleep(900); await h.holdUntil(0.84); await press(p, h, `${SOLD("Kofe İdxal")} [data-testid^='choose-'] >> nth=0`); },
      },
      {
        ready: tid("return-price-1"),
        voice: v("Yeni qiyməti yazırıq. Mal yerində qalır, dəyişən məbləğdir: təchizatçıya borcumuz artır, anbardakı qəhvənin maya dəyəri bahalaşır. Artıq satılmış mal yenidən hesablanmır.",
          "Пишем новую цену. Товар остаётся на месте, меняется только сумма: долг поставщику растёт, себестоимость кофе на складе тоже. Уже проданный товар не пересчитывается.",
          "We type the new price. The goods stay where they are, only the sum changes: we owe the supplier more, and the coffee in the warehouse costs more. What is already sold is not counted again."),
        do: async (p, l, h) => { await type(p, h, tid("return-price-1"), "17", 0.2); await h.holdUntil(0.38); await show(p, h, tid("effect-debt")); await h.holdUntil(0.6); await show(p, h, tid("effect-cost")); await h.holdUntil(0.95); },
      },
      {
        voice: v("«Yeni qiyməti keçir» — və hər şey yerindədir: borc, maya dəyəri və ƏDV. Köhnə qaimə olduğu kimi qalır.",
          "«Провести новую цену» — и всё на месте: долг, себестоимость и НДС. Прежняя накладная остаётся какой была.",
          "Post the new price, and everything is in its place: the debt, the cost and the VAT. The old invoice stays as it was."),
        do: async (p, l, h) => { await press(p, h, tid("return-post")); await waitFor(p, tid("return-goods")); await h.holdUntil(0.6); await show(p, h, tid("return-goods")); await h.holdUntil(0.95); },
      },
    ],
  },

  // ── Who does what ─────────────────────────────────────────────────────────
  "accounting-people": {
    route: "/accounting/settings/access", title: v("Kim nə edir: hüquqlar", "Кто что делает: права", "Who Does What: Rights"),
    posterAfterScene: 2,
    scenes: [
      {
        ready: tid("access-list"),
        voice: v("Anbardar qiymətləri görməməlidir, satıcı isə uçota toxunmamalıdır. Bunun üçün onlarla qutunu işarələmək lazım deyil: adama işini seçirik, hüquqları proqram özü yazır.",
          "Кладовщик не должен видеть цены, а продавец — трогать учёт. Для этого не нужно ставить десятки галочек: выбираем человеку его работу, а права программа пишет сама.",
          "The storekeeper should not see prices, and the salesperson should not touch the books. There are no dozens of boxes to tick: we choose a person's job, and the program writes the rights itself."),
        do: async (p, l, h) => { await h.holdUntil(0.4); await h.moveTo([tid("access-list")]); await h.holdUntil(0.9); await press(p, h, PERSON("Elvin")); },
      },
      {
        voice: v("Elvin anbarda işləyir. «Anbardar» kartına basırıq.",
          "Эльвин работает на складе. Нажимаем карточку «Кладовщик».",
          "Elvin works in the warehouse. We press the card Storekeeper."),
        do: async (p, l, h) => { await waitFor(p, tid("job-storekeeper")); await h.holdUntil(0.5); await press(p, h, tid("job-storekeeper")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Aşağıda dərhal görünür: nə edə bilər və nə bağlıdır. Anbardar malı qəbul edir, buraxır və sayır, amma qiymətləri və mühasibatı görmür.",
          "Ниже сразу видно, что он может и что закрыто. Кладовщик принимает товар, отпускает и считает его, но цен и бухгалтерии не видит.",
          "Below you see at once what he can do and what is closed. The storekeeper receives, releases and counts the goods, but sees neither the prices nor the books."),
        do: async (p, l, h) => { await show(p, h, tid("access-can")); await h.holdUntil(0.95); },
      },
      {
        voice: v("«Hüquqları yadda saxla». Elvin səhifəni yeniləyən kimi yalnız öz işini görəcək.",
          "«Сохранить права». Как только Эльвин обновит страницу, он увидит только свою работу.",
          "Save the rights. As soon as Elvin refreshes the page, he sees only his own work."),
        do: async (p, l, h) => { await press(p, h, tid("access-save")); await h.sleep(900); await h.holdUntil(0.6); await show(p, h, PERSON("Elvin")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Günay satır: ona «Satış meneceri». O, malı satır və qalıqları görür, alış qiymətini isə yox. Adam işini dəyişsə, bura qayıdıb başqa kart seçirsiniz.",
          "Гюнай продаёт: ей — «Менеджер по продажам». Она продаёт товар и видит остатки, но не закупочную цену. Сменит человек работу — вернётесь сюда и выберете другую карточку.",
          "Gunay sells: she gets Sales manager. She sells the goods and sees the stock, but not the purchase price. If someone changes jobs, come back here and choose another card."),
        do: async (p, l, h) => { await press(p, h, PERSON("Günay")); await waitFor(p, tid("job-sales")); await press(p, h, tid("job-sales")); await h.holdUntil(0.46); await show(p, h, tid("access-can")); await h.holdUntil(0.68); await press(p, h, tid("access-save")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Şirkətin admini hər şeyi edə bilir, onun hüququ buradan dəyişmir. Hüquq verməyi də yalnız administrator edir.",
          "Администратор компании может всё, его права здесь не меняются. И давать права другим может только администратор.",
          "The company's administrator can do everything, and those rights are not changed here. Only an administrator gives rights to others."),
        do: async (p, l, h) => { await press(p, h, PERSON("Aysel")); await h.holdUntil(0.5); await show(p, h, tid("access-person")); await h.holdUntil(0.95); },
      },
    ],
  },
};

export { tid, missing, waitFor, visible, centre, top, press, show, type, file, v, LAST, BEFORE, DEBTOR };
