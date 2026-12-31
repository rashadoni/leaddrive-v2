/**
 * «Mühasibat», the parts that came after the first books (ERP cards 047h–047n): equipment, money at the staff, currency, customs, profit, a company without VAT, VAT that comes to the
 * deposit account.
 *
 * Filmed on the books of «Nümunə Ticarət MMC»; what a film needs beyond them comes from scripts/help-video/accounting-more-film-seed.mjs. The voice names sums only of what the
 * example always holds.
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
// Inside the application, as a press on the menu does it: a page loaded anew opens the menu and the row of lessons.
const open = async (p, path) => { const moved = await p.evaluate((to) => { if (!window.next?.router?.push) return false; window.next.router.push(to); return true; }, path).catch(() => false); if (!moved) await p.goto(new URL(path, p.url()).href, { waitUntil: "domcontentloaded" }).catch(() => missing(path)); };
const go = async (p, path, selector) => { await open(p, path); await waitFor(p, selector); };
const v = (az, ru, en) => ({ az, ru, en });

export default {
  // ── Avadanlıq və köhnəlmə (card 047h; the example — accounting-more-film-seed.mjs assets) ──
  "accounting-assets": {
    route: "/accounting/assets", title: v("Əsas vəsaitlər və köhnəlmə", "Основные средства и износ", "Fixed Assets and Depreciation"),
    posterAfterScene: 1,
    scenes: [
      {
        ready: tid("assets-cards"),
        voice: v("Maşın, dəzgah, noutbuk birdəfəlik xərc deyil: onlar illərlə işləyir və hər ay bir az köhnəlir. Bu səhifə göstərir ki, avadanlığınız indi neçəyədir, nə qədəri artıq köhnəlib və bu ay xərcə nə qədər gedəcək.",
          "Машина, станок, ноутбук — это не разовый расход: они работают годами и каждый месяц немного изнашиваются. Эта страница показывает, сколько ваше оборудование стоит сейчас, сколько износилось и сколько уйдёт в расход в этом месяце.",
          "A van, a machine, a laptop are not a one-off cost: they work for years and wear out a little every month. This page shows what your equipment is worth now, how much of it has worn out and how much goes into the costs this month."),
        do: async (p, l, h) => { await h.holdUntil(0.36); await show(p, h, tid("assets-title")); await h.holdUntil(0.58); await show(p, h, tid("assets-worn")); await h.holdUntil(0.78); await show(p, h, tid("assets-next")); await h.holdUntil(0.95); },
      },
      {
        voice: v("«Əsas vəsaitlər» səhifəsindəyik. Yuxarıda sətir var: anbarda bir avadanlıq uçota alınmağı gözləyir. Bu, keçən ay qaimə ilə gələn qəhvə qovurma sobasıdır. Uçota alınmayan avadanlıq köhnəlmir və xərcə düşmür. Basırıq.",
          "Это страница «Основные средства». Сверху строка: на складе одна вещь ждёт, когда её поставят на учёт. Это печь для обжарки кофе, она пришла по накладной в прошлом месяце. Пока её не поставили, она не изнашивается и в расход не идёт. Нажимаем.",
          "This is the Fixed assets page. There is a line at the top: one thing in the warehouse is waiting to be taken into the books. It is the coffee roaster that came by an invoice last month. Until then it does not wear and does not go into the costs. We press."),
        do: async (p, l, h) => { await h.holdUntil(0.16); await show(p, h, tid("assets-waiting")); await h.holdUntil(0.92); await press(p, h, tid("assets-waiting")); },
      },
      {
        ready: tid("asset-offers"),
        voice: v("Sobanı seçirik, qiyməti qaimədən özü gəlir. Qalır üç sual. Bu nədir? Dəzgah. Harada işləyir? Sexiniz varsa, «Sexdə» seçin, onda köhnəlmə məhsulun mayasına düşər. İldə neçə faiz? Bunu mühasibiniz deyir.",
          "Выбираем печь, цена сама пришла из накладной. Остаётся три вопроса. Что это? Станок. Где работает? Если у вас есть цех, выберите «В цехе», и износ войдёт в стоимость изделий. Сколько процентов в год? Это скажет ваш бухгалтер.",
          "We choose the roaster; its price came from the invoice by itself. Three questions are left. What is it? A machine. Where does it work? If you have a workshop, choose In the workshop, and the wear goes into the cost of the products. What per cent a year? Your accountant will tell you."),
        do: async (p, l, h) => { await press(p, h, "[data-testid^='asset-offer-']"); await h.holdUntil(0.34); await press(p, h, tid("asset-kind-machine")); await h.holdUntil(0.5); await press(p, h, tid("asset-place-making")); await h.holdUntil(0.84); await show(p, h, tid("percent")); await h.holdUntil(0.96); },
      },
      {
        voice: v("Sağda dərhal görünür: illər üzrə sobanın dəyəri necə azalacaq və hər ay xərcə nə qədər gedəcək. Razıyıqsa, «Uçota al» basırıq.",
          "Справа сразу видно, как стоимость печи будет уменьшаться по годам и сколько каждый месяц уйдёт в расход. Всё верно — нажимаем «Поставить на учёт».",
          "On the right you see at once how the value of the roaster falls year by year and how much goes into the costs each month. If it is right, we press Take into the books."),
        do: async (p, l, h) => { await h.holdUntil(0.08); await show(p, h, tid("asset-plan")); await h.holdUntil(0.88); await press(p, h, tid("asset-save")); await waitFor(p, tid("asset-title")); },
      },
      {
        ready: tid("asset-title"),
        voice: v("Sobanın öz kartı var. Burada dəyərinin illərlə necə azalacağı, tarixçəsi və hansı aydan köhnələcəyi yazılıb. Başqa yerə keçibsə, «Yerini və faizi dəyiş»: əvvəlki aylar dəyişməyəcək.",
          "У печи теперь своя карточка: как будет уменьшаться её стоимость, история и с какого месяца она изнашивается. Переехала на другое место — «Сменить место и процент»: прошлые месяцы при этом не изменятся.",
          "The roaster has a card of its own now: how its value will fall, its history and the month it starts to wear from. If it moves to another place, change the place and the per cent: the months before stay as they were."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await show(p, h, tid("asset-title")); await h.holdUntil(0.34); await show(p, h, tid("asset-story")); await h.holdUntil(0.64); await show(p, h, tid("asset-terms")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Bütün ayın köhnəlməsi bir səhifədədir: nə ofis xərcinə, nə satış xərcinə, nə də məhsulun mayasına gedir. Bunu əl ilə yazmaq lazım deyil: ay bağlananda özü uçota düşür.",
          "Износ всего месяца — на одной странице: что уходит в расходы офиса, что в продажи, что в стоимость изделий. Вписывать это руками не нужно: при закрытии месяца всё записывается само.",
          "The wear of the whole month is on one page: what goes into the office costs, what into sales, what into the cost of products. There is no need to write it by hand: when the month is closed it is written by itself."),
        do: async (p, l, h) => { await go(p, "/accounting/assets", tid("assets-next")); await press(p, h, tid("assets-next")); await waitFor(p, tid("asset-month-places")); await h.holdUntil(0.3); await show(p, h, tid("asset-month-places")); await h.holdUntil(0.7); await show(p, h, tid("asset-month-state")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Avadanlıq xarab olubsa və ya satırsınızsa, kartında «Sil və ya sat» var. Nəyin dəyişəcəyi əvvəlcədən görünür, ona görə qorxmadan baxa bilərsiniz.",
          "Вещь сломалась или вы её продаёте — в карточке есть «Списать или продать». Что изменится, видно заранее, поэтому заглянуть туда не страшно.",
          "If a thing has broken or you are selling it, its card has Write off or sell. You see beforehand what will change, so it is safe to look."),
        do: async (p, l, h) => { await go(p, "/accounting/assets", tid("assets-cards")); await press(p, h, `${tid("assets-cards")} a:has-text('Noutbuk')`); await waitFor(p, tid("asset-leave")); await h.holdUntil(0.42); await press(p, h, tid("asset-leave")); await waitFor(p, tid("leave-broken")); await press(p, h, tid("leave-broken")); await h.holdUntil(0.66); await show(p, h, tid("leave-effect")); await h.holdUntil(0.95); },
      },
    ],
  },

  // ── Əməkdaşlarda pul (card 047i; the example — accounting-more-film-seed.mjs accountable) ──
  "accounting-accountable": {
    route: "/accounting/accountable", title: v("Əməkdaşa pul verdik: çeklər və qalıq", "Выдали деньги сотруднику: чеки и остаток", "Money Given to an Employee"),
    posterAfterScene: 0,
    scenes: [
      {
        ready: tid("accountable-cards"),
        voice: v("Sürücüyə benzin üçün pul verdiniz, menecer dəftərxana aldı. Kimdə nə qədər pulunuz var və kimə siz borclusunuz? Hamısı bir səhifədədir. Rauf iki yüz manat götürüb, hələ çek gətirməyib.",
          "Водителю дали деньги на бензин, менеджер купила бумагу для офиса. У кого сколько ваших денег и кому должны вы? Всё на одной странице. Рауф взял двести манатов и чеков ещё не принёс.",
          "You gave the driver money for petrol, the manager bought paper for the office. Who holds how much of your money, and whom do you owe? It is all on one page. Rauf took two hundred manats and has not brought any receipts yet."),
        do: async (p, l, h) => { await h.holdUntil(0.44); await show(p, h, tid("accountable-title")); await h.holdUntil(0.68); await show(p, h, `${tid("accountable-cards")} > *:has-text('Rauf')`); await h.holdUntil(0.95); },
      },
      {
        voice: v("Nigar isə öz pulundan xərcləyib: çeklər verdiyinizdən çox çıxıb. Deməli, siz ona borclusunuz. Kartında «Pulunu ver» düyməsi var, məbləğ artıq yazılıb.",
          "А Нигяр потратила свои: чеков вышло больше, чем ей дали. Значит, должны вы. На её карточке кнопка «Отдать деньги», сумма уже вписана.",
          "The office manager spent her own money: her receipts came to more than she was given. So you owe her. Her card has a button, Pay her back, and the sum is already there."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await show(p, h, `${tid("accountable-cards")} > *:has-text('Nigar')`); await h.holdUntil(0.66); await show(p, h, `${tid("accountable-cards")} > *:has-text('Nigar') [data-testid^='accountable-act-']`); await h.holdUntil(0.95); },
      },
      {
        voice: v("Rauf çekləri gətirdi. «Hesabatı qəbul et» basırıq və onları bir-bir yazırıq. Benzin: yetmiş iki manat. Mal alıbsa, «Mal alıb» seçin: mal birbaşa anbara girəcək.",
          "Рауф принёс чеки. Нажимаем «Принять отчёт» и вписываем их по одному. Бензин: семьдесят два маната. Если он купил товар, выберите «Купил товар»: товар сразу придёт на склад.",
          "Rauf has brought his receipts. We press Take the report and write them in one by one. Petrol: seventy-two manats. If he bought goods, choose Bought goods: they come straight into stock."),
        do: async (p, l, h) => { await h.holdUntil(0.08); await press(p, h, `${tid("accountable-cards")} > *:has-text('Rauf') [data-testid^='accountable-act-']`); await waitFor(p, tid("add-expenses")); await h.holdUntil(0.34); await press(p, h, tid("add-expenses")); await waitFor(p, tid("spent-fuel")); await press(p, h, tid("spent-fuel")); await type(p, h, tid("row-amount"), "72", 0.62); await press(p, h, tid("row-done")); await h.holdUntil(0.76); await show(p, h, tid("add-goods")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Sağda hesab özü gedir: iki yüz verilib, yetmiş iki xərclənib, yüz iyirmi səkkiz qalıb. Qalan pul nə olur? Kassaya qaytardı və ya növbəti dəfəyə onda qaldı. Seçib qəbul edirik.",
          "Справа счёт идёт сам: дали двести, потрачено семьдесят два, осталось сто двадцать восемь. Что с остатком? Вернул в кассу или оставил себе на следующий раз. Выбираем и принимаем.",
          "On the right the count goes on by itself: two hundred given, seventy-two spent, one hundred and twenty-eight left. What becomes of the rest? He returned it to the cash desk, or keeps it for next time. We choose and accept."),
        do: async (p, l, h) => { await h.holdUntil(0.06); await show(p, h, tid("report-sums")); await h.holdUntil(0.6); await press(p, h, tid("rest-cash")); await h.holdUntil(0.9); await press(p, h, tid("report-accept")); await waitFor(p, tid("person-title")); },
      },
      {
        ready: tid("person-title"),
        voice: v("Hazırdır. Raufun səhifəsində hər addım qalır: nə vaxt verilib, nəyə xərclənib, nə qədər qaytarılıb. Kassa da, xərc də uçotda özü yazıldı.",
          "Готово. На странице Рауфа остаётся каждый шаг: когда дали, на что потратил, сколько вернул. И касса, и расход записались в учёт сами.",
          "Done. Every step stays on Rauf's page: when he was given money, what he spent it on, how much he returned. The cash desk and the cost were written into the books by themselves."),
        do: async (p, l, h) => { await h.holdUntil(0.14); await show(p, h, tid("person-story")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Yenə pul vermək də belə asandır: kimə, nə qədər, haradan. Bu hələ xərc deyil, pul sadəcə onun adındadır. Xərcə çeklər gələndə yazılacaq.",
          "Выдать снова так же просто: кому, сколько и откуда. Это ещё не расход, деньги просто числятся за человеком. В расход они уйдут, когда придут чеки.",
          "Giving money again is just as easy: to whom, how much and from where. It is not a cost yet, the money is only in the person's name. It becomes a cost when the receipts come."),
        do: async (p, l, h) => { await go(p, "/accounting/accountable/give", tid("person-pick")); await h.holdUntil(0.2); await press(p, h, `${tid("person-pick")} button:has-text('Rauf')`); await type(p, h, tid("give-amount"), "150", 0.42); await h.holdUntil(0.56); await show(p, h, tid("give-effect")); await h.holdUntil(0.95); },
      },
    ],
  },

  // ── Valyuta (card 047j; the example — accounting-more-film-seed.mjs abroad) ──
  "accounting-currency": {
    route: "/accounting/currency", title: v("Valyuta: avro ilə borc və ödəniş", "Валюта: долг и оплата в евро", "Currency: a Debt and a Payment in Euros"),
    posterAfterScene: 0,
    scenes: [
      {
        ready: tid("currency-debts"),
        voice: v("Qəhvəni xaricdən alırsınız və avro ilə ödəyirsiniz. Məzənnə hər gün dəyişir, ona görə manatla borc da dəyişir. Bu səhifə ikisini yan-yana göstərir: valyutada və bugünkü məzənnə ilə manatda.",
          "Вы покупаете кофе за границей и платите в евро. Курс каждый день другой, поэтому долг в манатах тоже меняется. Эта страница показывает обе цифры рядом: в валюте и в манатах по сегодняшнему курсу.",
          "You buy coffee abroad and pay in euros. The rate is different every day, so the debt in manats changes too. This page shows both side by side: in the currency, and in manats at today's rate."),
        do: async (p, l, h) => { await h.holdUntil(0.4); await show(p, h, tid("currency-debts")); await h.holdUntil(0.72); await show(p, h, tid("currency-money")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Məzənnəni axtarmaq lazım deyil: proqram onu hər gün Mərkəzi Bankdan özü götürür. Altında yazılıb ki, avro bahalaşıb, yoxsa ucuzlaşıb. Bankınız başqa məzənnə deyibsə, onu əl ilə yaza bilərsiniz.",
          "Искать курс не нужно: программа каждый день сама берёт его у Центрального банка. Под ним написано, подорожал евро или подешевел. Если ваш банк назвал другой курс, его можно вписать руками.",
          "There is no need to look for the rate: every day the program takes it from the Central Bank by itself. Below it you see whether the euro has become dearer or cheaper. If your bank named another rate, you can write it by hand."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await show(p, h, tid("currency-rates")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Hesabda beş yüz avro var, borc isə min üç yüzdür. Əvvəlcə valyuta alırıq: nə qədər avro, bank neçə manat istəyir. Bank Mərkəzi Bankdan baha satırsa, proqram fərqi özü tapıb xərcə yazacaq.",
          "На счёте пятьсот евро, а долг тысяча триста. Сначала покупаем валюту: сколько евро и сколько манатов просит банк. Если банк продаёт дороже Центрального, программа сама найдёт разницу и запишет её в расход.",
          "There are five hundred euros on the account, and the debt is one thousand three hundred. First we buy currency: how many euros, and how many manats the bank asks. If the bank sells dearer than the Central Bank, the program finds the difference and writes it as a cost."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await press(p, h, tid("currency-buy")); await waitFor(p, tid("currency-form-title")); await type(p, h, "[data-testid='currency-form-page'] input[inputmode='decimal'] >> nth=1", "1000", 0.5); await h.holdUntil(0.56); await type(p, h, "[data-testid='currency-form-page'] input[inputmode='decimal'] >> nth=0", "1998", 0.72); await h.holdUntil(0.8); await show(p, h, tid("currency-effect")); await h.holdUntil(0.95); await press(p, h, tid("currency-save")); await waitFor(p, tid("currency-done")); },
      },
      {
        voice: v("İndi təchizatçıya ödəyirik. Qaiməni seçirik, məbləğ özü yazılır. Sağda «Nə dəyişəcək»: borc tam bağlanır, avro bahalaşdığı üçün borcunuz manatla bir az artmışdı, bu fərq də burada görünür.",
          "Теперь платим поставщику. Выбираем накладную, сумма встаёт сама. Справа «Что изменится»: долг закрывается полностью, а евро за это время подорожал, и в манатах долг немного вырос. Эта разница тоже видна здесь.",
          "Now we pay the supplier. We choose the invoice and the sum is filled in. On the right you see what will change: the debt is closed, and as the euro has become dearer, the debt in manats had grown a little. That difference is shown here too."),
        do: async (p, l, h) => { await go(p, "/accounting/currency", tid("currency-debts")); await h.holdUntil(0.18); await press(p, h, `${tid("currency-debts")} [data-testid^='pay-']`); await waitFor(p, tid("currency-effect")); await h.holdUntil(0.46); await show(p, h, tid("currency-effect")); await h.holdUntil(0.94); await press(p, h, tid("currency-save")); await waitFor(p, tid("currency-done")); },
      },
      {
        ready: tid("currency-payment-title"),
        voice: v("Ödəniş yazıldı: nə qədər avro, hansı məzənnə ilə, manatla neçədir. Ayın sonunda qalan valyutanı da proqram özü yenidən qiymətləndirir, siz yalnız ayı bağlayırsınız.",
          "Платёж записан: сколько евро, по какому курсу и сколько это в манатах. В конце месяца программа сама переоценит и оставшуюся валюту, вам нужно только закрыть месяц.",
          "The payment is written: how many euros, at which rate, and what it is in manats. At the end of the month the program also revalues the currency that is left; you only have to close the month."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await show(p, h, tid("currency-sum")); await h.holdUntil(0.34); await show(p, h, tid("currency-manats")); await h.holdUntil(0.95); },
      },
    ],
  },

  // ── Gömrük və daşınma (card 047k; the example — accounting-more-film-seed.mjs abroad) ──
  "accounting-landed": {
    route: "/accounting/landed", title: v("Gömrük və daşınma malın qiymətinə", "Таможня и доставка в цене товара", "Customs and Carriage in the Price of Goods"),
    posterAfterScene: 0,
    scenes: [
      {
        ready: tid("landed-waiting"),
        voice: v("Qaimədə qəhvənin kilosu altı avro yarımdır. Amma sərhəddə rüsum, yolda daşınma ödəmisiniz. Bunları qiymətə qatmasanız, zərərinə sata bilərsiniz və bilməzsiniz. Bu səhifə hər malın əslində neçəyə başa gəldiyini hesablayır.",
          "По накладной килограмм кофе стоит шесть с половиной евро. Но на границе вы заплатили пошлину, а за дорогу — перевозчику. Не добавите это в цену — можете продавать в убыток и не знать об этом. Эта страница считает, во что товар обошёлся на самом деле.",
          "On the invoice a kilo of coffee costs six and a half euros. But you paid duty at the border and carriage for the road. Leave these out of the price and you may be selling at a loss without knowing it. This page counts what the goods really came to."),
        do: async (p, l, h) => { await h.holdUntil(0.5); await show(p, h, tid("landed-waiting")); await h.holdUntil(0.95); await press(p, h, `${tid("landed-waiting")} [data-testid^='customs-']`); },
      },
      {
        ready: tid("paper-title"),
        voice: v("Bəyannaməni əlinizə götürün və məbləğləri köçürün. Əvvəl rəsmiləşdirmə yığımı. Sonra rüsum: faizi yazırıq, proqram məbləği özü təklif edir. Bəyannamədə olmayanı boş saxlayın.",
          "Возьмите декларацию и перенесите суммы. Сначала сбор за оформление. Потом пошлина: пишем процент, сумму программа предлагает сама. Чего в декларации нет, оставьте пустым.",
          "Take the declaration and copy the sums. First the processing fee. Then the duty: we write the per cent and the program suggests the sum. What is not in the declaration, leave empty."),
        do: async (p, l, h) => { await h.holdUntil(0.28); await type(p, h, tid("sum-of-fee"), "100", 0.42); await h.holdUntil(0.5); await type(p, h, tid("duty-percent"), "15", 0.6); await waitFor(p, tid("take-duty")); await h.holdUntil(0.7); await press(p, h, tid("take-duty")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Sərhəddə ödədiyiniz ƏDV qiymətə girmir: proqram onu elə bu ayın ƏDV-sindən çıxacaq. Sağda isə kiloqramın yeni qiyməti görünür. «Qiymətə əlavə et» basırıq.",
          "НДС, уплаченный на границе, в цену не входит: программа вычтет его из НДС этого же месяца. А справа видно, сколько теперь стоит килограмм. Нажимаем «Добавить в цену».",
          "The VAT you paid at the border does not go into the price: the program takes it off this month's VAT. On the right you see what a kilo costs now. Press “Add to the price”."),
        do: async (p, l, h) => { await h.holdUntil(0.06); await press(p, h, tid("take-vat")); await h.holdUntil(0.5); await show(p, h, tid("paper-goods")); await h.holdUntil(0.92); await press(p, h, tid("paper-post")); await waitFor(p, tid("paper-state")); },
      },
      {
        voice: v("Daşınma da belə: qaiməni seçirik, kim daşıyıb, neçəyə. Bir neçə mal varsa, xərci qiymətə və ya miqdara görə bölmək olar.",
          "С перевозкой так же: выбираем накладную, кто вёз и сколько взял. Если товаров несколько, расход можно разделить по цене или по количеству.",
          "Carriage goes the same way: we choose the invoice, who carried the goods and for how much. If there are several items, the cost can be shared by price or by quantity."),
        do: async (p, l, h) => { await go(p, "/accounting/landed", `${tid("landed-carriage")}`); await press(p, h, tid("landed-carriage")); await waitFor(p, "[data-testid^='source-']"); await press(p, h, "[data-testid^='source-']:has-text('Trieste')"); await waitFor(p, tid("paper-title")); await press(p, h, "[data-testid^='carrier-']:has-text('Yol')"); await type(p, h, tid("sum-of-service"), "354", 0.56); await h.holdUntil(0.95); },
      },
      {
        voice: v("Budur nəticə. Zolaq qiymətin nədən ibarət olduğunu göstərir: təchizatçının qiyməti, gömrük, daşınma. Satış qiymətini artıq buna baxıb qoyun. Mal artıq satılıbsa, onun payını proqram ay bağlananda özü xərcə yazacaq.",
          "Вот результат. Полоска показывает, из чего сложилась цена: поставщик, таможня, перевозка. Цену продажи теперь ставьте, глядя на неё. Если часть товара уже продана, её долю программа запишет в расход сама, когда закроется месяц.",
          "Here is the result. The bar shows what the price is made of: the supplier, the customs, the carriage. Set your selling price by it. If some of the goods are sold already, the program writes their share as a cost when the month is closed."),
        // The carriage is added here, not at the end of the scene before: its sentence is short, and the film would stand silent.
        do: async (p, l, h) => { await press(p, h, tid("paper-post")); await waitFor(p, tid("paper-state")); await go(p, "/accounting/landed", tid("landed-costs")); await show(p, h, tid("landed-costs")); await h.holdUntil(0.95); },
      },
    ],
  },

  // ── Mənfəət və vergi (card 047l; the example — the books as they are) ──
  "accounting-profit": {
    route: "/accounting/profit", title: v("Nə qədər qazandıq? Mənfəət və vergi", "Сколько мы заработали? Прибыль и налог", "How Much Did We Earn? Profit and Its Tax"),
    posterAfterScene: 0,
    scenes: [
      {
        ready: tid("profit-ladder"),
        voice: v("Satış çoxdur, bəs əlinizdə nə qalır? Bu səhifə sualın cavabını bir cümlə ilə deyir: bu ay nə qədər qazanmısınız. Heç nə yazmağa ehtiyac yoxdur, hamısı sənədlərdən hesablanır.",
          "Продаж много, а что остаётся вам? Эта страница отвечает одной фразой: сколько вы заработали за месяц. Ничего вписывать не нужно, всё считается из документов.",
          "You sell a lot, but what is left for you? This page answers in one sentence: how much you earned this month. There is nothing to write in; it is all counted from the documents."),
        do: async (p, l, h) => { await h.holdUntil(0.34); await show(p, h, tid("profit-title")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Pilləkən kimi oxuyun. Satmısınız. Çıxın malın neçəyə başa gəldiyini. Çıxın ofis və satış xərclərini. Qalan sizin mənfəətinizdir. Sətrə basın: içində nə olduğu açılır.",
          "Читайте как лестницу. Продали. Минус то, во что обошёлся товар. Минус расходы офиса и продаж. Что осталось, то и есть прибыль. Нажмите на строку, и откроется, из чего она состоит.",
          "Read it like a staircase. What you sold. Less what the goods cost. Less the office and selling costs. What is left is your profit. Press a line to see what is in it."),
        do: async (p, l, h) => { await h.holdUntil(0.14); await show(p, h, tid("step-sold")); await h.holdUntil(0.28); await show(p, h, tid("step-cost")); await h.holdUntil(0.44); await show(p, h, tid("step-office")); await h.holdUntil(0.62); await show(p, h, tid("step-profit")); await h.holdUntil(0.8); await press(p, h, `${tid("step-office")} button, button${tid("step-office")}`); await h.holdUntil(0.96); },
      },
      {
        voice: v("Yuxarıda ilin ayları var: hansı ay qazanclı, hansı zərərli keçib. Bir aya basın, bütün səhifə həmin ayı göstərəcək.",
          "Наверху месяцы года: какой был прибыльным, какой убыточным. Нажмите на месяц, и вся страница покажет его.",
          "At the top are the months of the year: which one brought a profit and which a loss. Press a month and the whole page shows it."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.12); await show(p, h, tid("profit-year")); await h.holdUntil(0.56); await press(p, h, `${tid("profit-year")} [data-testid^='profit-month-'] >> nth=-2`); await h.holdUntil(0.95); },
      },
      {
        voice: v("Mənfəət vergisini də proqram hesablasın. Hansı aydan başlayacağını və faizi yazırıq, faizi mühasibiniz təsdiqləyir. İlin əvvəlini başqa proqramda aparmısınızsa, o ayların mənfəətini bir rəqəmlə yazın.",
          "Пусть и налог на прибыль считает программа. Пишем, с какого месяца начать, и процент; процент подтверждает ваш бухгалтер. Если начало года вели в другой программе, впишите прибыль тех месяцев одной цифрой.",
          "Let the program count the profit tax too. We write from which month to begin and the per cent; your accountant confirms it. If you kept the beginning of the year in another program, write the profit of those months as one figure."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await show(p, h, tid("profit-begin")); await h.holdUntil(0.34); await show(p, h, tid("begin-rate")); await h.holdUntil(0.66); await show(p, h, tid("begin-earlier")); await h.holdUntil(0.94); await press(p, h, tid("begin-go")); await waitFor(p, tid("profit-tax")); },
      },
      {
        ready: tid("profit-tax"),
        voice: v("İndi görünür: ilin əvvəlindən nə qədər mənfəət var, vergi nə qədərdir və nə qədər ödəmək qalıb. Vergini azaltmayan xərcləriniz varsa, «Vergini dəqiqləşdir» basıb yazın.",
          "Теперь видно: сколько прибыли с начала года, какой с неё налог и сколько осталось заплатить. Если есть расходы, которые налог не уменьшают, нажмите «Уточнить налог» и впишите их.",
          "Now you see how much profit there is since the beginning of the year, what the tax on it is and how much is still to pay. If you have costs that do not reduce the tax, press Refine the tax and write them in."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await show(p, h, tid("profit-tax")); await h.holdUntil(0.66); await show(p, h, tid("tax-change")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Rəqəmlər canlıdır: yeni sənəd yazsanız, dəyişəcək. Uçota isə ay bağlananda yazılır. Dekabr bağlananda ilin mənfəəti ayrıca hesaba keçir və yeni il sıfırdan başlayır.",
          "Цифры живые: напишете новый документ — они изменятся. А в учёт они записываются при закрытии месяца. Когда закроется декабрь, прибыль года уйдёт на отдельный счёт, и новый год начнётся с нуля.",
          "The figures are live: write a new document and they change. They go into the books when the month is closed. When December is closed, the year's profit moves to an account of its own and the new year begins from zero."),
        do: async (p, l, h) => { await h.holdUntil(0.16); await show(p, h, tid("profit-standing")); await h.holdUntil(0.95); },
      },
    ],
  },

  // ── Balans və mənfəət (card 047o): the two official reports ──
  "accounting-forms": {
    route: "/accounting/reports/forms", title: v("Balans və mənfəət: rəsmi hesabat", "Баланс и прибыль: официальный отчёт", "Balance Sheet and Profit: the Official Report"),
    posterAfterScene: 1,
    scenes: [
      {
        ready: tid("bar-have"),
        voice: v("Şirkətin nəyi var və bunun nə qədəri onun özünündür? Balans məhz bunu göstərir. Əvvəllər onu köhnə proqramdan və ya mühasibdən gözləyirdiniz. İndi balans sənədlərdən özü yığılır.",
          "Что есть у компании и сколько из этого её собственное? Именно это показывает баланс. Раньше его ждали от бухгалтера или из старой программы. Теперь баланс собирается из документов сам.",
          "What does the company have, and how much of it is its own? That is what a balance sheet shows. You used to wait for it from the accountant or from the old program. Now it is put together from your documents by itself."),
        do: async (p, l, h) => { await h.holdUntil(0.24); await show(p, h, tid("forms-title")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Birinci zolaq nəyimiz olduğunu göstərir: pul, mal, avadanlıq, müştərilərin borcu. İkinci zolaq bunun kimin pulu olduğunu göstərir. Aşağıda hər sətrin məbləği var. Sətrə basın: hansı hesablardan yığıldığı açılır.",
          "Первая полоса показывает, что у нас есть: деньги, товар, оборудование, долги клиентов. Вторая показывает, чьи это деньги. Ниже сумма каждой строки. Нажмите на строку, и откроется, из каких счетов она собрана.",
          "The first bar shows what we have: money, goods, equipment, what customers owe. The second one shows whose money it is. Below is the sum of every line. Press a line to see which accounts it is made of."),
        do: async (p, l, h) => { await h.holdUntil(0.06); await show(p, h, tid("bar-have")); await h.holdUntil(0.38); await show(p, h, tid("bar-whose")); await h.holdUntil(0.6); await show(p, h, tid("side-have")); await h.holdUntil(0.74); await press(p, h, `${tid("line-53")} button`); await h.holdUntil(0.96); },
      },
      {
        voice: v("«Mənfəət» bölməsinə keçirik. Burada yol satışdan başlayır: malın bizə neçəyə başa gəldiyi, satış və ofis xərcləri, vergi. Sonda şirkətə nə qaldığı yazılır.",
          "Переходим в раздел «Прибыль». Путь начинается с продаж: во что обошёлся товар, расходы на продажи и офис, налог. В конце написано, что осталось компании.",
          "We go to Profit. The way begins with what was sold: then what the goods cost, the selling and office costs, the tax. At the end you see what is left to the company."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.05); await press(p, h, `${tid("forms-report")} button >> nth=1`); await waitFor(p, tid("profit-ladder")); await h.holdUntil(0.28); await show(p, h, tid("profit-60")); await h.holdUntil(0.46); await show(p, h, tid("profit-72")); await h.holdUntil(0.76); await show(p, h, tid("profit-net")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Yuxarıdakı addımlar hesabata nə çatmadığını deyir. Məsələn, nizamnamə kapitalı. Təsisçilərin qoyduğu məbləği yazırıq, qalanını proqram uçotdan əvvəl qazanılmış mənfəət kimi göstərir. Yazmazdan əvvəl köhnə balansla tutuşdurun.",
          "Шаги наверху говорят, чего не хватает для отчёта. Например, уставный капитал. Вписываем, сколько вложили учредители, а остальное программа показывает как прибыль, заработанную до начала учёта. Перед записью сверьте с прежним балансом.",
          "The steps at the top say what the report still needs. For example, the share capital. We write how much the founders put in, and the program shows the rest as profit earned before the books. Compare it with the old balance sheet before you write it in."),
        do: async (p, l, h) => { await h.holdUntil(0.04); await show(p, h, tid("forms-steps")); await h.holdUntil(0.26); await press(p, h, tid("go-capital")); await waitFor(p, tid("capital-nominal")); await h.holdUntil(0.4); await type(p, h, tid("capital-nominal"), "10000", 0.52); await h.holdUntil(0.58); await show(p, h, tid("capital-rest")); await h.holdUntil(0.94); await press(p, h, tid("forms-save")); },
      },
      {
        voice: v("Formada keçən il də olmalıdır. Uçotu burada bu il başlamısınızsa, keçən ilin rəqəmlərini köhnə hesabatdan yazın. Balansın iki tərəfi bərabər deyilsə, proqram fərqi göstərir və yadda saxlamır.",
          "В форме нужен и прошлый год. Если учёт здесь начат в этом году, впишите прошлогодние цифры из старого отчёта. Если стороны баланса не равны, программа покажет разницу и не сохранит.",
          "The form needs last year too. If your books began here this year, write last year's figures from the old report. If the two sides of the balance sheet are not equal, the program shows the difference and does not save it."),
        do: async (p, l, h) => { await h.holdUntil(0.18); await press(p, h, tid("go-before")); await waitFor(p, tid("balance-20")); await h.holdUntil(0.4); await show(p, h, tid("balance-20")); await h.holdUntil(0.62); await type(p, h, tid("balance-20"), "3000", 0.74); await h.holdUntil(0.8); await show(p, h, tid("years-uneven")); await h.holdUntil(0.96); },
      },
      {
        voice: v("«Çap vərəqi» rəsmi formanı göstərir. O, həmişə Azərbaycan dilindədir, sonda imza yerləri var. Addımlar bitməyibsə, vərəqdə «ilkin variant» yazılır. «PDF aç» və «Excel yüklə» düymələri yuxarıdadır. Təqdim etməzdən əvvəl hesabatı mühasibiniz yoxlasın.",
          "«Печатный лист» показывает официальную форму. Она всегда на азербайджанском, в конце места для подписей. Пока шаги не закончены, на листе написано, что это предварительный вариант. Кнопки «Открыть PDF» и «Скачать Excel» наверху. Перед сдачей пусть отчёт проверит ваш бухгалтер.",
          "Printed sheet shows the official form. It is always in Azerbaijani, with places for the signatures at the end. Until the steps are done, the sheet says it is a draft. Open PDF and Download Excel are at the top. Let your accountant check the report before you hand it in."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.04); await press(p, h, `${tid("forms-report")} button >> nth=2`); await waitFor(p, tid("forms-paper")); await h.holdUntil(0.16); await show(p, h, tid("forms-paper")); await h.holdUntil(0.4); await show(p, h, tid("paper-draft")); await h.holdUntil(0.6); await top(p); await show(p, h, tid("forms-pdf")); await h.holdUntil(0.74); await show(p, h, tid("forms-excel")); await h.holdUntil(0.95); },
      },
    ],
  },
  // ── ƏDV-nin depozit hesabı (cards 040a and 047n; the example — the books as they are) ──
  "accounting-vat-deposit": {
    route: "/accounting/bank", title: v("ƏDV-nin depozit hesabı: bir ödəniş, iki hesab", "Депозитный счёт НДС: один платёж, два счёта", "The VAT Deposit Account: One Payment, Two Accounts"),
    posterAfterScene: 2,
    scenes: [
      {
        ready: tid("debts-customer"),
        voice: v("ƏDV ödəyicisi olan şirkətin iki hesabı var: adi hesablaşma hesabı və ƏDV-nin depozit hesabı. Müştəri bir qaiməyə görə pulu iki yerə göndərir: malın dəyərini birinə, ƏDV-ni o birinə. Uçotda isə bu, bir ödənişdir.",
          "У компании, которая платит НДС, два счёта: обычный расчётный и депозитный счёт НДС. За одну накладную покупатель присылает деньги в два места: за товар на один, НДС на другой. А в учёте это один платёж.",
          "A company that pays VAT has two accounts: an ordinary one and the VAT deposit account. For one invoice a customer sends the money to two places: for the goods to one, the VAT to the other. In the books it is one payment."),
        do: async (p, l, h) => { await h.holdUntil(0.16); await show(p, h, tid("money-total")); await h.holdUntil(0.6); await show(p, h, `${tid("debts-customer")} [data-testid^='debt-']:has-text('Dəniz')`); await h.holdUntil(0.94); await press(p, h, `${tid("debts-customer")} [data-testid^='debt-']:has-text('Dəniz') a`); },
      },
      {
        ready: tid("payment-amount"),
        voice: v("«Dəniz Otel» ödəyib. Bütün məbləği yazırıq, ƏDV daxil: min iki yüz doxsan bir manat. Sonra ƏDV-nin on səkkiz faiz olduğunu seçirik.",
          "«Дениз Отель» заплатил. Пишем всю сумму вместе с НДС: тысяча двести девяносто один манат. И выбираем, что НДС восемнадцать процентов.",
          "Deniz Hotel has paid. We write the whole sum with VAT in it: one thousand two hundred and ninety-one manats. Then we choose eighteen per cent VAT."),
        do: async (p, l, h) => { await type(p, h, tid("payment-amount"), "1291,51", 0.5); await h.holdUntil(0.7); await press(p, h, tid("vat-vat18")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Aşağıda sual var: pul hansı hesaba gəldi? «Mal hesaba, ƏDV depozitə» basırıq. Proqram məbləği özü bölür və hər hesabda nə qədər olacağını göstərir. Hesablamaq lazım deyil.",
          "Ниже вопрос: на какой счёт пришли деньги? Нажимаем «За товар на счёт, НДС на депозит». Программа сама делит сумму и показывает, сколько станет на каждом счёте. Считать ничего не нужно.",
          "Below is a question: which account did the money come to? We press Goods to the account, VAT to the deposit. The program divides the sum by itself and shows what each account will hold. There is nothing to count."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await show(p, h, tid("payment-ways")); await h.holdUntil(0.32); await press(p, h, tid("way-two")); await h.holdUntil(0.6); await show(p, h, tid("way-places")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Yoxlayıb keçiririk. Qaimə bağlandı, hər iki hesab artdı, büdcəyə ƏDV də hesablandı. Bankın iki sətri uçotda bir sənəddir.",
          "Проверяем и проводим. Накладная закрыта, оба счёта выросли, НДС в бюджет начислен. Две строки банка в учёте — один документ.",
          "We check and post. The invoice is closed, both accounts have grown, and the VAT to the budget is charged. The bank's two lines are one document in the books."),
        do: async (p, l, h) => { await press(p, h, tid("payment-next")); await waitFor(p, tid("payment-post")); await h.holdUntil(0.2); await press(p, h, tid("payment-post")); await waitFor(p, tid("payment-done")); await top(p); await h.holdUntil(0.4); await show(p, h, tid("payment-done")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Təchizatçıya ödəyəndə də belədir: «Pul getdi», kimə, nə qədər. «Malı hesabdan, ƏDV-ni depozitdən» seçəndə ƏDV hissəsi depozitdən gedir. Orada pul çatmırsa, proqram nə qədər artırmalı olduğunuzu deyəcək.",
          "Когда платите поставщику, всё так же: «Деньги ушли», кому, сколько. Выберите «За товар со счёта, НДС с депозита», и часть НДС уйдёт с депозитного. Не хватает там денег — программа скажет, на сколько пополнить.",
          "Paying a supplier is the same: Money went out, to whom, how much. Choose Goods from the account, VAT from the deposit, and the VAT part leaves the deposit account. If there is not enough there, the program says how much to add."),
        do: async (p, l, h) => { await go(p, "/accounting/bank", tid("debts-supplier")); await press(p, h, `${tid("debts-supplier")} [data-testid^='debt-'] a`); await waitFor(p, tid("payment-amount")); await h.holdUntil(0.34); await type(p, h, tid("payment-amount"), "590", 0.44); await press(p, h, tid("vat-vat18")); await press(p, h, tid("way-two")); await h.holdUntil(0.68); await show(p, h, tid("way-places")); await h.holdUntil(0.95); },
      },
    ],
  },

  // ── ƏDV ödəməyən şirkət (card 047m; the example — before the books: accounting-film-seed.mjs begin) ──
  "accounting-no-vat": {
    route: "/accounting/settings/taxes", title: v("ƏDV ödəməyən şirkət", "Компания без НДС", "A Company That Does Not Pay VAT"),
    posterAfterScene: 1,
    scenes: [
      {
        ready: tid("erp-vat-exempt"),
        voice: v("Şirkətiniz ƏDV ödəyicisi deyil? Onda təchizatçının qaiməsindəki ƏDV sizə qayıtmır: o, malın qiymətidir. Proqrama bunu bir dəfə deyin, qalanını özü edəcək. «Vergilər» səhifəsində «ƏDV ödəmirik» seçirik.",
          "Ваша компания не платит НДС? Тогда НДС из накладной поставщика к вам не вернётся: это часть цены товара. Скажите программе об этом один раз, остальное она сделает сама. На странице «Налоги» выбираем «НДС не платим».",
          "Your company does not pay VAT? Then the VAT on a supplier's invoice never comes back to you: it is part of the price of the goods. Tell the program once and it does the rest. On the Taxes page we choose We do not pay VAT."),
        do: async (p, l, h) => { await h.holdUntil(0.78); await press(p, h, tid("erp-vat-exempt")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Hansı aydan? Qayda ayın əvvəlindən işləyir, ona görə hələ sənəd yazmadığınız ayı seçin. Yadda saxlayırıq.",
          "С какого месяца? Правило действует с начала месяца, поэтому выберите тот, где документов ещё нет. Сохраняем.",
          "From which month? The rule works from the beginning of a month, so choose one where you have no documents yet. We save."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await show(p, h, tid("erp-vat-apply")); await h.holdUntil(0.84); await press(p, h, tid("erp-vat-ok")); await h.holdUntil(0.97); },
      },
      {
        voice: v("Yoxlayaq. Mal qəbul edirik: qəhvə, qaimədə ƏDV ayrıca yazılıb. Son addımda baxın: ƏDV malın qiymətinə daxildir. Yüz manatlıq mal anbara yüz on səkkiz manatla girir. «Keçir» basırıq.",
          "Проверим. Принимаем товар: кофе, в накладной НДС стоит отдельно. Посмотрите на последнем шаге: НДС входит в цену товара. То, что стоит сто манатов, приходит на склад по сто восемнадцать. Нажимаем «Провести».",
          "Let us check. We receive goods: coffee, and the invoice shows VAT apart. Look at the last step: the VAT goes into the price of the goods. What costs a hundred manats comes into stock at one hundred and eighteen. Press “Post”."),
        do: async (p, l, h) => { await go(p, "/warehouse/receipts/new", `${tid("usual-parties")} button`); await press(p, h, `${tid("usual-parties")} button:has-text('Kofe')`); await press(p, h, tid("step-next")); await waitFor(p, `${tid("goods-cards")} button`); await h.holdUntil(0.3); await press(p, h, `${tid("goods-cards")} button:has-text('Qəhvə dənəli')`); await h.holdUntil(0.44); await press(p, h, tid("step-next")); await waitFor(p, tid("vat-in-cost")); await show(p, h, tid("vat-in-cost")); await h.holdUntil(0.94); await press(p, h, tid("step-post")); await waitFor(p, tid("document-done")); },
      },
      {
        voice: v("Satışda isə ƏDV yoxdur: qiyməti yazırsınız, müştəri məhz onu ödəyir. ƏDV haqqında heç bir sual verilmir və aylıq ƏDV hesabatı da sizdən istənilmir.",
          "А в продаже НДС нет: пишете цену, и покупатель платит ровно её. Никаких вопросов про НДС программа не задаёт, и месячного отчёта по НДС от вас тоже не ждёт.",
          "In a sale there is no VAT: you write a price and the customer pays exactly that. The program asks nothing about VAT, and it does not expect a monthly VAT report from you either."),
        do: async (p, l, h) => { await go(p, "/warehouse/sales/new", `${tid("usual-parties")} button`); await press(p, h, `${tid("usual-parties")} button:has-text('Sahil')`); await press(p, h, tid("step-next")); await waitFor(p, `${tid("goods-cards")} button`); await press(p, h, `${tid("goods-cards")} button:has-text('Qəhvə dənəli')`); await h.holdUntil(0.44); await press(p, h, tid("step-next")); await waitFor(p, tid("step-post")); await h.holdUntil(0.6); await show(p, h, tid("sale-without-vat")); await h.holdUntil(0.96); },
      },
      {
        voice: v("Sonra ƏDV ödəyicisi olsanız, həmin səhifədə yenidən «ƏDV ödəyirik» seçəcəksiniz. Keçmiş aylar dəyişməyəcək: hər ay öz qaydası ilə qalır.",
          "Станете плательщиком НДС — на той же странице снова выберете «НДС платим». Прошлые месяцы не изменятся: каждый остаётся со своим правилом.",
          "If you become a VAT payer later, choose We pay VAT on the same page again. The months before do not change: each keeps its own rule."),
        do: async (p, l, h) => { await go(p, "/accounting/settings/taxes", tid("erp-vat-payer")); await h.holdUntil(0.34); await show(p, h, tid("erp-vat-payer")); await h.holdUntil(0.95); },
      },
    ],
  },

  // ── The balances in dollars (card 047q) ──────────────────────────────────
  "accounting-opening-currency": {
    route: "/accounting/settings/opening", title: v("Valyutada başlanğıc qalıqlar", "Остатки на начало в валюте", "Opening Balances in Currency"),
    posterAfterScene: 2,
    scenes: [
      {
        ready: tid("opening-tiles"),
        voice: v("Bankda dollarınız var, yaxud xarici təchizatçıya borclusunuz? Köhnə proqramdan keçəndə onları da buraya yazırıq. Əvvəlcə bankdakı pulu açırıq.",
          "На счёте в банке лежат доллары, или вы должны поставщику за границей? При переходе с прежней программы это тоже записывают здесь. Сначала открываем деньги в банке.",
          "Do you have dollars in the bank, or owe a supplier abroad? When you move from the previous program, that is written here too. First we open the money in the bank."),
        do: async (p, l, h) => { await show(p, h, tid("open-suppliers")); await h.holdUntil(0.5); await show(p, h, tid("open-money")); await h.holdUntil(0.92); await press(p, h, tid("open-money")); },
      },
      {
        ready: tid("currency-sums"),
        voice: v("Dollar hesabının iki xanası var. Birinciyə hesabda neçə dollar olduğunu yazırıq: beş min. İkincini proqram özü doldurur: həmin günün məzənnəsi ilə bu, səkkiz min beş yüz manatdır.",
          "У долларового счёта две ячейки. В первую пишем, сколько на счёте долларов: пять тысяч. Вторую программа заполняет сама: по курсу того дня это восемь тысяч пятьсот манатов.",
          "The dollar account has two boxes. In the first we type how many dollars are on it: five thousand. The program fills in the second by itself: at the rate of that day it is eight thousand five hundred manats."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await type(p, h, tid("currency-amount"), "5000", 0.5); await h.holdUntil(0.6); await show(p, h, tid("manats-amount")); await h.holdUntil(0.96); },
      },
      {
        voice: v("Köhnə proqramda manatla başqa məbləğ dura bilər. Onda onu yazın: məsələn, səkkiz min dörd yüz əlli. Aşağıda fərqin nə qədər olduğu dərhal görünür. Heç nəyi düzəltmək lazım deyil: ay bağlananda proqram onu özü məzənnə fərqinə yazacaq.",
          "В прежней программе сумма в манатах может быть другой. Тогда впишите её: например, восемь тысяч четыреста пятьдесят. Ниже сразу видно, какая получилась разница. Исправлять ничего не нужно: при закрытии месяца программа сама запишет её в курсовую разницу.",
          "The previous program may show another sum in manats. Then type that one: for example, eight thousand four hundred fifty. Below you see at once what the difference is. There is nothing to correct: when the month is closed, the program writes it off as an exchange difference by itself."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await type(p, h, tid("manats-amount"), "8450", 0.42); await h.holdUntil(0.5); await show(p, h, tid("rate-difference")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Yanda sürüngəc var. Onu çəkin və baxın: məzənnə dəyişsə, pulunuz manatla nə qədər artar və ya azalar. Bu, yalnız baxmaq üçündür, heç nə yazılmır. İndi isə «Qalıqları yaz» basırıq.",
          "Рядом есть ползунок. Потяните его и посмотрите: если курс изменится, на сколько ваших денег в манатах станет больше или меньше. Это только посмотреть, ничего не записывается. А теперь нажимаем «Внести остатки».",
          "Beside it there is a slider. Pull it and see how much more or less your money would be in manats if the rate changed. It is only to look, nothing is written. And now we press Enter the balances."),
        do: async (p, l, h) => {
          await show(p, h, tid("change-range")); await h.holdUntil(0.24);
          for (const [value, until] of [["3", 0.32], ["7", 0.4], ["-4", 0.52], ["0", 0.62]]) { await p.locator(tid("change-range")).fill(value).catch(() => missing("change-range")); await h.holdUntil(until); }
          await h.holdUntil(0.84); await press(p, h, tid("opening-post")); await waitFor(p, tid("opening-state"));
        },
      },
      {
        ready: tid("opening-state"),
        voice: v("Sonra borclar. Qaimə əlavə edirik, təchizatçını seçirik, invoysun nömrəsini və məbləği yazırıq: iki min dörd yüz. Bu, manat deyil, dollardır, ona görə adın altında dollar işarəsini basırıq.",
          "Потом долги. Добавляем накладную, находим поставщика по названию и выбираем его. Дальше пишем то, что стоит в инвойсе: его номер и сумму, которую ещё осталось заплатить, две тысячи четыреста. Это не манаты, а доллары, поэтому под именем нажимаем значок доллара.",
          "Then the debts. We add an invoice, find the supplier by name and choose it, then type what stands on the invoice: its number and the sum we still owe, two thousand four hundred. These are dollars, not manats, so we press the dollar sign under the name."),
        do: async (p, l, h) => {
          await press(p, h, tid("opening-back")); await waitFor(p, tid("open-suppliers")); await press(p, h, tid("open-suppliers")); await waitFor(p, tid("add-debt")); await press(p, h, tid("add-debt"));
          await type(p, h, tid("document-counterparty"), "Anadolu", 0.42); await waitFor(p, tid("counterparty-results"), 5000); await press(p, h, `${tid("counterparty-results")} :text('Anadolu Makina') >> nth=0`);
          await type(p, h, tid("debt-number"), "AM-207", 0.6); await type(p, h, tid("debt-amount"), "2400", 0.74); await h.holdUntil(0.88); await press(p, h, tid("debt-currency-USD"));
        },
      },
      {
        ready: tid("manats-amount"),
        voice: v("ƏDV xanası yox oldu: idxalın ƏDV-si gömrükdə ödənilir, təchizatçının borcunda yoxdur. Manatla məbləğ yenə məzənnə ilə özü durdu. Bu təchizatçı ilə dollarda müqavilə hələ yoxdursa, proqram onu özü yaradır. Yazırıq.",
          "Ячейка с НДС исчезла: НДС за импорт платят на таможне, в долге поставщику его нет. Сумма в манатах снова встала по курсу сама. Если договора в долларах с этим поставщиком ещё нет, программа создаст его сама. Записываем.",
          "The VAT box is gone: VAT on imports is paid at the customs, the supplier's debt has none. The sum in manats has again been filled in at the rate. If there is no contract in dollars with this supplier yet, the program makes one by itself. We write it."),
        do: async (p, l, h) => { await h.holdUntil(0.14); await show(p, h, tid("next-currency")); await h.holdUntil(0.4); await show(p, h, tid("manats-amount")); await h.holdUntil(0.82); await press(p, h, tid("debt-done")); await press(p, h, tid("opening-post")); await waitFor(p, tid("opening-state")); },
      },
      {
        voice: v("Hazırdır. Bundan sonra «Valyuta» səhifəsində hər şey bir yerdədir: neçə dollarınız var və kimə neçə dollar borclusunuz. Borcu elə buradan, dollarla ödəyirsiniz.",
          "Готово. Дальше всё собрано на странице «Валюта»: сколько у вас долларов и кому сколько долларов вы должны. Отсюда же долг и платят, долларами.",
          "Done. From now on everything is together on the Currency page: how many dollars you have and how many you owe to whom. You pay the debt from here too, in dollars."),
        do: async (p, l, h) => { await go(p, "/accounting/currency", tid("currency-money")); await h.holdUntil(0.34); await show(p, h, tid("currency-money")); await h.holdUntil(0.6); await show(p, h, tid("currency-debts")); await h.holdUntil(0.96); },
      },
    ],
  },
};
