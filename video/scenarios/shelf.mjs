/**
 * The shelves: what is running out, goods read by their barcode and their labels, goods kept for a customer (ERP cards 047c, 047e, 047f), prices (047g).
 *
 * Filmed on the trading company of «Anbar»; its busy last week, its barcodes and what is promised come from scripts/help-video/shelf-film-seed.mjs. Names and quantities
 * in the words and the selectors are the seed's, counted for the days from the 28th to the 31st of December.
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
/** A hand scanner is a fast keyboard that ends with Enter. */
const scan = async (p, code) => { await p.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); }); await p.keyboard.type(code, { delay: 9 }); await p.keyboard.press("Enter"); };
// Inside the application, as a press on the menu does it: a page loaded anew opens the menu and the row of lessons.
const open = async (p, path) => { const moved = await p.evaluate((to) => { if (!window.next?.router?.push) return false; window.next.router.push(to); return true; }, path).catch(() => false); if (!moved) await p.goto(new URL(path, p.url()).href, { waitUntil: "domcontentloaded" }).catch(() => missing(path)); };
const go = async (p, path, selector) => { await open(p, path); await waitFor(p, selector); };
const v = (az, ru, en) => ({ az, ru, en });

const SHORT = (name) => `${tid("supply-list")} li:has-text('${name}')`;
const PARTY = (name) => `${tid("usual-parties")} button:has-text('${name}')`;
const PRICE = (name) => `${tid("price-rows")} li:has-text('${name}')`;
const RISE = (name) => `${tid("rise-cards")} > section:has-text('${name}')`;
const COFFEE = "4760012000257", BEANS = "4760012000479";

