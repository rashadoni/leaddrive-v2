/**
 * The money of the owner (owner 2026-12-27: «Да, сними»; screens — docs/mockups/owner-money): the forecast, «what if»,
 * Monday's letter, the expense check, the price of a discount — and the profit by product.
 *
 * The first five are filmed on the advertising firm of «Maliyyə», the last on the trading one of «Anbar»; what these
 * films need beyond their examples is added by scripts/help-video/owner-money-film-seed.mjs. Names and sums in the words
 * and the selectors are those of the examples.
 */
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
const v = (az, ru, en) => ({ az, ru, en });

const FINDING = (kind) => `${tid("expense")}[data-kind='${kind}']`;
const PRODUCT = (name) => `${tid("profit-row")}:has-text('${name}') button`;

export default {
  // ── The forecast ──────────────────────────────────────────────────────────
  "finance-forecast": {
    route: "/finance/forecast", title: v("Pul axını proqnozu", "Прогноз денежного потока", "Cash Flow Forecast"),
    posterAfterScene: 1,
    scenes: [
      {
        ready: tid("forecast-hero"),
        voice: v("Pul üç həftədən sonra da çatacaqmı? «Pul axını proqnozu» növbəti on üç həftəni göstərir. Ən çətin həftə və nə qədər pulun çatmayacağı yuxarıda yazılıb.",
          "Хватит ли денег через три недели? «Прогноз денежного потока» показывает тринадцать недель вперёд. Сверху написано, какая неделя самая трудная и сколько не хватит.",
          "Will there be enough money in three weeks? The cash flow forecast shows the next thirteen weeks. At the top it says which week is the hardest and how much will be missing."),
        do: async (p, l, h) => { await h.holdUntil(0.55); await h.moveTo([tid("forecast-headline")]); await h.holdUntil(0.92); },
      },
      {
        voice: v("Hesab bankın son çıxarışındakı qalıqdan başlayır. Hər sütun həftənin sonunda qalan puldur: yaşıl çatır, sarı ehtiyatdan azdır, qırmızı çatmır.",
          "Расчёт начинается с остатка в последней выписке банка. Каждый столбец — сколько денег останется в конце недели: зелёный — хватает, жёлтый — меньше запаса, красный — не хватает.",
          "The count starts from the balance in the last bank statement. Each column is the money left at the end of a week: green is enough, yellow is less than your reserve, red is not enough."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await h.moveTo([tid("forecast-cash")]); await h.holdUntil(0.45); await h.moveTo([tid("week-0")]); await h.holdUntil(0.62); await h.moveTo([tid("week-1")]); await h.holdUntil(0.85); await h.moveTo([`${tid("forecast-chart")} [data-state='short'] >> nth=0`]); },
      },
      {
        voice: v("Həftənin üstünə basırıq. Kimdən pul gələcək, kimə gedəcək, hansı sənəd üzrə: hamısı buradadır. Yanında təxmini işarəsi olan sətrin hələ sənədi yoxdur, o, son üç ayın ortasıdır.",
          "Нажимаем на неделю. От кого придут деньги, кому уйдут и по какому документу — всё здесь. У строки со знаком «примерно» документа ещё нет: это среднее за три месяца.",
          "We press a week. Who will pay, whom you will pay, and by which document: it is all here. A line with the about sign has no document yet; it is the average of three months."),
        do: async (p, l, h) => { await h.holdUntil(0.05); await press(p, h, tid("week-1")); await show(p, h, tid("week-card")); await h.holdUntil(0.45); await h.moveTo([`${tid("week-item")} >> nth=0`]); await h.holdUntil(0.75); await h.moveTo([`${tid("week-item")} >> nth=1`]); },
      },
      {
        voice: v("Çatmayan pulu haradan tapaq? Müştəri borcunu gecikdirir. «Hesabla» basırıq, sütunlar dərhal dəyişir: bu borc yığılsa, pul çatır.",
          "Где взять недостающее? Клиент задерживает долг. Нажимаем «Посчитать», и столбцы сразу меняются: если собрать этот долг, денег хватит.",
          "Where do we find what is missing? A customer is late with a debt. We press Count it, and the columns change at once: if this debt is collected, there is enough."),
        do: async (p, l, h) => { await show(p, h, tid("step-collect")); await h.holdUntil(0.42); await press(p, h, `${tid("step-collect")} button`); await h.holdUntil(0.6); await top(p); await h.sleep(500); await h.moveTo([tid("forecast-headline")]); await h.holdUntil(0.95); },
      },
      {
        voice: v("İkinci yol təchizatçı ilə ödəniş gününü danışmaqdır. Bu düymələr heç nəyi ödəmir və yazmır, yalnız hesablayır. İşin özü yandakı keçiddən açılır.",
          "Второй путь — договориться с поставщиком о другом дне. Эти кнопки ничего не платят и не записывают, только считают. Сам платёж открывается по ссылке рядом.",
          "The second way is to agree on another day with the supplier. These buttons pay nothing and write nothing, they only count. The payment itself opens from the link beside."),
        do: async (p, l, h) => { await show(p, h, tid("step-move")); await h.holdUntil(0.25); await press(p, h, `${tid("step-move")} button`); await h.holdUntil(0.8); await h.moveTo([`${tid("step-move")} a`]); await h.holdUntil(0.95); },
      },
      {
        voice: v("Ehtiyat sizin seçdiyiniz məbləğdir: hesabda bundan az qalmasın deyə. Artırdıqca hansı həftələrin saraldığını görürsünüz.",
          "Запас — это сумма, меньше которой вы не хотите оставлять на счёте. Увеличиваете её и видите, какие недели стали жёлтыми.",
          "The reserve is the sum you do not want to go below. Raise it and see which weeks turn yellow."),
        do: async (p, l, h) => { await show(p, h, tid("reserve")); await h.holdUntil(0.3); await press(p, h, tid("reserve-more")); for (let step = 0; step < 4; step += 1) { await h.sleep(280); await p.locator(tid("reserve-more")).first().click({ timeout: 3000 }).catch(() => missing(tid("reserve-more"))); } await top(p); await h.holdUntil(0.95); },
      },
    ],
  },

  // ── What if ───────────────────────────────────────────────────────────────
  "finance-what-if": {
    route: "/finance/forecast?view=plan", title: v("Nə olar, əgər…", "Что будет, если…", "What If…"),
    posterAfterScene: 3,
    scenes: [
      {
        ready: tid("plan-answer"),
        voice: v("Filial açmaq, kredit götürmək, yeni işçi almaq istəyirsiniz? Əvvəl pulun buna çatıb-çatmayacağına baxın. Proqnozda «Nə olar, əgər» vərəqi bunun üçündür.",
          "Хотите открыть филиал, взять кредит или нового сотрудника? Сначала посмотрите, выдержат ли деньги. Для этого в прогнозе есть вкладка «Что будет, если».",
          "Want to open a branch, take a loan or hire somebody? First see whether the money will bear it. The What if tab of the forecast is for that."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await show(p, h, "[data-choice='branch']"); await h.holdUntil(0.7); await h.moveTo([tid("view-plan")]); await h.holdUntil(0.95); },
      },
      {
        voice: v("Filialdan başlayaq. Bir dəfəlik xərci yazırıq: təmir və avadanlıq, on iki min manat.",
          "Начнём с филиала. Пишем разовый расход: ремонт и оборудование, двенадцать тысяч манатов.",
          "Let us start with the branch. We write the one-time cost: repairs and equipment, twelve thousand manats."),
        do: async (p, l, h) => { await h.holdUntil(0.35); await type(p, h, tid("plan-once"), "12000", 0.85); },
      },
      {
        voice: v("Sonra hər ay gedən xərci, kirayə və maaşı, və filialın ayda nə qədər gətirəcəyini yazırıq. Gəlir ikinci aydan sayılır.",
          "Потом расход каждый месяц, аренду и зарплату, и сколько филиал принесёт за месяц. Доход считается со второго месяца.",
          "Then what goes out every month, rent and salaries, and how much the branch will bring in a month. Income is counted from the second month."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await type(p, h, tid("plan-monthly"), "4500", 0.42); await type(p, h, tid("plan-brings"), "7000", 0.75); await h.holdUntil(0.95); },
      },
      {
        voice: v("Cavab dərhal görünür: filial neçə aya özünü ödəyir, hesabda pul hansı həftə çatmır və ən çoxu nə qədər çatmır.",
          "Ответ виден сразу: за сколько месяцев филиал себя окупит, на какой неделе денег не хватит и сколько самое большее.",
          "The answer appears at once: in how many months the branch pays for itself, in which week the money runs short, and by how much at most."),
        do: async (p, l, h) => { await show(p, h, tid("plan-headline")); await h.holdUntil(0.5); await h.moveTo([tid("plan-risk")]); await h.holdUntil(0.95); },
      },
      {
        voice: v("Aşağıda üç hal var: gəlir gözlədiyinizdən çox olsa, düz gəlsə, az olsa. Pis halda da dözə bilirsinizsə, addım etibarlıdır.",
          "Ниже три случая: доход больше ожидаемого, как вы ждёте и меньше. Если вы выдержите и плохой, шаг надёжный.",
          "Below are three cases: income better than you expect, as you expect, and worse. If you can bear the bad one too, the step is a safe one."),
        do: async (p, l, h) => { await show(p, h, tid("case-good")); await h.holdUntil(0.4); await h.moveTo([tid("case-usual")]); await h.holdUntil(0.6); await h.moveTo([tid("case-bad")]); await h.holdUntil(0.95); },
      },
      {
        voice: v("Kreditdə aylıq ödənişi və bütün müddətin faizini proqram özü hesablayır. Burada yazdıqlarınız heç yerə yazılmır, cəsarətlə yoxlayın.",
          "Для кредита программа сама считает платёж за месяц и проценты за весь срок. Всё, что вы здесь написали, никуда не записывается: пробуйте смело.",
          "For a loan the program works out the monthly payment and the interest for the whole term. Nothing you type here is recorded anywhere, so try boldly."),
        do: async (p, l, h) => { await top(p); await press(p, h, "[data-choice='loan']"); await type(p, h, tid("plan-once"), "20000", 0.22); await type(p, h, tid("plan-rate"), "16", 0.32); await type(p, h, tid("plan-months"), "24", 0.42); await type(p, h, tid("plan-brings"), "2500", 0.55); await show(p, h, tid("loan-payment")); await h.holdUntil(0.95); },
      },
    ],
  },

  // ── Monday's letter ───────────────────────────────────────────────────────
  "finance-letter": {
    route: "/finance/forecast", title: v("Bazar ertəsi məktubu", "Письмо по понедельникам", "Monday's Letter"),
    posterAfterScene: 2,
    scenes: [
      {
        ready: tid("forecast-hero"),
        voice: v("Proqnozu hər həftə açmağa vaxt olmur? Qoy özü gəlsin. «Bazar ertəsi məktubu» düyməsini basırıq.",
          "Некогда каждую неделю открывать прогноз? Пусть он приходит сам. Нажимаем «Письмо по понедельникам».",
          "No time to open the forecast every week? Let it come to you. We press Monday's letter."),
        do: async (p, l, h) => { await h.holdUntil(0.55); await h.moveTo([tid("to-letter")]); await h.holdUntil(0.85); await press(p, h, tid("to-letter")); await waitFor(p, tid("letter-preview"), 15000); },
      },
      {
        voice: v("Sağda məktubun özü durur. Pul çatırmı, bizə kim borcludur, biz kimi gecikdiririk, xərclərdə nə tapılıb və bu həftə nə qərar vermək lazımdır.",
          "Справа само письмо. Хватает ли денег, кто должен нам, кому задерживаем мы, что нашлось в расходах и что решить на этой неделе.",
          "On the right is the letter itself. Is there enough money, who owes us, whom we keep waiting, what was found in the expenses, and what to decide this week."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await h.moveTo([tid("letter-preview")]); await h.holdUntil(0.95); },
      },
      {
        voice: v("Əvvəlcə söndürülüb: siz yandırmasanız, heç kimə heç nə getmir. Yandırırıq və kimə gedəcəyini seçirik. Siyahıda yalnız maliyyəni görən işçilər var.",
          "Сначала оно выключено: пока вы не включите, никому ничего не уходит. Включаем и выбираем, кому. В списке только те, кто видит финансы.",
          "It is off at first: until you switch it on, nothing goes to anybody. We switch it on and choose who gets it. Only people who may see the finances are in the list."),
        do: async (p, l, h) => { await show(p, h, tid("letter-state")); await h.holdUntil(0.42); await press(p, h, tid("letter-switch")); await h.holdUntil(0.7); await press(p, h, `${tid("letter-person")} >> nth=0`); await h.holdUntil(0.95); },
      },
      {
        voice: v("«İndi mənə göndər» basın, məktub elə indi sizə gəlir. Sonra hər bazar ertəsi, səhər saat səkkizdə.",
          "Нажмите «Отправить мне сейчас», и письмо придёт вам сразу. А потом — каждый понедельник в восемь утра.",
          "Press Send it to me now, and the letter comes to you right away. After that, every Monday at eight in the morning."),
        do: async (p, l, h) => { await show(p, h, tid("letter-send")); await h.holdUntil(0.25); await press(p, h, tid("letter-send")); await h.holdUntil(0.95); },
      },
    ],
  },

  // ── The expense check ─────────────────────────────────────────────────────
  "finance-expenses": {
    route: "/finance/bank", title: v("Xərclərə nəzər", "Проверка расходов", "Expense Check"),
    posterAfterScene: 1,
    scenes: [
      {
        ready: tid("view-expenses"),
        voice: v("Şirkətin pulu bəzən səssizcə gedir. Bank bölməsində «Xərclərə nəzər» vərəqini açırıq: proqram son on iki ayın çıxarışlarına baxıb.",
          "Деньги компании иногда уходят незаметно. В «Банке» открываем вкладку «Проверка расходов»: программа просмотрела выписки за двенадцать месяцев.",
          "A company's money sometimes slips away unnoticed. In Bank we open the Expense check tab: the program has looked through twelve months of statements."),
        do: async (p, l, h) => { await h.holdUntil(0.45); await press(p, h, tid("view-expenses")); await waitFor(p, tid("expenses-headline")); await h.holdUntil(0.8); await show(p, h, tid("expenses-headline")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Birinci tapıntı: eyni gün, eyni alana, eyni təyinatla eyni məbləğ iki dəfə gedib. Bəlkə düzdür, bəlkə səhvdir. Bunu siz bilirsiniz.",
          "Первая находка: в один день одному получателю с одним назначением дважды ушла одна сумма. Может, так и надо, а может, ошибка. Это знаете вы.",
          "The first finding: on one day the same sum went twice to the same payee for the same purpose. Perhaps it is right, perhaps it is a mistake. You are the one who knows."),
        do: async (p, l, h) => { await show(p, h, FINDING("double")); await h.holdUntil(0.35); await h.moveTo([`${FINDING("double")} li >> nth=0`]); await h.holdUntil(0.5); await h.moveTo([`${FINDING("double")} li >> nth=1`]); await h.holdUntil(0.95); },
      },
      {
        voice: v("İkinci dəfə səhvən getmişdi. «Geri istəyəcəyəm» basırıq. Proqram pulu özü geri istəmir, sadəcə yadda saxlayır ki, bunu siz edəcəksiniz.",
          "Второй раз ушёл по ошибке. Нажимаем «Попрошу вернуть». Сама программа денег не требует, она запоминает, что это сделаете вы.",
          "The second one was a mistake. We press I will ask it back. The program does not ask for the money itself; it remembers that you will."),
        do: async (p, l, h) => { await h.holdUntil(0.25); await press(p, h, `${FINDING("double")} ${tid("expense-act")}`); await h.holdUntil(0.6); await top(p); await h.sleep(400); await show(p, h, tid("expenses-back")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Server xidməti yüz otuz manat idi, indi yüz yetmiş yeddidir. Belə artımı təkcə çıxarışa baxanda sezmək çətindir. İldə nə qədər edəcəyi də yazılıb.",
          "Сервер стоил сто тридцать манатов, теперь сто семьдесят семь. Просто глядя в выписку, такой рост заметить трудно. Написано и сколько это за год.",
          "The server used to cost a hundred and thirty manats, now it is a hundred and seventy-seven. In a plain statement such a rise is hard to notice. It also says how much that makes in a year."),
        do: async (p, l, h) => { await show(p, h, FINDING("dearer")); await h.holdUntil(0.4); await h.moveTo([`${FINDING("dearer")} li >> nth=1`]); await h.holdUntil(0.75); await h.moveTo([`${FINDING("dearer")} p >> nth=1`]); await h.holdUntil(0.95); },
      },
      {
        voice: v("Bu məbləğ isə hər ay çıxır, sənədi yoxdur. Lazımdırsa, «Lazımdır» deyirsiniz və proqram bir daha soruşmur.",
          "А эта сумма уходит каждый месяц, документа у неё нет. Если она нужна, отвечаете «Нужно», и программа больше не спросит.",
          "And this sum leaves every month with no document. If you need it, answer Needed, and the program will not ask again."),
        do: async (p, l, h) => { await show(p, h, FINDING("monthly")); await h.holdUntil(0.6); await press(p, h, `${FINDING("monthly")} ${tid("expense-fine")}`); await h.holdUntil(0.95); },
      },
      {
        voice: v("Aşağıda hər ay özü çıxan bütün ödənişlər bir siyahıdadır. Cavab verdikləriniz də burada qalır, fikrinizi dəyişsəniz, «Geri al» basın.",
          "Ниже одним списком все платежи, которые уходят каждый месяц. Там же остаются ваши ответы: передумали — нажмите «Вернуть».",
          "Below, in one list, are all the payments that leave every month. Your answers stay there too: if you change your mind, press Undo."),
        do: async (p, l, h) => { await show(p, h, tid("expenses-regular")); await h.holdUntil(0.55); await show(p, h, tid("expenses-answered")); await h.holdUntil(0.8); await h.moveTo([`${tid("expense-undo")} >> nth=0`]); await h.holdUntil(0.95); },
      },
    ],
  },

  // ── The price of a discount ───────────────────────────────────────────────
  "finance-discount": {
    route: "/quotes", title: v("Endirimin qiyməti", "Цена скидки", "The Price of a Discount"),
    posterAfterScene: 2,
    scenes: [
      {
        ready: "tbody tr",
        voice: v("Müştəri on faiz endirim istəyir. On faiz azdır, yoxsa çox? Kommersiya təklifini açırıq.",
          "Клиент просит скидку десять процентов. Это мало или много? Открываем коммерческое предложение.",
          "A customer asks for ten percent off. Is that a little or a lot? We open the quote."),
        do: async (p, l, h) => { await h.holdUntil(0.65); await press(p, h, "tbody tr:has-text('Bərəkət Market')"); await waitFor(p, tid("quote-whole-discount"), 15000); },
      },
      {
        voice: v("Endirim yoxdur: proqram marjanı və qazancı göstərir. Bunun üçün məhsulların alış qiyməti yazılmalıdır.",
          "Скидки пока нет: программа показывает маржу и прибыль. Для этого у товаров должна быть записана закупочная цена.",
          "There is no discount yet: the program shows the margin and the profit. For that the products must have their purchase price written."),
        do: async (p, l, h) => { await show(p, h, tid("discount-cost")); await h.holdUntil(0.95); },
      },
      {
        voice: v("İndi on faiz seçirik. Cavab dərhal dəyişir: eyni qazancı saxlamaq üçün üçdə bir qədər çox satmaq lazımdır. Yanında endirimin neçə manata başa gəldiyi yazılıb.",
          "Теперь выбираем десять процентов. Ответ сразу меняется: чтобы заработать столько же, продать нужно примерно на треть больше. Рядом написано, во сколько манатов обходится скидка.",
          "Now we choose ten percent. The answer changes at once: to earn the same you need to sell about a third more. Beside it is how many manats the discount costs."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await press(p, h, `${tid("quote-whole-discount")} button:has-text('10%')`); await h.holdUntil(0.35); await show(p, h, tid("discount-cost")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Daha çox versək, nə olar? Qırx beş yazırıq: qırmızı olur, bu qiymətə satmaq zərərdir.",
          "А если дать больше? Пишем сорок пять: становится красным, по такой цене продавать себе в убыток.",
          "And if we give more? We type forty-five: it turns red, selling at that price is a loss."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await type(p, h, tid("quote-whole-discount-own"), "45", 0.5); await h.sleep(300); await h.moveTo([tid("discount-cost")]); await h.holdUntil(0.95); },
      },
      {
        voice: v("Müştəri bunu görmür: nə səhifədə, nə də PDF-də. İşçilərdən də yalnız alış qiymətlərini görənlərə açıqdır.",
          "Клиент этого не видит: ни на странице, ни в PDF. И из сотрудников это открыто только тем, кто видит закупочные цены.",
          "The customer does not see this, neither on the page nor in the PDF. Among your people it is open only to those who may see purchase prices."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await press(p, h, `${tid("quote-whole-discount")} button:has-text('5%')`); await h.holdUntil(0.35); await show(p, h, `${tid("discount-cost")} p >> nth=-1`); await h.holdUntil(0.95); },
      },
    ],
  },

  // ── Profit by product ─────────────────────────────────────────────────────
  "warehouse-profit": {
    route: "/reports/products", title: v("Məhsul üzrə qazanc", "Прибыль по товарам", "Profit by Product"),
    posterAfterScene: 1,
    scenes: [
      {
        ready: tid("profit-list"),
        voice: v("Çox satılan mal həmişə qazandırır? Yox. «Məhsul üzrə qazanc» hər malın satışından maya dəyərini çıxır və nəticəni göstərir.",
          "Товар, который хорошо продаётся, всегда приносит прибыль? Нет. «Прибыль по товарам» вычитает из продаж себестоимость и показывает, что осталось.",
          "Does a product that sells well always earn? No. Profit by product takes the cost off the sales of each product and shows what is left."),
        do: async (p, l, h) => { await h.holdUntil(0.4); await h.moveTo([tid("profit-headline")]); await h.holdUntil(0.75); await h.moveTo([tid("profit-total")]); await h.holdUntil(0.95); },
      },
      {
        voice: v("Bu ay zeytun yağı zərər gətirir: aldığımızdan ucuz satmışıq. Yuxarıda birinin neçəyə satıldığı və neçəyə başa gəldiyi yazılıb.",
          "В этом месяце убыток приносит оливковое масло: продали дешевле, чем купили. Сверху написано, за сколько продаётся одна штука и во сколько обходится.",
          "This month the olive oil brings a loss: we sold it cheaper than we bought it. At the top it says what one piece sells for and what it costs."),
        do: async (p, l, h) => { await h.holdUntil(0.4); await h.moveTo([`${tid("profit-hero")} p >> nth=1`]); await h.holdUntil(0.95); },
      },
      {
        voice: v("Sətrin üstünə basırıq: niyə belədir? Satış, maya dəyəri, biri üçün itki. Və ən vacibi: zərərsiz olmaq üçün qiymət ən azı nə qədər olmalıdır.",
          "Нажимаем на строку: почему так? Продажи, себестоимость, потеря на одной штуке. И главное: ниже какой цены продавать нельзя.",
          "We press the row: why is it so? The sales, the cost, the loss on one piece. And the main thing: the lowest price at which you lose nothing."),
        do: async (p, l, h) => { await h.holdUntil(0.05); await press(p, h, PRODUCT("Zeytun yağı")); await waitFor(p, tid("profit-why")); await h.holdUntil(0.4); await show(p, h, `${tid("profit-why")} dl`); await h.holdUntil(0.7); await h.moveTo([`${tid("profit-why")} > p`]); await h.holdUntil(0.95); },
      },
      {
        voice: v("Siyahını dəyişmək olar: qazanca görə, yalnız zərər gətirənlər və ya ən çox satılanlar. Dövrü də yuxarıda seçirsiniz.",
          "Порядок можно менять: по прибыли, только убыточные или самые продаваемые. Период тоже выбираете сверху.",
          "You can change the order: by profit, only those at a loss, or the best selling. The period is chosen at the top too."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.25); await press(p, h, tid("order-losing")); await h.holdUntil(0.5); await press(p, h, tid("order-sold")); await h.holdUntil(0.8); await h.moveTo([tid("period-last")]); await h.holdUntil(0.95); },
      },
      {
        voice: v("Rəqəmlər keçirilmiş sənədlərdəndir, ƏDV-siz. Kirayə və maaş burada yoxdur, yalnız malın özü sayılır. Bütün cədvəli Excel-ə çıxarmaq olar.",
          "Цифры взяты из проведённых документов, без НДС. Аренды и зарплаты здесь нет, считается только сам товар. Всю таблицу можно выгрузить в Excel.",
          "The figures come from posted documents, without VAT. Rent and salaries are not here, only the goods themselves are counted. The whole table can be saved to Excel."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await press(p, h, tid("profit-guide")); await h.holdUntil(0.7); await h.moveTo([tid("profit-excel")]); await h.holdUntil(0.95); },
      },
    ],
  },
};