export default {
  // ── Nə qurtarır? (card 047c; the example — shelf-film-seed.mjs … shelf) ──
  "warehouse-supply": {
    route: "/warehouse", title: v("Minimum qalıqlar", "Минимальные остатки", "Minimum Stock"),
    read: ["panel"], posterAfterScene: 2,
    scenes: [
      {
        ready: tid("waiting-supply"),
        voice: v("Rəf boş qalanda müştəri başqa yerə gedir. Ona görə proqram hər gün özü baxır: hansı mal nə vaxt qurtaracaq. Bu gün panel deyir ki, iki malı sifariş etmək vaxtıdır. Baxırıq.",
          "Когда полка пустеет, покупатель уходит в другое место. Поэтому программа каждый день сама смотрит, что и когда закончится. Сегодня панель говорит: два товара пора заказать. Посмотрим.",
          "When a shelf stands empty, the customer goes elsewhere. So every day the program looks for itself at what runs out and when. Today the panel says it is time to order two items. Let us look."),
        do: async (p, l, h) => { await h.holdUntil(0.45); await show(p, h, tid("waiting-supply")); await h.holdUntil(0.92); await press(p, h, `${tid("waiting-supply")} a, ${tid("waiting-supply")} button`); },
      },
      {
        ready: SHORT("Kağız stəkan"),
        voice: v("Kağız stəkan. Beş yüz ədəd qalıb, gündə yüz iyirmiyə yaxın gedir, deməli, dörd günə çatır. Yeni mal isə yeddi gün yolda olur. Bu gün sifariş verməsək, rəf üç gün boş qalacaq.",
          "Бумажные стаканы. Осталось пятьсот, в день уходит около ста двадцати, значит, хватит на четыре дня. А новые едут семь дней. Не закажем сегодня, и полка три дня простоит пустой.",
          "Paper cups. Five hundred are left and about a hundred and twenty go each day, so they last four days. But new ones take seven days to arrive. If we do not order today, the shelf stands empty for three days."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await show(p, h, SHORT("Kağız stəkan")); await h.holdUntil(0.72); await show(p, h, `${SHORT("Kağız stəkan")} ${tid("supply-word")}`); },
      },
      {
        voice: v("Bu rəqəmləri heç kim əl ilə yazmayıb: proqram son dörd həftənin satışlarına baxır. Üyüdülmüş qəhvənin adına basaq və necə hesablandığını görək.",
          "Эти цифры никто не вписывал: программа смотрит на продажи последних четырёх недель. Нажмём на молотый кофе и увидим, как это посчитано.",
          "Nobody typed these figures: the program looks at the sales of the last four weeks. Let us press the ground coffee and see how it is counted."),
        do: async (p, l, h) => { await h.holdUntil(0.5); await show(p, h, SHORT("Qəhvə üyüdülmüş")); await h.holdUntil(0.92); await press(p, h, `${SHORT("Qəhvə üyüdülmüş")} [data-testid^='supply-open-']`); },
      },
      {
        ready: tid("supply-shelf"),
        voice: v("Sütunlar həftələrdir, bayramqabağı satış kəskin artıb. Burada iki sual var. Neçə günlük ehtiyat saxlayaq? Bir ay yarım seçirik. Mal neçə gün yolda olur? Yeddi gün. Qutuda on iki paket var. Sağdakı rəf dərhal dəyişir: nə vaxt sifariş verək və nə qədər alaq.",
          "Столбики — это недели, перед праздником продажи резко выросли. Здесь два вопроса. На сколько дней держать запас? Выбираем полтора месяца. Сколько дней товар в пути? Семь. В коробке двенадцать пачек. Полка справа сразу меняется: когда заказывать и сколько брать.",
          "The columns are weeks; before the holiday the sales jumped. There are two questions here. How many days of stock do we keep? We choose a month and a half. How many days is it on the road? Seven. There are twelve packs in a box. The shelf on the right changes at once: when to order and how much to take."),
        do: async (p, l, h) => { await h.holdUntil(0.05); await show(p, h, tid("supply-weeks")); await h.holdUntil(0.36); await press(p, h, tid("keep-45")); await h.holdUntil(0.52); await show(p, h, tid("lead-days")); await h.holdUntil(0.64); await show(p, h, tid("pack-size")); await h.holdUntil(0.78); await show(p, h, tid("shelf-title")); await h.holdUntil(0.94); await press(p, h, tid("supply-save")); },
      },
      {
        voice: v("Yadda saxladıq, siyahıya qayıdırıq. Sifarişin miqdarını proqram özü təklif edir, həm də bütöv qutularla. Razı deyilsinizsə, «artı» və «minus» ilə dəyişin.",
          "Сохранили, возвращаемся к списку. Сколько заказать, программа предлагает сама, и целыми коробками. Не согласны, измените плюсом и минусом.",
          "Saved, and back to the list. The program suggests how much to order by itself, in whole boxes. If you do not agree, change it with plus and minus."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await go(p, "/warehouse/supply", SHORT("Qəhvə üyüdülmüş")); await h.holdUntil(0.45); await show(p, h, `${SHORT("Qəhvə üyüdülmüş")} input`); await h.holdUntil(0.8); await press(p, h, `${SHORT("Qəhvə üyüdülmüş")} [data-testid^='more-']`); },
      },
      {
        voice: v("«Bu həftə» bölməsinə də baxaq: qara çayı sabah sifariş etmək lazımdır. Eyni maşınla gəlsin deyə onu da indi əlavə edirik.",
          "Заглянем и в раздел «На этой неделе»: чёрный чай надо заказать уже завтра. Чтобы он приехал той же машиной, добавим его сейчас.",
          "Let us also look at This week: the black tea has to be ordered tomorrow. So that it comes in the same lorry, we add it now."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await press(p, h, tid("supply-group-soon")); await waitFor(p, SHORT("Qara çay")); await h.holdUntil(0.5); await show(p, h, SHORT("Qara çay")); await h.holdUntil(0.82); await press(p, h, `${SHORT("Qara çay")} [data-testid^='take-']`); },
      },
      {
        voice: v("«Artıq yoldadır»: dənəli qəhvəni təchizatdan artıq istəmişik. Proqram onu ikinci dəfə təklif etmir, ona görə eyni malı iki dəfə almayacaqsınız.",
          "«Уже едет»: кофе в зёрнах мы у закупок уже попросили. Второй раз программа его не предлагает, поэтому один и тот же товар вы дважды не купите.",
          "Already on the way: we have asked purchasing for the coffee beans. The program does not offer them again, so you will not buy the same goods twice."),
        do: async (p, l, h) => { await h.holdUntil(0.08); await press(p, h, tid("supply-group-coming")); await waitFor(p, SHORT("Qəhvə dənəli")); await h.holdUntil(0.45); await show(p, h, SHORT("Qəhvə dənəli")); },
      },
      {
        voice: v("Sağda sorğu hazırdır: üç mal, təchizatçılar üzrə bölünüb, son qiymətlərlə məbləği də var. «Təchizata göndər» basırıq.",
          "Справа готов запрос: три товара, разложены по поставщикам, и сумма по последним ценам. Нажимаем «Отправить в закупки».",
          "On the right the request is ready: three items, sorted by supplier, and the sum at the last prices. We press Send to purchasing."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await show(p, h, tid("supply-request")); await h.holdUntil(0.55); await show(p, h, tid("request-sum")); await h.holdUntil(0.9); await press(p, h, tid("request-send")); },
      },
      {
        ready: tid("supply-sent"),
        voice: v("Hazırdır. Bundan sonra təchizat sifariş verir, mal yola çıxır, gələndə isə siz onu adi qayda ilə qəbul edirsiniz. Səhərlər bu səhifəyə baxmaq bəs edir: rəf boş qalmayacaq.",
          "Готово. Дальше закупки делают заказ, товар выезжает, а когда приедет, вы принимаете его как обычно. Достаточно заглядывать сюда по утрам, и полка не опустеет.",
          "Done. Next, purchasing places the order, the goods set off, and when they arrive you receive them as usual. A look at this page each morning is enough, and the shelf will not run empty."),
        do: async (p, l, h) => { await h.holdUntil(0.25); await show(p, h, `${tid("supply-sent")} ol`); await h.holdUntil(0.92); },
      },
    ],
  },

  // ── Ştrixkod və etiketlər (card 047e; the same example) ──
  "warehouse-labels": {
    route: "/warehouse", title: v("Ştrixkod və etiketlər", "Штрихкоды и этикетки", "Barcodes and Labels"),
    read: ["panel"], posterAfterScene: 3,
    scenes: [
      {
        ready: tid("panel-receive"),
        voice: v("Skaneriniz varsa, malı adla axtarmağa ehtiyac yoxdur: qutunu oxudursunuz, sətir özü yaranır. Baxaq, qəbulda bu necə işləyir.",
          "Если у вас есть сканер, искать товар по названию не нужно: считали коробку, и строка появилась сама. Посмотрим, как это работает при приёмке.",
          "If you have a scanner, there is no need to look goods up by name: you read the box, and the line appears by itself. Let us see how it works when goods come in."),
        do: async (p, l, h) => { await h.holdUntil(0.88); await press(p, h, tid("panel-receive")); },
      },
      {
        ready: `${tid("usual-parties")} button`,
        voice: v("Malı «Kofe İdxal» gətirib. Seçirik və davam edirik.",
          "Товар привёз «Кофе Идхал». Выбираем и идём дальше.",
          "Kofe Idkhal has brought the goods. We choose it and go on."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await press(p, h, PARTY("Kofe İdxal")); await h.holdUntil(0.88); await press(p, h, tid("step-next")); },
      },
      {
        ready: tid("scan-strip"),
        voice: v("Heç bir sahəyə basmadan üyüdülmüş qəhvəni oxudururuq. Sətir yarandı. Bir də oxuduruq: bir ədəd artdı. Qutu çoxdursa, sayını əl ilə yazın: altmış.",
          "Не нажимая ни на какое поле, считываем молотый кофе. Появилась строка. Считываем ещё раз, и стало на одну больше. Если коробок много, впишите число руками: шестьдесят.",
          "Without pressing any field, we read the ground coffee. A line has appeared. We read it again, and there is one more. If there are many, type the number by hand: sixty."),
        do: async (p, l, h) => { await h.holdUntil(0.16); await show(p, h, tid("scan-strip")); await h.holdUntil(0.32); await scan(p, COFFEE); await waitFor(p, tid("line-quantity-1")); await h.holdUntil(0.55); await scan(p, COFFEE); await h.holdUntil(0.76); await type(p, h, tid("line-quantity-1"), "60", 0.88); await p.keyboard.press("Tab"); },
      },
      {
        voice: v("İndi elə mal gəlir ki, kodunu proqram hələ tanımır. O, sadəcə soruşur: «Bu hansı maldır?» Adını yazırıq, dənəli qəhvəni seçirik. Bu sual bir dəfə verilir, növbəti dəfə kod özü tanınacaq.",
          "А теперь товар, чей код программа ещё не знает. Она просто спрашивает: «Что это за товар?» Пишем название и выбираем кофе в зёрнах. Этот вопрос задают один раз, дальше код узнаётся сам.",
          "Now come goods whose code the program does not know yet. It simply asks: what is this? We type the name and choose the coffee beans. The question is asked once; next time the code is recognised."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await scan(p, BEANS); await waitFor(p, tid("whose-code")); await h.holdUntil(0.38); await show(p, h, tid("whose-code")); await type(p, h, tid("whose-search"), "Qəhvə dən", 0.6); await waitFor(p, `${tid("whose-code")} button:has-text('Qəhvə dənəli')`); await h.holdUntil(0.7); await press(p, h, `${tid("whose-code")} button:has-text('Qəhvə dənəli')`); await waitFor(p, tid("line-quantity-2")); await h.holdUntil(0.88); await show(p, h, tid("line-quantity-2")); },
      },
      {
        voice: v("Skaner yoxdursa, telefonun kamerası da olar, ya da rəqəmləri əl ilə yazmaq. Yoxlayırıq və qəbul edirik.",
          "Нет сканера, подойдёт камера телефона, или можно вписать цифры руками. Проверяем и принимаем.",
          "No scanner? The phone's camera will do, or type the digits by hand. We check and receive."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await show(p, h, tid("scan-camera")); await h.holdUntil(0.6); await press(p, h, tid("step-next")); await waitFor(p, tid("step-post")); await h.holdUntil(0.9); await press(p, h, tid("step-post")); },
      },
      {
        ready: tid("based-on-labels"),
        voice: v("Mal anbardadır. Rəfə qoymazdan əvvəl ona etiket vuraq: sənədin altında «Etiketlər» plitəsinə basırıq.",
          "Товар на складе. Прежде чем ставить его на полку, наклеим этикетки: под документом нажимаем плитку «Этикетки».",
          "The goods are in stock. Before they go on the shelf, let us label them: under the document we press the tile Labels."),
        do: async (p, l, h) => { await h.holdUntil(0.45); await show(p, h, tid("based-on-labels")); await h.holdUntil(0.92); await press(p, h, tid("based-on-labels")); },
      },
      {
        ready: tid("labels-rows"),
        voice: v("Nə qədər mal gəlibsə, o qədər də etiket hazırdır. Yuxarıda etiketin özü görünür: ad, qiymət və kod. Sayını dəyişmək olar.",
          "Сколько товара пришло, столько и этикеток готово. Сверху видна сама этикетка: название, цена и код. Число можно поменять.",
          "As many labels are ready as goods have come. Above you see the label itself: the name, the price and the code. You can change the number."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await show(p, h, tid("labels-rows")); await h.holdUntil(0.45); await show(p, h, tid("labels-drawn")); },
      },
      {
        voice: v("Kağızı seçirik: etiket printeri üçün lent və ya adi printer üçün A dörd vərəqi. Etiketdə alış qiyməti heç vaxt olmur, yalnız satış qiyməti. Onu da gizlətmək olar.",
          "Выбираем бумагу: ленту для принтера этикеток или лист А4 для обычного. Закупочной цены на этикетке не бывает никогда, только цена продажи. Её тоже можно убрать.",
          "We choose the paper: a roll for a label printer or an A4 sheet for an ordinary one. The purchase price is never on a label, only the selling price, and that can be hidden too."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await press(p, h, tid("paper-a4")); await h.holdUntil(0.34); await press(p, h, tid("paper-58x40")); await h.holdUntil(0.7); await show(p, h, tid("labels-price")); },
      },
      {
        voice: v("Zavod kodu olmayan mal da olur. Onu buraya əlavə edin: zeytun yağı. Çap edəndə proqram ona şirkətin öz kodunu verəcək, sonra onu da skanerlə oxudacaqsınız. Qalır «Çap et» basmaq.",
          "Бывает товар и без заводского кода. Добавьте его сюда: оливковое масло. При печати программа даст ему собственный код компании, и потом его тоже можно считывать. Осталось нажать «Печать».",
          "Some goods have no code from the factory. Add them here: olive oil. When you print, the program gives it a code of your own company, and then it can be scanned too. All that is left is to press Print."),
        do: async (p, l, h) => { await h.holdUntil(0.14); await type(p, h, tid("labels-search"), "Zeytun", 0.3); await waitFor(p, `${tid("labels-more")} button:has-text('Zeytun')`); await press(p, h, `${tid("labels-more")} button:has-text('Zeytun')`); await h.holdUntil(0.55); await show(p, h, `${tid("labels-drawn")} [data-testid^='label-']:has-text('Zeytun')`); await h.holdUntil(0.88); await show(p, h, tid("labels-print")); },
      },
    ],
  },

  // ── Malı müştəri üçün saxla (card 047f; the example — shelf-film-seed.mjs … kept) ──
  "warehouse-reserved": {
    route: "/invoices", title: v("Malı müştəri üçün saxla", "Отложить товар для клиента", "Keep Goods for a Customer"),
    posterAfterScene: 2,
    scenes: [
      {
        ready: `${tid("invoice-row")}:has-text('Dəniz')`,
        voice: v("«Dəniz Otel»ə hesab göndərmisiniz. Pul bir neçə günə gələcək, amma bu vaxt malı başqası ala bilər. Ona görə malı müştəri üçün saxlayırıq. Hesabı açaq.",
          "Вы отправили счёт «Дениз Отелю». Деньги придут через несколько дней, а товар за это время может забрать кто-то другой. Поэтому товар откладывают для клиента. Откроем счёт.",
          "You have sent an invoice to Deniz Hotel. The money comes in a few days, but meanwhile somebody else may take the goods. So we keep them for the customer. Let us open the invoice."),
        do: async (p, l, h) => { await h.holdUntil(0.4); await show(p, h, `${tid("invoice-row")}:has-text('Dəniz')`); await h.holdUntil(0.92); await press(p, h, `${tid("invoice-row")}:has-text('Dəniz') a`); },
      },
      {
        ready: tid("keep-goods"),
        voice: v("Hesabın içində anbar özü cavab verir: hər iki mal var, çatır. Yaşıl hissə sərbəst maldır. «Malı saxla» basırıq.",
          "Внутри счёта склад отвечает сам: оба товара есть, хватает. Зелёная часть — свободный товар. Нажимаем «Отложить товар».",
          "Inside the invoice the warehouse answers by itself: both items are there, and there is enough. The green part is what is free. We press Keep the goods."),
        do: async (p, l, h) => { await h.holdUntil(0.06); await show(p, h, tid("keep-goods")); await h.holdUntil(0.24); await press(p, h, tid("keep-open")); await h.holdUntil(0.6); await show(p, h, tid("keep-lines")); await h.holdUntil(0.92); await press(p, h, tid("keep-ask")); },
      },
      {
        ready: tid("keep-asking"),
        voice: v("Yalnız bir sual var: neçə gün? Üç gün seçirik və təsdiqləyirik. O vaxta qədər bu malı başqasına satmaq olmayacaq, vaxt bitəndə isə mal özü sərbəst olacaq. Heç nəyi yadda saxlamağa ehtiyac yoxdur.",
          "Вопрос только один: на сколько дней? Выбираем три и подтверждаем. До этого дня товар нельзя продать другому, а когда срок выйдет, он освободится сам. Помнить ничего не нужно.",
          "There is only one question: for how many days? We choose three and confirm. Until then the goods cannot be sold to anyone else, and when the time is up they are free again by themselves. There is nothing to remember."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await press(p, h, `${tid("keep-asking")} ${tid("keep-3")}`); await h.holdUntil(0.36); await press(p, h, tid("keep-confirm")); await waitFor(p, tid("keep-sell")); await h.holdUntil(0.6); await show(p, h, tid("keep-goods")); },
      },
      {
        voice: v("Kimə nə saxlanılıb? Bunun üçün anbarda «Rezervlər» səhifəsi var. Burada hər müştərinin malı, son günü və kimin saxladığı görünür. «Sahil Kafe»nin balı sabah sərbəst olacaq: zəng edib soruşmaq vaxtıdır.",
          "Кому что отложено? Для этого на складе есть страница «Резервы». Здесь видно товар каждого клиента, последний день и кто отложил. Мёд «Сахил Кафе» завтра освободится: самое время позвонить и спросить.",
          "What is kept for whom? The warehouse has the Reservations page for that. Here you see each customer's goods, the last day and who kept them. Sahil Cafe's honey is free again tomorrow: it is time to call and ask."),
        do: async (p, l, h) => { await go(p, "/warehouse/reserved", tid("reserved-cards")); await h.holdUntil(0.24); await show(p, h, tid("reserved-title")); await h.holdUntil(0.4); await show(p, h, `${tid("reserved-cards")} > *:has-text('Dəniz')`); await h.holdUntil(0.66); await show(p, h, `${tid("reserved-cards")} > *:has-text('Sahil')`); },
      },
      {
        voice: v("Bəs başqası bu malı satmaq istəsə? Yaşıl çaydan yüz ədəd satmağa çalışırıq. Altmışı «Bağ Restoranı» üçün saxlanılıb.",
          "А если этот товар захочет продать другой? Попробуем продать сто пачек зелёного чая. Шестьдесят из них отложены для «Баг Ресторана».",
          "And what if somebody else wants to sell these goods? Let us try to sell a hundred packs of green tea. Sixty of them are kept for Bagh Restaurant."),
        do: async (p, l, h) => { await go(p, "/warehouse/sales/new", `${tid("usual-parties")} button`); await press(p, h, PARTY("Sahil")); await press(p, h, tid("step-next")); await waitFor(p, `${tid("goods-cards")} button`); if (!(await visible(p, `${tid("goods-cards")} button:has-text('Yaşıl çay')`))) { await type(p, h, tid("goods-search"), "Yaşıl", 0.5); await waitFor(p, `${tid("goods-cards")} button:has-text('Yaşıl çay')`); } await press(p, h, `${tid("goods-cards")} button:has-text('Yaşıl çay')`); await waitFor(p, tid("line-quantity-1")); await type(p, h, tid("line-quantity-1"), "100", 0.88); await p.keyboard.press("Tab"); },
      },
      {
        voice: v("Proqram satışı saxladı və kimin üçün saxlanıldığını dedi. Seçim sizindir: sərbəst olan qədərini satın və ya müştəri ilə danışıb onun malını buraxın.",
          "Программа остановила продажу и сказала, для кого отложено. Выбор за вами: продать столько, сколько свободно, или договориться с клиентом и освободить его товар.",
          "The program has stopped the sale and says whom the goods are kept for. The choice is yours: sell as many as are free, or agree with the customer and let the goods go."),
        do: async (p, l, h) => { await press(p, h, tid("step-next")); await waitFor(p, tid("step-post")); await press(p, h, tid("step-post")); await waitFor(p, tid("kept-for-others")); await h.holdUntil(0.4); await show(p, h, tid("kept-for-others")); await h.holdUntil(0.95); },
      },
    ],
  },

  // ── Qiymətlər (card 047g; the example — shelf-film-seed.mjs … dearer) ──
  "warehouse-prices": {
    route: "/warehouse/prices", title: v("Qiymətlər: mal bahalaşanda nə edək?", "Цены: что делать, когда закупка подорожала", "Prices: What to Do When Goods Cost More"),
    posterAfterScene: 1,
    scenes: [
      {
        ready: PRICE("Qəhvə dənəli"),
        voice: v("Hər malın qiymətində iki hissə var: onu neçəyə almısınız və satışdan sizə nə qalır. Zolaq məhz bunu göstərir. Yuxarıdakı başlıq isə xəbərdarlıq edir: iki mal alışda bahalaşıb, siz isə onları köhnə qiymətə satırsınız.",
          "В цене каждого товара две части: за сколько вы его купили и сколько остаётся вам. Полоска показывает как раз это. А заголовок предупреждает: два товара подорожали в закупке, а вы продаёте их по старой цене.",
          "The price of every item has two parts: what you paid for it and what stays with you. The bar shows exactly that. And the heading warns you: two items have become dearer to buy, while you sell them at the old price."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await show(p, h, PRICE("Qəhvə dənəli")); await h.holdUntil(0.56); await show(p, h, tid("prices-title")); await h.holdUntil(0.94); await press(p, h, tid("prices-rise")); },
      },
      {
        ready: tid("rise-cards"),
        voice: v("Hər mal üçün üç sətir var: əvvəl nə qalırdı, indi nə qalır və yeni qiymətlə nə qalacaq. Yeni qiyməti proqram özü təklif edir: payınız əvvəlki kimi qalsın.",
          "Для каждого товара три строки: сколько оставалось раньше, сколько остаётся сейчас и сколько будет с новой ценой. Новую цену программа предлагает сама, чтобы ваша доля осталась прежней.",
          "There are three lines for each item: what used to stay with you, what stays now, and what will stay at the new price. The program suggests the new price itself, so that your share is the same as before."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await show(p, h, `${RISE("Qəhvə dənəli")} dl`); await h.holdUntil(0.6); await show(p, h, `${RISE("Qəhvə dənəli")} input`); await h.holdUntil(0.94); },
      },
      {
        voice: v("Razı deyilsinizsə, qiyməti özünüz dəyişin və ya «Qalsın» basın. Üyüdülmüş qəhvəni on qəpik qaldıraq. Sonra gün seçirik: bu gündən, sabahdan və ya yeni aydan. Və təsdiqləyirik.",
          "Не согласны — измените цену сами или нажмите «Оставить». Молотый кофе поднимем ещё немного. Потом выбираем день: с сегодня, с завтра или с нового месяца. И подтверждаем.",
          "If you do not agree, change the price yourself or press Keep. Let us raise the ground coffee a little more. Then we choose the day: from today, from tomorrow or from the new month. And we confirm."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await press(p, h, `${RISE("Qəhvə üyüdülmüş")} [data-testid$='-more']`); await h.holdUntil(0.56); await show(p, h, tid("rise-foot")); await h.holdUntil(0.88); await press(p, h, tid("rise-write")); await waitFor(p, tid("prices-written")); },
      },
      {
        voice: v("Yeni qiymətlər işləyir. Kassa da, satış da onları özü götürəcək. Yalnız rəfdəki etiketlər köhnə qalıb: onları elə buradan çap etmək olar. Keçmiş satışlar isə olduğu kimi qalır.",
          "Новые цены работают. И касса, и продажа возьмут их сами. Старыми остались только этикетки на полке: их можно напечатать прямо отсюда. А прошлые продажи остаются какими были.",
          "The new prices are in force. Both the till and a sale take them by themselves. Only the labels on the shelf are old: you can print them right from here. And past sales stay as they were."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.12); await show(p, h, tid("prices-written")); await h.holdUntil(0.5); await show(p, h, tid("written-labels")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Topdan alan müştəriləriniz də var. Onlara ayrı qiymət açaq: adı «Topdan», pərakəndədən on faiz ucuz. Sağda dərhal nümunə görünür: mal neçəyə olacaq və sizə nə qalacaq.",
          "У вас есть и оптовые покупатели. Заведём для них отдельную цену: название «Topdan», на десять процентов дешевле розницы. Справа сразу пример: сколько будет стоить товар и сколько останется вам.",
          "You also have customers who buy wholesale. Let us make a price for them: its name is Topdan, ten per cent below retail. On the right there is an example at once: what an item will cost and what will stay with you."),
        do: async (p, l, h) => { await go(p, "/warehouse/prices/kinds/new", tid("kind-name")); await h.holdUntil(0.2); await type(p, h, tid("kind-name"), "Topdan", 0.4); await h.holdUntil(0.5); await show(p, h, tid("percent")); await h.holdUntil(0.74); await show(p, h, tid("kind-example")); await h.holdUntil(0.95); await press(p, h, tid("kind-save")); },
      },
      {
        ready: tid("kind-customers"),
        voice: v("İndi bu qiymətə alanları əlavə edirik: «Dəniz Otel». Qalan hamı pərakəndə qiymətə alacaq.",
          "Теперь добавим тех, кто покупает по этой цене: «Дениз Отель». Все остальные будут покупать по розничной.",
          "Now we add who buys at this price: Deniz Hotel. Everybody else will buy at the retail price."),
        do: async (p, l, h) => { await h.holdUntil(0.14); await type(p, h, tid("customer-search"), "Dəniz", 0.4); await waitFor(p, `${tid("customers-found")} button`); await h.holdUntil(0.52); await press(p, h, `${tid("customers-found")} button`); await h.holdUntil(0.95); },
      },
      {
        voice: v("Yoxlayaq. «Dəniz Otel»ə satış yazırıq və qəhvəni seçirik. Qiyməti heç kim xatırlamalı deyil: topdan qiyməti sətirdə özü durdu.",
          "Проверим. Пишем продажу «Дениз Отелю» и выбираем кофе. Помнить цену никому не нужно: оптовая встала в строку сама.",
          "Let us check. We write a sale to Deniz Hotel and choose the coffee. Nobody has to remember the price: the wholesale one stood in the line by itself."),
        do: async (p, l, h) => { await go(p, "/warehouse/sales/new", `${tid("usual-parties")} button`); await press(p, h, PARTY("Dəniz")); await press(p, h, tid("step-next")); await waitFor(p, `${tid("goods-cards")} button`); await h.holdUntil(0.5); await press(p, h, `${tid("goods-cards")} button:has-text('Qəhvə dənəli')`); await waitFor(p, tid("sale-kind")); await h.holdUntil(0.72); await show(p, h, tid("sale-kind")); await h.holdUntil(0.95); },
      },
    ],
  },
};
