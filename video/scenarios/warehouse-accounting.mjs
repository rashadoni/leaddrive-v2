/**
 * «Anbar» and «Mühasibat uçotu» (owner 2026-12-22: guides «с реальными примерами работы, так, как будто объясняешь принцип
 * работы человеку, который первый раз будет работать с этими разделами»; 2026-12-23: «если не делал вообще для какого-то
 * модуля гайд, то также создай»).
 *
 * Recorded on a stand with a made-up company (scripts/help-video/warehouse-film-seed.mjs): «warehouse-start» on its first
 * day (`start`), everything else after three weeks of work (`month`). The films press the real buttons — a receipt is
 * posted, a sale beyond the stock is refused, a count makes a write-off — so the stand goes back to its saved state before
 * every film. Names and quantities in the selectors are the seed's.
 *
 * Written anew on 2026-12-24 for the simple look (owner: «не интуитивный, не интерактивный»): the films go the way a person
 * goes, from a tile of the panel through the steps. `read` — hints «Necə işləyir?» the person of the film has already seen.
 */
const tid = (id) => `[data-testid='${id}']`;
const waitFor = (p, selector, ms = 12000) => p.locator(selector).first().waitFor({ state: "visible", timeout: ms }).catch(() => missing(selector));
const missing = (selector) => console.log(`    ! not on the screen: ${selector}`);
const visible = (p, selector) => p.locator(selector).first().isVisible().catch(() => false);
const centre = (p, selector) => p.locator(selector).first().evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" }), null, { timeout: 4000 }).catch(() => {});
const top = (p) => p.evaluate(() => { for (const el of document.querySelectorAll("main, main *")) if (el.scrollTop > 0) el.scrollTo({ top: 0, behavior: "smooth" }); window.scrollTo({ top: 0, behavior: "smooth" }); }).catch(() => {});
// h.click falls back to the middle of the page when nothing matches: here that would press a random button.
const press = async (p, h, selector) => {
  await centre(p, selector); await h.sleep(420);
  if (await visible(p, selector)) await h.click([selector]); else missing(selector);
};
const show = async (p, h, selector) => {
  await centre(p, selector); await h.sleep(420);
  if (await visible(p, selector)) await h.moveTo([selector]); else missing(selector);
};
const type = async (p, h, selector, text, until) => {
  await centre(p, selector); await h.sleep(300);
  if (await visible(p, selector)) await h.typeIn([selector], text, until); else missing(selector);
};
/** A date typed by keyboard depends on the browser's language: it is set, with the cursor on the field. */
const setDay = async (p, h, selector, day) => {
  await show(p, h, selector);
  await p.locator(selector).first().fill(day, { timeout: 4000 }).catch(() => missing(`${selector} = ${day}`));
};
const file = async (p, h, near, input, path) => {
  await show(p, h, near);
  await p.locator(input).first().setInputFiles(path, { timeout: 6000 }).catch(() => missing(`${input} ← ${path}`));
};
const itemOf = (no) => `:nth-match([data-testid^='line-item-'], ${no})`;
/** «+ Sətir»: the item is found by its first letters. */
const line = async (p, h, no, letters, name, until) => {
  await press(p, h, tid("line-add"));
  await type(p, h, itemOf(no), letters, until);
  await waitFor(p, tid("item-results"));
  await h.click([`${tid("item-results")} button:has-text('${name}')`]);
};
const posted = async (p) => { await waitFor(p, tid("document-posted"), 15000); await top(p); };
const v = (az, ru = "", en = "") => ({ az, ru, en });
const FILES = process.env.FILM_FILES_DIR || "video/.tmp-guides/files";

const HREF = (path) => `main a[href='${path}']`;
const BUTTON = (l, words) => `main button:has-text('${words[l]}')`;
const SAVE = { az: "Yadda saxla", ru: "Сохранить", en: "Save" };
/** The cards of the simple look (2026-12-24): a company, a warehouse, an item, by the name the seed gives it. */
const PARTY = (name) => `${tid("usual-parties")} button:has-text('${name}')`;
const PLACE = (name) => `${tid("warehouse-cards")} button:has-text('${name}')`;
const GOODS = (name) => `${tid("goods-cards")} button:has-text('${name}')`;
const SHELF = (name) => `${tid("count-cards")} article:has-text('${name}')`;
const STOCK = (name) => `${tid("stock-cards")} button:has-text('${name}')`;
const PLACE_CARD = (name) => `${tid("place-cards")} [data-testid^='place-card-']:has-text('${name}')`;
const PARTNER = (name) => `${tid("partner-cards")} [data-testid^='partner-']:has-text('${name}')`;
/** The day of the take, in Baku. */
const TODAY = new Date(Date.now() + 4 * 3600_000).toISOString().slice(0, 10);
/** A quantity on its stepper. */
const count = (p, h, id, text, until) => type(p, h, tid(id), text, until);
/** Posted in the steps: the page tells it as text. */
const said = async (p) => { await waitFor(p, tid("document-done"), 20000); await top(p); };
/** A document made from another one opens where something is missing; the film goes on from its last step. */
const toCheck = async (p, h) => { for (let i = 0; i < 2 && !(await visible(p, tid("document-facts"))); i += 1) { await press(p, h, tid("step-next")); await h.sleep(500); } await waitFor(p, tid("document-facts")); };

export default {
  // ── Anbar: the panel and the one rule of the section ─────────────────────
  "warehouse": {
    route: "/warehouse", title: v("Anbar necə işləyir", "Как работает «Склад»", "How the Warehouse Works"),
    posterAfterScene: 2,
    scenes: [
      {
        ready: tid("guide"),
        voice: v("«Anbar» bölməsinin bir qaydası var: qalığı heç kim əllə yazmır. Mal gəldi, mal getdi — siz yalnız bunu qeyd edirsiniz, nə qədər qaldığını proqram özü sayır.",
          "У раздела «Склад» одно правило: остаток никто не пишет руками. Товар пришёл, товар ушёл — вы отмечаете только это, а сколько осталось, программа считает сама.",
          "The Warehouse has one rule: nobody writes the balance by hand. Goods came in, goods went out: you note only that, and the program works out what is left."),
        do: async (p, l, h) => { await h.holdUntil(0.38); await h.moveTo([`${tid("guide")} b >> nth=0`, tid("guide")]); await h.holdUntil(0.52); await h.moveTo([`${tid("guide")} b >> nth=2`, tid("guide")]); await h.holdUntil(0.78); await h.moveTo([`${tid("guide")} b >> nth=1`, tid("guide")]); await h.holdUntil(0.94); await h.click([tid("guide-close")]); },
      },
      {
        voice: v("Paneldə bu günün mənzərəsi durur: neçə növ mal var, bu həftə neçə dəfə gəlib, neçə dəfə gedib və neçə sənəd e-qaimə nömrəsi gözləyir.",
          "На панели — картина сегодняшнего дня: сколько видов товара, сколько раз за неделю он пришёл и ушёл, сколько документов ждут номер электронной накладной.",
          "The panel shows today at a glance: how many kinds of goods there are, how often they came and went this week, and how many documents wait for an e-invoice number."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.3); await h.moveTo([tid("figure-items")]); await h.holdUntil(0.46); await h.moveTo([tid("figure-in")]); await h.holdUntil(0.62); await h.moveTo([tid("figure-out")]); await h.holdUntil(0.78); await h.moveTo([tid("figure-eqaime")]); },
      },
      {
        voice: v("Aşağıda işlər durur. Hər plitə bir işdir: malı qəbul et, sat, yerini dəyiş, rəfi say. Nə lazımdırsa, ona basırsınız.",
          "Ниже — дела. Каждая плитка — одно дело: принять товар, продать, переместить, посчитать полку. Что нужно, на то и нажимаете.",
          "Below are the jobs. Every tile is one job: receive goods, sell, move, count the shelf. Press the one you need."),
        do: async (p, l, h) => { await show(p, h, tid("panel-receive")); await h.holdUntil(0.48); await h.moveTo([tid("panel-sale")]); await h.holdUntil(0.6); await h.moveTo([tid("panel-transfer")]); await h.holdUntil(0.74); await h.moveTo([tid("panel-count")]); },
      },
      {
        voice: v("«Sizi gözləyir» unudulanı göstərir: gecikən nömrələri və yarımçıq sənədləri. Yanında həftənin hərəkəti var. Günə basın, aşağıda həmin günün sənədləri qalsın.",
          "«Ждёт вас» показывает забытое: опаздывающие номера и незаконченные документы. Рядом — движение за неделю. Нажмите на день, и ниже останутся его документы.",
          "Waiting for you shows what was forgotten: late numbers and unfinished documents. Beside it is the week. Press a day, and only its documents stay below."),
        do: async (p, l, h) => { await show(p, h, tid("panel-waiting")); await h.holdUntil(0.48); await h.moveTo([tid("panel-week")]); await h.holdUntil(0.64); await h.click([tid("day-2026-12-22")]); await h.holdUntil(0.82); await show(p, h, tid("panel-latest")); },
      },
      {
        voice: v("Mal axtarırsınız? Adını yuxarıda yazın: hansı anbarda nə qədər olduğu dərhal görünür. Elə buradan satmaq və ya qəbul etmək də olar.",
          "Ищете товар? Напишите название вверху: сразу видно, на каком складе сколько лежит. Отсюда же его можно продать или принять.",
          "Looking for an item? Type its name at the top: you see at once how much is in each warehouse. You can sell or receive it right from here."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.18); await type(p, h, tid("panel-search"), "qəhvə", 0.42); await waitFor(p, tid("panel-found")); await h.holdUntil(0.56); await h.moveTo([`${tid("panel-found")} li >> nth=0`, tid("panel-found")]); await h.holdUntil(0.85); await h.moveTo([`${tid("panel-found")} a >> nth=0`, tid("panel-found")]); },
      },
      {
        voice: v("«Daha çox» içində az lazım olanlar var: ilk qalıqlar, malların siyahısı, anbarlar, hesabatlar. Uçota yeni başlayırsınızsa, növbəti videoya baxın: orada hər şeyi sıfırdan qururuq.",
          "Под «Ещё» — то, что нужно реже: начальные остатки, список товаров, склады, отчёты. Если вы только начинаете, посмотрите следующий урок: там мы строим всё с нуля.",
          "Under More are the things you need less often: opening balances, the list of goods, warehouses, reports. If you are just starting, watch the next video: there we set everything up from zero."),
        do: async (p, l, h) => { await p.locator(tid("panel-search")).first().fill("").catch(() => {}); await press(p, h, tid("panel-rest")); await waitFor(p, tid("warehouse-directories")); await h.holdUntil(0.24); await show(p, h, tid("panel-opening")); await h.holdUntil(0.36); await show(p, h, `${tid("warehouse-directories")} a >> nth=0`); await h.holdUntil(0.48); await h.moveTo([`${tid("warehouse-directories")} a >> nth=1`]); await h.holdUntil(0.6); await show(p, h, tid("panel-turnover")); },
      },
    ],
  },

  // ── The first day: the four steps the panel itself names ─────────────────
  "warehouse-start": {
    route: "/warehouse", title: v("Anbar uçotuna başlayırıq", "Начинаем складской учёт", "Starting Stock Accounting"),
    read: ["panel"], posterAfterScene: 1,
    scenes: [
      {
        ready: tid("first-steps"),
        voice: v("Anbar hələ boşdur, ona görə panel haradan başlamağı özü deyir: dörd addım. Birincisi təşkilatdır, çünki bütün sənədlər onun adından yazılır.",
          "Склад ещё пуст, поэтому панель сама говорит, с чего начать: четыре шага. Первый — организация, потому что все документы пишутся от её имени.",
          "The warehouse is still empty, so the panel itself says where to begin: four steps. The first is the organization, because every document is written in its name."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.moveTo([tid("start-organization")]); await h.holdUntil(0.42); await h.moveTo([tid("start-goods")]); await h.holdUntil(0.5); await h.moveTo([tid("start-first")]); await h.holdUntil(0.62); await h.moveTo([`${tid("start-organization")} a`]); },
      },
      {
        route: "/accounting/settings/organizations/new", ready: "#erp-org-shortName",
        voice: v("Qısa adı yazın, qalan adlar özü dolacaq. VÖEN və prefiks əlavə edirik: prefiks sənəd nömrələrinin əvvəlində duran iki hərfdir. «Yadda saxla».",
          "Введите краткое название, остальные заполнятся сами. Добавляем ВОЕН и префикс: это две буквы в начале номера каждого документа. «Сохранить».",
          "Type the short name, and the other names fill in by themselves. Add the tax number and the prefix: two letters at the start of every document number. Save."),
        do: async (p, l, h) => { await type(p, h, "#erp-org-shortName", "Nümunə Ticarət MMC", 0.2); await p.keyboard.press("Tab"); await h.holdUntil(0.3); await type(p, h, "#erp-org-voen", "1700123451", 0.5); await type(p, h, "#erp-org-prefix", "NT", 0.68); await h.holdUntil(0.88); await press(p, h, BUTTON(l, SAVE)); },
      },
      {
        route: "/warehouse", ready: tid("first-steps"),
        voice: v("Qayıdırıq: birinci addımın yanında yaşıl nişan var. İkincisi mallardır. Onları bir-bir yazmaq lazım deyil, siyahını Excel-dən yükləyirik.",
          "Возвращаемся: у первого шага зелёная отметка. Второй — товары. Вводить их по одному не нужно, загружаем список из Excel.",
          "Back on the panel, the first step has a green mark. The second is the goods. You don't have to type them one by one: we load the list from Excel."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await h.moveTo([tid("start-organization")]); await h.holdUntil(0.48); await h.moveTo([tid("start-goods")]); await h.holdUntil(0.88); await h.click([`${tid("start-goods")} a`]); await waitFor(p, tid("load-next")); },
      },
      {
        ready: tid("load-next"),
        voice: v("«Nomenklatura» seçilib, «Növbəti» basırıq. Boş blankı burada yadda saxlayıb Excel-də doldurursunuz: ad, qrup, artikul, ölçü vahidi, ƏDV.",
          "«Номенклатура» уже выбрана, нажимаем «Далее». Здесь вы сохраняете пустой бланк и заполняете его в Excel: название, группа, артикул, единица, НДС.",
          "Nomenclature is already chosen, press Next. Here you save an empty form and fill it in Excel: name, group, article, unit, VAT."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await h.moveTo([tid("load-catalog-nomenclature")]); await h.holdUntil(0.26); await h.click([tid("load-next")]); await waitFor(p, tid("load-blank")); await h.holdUntil(0.46); await h.moveTo([tid("load-blank")]); await h.holdUntil(0.7); await h.click(["main details summary"]); },
      },
      {
        voice: v("Doldurulmuş faylı seçirik. Proqram hər sətri yoxladı: on bir mal hazırdır, bir sətirdə isə vahid tanınmadı, səbəbi yanında yazılıb. Hələ heç nə yazılmayıb.",
          "Выбираем заполненный файл. Программа проверила каждую строку: одиннадцать товаров готовы, а в одной строке не узнала единицу, и причина написана рядом. Пока ничего не записано.",
          "We choose the filled file. The program checked every row: eleven items are ready, and in one row it did not recognise the unit; the reason is written beside it. Nothing has been saved yet."),
        do: async (p, l, h) => { await file(p, h, "main label:has(input[type=file]), main button:has-text('.xlsx'), main input[type=file]", tid("load-file"), `${FILES}/mallar.xlsx`); await waitFor(p, tid("load-plan")); await show(p, h, tid("load-plan")); await h.holdUntil(0.6); await show(p, h, tid("load-bad-rows")); },
      },
      {
        voice: v("Düzgün sətirləri yükləyirik. Mallar qovluqları ilə birlikdə siyahıdadır, səhv sətri sonra düzəldib ayrıca əlavə edərsiniz.",
          "Загружаем верные строки. Товары вместе со своими папками уже в списке, а ошибочную строку исправите и добавите потом отдельно.",
          "We load the correct rows. The goods are in the list together with their folders; the wrong row you can correct and add later."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await press(p, h, tid("load-apply")); await waitFor(p, tid("load-done"), 20000); await top(p); await h.holdUntil(0.6); await h.moveTo([tid("load-done")]); },
      },
      {
        route: "/warehouse/warehouses/new", ready: "#warehouse-name",
        voice: v("Bir anbar proqramda hazır gəlir: «Əsas anbar». Bizim mağazamız da var, onun üçün ikincisini yaradırıq: adı və ona cavabdeh olan adam.",
          "Один склад есть в программе сразу: «Основной склад». У нас есть ещё магазин, для него создаём второй: название и человек, который за него отвечает.",
          "One warehouse is there from the start: the main one. We also have a shop, so we create a second one for it: its name and the person in charge."),
        do: async (p, l, h) => { await h.holdUntil(0.42); await type(p, h, "#warehouse-name", "Mağaza anbarı", 0.68); await type(p, h, "#warehouse-responsible", "Nigar Səfərova", 0.88); await press(p, h, tid("warehouse-save-close")); },
      },
      {
        route: "/warehouse/opening-stock/new", ready: tid("opening-file"),
        voice: v("Üçüncü addım — bu gün rəflərdə nə var. Sayıb yazdığınız siyahını da fayldan yükləyirik: mal, anbar, miqdar və dəyər. On səkkiz sətir sənəddədir.",
          "Третий шаг — что сегодня лежит на полках. Список, который вы посчитали, тоже загружаем из файла: товар, склад, количество и стоимость. В документе восемнадцать строк.",
          "The third step is what is on the shelves today. The list you counted is loaded from a file too: item, warehouse, quantity and cost. There are eighteen lines in the document."),
        do: async (p, l, h) => { await h.holdUntil(0.28); await file(p, h, tid("opening-pick"), "main input[type=file]", `${FILES}/qaliqlar.xlsx`); await waitFor(p, tid("opening-read")); await h.holdUntil(0.7); await show(p, h, tid("line-quantity-3")); },
      },
      {
        voice: v("«Keçir» basırıq: sənəd uçota yazıldı, ilk qalıqlar anbarlardadır. Bu cədvəli bir dəfə doldurursunuz.",
          "Нажимаем «Провести»: документ записан в учёт, первые остатки на складах. Эту таблицу заполняют один раз.",
          "Press Post: the document is in the books, and the first balances are in the warehouses. This table is filled only once."),
        do: async (p, l, h) => { await top(p); await h.sleep(500); await h.click([tid("command-post")]); await posted(p); await h.holdUntil(0.45); await h.moveTo([tid("document-posted")]); },
      },
      {
        route: "/warehouse", ready: tid("first-steps"),
        voice: v("Üç addım hazırdır, panel artıq malları göstərir. Qalır birinci malı qəbul etmək: ondan sonra qalığı proqram özü sayır. Bunu növbəti videoda edirik.",
          "Три шага готовы, панель уже показывает товар. Осталось принять первый товар: после этого остаток программа считает сама. Это мы сделаем в следующем уроке.",
          "Three steps are done, and the panel already shows the goods. What is left is to receive the first goods: from then on the program works out the balance itself. We do that in the next video."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await h.moveTo([tid("start-opening")]); await h.holdUntil(0.28); await show(p, h, tid("figure-items")); await h.holdUntil(0.5); await show(p, h, `${tid("start-first")} a`); },
      },
    ],
  },

  // ── Goods come ───────────────────────────────────────────────────────────
  "warehouse-receipts": {
    route: "/warehouse", title: v("Malı qəbul edirik", "Принимаем товар", "Receiving Goods"),
    read: ["panel"], posterAfterScene: 4,
    scenes: [
      {
        ready: tid("panel-receive"),
        voice: v("Təchizatçı qəhvə gətirdi. Paneldə «Malı qəbul et» basırıq.",
          "Поставщик привёз кофе. На панели нажимаем «Принять товар».",
          "The supplier has brought coffee. On the panel, press Receive goods."),
        do: async (p, l, h) => { await h.holdUntil(0.5); await press(p, h, tid("panel-receive")); await waitFor(p, tid("usual-parties")); },
      },
      {
        ready: `${tid("usual-parties")} button`,
        voice: v("Birinci sual: malı kim gətirib? Tanış təchizatçılar kart kimi qarşınızdadır, «Kofe İdxal» seçirik. Başqasını adı və ya VÖEN ilə tapırsınız. Mal «Əsas anbar»a gedir, davam edirik.",
          "Первый вопрос: кто привёз товар? Знакомые поставщики стоят карточками, выбираем «Кофе Идхал». Другого найдёте по названию или ВОЕН. Товар кладём на основной склад и идём дальше.",
          "First question: who brought the goods? The suppliers you know are here as cards; we choose Kofe Idkhal. Find anyone else by name or tax number. The goods go to the main warehouse, and we go on."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.click([PARTY("Kofe İdxal")]); await h.holdUntil(0.5); await h.moveTo([tid("document-counterparty")]); await h.holdUntil(0.7); await show(p, h, PLACE("Əsas anbar")); await h.holdUntil(0.9); await press(p, h, tid("step-next")); await waitFor(p, tid("goods-cards")); },
      },
      {
        ready: `${tid("goods-cards")} button`,
        voice: v("İkinci addım: nə gəldi? Mala basırıq, o, sənədə düşür: dənəli qəhvə, üyüdülmüş qəhvə. Alış qiyməti malın kartından özü gəlir.",
          "Второй шаг: что пришло? Нажимаем на товар, и он попадает в документ: кофе в зёрнах, кофе молотый. Закупочная цена приходит из карточки товара сама.",
          "The second step: what came? Press an item, and it goes into the document: coffee beans, ground coffee. The purchase price comes from the item's card by itself."),
        do: async (p, l, h) => { await h.holdUntil(0.36); await press(p, h, GOODS("Qəhvə dənəli")); await h.holdUntil(0.54); await press(p, h, GOODS("Qəhvə üyüdülmüş")); await h.holdUntil(0.78); await show(p, h, tid("line-price-1")); },
      },
      {
        voice: v("Miqdarı yazırıq: otuz və qırx. Məbləği və ƏDV-ni proqram hesablayır. Sağda sənədin özü yazılır, altında isə anbarda nə dəyişəcəyi görünür.",
          "Вписываем количество: тридцать и сорок. Сумму и НДС считает программа. Справа пишется сам документ, а под ним видно, что изменится на складе.",
          "We write the quantity: thirty and forty. The program works out the amount and the VAT. On the right the document writes itself, and below it you see what will change in stock."),
        do: async (p, l, h) => { await count(p, h, "line-quantity-1", "30", 0.16); await count(p, h, "line-quantity-2", "40", 0.3); await p.keyboard.press("Tab"); await h.holdUntil(0.5); await h.moveTo([tid("document-paper")]); await h.holdUntil(0.76); await h.moveTo([tid("stock-change")]); },
      },
      {
        voice: v("Üçüncü addım yoxlamadır: kimdən, hansı anbara, nə qədər. Səhv görsəniz, yanındakı «Dəyiş» sizi o yerə qaytarır. Təchizatçının qiymətində ƏDV artıq varsa, «Qiymətin içində» seçin.",
          "Третий шаг — проверка: от кого, на какой склад, сколько. Увидели ошибку — «Изменить» рядом вернёт вас на это место. Если НДС уже сидит в цене поставщика, выберите «Внутри цены».",
          "The third step is the check: from whom, to which warehouse, how much. If you see a mistake, Change beside it takes you back there. If the supplier's price already has VAT in it, choose Inside the price."),
        do: async (p, l, h) => { await press(p, h, tid("step-next")); await waitFor(p, tid("document-facts")); await h.holdUntil(0.24); await h.moveTo([tid("fact-counterparty")]); await h.holdUntil(0.44); await h.moveTo([`${tid("fact-goods")} button`, tid("fact-goods")]); await h.holdUntil(0.72); await show(p, h, tid("price-mode-in_sum")); },
      },
      {
        voice: v("Təchizatçının e-qaimə nömrəsi əlinizdədirsə, elə burada yazın. Yoxdursa, sonra da yazmaq olar. «Keçir» basırıq.",
          "Если номер электронной накладной поставщика под рукой, впишите его прямо здесь. Нет — можно и потом. Нажимаем «Провести».",
          "If you have the supplier's e-invoice number at hand, write it right here. If not, you can do it later. Press Post."),
        do: async (p, l, h) => { await h.holdUntil(0.06); await press(p, h, `${tid("fact-eqaime")} button`); await waitFor(p, tid("document-incoming-number")); await type(p, h, tid("document-incoming-number"), `MT${TODAY.slice(2).replaceAll("-", "")}000518`, 0.5); await h.holdUntil(0.84); await press(p, h, tid("step-post")); await said(p); },
      },
      {
        ready: tid("document-done"),
        voice: v("Mal anbardadır. Nə baş verdiyi sadə cümlə ilə yazılıb: «Kofe İdxal», iki mal gəldi. Sənədin özü yanındadır.",
          "Товар на складе. Что произошло, написано простой фразой: «Кофе Идхал», пришло два товара. Сам документ рядом.",
          "The goods are in stock. What happened is written in a plain sentence: Kofe Idkhal, two items came. The document itself is beside it."),
        do: async (p, l, h) => { await h.moveTo([tid("document-done")]); await h.holdUntil(0.4); await h.moveTo([tid("document-said")]); await h.holdUntil(0.78); await h.moveTo([tid("document-paper")]); },
      },
      {
        voice: v("Gələn malı dərhal mağazaya göndərmək və ya satmaq olar: aşağıda bunun düymələri var, sətirlər yeni sənədə özü köçür.",
          "Пришедший товар можно сразу отправить в магазин или продать: ниже есть для этого кнопки, а строки перейдут в новый документ сами.",
          "You can send the goods to the shop or sell them at once: the buttons are below, and the lines move into the new document by themselves."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await show(p, h, tid("based-on-transfer")); await h.holdUntil(0.6); await show(p, h, tid("based-on-sale")); },
      },
      {
        voice: v("Mühasib adət etdiyi cədvəli istəyirsə, yuxarıda «Cədvəl» basır: həmin sənəd, bütün sahələr və hesablar bir yerdə. Bu seçimi brauzer yadda saxlayır.",
          "Если бухгалтеру привычнее таблица, он нажимает вверху «Таблица»: тот же документ, все поля и счета в одном месте. Этот выбор браузер запомнит.",
          "If the accountant prefers the usual table, they press Table at the top: the same document, all fields and accounts in one place. The browser remembers this choice."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.3); await h.click([tid("look-sheet")]); await waitFor(p, tid("line-quantity-1")); await h.holdUntil(0.55); await show(p, h, tid("line-quantity-1")); await h.holdUntil(0.84); await top(p); await h.click([tid("look-simple")]); },
      },
    ],
  },

  // ── Goods go to a buyer ──────────────────────────────────────────────────
  "warehouse-sales": {
    route: "/warehouse", title: v("Malı satırıq", "Продаём товар", "Selling Goods"),
    read: ["panel"], posterAfterScene: 3,
    scenes: [
      {
        ready: tid("panel-sale"),
        voice: v("Otel qəhvə və zeytun yağı istəyir. Paneldə «Malı sat» basırıq.",
          "Отелю нужны кофе и оливковое масло. На панели нажимаем «Продать товар».",
          "A hotel wants coffee and olive oil. On the panel, press Sell goods."),
        do: async (p, l, h) => { await h.holdUntil(0.55); await press(p, h, tid("panel-sale")); await waitFor(p, tid("usual-parties")); },
      },
      {
        ready: `${tid("usual-parties")} button`,
        voice: v("Kimə satırıq? «Dəniz Otel» kartını seçirik: altında son satışın günü və məbləği yazılıb. Malı «Əsas anbar»dan veririk. Davam edirik.",
          "Кому продаём? Выбираем карточку «Дениз Отель»: на ней дата и сумма прошлой продажи. Отпускаем с основного склада. Дальше.",
          "Who are we selling to? We choose the card of Deniz Hotel: it shows the day and the sum of the last sale. The goods leave the main warehouse. We go on."),
        do: async (p, l, h) => { await h.holdUntil(0.16); await h.click([PARTY("Dəniz Otel")]); await h.holdUntil(0.6); await show(p, h, PLACE("Əsas anbar")); await h.holdUntil(0.88); await press(p, h, tid("step-next")); await waitFor(p, tid("goods-cards")); },
      },
      {
        ready: `${tid("goods-cards")} button`,
        voice: v("Hər malın altında anbarda nə qədər qaldığı yazılıb. Dənəli qəhvəyə və zeytun yağına basırıq, satış qiyməti özü gəlir.",
          "Под каждым товаром написано, сколько его осталось на складе. Нажимаем на кофе в зёрнах и на оливковое масло, цена продажи встаёт сама.",
          "Under every item you see how much is left. We press the coffee beans and the olive oil, and the selling price comes by itself."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await show(p, h, GOODS("Qəhvə dənəli")); await h.holdUntil(0.5); await press(p, h, GOODS("Qəhvə dənəli")); await h.holdUntil(0.66); await press(p, h, GOODS("Zeytun yağı")); await h.holdUntil(0.88); await show(p, h, tid("line-price-1")); },
      },
      {
        voice: v("Səhvən iki yüz yazsaq nə olar? Proqram dərhal deyir: anbarda doxsan üç var, yüz yeddi çatmır. Olmayan malı satmaq mümkün deyil. Düzəldirik: on qəhvə, dörd yağ.",
          "А если по ошибке написать двести? Программа сразу говорит: на складе девяносто три, не хватает ста семи. Продать то, чего нет, нельзя. Исправляем: десять кофе, четыре масла.",
          "What if we type two hundred by mistake? The program says at once: there are ninety-three, a hundred and seven are missing. You cannot sell what is not there. We correct it: ten of coffee, four of oil."),
        do: async (p, l, h) => { await count(p, h, "line-quantity-1", "200", 0.12); await waitFor(p, tid("line-short-1")); await h.holdUntil(0.32); await show(p, h, tid("line-short-1")); await h.holdUntil(0.72); await count(p, h, "line-quantity-1", "10", 0.82); await count(p, h, "line-quantity-2", "4", 0.93); await p.keyboard.press("Tab"); },
      },
      {
        voice: v("Yoxlayırıq: kimə, hansı anbardan, nə qədər. Sağda anbarda qalacaq miqdar görünür. Hər şey düzdür, «Keçir» basırıq.",
          "Проверяем: кому, с какого склада, сколько. Справа видно, сколько останется. Всё верно, нажимаем «Провести».",
          "We check: to whom, from which warehouse, how much. On the right you see what will be left. All is right, so press Post."),
        do: async (p, l, h) => { await press(p, h, tid("step-next")); await waitFor(p, tid("document-facts")); await h.holdUntil(0.28); await h.moveTo([tid("fact-goods")]); await h.holdUntil(0.48); await h.moveTo([tid("stock-change")]); await h.holdUntil(0.84); await press(p, h, tid("step-post")); await said(p); },
      },
      {
        ready: tid("document-done"),
        voice: v("Mal satıldı və anbardan çıxdı. Qalır bir iş: e-qaimə. Onu vergi portalında yazırsınız, nömrəni portal verir, proqram isə onu gözləyir.",
          "Товар продан и ушёл со склада. Осталось одно дело: электронная накладная. Её вы выписываете на налоговом портале, номер даёт портал, а программа его ждёт.",
          "The goods are sold and have left the warehouse. One thing remains: the e-invoice. You write it on the tax portal, the portal gives the number, and the program waits for it."),
        do: async (p, l, h) => { await h.moveTo([tid("document-done")]); await h.holdUntil(0.4); await h.moveTo([tid("needs-eqaime")]); await h.holdUntil(0.8); await h.moveTo([tid("write-eqaime")]); },
      },
      {
        voice: v("«Nömrəni yaz» basırıq, nömrəni və tarixi yazıb yadda saxlayırıq. Vaxt bu gündür: sabahdan sənəd paneldə gecikmiş kimi görünəcək.",
          "Нажимаем «Вписать номер», вводим номер и дату, сохраняем. Срок — сегодня: с завтрашнего дня документ на панели будет числиться опаздывающим.",
          "Press Write the number, enter the number and the date, and save. The deadline is today: from tomorrow the panel shows the document as late."),
        do: async (p, l, h) => { await press(p, h, tid("write-eqaime")); await waitFor(p, tid("eqaime-form")); await type(p, h, tid("document-incoming-number"), `MT${TODAY.slice(2).replaceAll("-", "")}000145`, 0.36); await setDay(p, h, tid("document-incoming-date"), TODAY); await h.holdUntil(0.56); await press(p, h, tid("eqaime-save")); await h.holdUntil(0.85); await show(p, h, tid("document-said")); },
      },
    ],
  },

  // ── The CRM's own invoice ────────────────────────────────────────────────
  "invoices": {
    route: "/invoices", title: v("Hesab-fakturalar", "Счета клиентам", "Invoices"),
    posterAfterScene: 5,
    scenes: [
      {
        ready: "[data-tour-id='invoices-list'] tbody tr, [data-tour-id='invoices-list']",
        voice: v("Hesab-faktura müştərinin sizə nə qədər və nə vaxt ödəyəcəyini deyir. Siyahıda hamısı bir yerdədir: kimə, hansı məbləğə, ödənilib, yoxsa gecikib. Yenisini yaradaq.",
          "Счёт говорит, сколько и когда клиент должен вам заплатить. В списке все сразу: кому, на какую сумму, оплачен или просрочен. Создадим новый.",
          "An invoice says how much the customer owes you and when it is due. The list has them all: to whom, for how much, paid or overdue. Let's create a new one."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.moveTo(["[data-tour-id='invoices-stats']"]); await h.holdUntil(0.55); await h.moveTo(["[data-tour-id='invoices-list'] tbody tr >> nth=0"]); await h.holdUntil(0.85); await h.click(["[data-tour-id='invoices-new']"]); await waitFor(p, "#invoice-company"); },
      },
      {
        ready: "#invoice-company",
        voice: v("Əvvəlcə şirkəti tapırıq: adından bir neçə hərf yazmaq bəsdir. VÖEN onun kartından gəlir. Şirkət hələ yoxdursa, onu elə buradaca yaratmaq olar.",
          "Сначала находим компанию: хватит нескольких букв названия. ВОЕН придёт из её карточки. Если компании ещё нет, её можно создать прямо здесь.",
          "First we find the company: a few letters of its name are enough. Its tax number comes from its card. If the company is not there yet, you can create it right here."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await type(p, h, "#invoice-company", "Sahil", 0.45); await waitFor(p, tid("company-picker-option")); await h.click([`${tid("company-picker-option")}:has-text('Sahil')`]); },
      },
      {
        voice: v("Malı «Məhsullardan» düyməsi ilə götürürük. Siyahıda kataloqdakı bütün mallar və xidmətlər var, adı və qiyməti özü yazılır. Bizə qalan miqdardır: on paket qəhvə. Məbləğ dərhal hesablanır.",
          "Товар берём кнопкой «Из продуктов». В списке все товары и услуги каталога, название и цена встают сами. Нам остаётся количество: десять пачек кофе. Сумма считается сразу.",
          "We take the goods with From Products. The list has every product and service of the catalogue; the name and the price are filled in for us. We only write the quantity: ten packs of coffee. The amount is counted at once."),
        do: async (p, l, h) => { await h.click([BUTTON(l, { az: "Məhsullardan", ru: "Из продуктов", en: "From Products" })]); await h.holdUntil(0.3); await h.click(["[data-dropdown-products] button:has-text('Qəhvə dənəli')"]); await h.holdUntil(0.62); await type(p, h, "main table tbody tr:last-child input[type=number] >> nth=0", "10", 0.8); },
      },
      {
        voice: v("Aşağıda yekun: ƏDV-ni daxil edirik, proqram on səkkiz faizi özü əlavə edir. Ödəniş müddəti də hesabdadır, onu yuxarıda dəyişmək olar.",
          "Внизу итог: включаем НДС, и программа сама добавляет восемнадцать процентов. Срок оплаты тоже стоит в счёте, поменять его можно выше.",
          "The total is at the bottom: we include VAT, and the program adds eighteen percent itself. The due date is in the invoice too; you can change it above."),
        do: async (p, l, h) => { const vat = "main label:has-text('18%') input[type=checkbox]"; await show(p, h, vat); await h.holdUntil(0.3); if (!(await p.locator(vat).first().isChecked().catch(() => false))) await h.click([vat]); await h.holdUntil(0.6); await h.moveTo(["main label:has-text('18%')"]); },
      },
      {
        voice: v("«Qaralama saxla» hesabı yazır, amma müştəriyə göndərmir: əvvəlcə özünüz baxırsınız, səhv varsa düzəldirsiniz.",
          "«Сохранить черновик» записывает счёт, но клиенту не отправляет: сначала вы смотрите его сами и исправляете ошибки.",
          "Save Draft keeps the invoice without sending it to the customer: first you look at it yourself and correct any mistakes."),
        do: async (p, l, h) => { await h.holdUntil(0.35); await press(p, h, BUTTON(l, { az: "Qaralama saxla", ru: "Сохранить черновик", en: "Save Draft" })); await p.waitForURL(/\/invoices\/(?!create)/, { timeout: 15000 }).catch(() => missing("the saved invoice")); },
      },
      {
        ready: "main [role=tab]",
        voice: v("Hesabın öz səhifəsi var. Buradan onu PDF kimi yükləyir, dəyişir və «Göndər» ilə müştərinin e-poçtuna göndərirsiniz.",
          "У счёта своя страница. Здесь вы скачиваете его в PDF, меняете и кнопкой «Отправить» шлёте клиенту на почту.",
          "The invoice has a page of its own. Here you download it as a PDF, change it, and send it to the customer by email."),
        do: async (p, l, h) => { await h.holdUntil(0.35); await h.moveTo([BUTTON(l, { az: "PDF yüklə", ru: "Скачать PDF", en: "Download PDF" })]); await h.holdUntil(0.7); await h.moveTo([BUTTON(l, { az: "Göndər", ru: "Отправить", en: "Send" })]); },
      },
      {
        voice: v("Pul gələndə «Ödənişlər» vərəqində «Ödəniş qeyd et» basırsınız. Məbləğ hazır yazılıb, müştəri bir hissəsini verdisə, onu dəyişin.",
          "Когда деньги пришли, на вкладке «Платежи» нажмите «Записать платёж». Сумма уже вписана; если клиент заплатил часть, измените её.",
          "When the money comes, open the payments tab and press Record Payment. The amount is already there; if the customer paid a part, change it."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await press(p, h, "main [role=tab]:nth-of-type(3), main button[role=tab][value=payments], main [role=tab][id*=payments]"); await h.holdUntil(0.45); await press(p, h, BUTTON(l, { az: "Ödəniş qeyd et", ru: "Записать платёж", en: "Record Payment" })); await h.holdUntil(0.85); },
      },
      {
        voice: v("Saxlayırıq: qalıq borc sıfırdır, hesab «Ödənilib» oldu. «Maliyyə» bölməsində bu pul artıq gəlir kimi görünür.",
          "Сохраняем: остаток долга — ноль, счёт стал «Оплачен». В «Финансах» эти деньги уже видны как полученные.",
          "We save it: the balance due is zero, and the invoice is now paid. In Finance this money is already shown as received."),
        do: async (p, l, h) => { await h.holdUntil(0.08); await h.click(["[role=dialog] button:not([aria-label]) >> nth=-1", "div.fixed button >> nth=-1"]); await h.sleep(1600); await top(p); await h.holdUntil(0.6); await h.moveTo(["main h1"]); },
      },
    ],
  },

  // ── From the CRM's invoice to «Realizasiya» ──────────────────────────────
  "invoice-shipment": {
    route: "/invoices", title: v("Hesabdan yükləməyə", "От счёта к отгрузке", "From Invoice to Shipment"),
    posterAfterScene: 3,
    scenes: [
      {
        ready: tid("invoice-shipped"),
        voice: v("Müştəriyə hesab göndərmisiniz. Bəs mal anbardan çıxıbmı? «Anbar» modulu olan şirkətdə bunu hesabın özü deyir: «Yüklənməyib».",
          "Вы отправили клиенту счёт. А товар со склада ушёл? В компании, где есть «Склад», об этом говорит сам счёт: «Не отгружен».",
          "You have sent the customer an invoice. But have the goods left? In a company that has the Warehouse, the invoice says so itself: not shipped."),
        do: async (p, l, h) => { await h.holdUntil(0.45); await h.moveTo([tid("invoice-shipped")]); await h.holdUntil(0.88); await h.click(["main table tbody tr a:has-text('Dəniz')", "main table tbody tr:has-text('Dəniz') a", "main table tbody tr:has-text('Dəniz')"]); await waitFor(p, tid("invoice-shipment")); },
      },
      {
        ready: tid("invoice-shipment"),
        voice: v("Hesabı açdıq. «Yükləmə» sətrində «Əsasında yaratmaq» düyməsi var. «Realizasiya» seçirik.",
          "Мы открыли счёт. В строке «Отгрузка» есть кнопка «Создать на основании». Выбираем «Реализация».",
          "The invoice is open. In the shipment line there is the button Create from this. We choose the sale."),
        do: async (p, l, h) => { await show(p, h, tid("invoice-shipment")); await h.holdUntil(0.45); await h.click([tid("invoice-based-on")]); await h.holdUntil(0.78); await h.click([tid("invoice-based-on-sale")]); await waitFor(p, tid("document-by-steps"), 20000); },
      },
      {
        ready: tid("document-by-steps"),
        voice: v("Satış sənədi açıldı və heç nə yenidən yazılmır: alıcı, mallar, miqdar və qiymətlər hesabdan özü köçdü. Sağda anbarda nə qalacağı görünür.",
          "Открылась продажа, и ничего не пишется заново: покупатель, товары, количество и цены перешли из счёта сами. Справа видно, что останется на складе.",
          "The sale has opened, and nothing is typed again: the buyer, the goods, the quantities and the prices came from the invoice by themselves. On the right you see what will be left in stock."),
        do: async (p, l, h) => { await toCheck(p, h); await h.holdUntil(0.35); await show(p, h, tid("fact-counterparty")); await h.holdUntil(0.5); await show(p, h, tid("fact-goods")); await h.holdUntil(0.8); await show(p, h, tid("stock-change")); },
      },
      {
        voice: v("«Keçir» basırıq: mal anbardan çıxdı. «Daha çox» içində «Əlaqəli sənədlər» bu satışın hansı hesaba aid olduğunu göstərir.",
          "Нажимаем «Провести»: товар ушёл со склада. Под «Ещё» есть «Связанные документы»: там видно, к какому счёту относится эта продажа.",
          "Press Post: the goods have left. Under More there is Linked documents: it shows which invoice this sale belongs to."),
        do: async (p, l, h) => { await press(p, h, tid("step-post")); await said(p); await h.holdUntil(0.46); await press(p, h, tid("document-more")); await h.holdUntil(0.62); await press(p, h, tid("command-linked")); await waitFor(p, tid("linked-documents")); await show(p, h, tid("linked-documents")); },
      },
      {
        voice: v("Hesaba qayıdırıq: indi orada «Yüklənib» yazılıb, yanında da realizasiyanın nömrəsi var. Hesabın özü dəyişmədi, müştəridəki ilə eynidir.",
          "Возвращаемся в счёт: теперь там «Отгружен», а рядом номер реализации. Сам счёт не изменился, он такой же, как у клиента.",
          "We go back to the invoice: now it says shipped, with the number of the sale beside it. The invoice itself has not changed: it is the same one the customer has."),
        do: async (p, l, h) => { await h.click([`${tid("linked-documents")} a[href^='/invoices/']`]); await waitFor(p, tid("invoice-shipment")); await h.holdUntil(0.35); await show(p, h, tid("invoice-shipment")); },
      },
    ],
  },

  // ── From a warehouse to a warehouse ──────────────────────────────────────
  "warehouse-transfers": {
    route: "/warehouse", title: v("Anbardan anbara", "Со склада на склад", "Between Warehouses"),
    read: ["panel"], posterAfterScene: 3,
    scenes: [
      {
        ready: tid("panel-transfer"),
        voice: v("Mağazada çay azalıb, anbarda isə çoxdur. Mal sizin qalır, sadəcə yeri dəyişir. Bunun üçün «Yerini dəyiş» var.",
          "В магазине заканчивается чай, а на складе его много. Товар остаётся вашим, меняется только место. Для этого есть «Переместить».",
          "The shop is running out of tea, and the warehouse has plenty. The goods stay yours, only their place changes. That is what Move is for."),
        do: async (p, l, h) => { await h.holdUntil(0.82); await press(p, h, tid("panel-transfer")); await waitFor(p, tid("warehouse-cards")); },
      },
      {
        ready: tid("warehouse-cards"),
        voice: v("Haradan götürürük? «Əsas anbar»dan. Hara aparırıq? «Mağaza anbarı»na. Hər kartda o yerə cavabdeh olan adam yazılıb.",
          "Откуда берём? С основного склада. Куда везём? На склад магазина. На каждой карточке написано, кто отвечает за это место.",
          "Where do we take from? The main warehouse. Where do we take it to? The shop's warehouse. Every card names the person in charge of that place."),
        do: async (p, l, h) => { await h.holdUntil(0.18); await press(p, h, PLACE("Əsas anbar")); await h.holdUntil(0.46); await press(p, h, `${tid("to-warehouse-cards")} button:has-text('Mağaza')`); await h.holdUntil(0.92); await press(p, h, tid("step-next")); await waitFor(p, tid("goods-cards")); },
      },
      {
        ready: `${tid("goods-cards")} button`,
        voice: v("Nə gedir? Qara çaya və yaşıl çaya basırıq, miqdarı yazırıq: altmış və otuz. Sağda anbarda nə qədər qalacağı görünür.",
          "Что едет? Нажимаем чёрный чай и зелёный чай, вписываем количество: шестьдесят и тридцать. Справа видно, сколько останется на складе.",
          "What is going? We press black tea and green tea and write the quantity: sixty and thirty. On the right you see what will be left in the warehouse."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await press(p, h, GOODS("Qara çay")); await h.holdUntil(0.26); await press(p, h, GOODS("Yaşıl çay")); await count(p, h, "line-quantity-1", "60", 0.5); await count(p, h, "line-quantity-2", "30", 0.64); await p.keyboard.press("Tab"); await h.holdUntil(0.76); await show(p, h, tid("stock-change")); },
      },
      {
        voice: v("Yoxlayırıq və «Keçir» basırıq. Burada qiymət və e-qaimə yoxdur: mal satılmadı, şirkətin içində qaldı.",
          "Проверяем и нажимаем «Провести». Цены и электронной накладной здесь нет: товар не продан, он остался внутри компании.",
          "We check and press Post. There is no price and no e-invoice here: the goods were not sold, they stayed inside the company."),
        do: async (p, l, h) => { await press(p, h, tid("step-next")); await waitFor(p, tid("document-facts")); await h.holdUntil(0.22); await h.moveTo([tid("fact-way")]); await h.holdUntil(0.42); await press(p, h, tid("step-post")); await said(p); await h.holdUntil(0.75); await h.moveTo([tid("document-said")]); },
      },
      {
        route: "/warehouse/reports/stock", ready: tid("stock-cards"),
        voice: v("Qalıqlara baxaq. Kartın hər rəngi bir anbardır: çay indi həm anbarda, həm mağazadadır, ümumi sayı isə dəyişməyib. Tarixçəsində yerdəyişmə də görünür.",
          "Посмотрим на остатки. Каждый цвет на карточке — свой склад: чай теперь и на складе, и в магазине, а общее число не изменилось. В истории видно и перемещение.",
          "Let's look at the stock. Each colour on the card is a warehouse: the tea is now both in the warehouse and in the shop, and the total has not changed. The history shows the move too."),
        do: async (p, l, h) => { await type(p, h, tid("stock-search"), "çay", 0.14); await p.waitForTimeout(700); await h.holdUntil(0.26); await press(p, h, STOCK("Qara çay")); await waitFor(p, `${tid("stock-story")} li`); await h.holdUntil(0.78); await show(p, h, `${tid("stock-story")} li >> nth=0`); },
      },
    ],
  },

  // ── The shelf is counted ─────────────────────────────────────────────────
  "warehouse-stocktaking": {
    route: "/warehouse/stocktakings/new", title: v("Sayım: çatmayan və artıq mal", "Инвентаризация: недостача и излишек", "Stocktaking: Shortage and Surplus"),
    posterAfterScene: 3,
    scenes: [
      {
        ready: tid("count-start"),
        voice: v("Rəfdəki mal proqramdakı ilə düz gəlirmi? Bunu sayım göstərir: rəflə tutuşdurursunuz, sayımı bitirirsiniz, sonra fərqi bağlayırsınız.",
          "Сходится ли полка с программой? Это показывает подсчёт: сверяете с полкой, заканчиваете подсчёт, потом закрываете разницу.",
          "Does the shelf match the program? A count shows it: you check the shelf, finish the count, and then settle the difference."),
        do: async (p, l, h) => { await h.holdUntil(0.48); await h.moveTo([`${tid("guide")} b >> nth=0`, tid("guide")]); await h.holdUntil(0.64); await h.moveTo([`${tid("guide")} b >> nth=1`, tid("guide")]); await h.holdUntil(0.8); await h.moveTo([`${tid("guide")} b >> nth=2`, tid("guide")]); await h.holdUntil(0.94); await h.click([tid("guide-close")]); },
      },
      {
        voice: v("Mağazanı sayırıq. Kartını seçirik, kimin saydığı özü yazılır: Nigar xanım bu anbara cavabdehdir. «Saymağa başla».",
          "Считаем магазин. Выбираем его карточку, и кто считает, пишется само: за этот склад отвечает Нигяр. «Начать подсчёт».",
          "We are counting the shop. We choose its card, and who counts fills in by itself: Nigar is in charge of this warehouse. Start counting."),
        do: async (p, l, h) => { await h.holdUntil(0.16); await press(p, h, PLACE("Mağaza")); await h.holdUntil(0.48); await show(p, h, tid("document-responsible")); await h.holdUntil(0.84); await press(p, h, tid("count-begin")); await waitFor(p, `${tid("count-cards")} article`); },
      },
      {
        ready: `${tid("count-cards")} article`,
        voice: v("Hər malın kartında proqramdakı say durur. Bal düz gəlir: bir dəfə basırıq. Kağız stəkan isə dörd yüz əvəzinə üç yüz səksəndir, rəqəmi yazırıq. Qara çay iki ədəd artıqdır.",
          "На карточке каждого товара — число из программы. Мёд сходится: нажимаем один раз. Бумажных стаканов вместо четырёхсот триста восемьдесят, вписываем число. Чёрного чая на две пачки больше.",
          "Every card shows the number the program has. The honey matches: we press once. Of paper cups there are three hundred and eighty instead of four hundred, so we type the number. There are two packs of black tea too many."),
        do: async (p, l, h) => { await h.holdUntil(0.24); await press(p, h, `${SHELF("Bal")} [data-testid^='shelf-same-']`); await h.holdUntil(0.46); await type(p, h, `${SHELF("Kağız stəkan")} input`, "380", 0.68); await h.holdUntil(0.82); await press(p, h, `${SHELF("Qara çay")} [data-testid$='-more']`); await press(p, h, `${SHELF("Qara çay")} [data-testid$='-more']`); },
      },
      {
        voice: v("Yazdıqlarınız özü saxlanır. İşi yarımçıq qoymaq lazımdırsa, «Sonra davam edərəm» basırsınız, sayım paneldə sizi gözləyir.",
          "Всё, что вы записали, сохраняется само. Если нужно прерваться, нажмите «Продолжу потом»: подсчёт будет ждать вас на панели.",
          "What you write is saved by itself. If you have to stop halfway, press Continue later: the count will wait for you on the panel."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await h.moveTo([tid("count-said")]); await h.holdUntil(0.55); await h.moveTo([tid("count-later")]); },
      },
      {
        voice: v("Qalan mallar düz gəlir. Onları bir-bir basmaq lazım deyil: «Qalanı düz gəlir», «Bəli». Aşağıda yekun var: nə qədər düz, nə qədər çatmır, nə qədər artıq. «Sayımı bitir».",
          "Остальное сходится. Нажимать по одному не нужно: «Остальное сходится», «Да». Внизу итог: сколько сходится, сколько не хватает, сколько лишнего. «Закончить подсчёт».",
          "The rest matches. No need to press one by one: The rest matches, Yes. Below is the result: how many match, how many are short, how many are over. Finish the count."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.22); await press(p, h, tid("count-rest")); await h.holdUntil(0.4); await press(p, h, tid("count-rest-yes")); await h.holdUntil(0.56); await h.moveTo([tid("count-said")]); await h.holdUntil(0.9); await press(p, h, tid("count-finish")); await waitFor(p, tid("count-difference-text"), 20000); await top(p); },
      },
      {
        ready: tid("count-difference-text"),
        voice: v("Sayım bitdi, amma qalıq hələ əvvəlki kimidir. Proqram nə etmək lazım olduğunu deyir: iyirmi stəkan çatmır, iki çay artıqdır. Əvvəl «Çatışmayanı sil» basırıq.",
          "Подсчёт закончен, но остаток пока прежний. Программа говорит, что делать: двадцати стаканов не хватает, две пачки чая лишние. Сначала нажимаем «Списать недостачу».",
          "The count is finished, but the balance is still the old one. The program says what to do: twenty cups are missing, two packs of tea are extra. First we press Write off the shortage."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await h.moveTo([tid("count-difference-text")]); await h.holdUntil(0.5); await h.moveTo([tid("close-writeoff")]); await h.holdUntil(0.64); await h.moveTo([tid("close-surplus")]); await h.holdUntil(0.86); await press(p, h, tid("make-writeoff")); await waitFor(p, tid("document-facts"), 20000); },
      },
      {
        ready: tid("document-facts"),
        voice: v("Silinmə sənədi özü doldurulub: anbar, mal, miqdar. Yoxlayıb «Keçir» basırıq və sayıma qayıdırıq.",
          "Документ списания заполнен сам: склад, товар, количество. Проверяем, нажимаем «Провести» и возвращаемся к подсчёту.",
          "The write-off is filled in by itself: the warehouse, the item, the quantity. We check it, press Post, and go back to the count."),
        do: async (p, l, h) => { await h.holdUntil(0.22); await h.moveTo([tid("fact-goods")]); await h.holdUntil(0.52); await press(p, h, tid("step-post")); await said(p); await h.holdUntil(0.86); await press(p, h, tid("done-to-count")); await waitFor(p, tid("count-difference-text"), 20000); },
      },
      {
        ready: tid("count-difference-text"),
        voice: v("Artığı da belə yazırıq: «Artığı anbara yaz», «Keçir». Sayıma qayıdanda görürük: fərq bağlanıb, proqramdakı qalıq indi rəfdəki kimidir.",
          "Так же записываем лишнее: «Записать лишнее», «Провести». Возвращаемся к подсчёту: разница закрыта, остаток в программе теперь как на полке.",
          "We record the extra goods the same way: Add the surplus, Post. Back in the count, the difference is settled, and the balance in the program is now the same as on the shelf."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await press(p, h, tid("make-surplus")); await waitFor(p, tid("document-facts"), 20000); await h.holdUntil(0.4); await press(p, h, tid("step-post")); await said(p); await h.holdUntil(0.6); await press(p, h, tid("done-to-count")); await waitFor(p, tid("count-difference-text"), 20000); await h.holdUntil(0.85); await h.moveTo([tid("count-difference-text")]); },
      },
    ],
  },

  // ── Taken for the company itself, or gone for good ───────────────────────
  "warehouse-own-use": {
    route: "/warehouse", title: v("Öz ehtiyacımız və silinmə", "Свои нужды и списание", "Own Use and Write-offs"),
    read: ["panel"], posterAfterScene: 3,
    scenes: [
      {
        ready: tid("panel-own"),
        voice: v("Mal həmişə müştəriyə getmir. Onu özünüz işlədirsinizsə, «Özümüzə götür». Mal daha yoxdursa, sınıb və ya xarab olubsa, «Malı sil».",
          "Товар не всегда уходит клиенту. Если вы берёте его себе — «Взять для себя». Если товара больше нет, он разбился или испортился, — «Списать товар».",
          "Goods do not always go to a customer. If you use them yourself, it is Take for ourselves. If they are gone, broken or spoiled, it is Write off."),
        do: async (p, l, h) => { await h.holdUntil(0.4); await show(p, h, tid("panel-own")); await h.holdUntil(0.7); await h.moveTo([tid("panel-writeoff")]); await h.holdUntil(0.92); await press(p, h, tid("panel-own")); await waitFor(p, tid("reasons")); },
      },
      {
        ready: tid("reasons"),
        voice: v("Vitrin üçün lent lazımdır. «Əsas anbar» seçilib, səbəbə basırıq: «Vitrin üçün nümunə». Başqa səbəb varsa, öz sözünüzlə yazırsınız.",
          "Для витрины нужна лента. Основной склад выбран, нажимаем причину: «Образец на витрину». Если причина другая, напишите своими словами.",
          "We need ribbon for the shop window. The main warehouse is chosen; we press the reason: Sample for the window. If the reason is different, write it in your own words."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await press(p, h, PLACE("Əsas anbar")); await h.holdUntil(0.42); await press(p, h, tid("reason-two")); await h.holdUntil(0.72); await h.moveTo([tid("own-reason")]); await h.holdUntil(0.92); await press(p, h, tid("step-next")); await waitFor(p, tid("goods-cards")); },
      },
      {
        ready: `${tid("goods-cards")} button`,
        voice: v("Lentə basırıq, beş metr yazırıq. Qiymət yoxdur: heç kimə satmırıq. Yoxlayıb keçiririk, lent anbardan çıxdı.",
          "Нажимаем на ленту, пишем пять метров. Цены нет: мы никому не продаём. Проверяем, проводим, лента ушла со склада.",
          "Press the ribbon and write five metres. There is no price: we are not selling it to anyone. We check and post, and the ribbon has left the warehouse."),
        do: async (p, l, h) => { await h.holdUntil(0.06); await press(p, h, GOODS("Hədiyyə lenti")); await count(p, h, "line-quantity-1", "5", 0.32); await p.keyboard.press("Tab"); await h.holdUntil(0.58); await press(p, h, tid("step-next")); await waitFor(p, tid("document-facts")); await h.holdUntil(0.76); await press(p, h, tid("step-post")); await said(p); },
      },
      {
        route: "/warehouse/write-offs/new", ready: tid("reasons"),
        voice: v("İndi silinmə. Mağazada iki şüşə zeytun yağı sınıb. Mağaza anbarını və səbəbi seçirik: «Sınıb».",
          "Теперь списание. В магазине разбились две бутылки масла. Выбираем склад магазина и причину: «Разбилось».",
          "Now a write-off. Two bottles of oil broke in the shop. We choose the shop's warehouse and the reason: Broken."),
        do: async (p, l, h) => { await h.holdUntil(0.46); await press(p, h, PLACE("Mağaza")); await h.holdUntil(0.72); await press(p, h, tid("reason-three")); await h.holdUntil(0.92); await press(p, h, tid("step-next")); await waitFor(p, tid("goods-cards")); },
      },
      {
        ready: `${tid("goods-cards")} button`,
        voice: v("Yağa basıb iki yazırıq. Sağda mağazada altı şüşə qalacağı görünür. «Keçir», və səbəb sənəddə qalır: sonra kimin nə üçün sildiyi bəlli olur.",
          "Нажимаем на масло и пишем два. Справа видно, что в магазине останется шесть бутылок. «Провести» — и причина остаётся в документе: потом понятно, что и почему списали.",
          "Press the oil and write two. On the right you see that six bottles will be left in the shop. Post, and the reason stays in the document: later it is clear what was written off and why."),
        do: async (p, l, h) => { await h.holdUntil(0.04); await press(p, h, GOODS("Zeytun yağı")); await count(p, h, "line-quantity-1", "2", 0.18); await p.keyboard.press("Tab"); await h.holdUntil(0.28); await show(p, h, tid("stock-change")); await h.holdUntil(0.48); await press(p, h, tid("step-next")); await waitFor(p, tid("document-facts")); await press(p, h, tid("step-post")); await said(p); await h.holdUntil(0.8); await h.moveTo([tid("document-basis"), tid("document-said")]); },
      },
    ],
  },

  // ── Everything that was written, and how a mistake is corrected ──────────
  "warehouse-documents": {
    route: "/warehouse/documents", title: v("Sənədlər: tapmaq və düzəltmək", "Документы: найти и исправить", "Documents: Find and Correct"),
    posterAfterScene: 1,
    scenes: [
      {
        ready: `${tid("documents-feed")} a`,
        voice: v("Anbarda yazdığınız hər şey bir yerdədir. Hər sətir bir hadisədir: kim, nə, neçə mal. Yuxarıdakı bölmələr ayırır: nə gəldi, nə getdi, hansı nömrə gözləyir, nə yarımçıq qalıb.",
          "Всё, что записано на складе, лежит в одном месте. Каждая строка — одно событие: кто, что, сколько товара. Кнопки сверху делят: что пришло, что ушло, что ждёт номер, что осталось черновиком.",
          "Everything written in the warehouse is in one place. Every line is one event: who, what, how many items. The buttons above divide it: what came, what went, what waits for a number, what is still a draft."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await h.moveTo([`${tid("documents-feed")} a >> nth=1`]); await h.holdUntil(0.58); await h.click([tid("shelf-in")]); await h.holdUntil(0.7); await h.click([tid("shelf-out")]); await h.holdUntil(0.82); await h.click([tid("shelf-eqaime")]); await h.holdUntil(0.94); await h.moveTo([tid("shelf-draft")]); },
      },
      {
        voice: v("Səhvi necə düzəldirlər? Məsələn, «Çay Evi»ndən gələn malı yanlış yazmışıq. «Gəldi» bölməsində onu tapıb açırıq.",
          "Как исправить ошибку? Например, приход от «Чай Эви» записан неверно. Находим его на полке «Пришло» и открываем.",
          "How do you correct a mistake? For example, the delivery from Chay Evi was written wrong. We find it on the shelf Came in and open it."),
        do: async (p, l, h) => { await h.holdUntil(0.5); await h.click([tid("shelf-in")]); await h.holdUntil(0.86); await press(p, h, `${tid("documents-feed")} a:has-text('Çay Evi')`); await waitFor(p, tid("document-said")); },
      },
      {
        ready: tid("document-said"),
        voice: v("Sənəd mətnlə yazılıb: nə gəlib və nə qədər. Yaşıl nişan deyir ki, keçirilib, yəni qalığı artıq dəyişib. «Dəyiş» basırıq.",
          "Документ написан текстом: что пришло и сколько. Зелёная метка говорит, что он проведён, то есть уже изменил остаток. Нажимаем «Изменить».",
          "The document is written as text: what came and how much. The green tag says it is posted, so it has already changed the balance. Press Change."),
        do: async (p, l, h) => { await h.holdUntil(0.14); await h.moveTo([tid("document-goods")]); await h.holdUntil(0.42); await h.moveTo([tid("document-state")]); await h.holdUntil(0.86); await press(p, h, tid("document-edit")); await waitFor(p, tid("document-facts")); },
      },
      {
        ready: tid("document-facts"),
        voice: v("Malın yanında «Dəyiş» var: qara çay yüz əlli yox, yüz qırx imiş. Rəqəmi düzəldirik və yenidən keçiririk. Qalıq özü yeni rəqəmlə hesablandı, nömrə və tarix qaldı.",
          "Рядом с товаром есть «Изменить»: чёрного чая было не сто пятьдесят, а сто сорок. Исправляем число и проводим снова. Остаток сам пересчитан, номер и дата остались.",
          "Beside the goods there is Change: there were a hundred and forty packs of black tea, not a hundred and fifty. We correct the number and post again. The balance is worked out anew, and the number and the date stay."),
        do: async (p, l, h) => { await h.holdUntil(0.06); await press(p, h, `${tid("fact-goods")} button`); await waitFor(p, tid("line-quantity-1")); await count(p, h, "line-quantity-1", "140", 0.38); await p.keyboard.press("Tab"); await h.holdUntil(0.46); await press(p, h, tid("step-next")); await waitFor(p, tid("document-facts")); await h.holdUntil(0.58); await press(p, h, tid("step-post")); await said(p); await h.holdUntil(0.84); await h.moveTo([tid("document-said")]); },
      },
      {
        voice: v("Sənəd ümumiyyətlə lazım deyilsə, «Daha çox» basın: keçirilməni ləğv etsəniz, qalıq əvvəlki kimi olur, sənəd isə qaralama qalır. Heç nə izsiz itmir.",
          "Если документ вообще не нужен, нажмите «Ещё»: отмените проведение, и остаток станет прежним, а документ останется черновиком. Ничего не пропадает без следа.",
          "If the document is not needed at all, press More: undo the posting, and the balance goes back, while the document stays as a draft. Nothing disappears without a trace."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await press(p, h, tid("document-more")); await h.holdUntil(0.44); await show(p, h, tid("command-unpost")); await h.holdUntil(0.78); await h.moveTo([tid("command-mark"), tid("document-quiet")]); },
      },
    ],
  },

  // ── What is there: the cards, any day, the month ─────────────────────────
  "warehouse-reports": {
    route: "/warehouse/reports/stock", title: v("Qalıqlar və hesabatlar", "Остатки и отчёты", "Stock and Reports"),
    posterAfterScene: 2,
    scenes: [
      {
        ready: `${tid("stock-cards")} button`,
        voice: v("Hansı anbarda nə qədər mal var? Hər kart bir maldır: böyük rəqəm hamısı, rəngli zolaq isə anbarlar üzrə bölgüdür. Anbarı və malın növünü yuxarıda seçirsiniz.",
          "Что и где лежит? Каждая карточка — один товар: крупное число — всего, цветная полоса — по складам. Склад и вид товара выбираете сверху.",
          "How much is where? Every card is one item: the big number is the total, and the coloured bar divides it by warehouse. Choose the warehouse and the kind of goods at the top."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.moveTo([`${tid("stock-cards")} button >> nth=1`]); await h.holdUntil(0.66); await h.moveTo([`${tid("stock-places")} button >> nth=1`]); await h.holdUntil(0.82); await h.moveTo([`${tid("stock-views")} button >> nth=1`]); },
      },
      {
        voice: v("Rəqəm sizə qəribə gəlir? Malın üstünə basın: yanında tarixçəsi açılır. Nə vaxt gəlib, kimə satılıb, nə vaxt mağazaya gedib. Sətrə basanda sənədin özü açılır.",
          "Число кажется странным? Нажмите на товар: рядом откроется его история. Когда пришёл, кому продан, когда ушёл в магазин. Нажатие на строку открывает сам документ.",
          "Does a number look odd? Press the item: its history opens beside it. When it came, who bought it, when it went to the shop. Press a line, and the document itself opens."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await press(p, h, STOCK("Qəhvə dənəli")); await waitFor(p, `${tid("stock-story")} li`); await h.holdUntil(0.44); await show(p, h, `${tid("stock-story")} li >> nth=0`); await h.holdUntil(0.6); await h.moveTo([`${tid("stock-story")} li >> nth=2`]); await h.holdUntil(0.8); await h.moveTo([`${tid("stock-story")} li >> nth=3`]); },
      },
      {
        voice: v("Keçmiş gün lazımdırsa, «Cədvəl» görünüşünə keçin. Bu, mühasibin tanıdığı hesabatdır: tarixi yazıb «Formalaşdırmaq» basırsınız.",
          "Нужен прошлый день? Перейдите в вид «Таблица». Это отчёт, привычный бухгалтеру: ставите дату и нажимаете «Сформировать».",
          "Need a day in the past? Switch to the Table look. It is the report an accountant knows: set the date and press Form."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.24); await h.click([tid("look-sheet")]); await waitFor(p, tid("report-form")); await h.holdUntil(0.62); await setDay(p, h, tid("report-date"), "2026-12-10"); await h.holdUntil(0.84); await h.click([tid("report-form")]); await waitFor(p, tid("report-table")); },
      },
      {
        voice: v("Hazır hesabatı çap edirsiniz və ya Excel-ə çıxarırsınız: ekranda nə varsa, faylda da odur.",
          "Готовый отчёт можно напечатать или выгрузить в Excel: что на экране, то и в файле.",
          "You can print the finished report or save it to Excel: the file holds exactly what is on the screen."),
        do: async (p, l, h) => { await h.holdUntil(0.15); await h.moveTo([tid("report-print")]); await h.holdUntil(0.45); await h.moveTo([tid("report-file")]); await h.holdUntil(0.8); await h.moveTo([tid("report-title")]); },
      },
      {
        route: "/warehouse/reports/turnover", ready: tid("report-form"),
        voice: v("«Malın hərəkəti» ayın hekayəsidir: əvvəldə nə vardı, nə gəldi, nə getdi və sonda nə qaldı. Paneldə onu «Daha çox» içində tapırsınız.",
          "«Движение товара» — это история месяца: что было в начале, что пришло, что ушло и что осталось. На панели он лежит под «Ещё».",
          "Stock movement is the story of the month: what there was at the start, what came in, what went out, and what is left. On the panel you find it under More."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await h.click([tid("report-form")]); await waitFor(p, tid("report-table")); await h.holdUntil(0.34); await h.moveTo([`${tid("report-table")} th[data-column='opening']`]); await h.holdUntil(0.46); await h.moveTo([`${tid("report-table")} th[data-column='income']`]); await h.holdUntil(0.56); await h.moveTo([`${tid("report-table")} th[data-column='expense']`]); await h.holdUntil(0.68); await h.moveTo([`${tid("report-table")} th[data-column='closing']`]); },
      },
      {
        route: "/warehouse/reports/negative", ready: tid("report-form"),
        voice: v("Sonuncusu nəzarət üçündür: harada mal sıfırdan aşağı düşüb. Boşdursa, hər şey qaydasındadır. Boş deyilsə, deməli, qəbul yazılmayıb.",
          "Последний — для контроля: где товар ушёл ниже нуля. Пусто — всё в порядке. Не пусто — значит, где-то не записали приход.",
          "The last one is a check: where the goods went below zero. If it is empty, all is well. If not, a delivery was not written down."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.click([tid("report-form")]); await waitFor(p, tid("report-table")); await h.holdUntil(0.62); await h.moveTo([tid("report-empty")]); },
      },
    ],
  },

  // ── The goods themselves ─────────────────────────────────────────────────
  "warehouse-nomenclature": {
    route: "/warehouse/nomenclature", title: v("Nomenklatura: malların siyahısı", "Номенклатура: список товаров", "Nomenclature: the List of Goods"),
    posterAfterScene: 3,
    scenes: [
      {
        ready: tid("items-table"),
        voice: v("Nomenklatura şirkətin alıb-satdığı hər şeydir. Bu, CRM-dəki məhsul kataloqunun özüdür: burada yaratdığınız mal kommersiya təklifində və hesabda da var.",
          "Номенклатура — это всё, что компания покупает и продаёт. Это тот же каталог товаров, что в CRM: созданный здесь товар есть и в коммерческом предложении, и в счёте.",
          "The nomenclature is everything the company buys and sells. It is the same product catalogue as in the CRM: an item created here is also in quotes and invoices."),
        do: async (p, l, h) => { await h.holdUntil(0.25); await h.moveTo([`${tid("items-table")} tbody tr >> nth=1`]); await h.holdUntil(0.6); await h.moveTo([`${tid("items-table")} tbody tr >> nth=3`]); },
      },
      {
        voice: v("Mallar qovluqlarda durur. «Qəhvə» qovluğunu açırıq. Mal çoxdursa, adı və ya artikulu ilə axtarın.",
          "Товары лежат в папках. Открываем папку «Кофе». Если товаров много, ищите по названию или артикулу.",
          "Goods are kept in folders. We open the coffee folder. If there are many items, search by name or article."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.click([`${tid("items-table")} button:has-text('Qəhvə')`, `${tid("items-table")} a:has-text('Qəhvə')`]); await h.holdUntil(0.7); await h.moveTo(["main input[type=search]", "main form input"]); },
      },
      {
        voice: v("Malın kartında sənədlərin soruşduğu hər şey var: vahid, artikul, qovluq. Vahid vacibdir — qalıq məhz onunla sayılır.",
          "В карточке товара есть всё, что спрашивают документы: единица, артикул, папка. Единица важна — именно в ней считается остаток.",
          "The item's card holds everything the documents ask for: the unit, the article, the folder. The unit matters: the balance is counted in it."),
        do: async (p, l, h) => { await h.click([`${tid("items-table")} a:has-text('Qəhvə dənəli')`]); await waitFor(p, tid("item-form")); await h.holdUntil(0.55); await show(p, h, "#item-unit"); },
      },
      {
        ready: tid("default-prices"),
        voice: v("Sağda standart qiymətlər: alış və satış. Yeni sətir qiyməti buradan götürür, sənəddə isə onu dəyişmək olar. Alış qiymətini hamı yox, icazəsi olanlar görür.",
          "Справа — обычные цены: покупка и продажа. Новая строка документа берёт цену отсюда, а в самом документе её можно поменять. Цену покупки видят не все, а те, кому это разрешено.",
          "On the right are the default prices: purchase and sale. A new line of a document takes its price from here, and in the document you can change it. The purchase price is seen only by those who are allowed to."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.12); await h.moveTo(["#item-purchasePrice"]); await h.holdUntil(0.4); await h.moveTo(["#item-price"]); await h.holdUntil(0.75); await h.moveTo(["#item-purchasePrice"]); },
      },
      {
        voice: v("ƏDV dərəcəsinin tarixçəsi var. Dərəcə dəyişəndə yeni tarixlə yazırsınız: köhnə sənədlər köhnə dərəcə ilə qalır, yeniləri yenisi ilə.",
          "У ставки НДС есть история. Когда ставка меняется, вы записываете новую с датой: старые документы остаются со старой ставкой, новые берут новую.",
          "The VAT rate has a history. When the rate changes, you write the new one with its date: old documents keep the old rate, and new ones take the new rate."),
        do: async (p, l, h) => { await show(p, h, tid("vat-history")); await h.holdUntil(0.25); await h.click([tid("vat-history")]); await h.holdUntil(0.65); await h.moveTo([tid("vat-history-list"), tid("vat-add")]); },
      },
      {
        route: "/warehouse/nomenclature/new", ready: "#item-name",
        voice: v("Yeni mal üçün adı və vahidi bəsdir. Yazıb bağlayırıq — və onu elə indi qəbul sənədinə əlavə etmək olar.",
          "Для нового товара хватит названия и единицы. Записываем и закрываем — и его уже можно добавить в приёмку.",
          "For a new item a name and a unit are enough. Save and close, and it can go into a receipt right away."),
        do: async (p, l, h) => { await type(p, h, "#item-name", "Kakao tozu 200 q", 0.32); await h.holdUntil(0.55); await press(p, h, tid("item-save-close")); },
      },
      {
        route: "/warehouse/nomenclature", ready: tid("items-table"),
        voice: v("Çox malı «Fayldan yüklə» ilə Excel-dən gətirirsiniz. Yuxarıda iki siyahı da var: ölçü vahidləri və hesabatlarda gəliri bölən nomenklatura qrupları.",
          "Много товаров сразу загружают из Excel кнопкой «Загрузить из файла». Вверху ещё два списка: единицы измерения и номенклатурные группы, которые делят выручку в отчётах.",
          "Many items at once are loaded from Excel with Load from a file. At the top there are two more lists: units of measure, and the nomenclature groups that divide income in reports."),
        do: async (p, l, h) => { await h.moveTo([HREF("/warehouse/file-load")]); await h.holdUntil(0.5); await h.moveTo([HREF("/warehouse/units")]); await h.holdUntil(0.75); await h.moveTo([HREF("/warehouse/nomenclature-groups")]); },
      },
    ],
  },

  // ── Places and companies ─────────────────────────────────────────────────
  "warehouse-directories": {
    route: "/warehouse/warehouses", title: v("Anbarlar və şirkətlər", "Склады и компании", "Warehouses and Companies"),
    posterAfterScene: 1,
    scenes: [
      {
        ready: tid("place-cards"),
        voice: v("Anbar malın durduğu yerdir: topdan anbar, mağaza, maşın. Hər birinin öz qalığı var. Kartda nə qədər mal olduğu, kimin cavabdeh olduğu və axırıncı sayım görünür.",
          "Склад — это место, где лежит товар: оптовый склад, магазин, машина. У каждого свой остаток. На карточке видно, сколько там товара, кто отвечает и когда считали.",
          "A warehouse is a place where goods are kept: a wholesale store, a shop, a van. Each has its own balance. The card shows how many goods are there, who is in charge, and when it was last counted."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.moveTo([`${PLACE_CARD("Əsas anbar")} h2`, PLACE_CARD("Əsas anbar")]); await h.holdUntil(0.5); await h.moveTo([PLACE_CARD("Mağaza")]); await h.holdUntil(0.74); await h.moveTo([`${PLACE_CARD("Mağaza")} [data-testid^='change-person-']`]); },
      },
      {
        voice: v("Mağazaya yeni müdir gəlib? «Dəyiş» basıb adını yazırıq. Köhnə sənədlərdə əvvəlki ad qalır: hansı gün kimin cavabdeh olduğu həmişə bəllidir.",
          "В магазине новый заведующий? Нажимаем «Сменить» и пишем имя. В старых документах остаётся прежнее: всегда известно, кто отвечал в какой день.",
          "Does the shop have a new manager? Press Change and write the name. Old documents keep the previous one: you always know who was in charge on which day."),
        do: async (p, l, h) => { await h.holdUntil(0.18); await press(p, h, `${PLACE_CARD("Mağaza")} [data-testid^='change-person-']`); await type(p, h, `${PLACE_CARD("Mağaza")} [data-testid^='person-']:not([data-testid*='save'])`, "Tural Əliyev", 0.44); await h.holdUntil(0.5); await press(p, h, `${PLACE_CARD("Mağaza")} [data-testid^='person-save-']`); },
      },
      {
        voice: v("Siz mağazada işləyirsinizsə, «Mənim anbarım olsun» basın: yeni sənədlərdə bu anbar özü seçiləcək. Bu yalnız sizin üçündür.",
          "Если вы работаете в магазине, нажмите «Сделать моим»: в новых документах этот склад будет выбран сам. Это только для вас.",
          "If you work in the shop, press Make it mine: new documents will choose this warehouse by themselves. This is only for you."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await press(p, h, `${PLACE_CARD("Mağaza")} [data-testid^='make-mine-']`); await h.holdUntil(0.7); await h.moveTo([PLACE_CARD("Mağaza")]); },
      },
      {
        route: "/warehouse/counterparties", ready: tid("partner-cards"),
        voice: v("Yanında şirkətlərdir: kimdən alırıq, kimə satırıq. Siyahı CRM-dəki ilə birdir, şirkəti ikinci dəfə yazmırsınız. Son sövdə kartın üstündədir.",
          "Рядом — компании: у кого покупаем, кому продаём. Список общий с CRM, второй раз компанию не вводят. Последняя сделка — прямо на карточке.",
          "Next to it are the companies: who we buy from and who we sell to. The list is shared with the CRM, so nobody types a company twice. The last deal is right on the card."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await h.moveTo([tid("partners-suppliers")]); await h.holdUntil(0.32); await h.moveTo([tid("partners-buyers")]); await h.holdUntil(0.76); await h.moveTo([PARTNER("Kofe İdxal")]); },
      },
      {
        voice: v("Elə buradan işə başlamaq olar: «Sahil Kafe»yə satırıqsa, kartdakı «Sat» düyməsi sənədi bu şirkətlə açır. Alıcını axtarmaq lazım deyil.",
          "Отсюда же можно начать работу: если продаём «Сахиль Кафе», кнопка «Продать» на карточке откроет документ сразу с этой компанией. Искать покупателя не нужно.",
          "You can start working right from here: if we are selling to Sahil Kafe, the Sell button on the card opens the document with this company. No need to look for the buyer."),
        do: async (p, l, h) => { await h.holdUntil(0.4); await press(p, h, `${PARTNER("Sahil Kafe")} a[href*='/warehouse/sales/new']`); await waitFor(p, tid("usual-parties")); await h.holdUntil(0.75); await h.moveTo([PARTY("Sahil Kafe")]); },
      },
    ],
  },

  // ── Mühasibat uçotu ──────────────────────────────────────────────────────
  "accounting": {
    route: "/accounting", title: v("Mühasibat uçotu: haradan başlamaq", "Бухгалтерия: с чего начать", "Accounting: Where to Start"),
    posterAfterScene: 2,
    scenes: [
      {
        ready: tid("guide"),
        voice: v("«Mühasibat uçotu» anbarla bir bazadadır: sənədi anbardar keçirir, rəqəmlər bura özü düşür. Mühasib heç nəyi ikinci dəfə yazmır.",
          "«Бухгалтерия» и склад — одна база: документ проводит кладовщик, а цифры приходят сюда сами. Бухгалтер ничего не вводит второй раз.",
          "Accounting and the warehouse share one database: the storekeeper posts a document, and the figures come here by themselves. The accountant does not type anything twice."),
        do: async (p, l, h) => { await h.holdUntil(0.35); await h.moveTo([`${tid("guide")} b >> nth=0`, tid("guide")]); await h.holdUntil(0.9); await h.click([tid("guide-close")]); },
      },
      {
        voice: v("Birinci baxdığınız şey e-qaimələrdir: neçəsinin nömrəsi var, neçəsi bu gün yazılmalıdır, neçəsi gecikib. «Nömrələri yaz» onları bir-bir açır.",
          "Первое, на что смотрят, — электронные накладные: у скольких есть номер, сколько нужно вписать сегодня, сколько опаздывает. «Вписать номера» открывает их по одной.",
          "The first thing to look at is the e-invoices: how many have a number, how many must be written today, how many are late. Write the numbers opens them one by one."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.2); await h.moveTo([tid("panel-eqaime")]); await h.holdUntil(0.76); await h.moveTo([tid("panel-write-numbers")]); },
      },
      {
        voice: v("Yanında ayın yekunu: nə qədər alınıb, nə qədər satılıb və satışın ƏDV-si. Diqqət edin: bu hələ ödəniləcək məbləğ deyil, alışın ƏDV-si ondan çıxılmayıb.",
          "Рядом итог месяца: сколько куплено, сколько продано и НДС с продаж. Обратите внимание: это ещё не сумма к уплате, НДС с покупок из неё не вычтен.",
          "Beside it is the month: how much was bought, how much was sold, and the VAT on sales. Note: this is not yet the amount to pay, the VAT on purchases has not been taken off."),
        do: async (p, l, h) => { await h.holdUntil(0.16); await h.moveTo([tid("month-bought")]); await h.holdUntil(0.28); await h.moveTo([tid("month-sold")]); await h.holdUntil(0.44); await h.moveTo([tid("month-vat")]); },
      },
      {
        voice: v("«Uçotun qaydaları» bir dəfə qurulur. Kartın üstünə basın, nə demək olduğunu izah etsin. Məsələn, maya dəyəri: eyni malı on iki, on dörd və on altı manata almısınız, proqram orta qiyməti götürür.",
          "«Правила учёта» настраивают один раз. Нажмите на плитку, и она объяснит, что это значит. Например, себестоимость: вы купили один товар по двенадцать, четырнадцать и шестнадцать манатов, программа берёт среднюю цену.",
          "The accounting rules are set once. Press a tile, and it explains what it means. For example, cost: you bought the same item at twelve, fourteen and sixteen manats, and the program takes the average."),
        do: async (p, l, h) => { await show(p, h, tid("rule-organization")); await h.holdUntil(0.3); await press(p, h, tid("rule-cost")); await waitFor(p, tid("cost-average")); await h.holdUntil(0.72); await show(p, h, tid("cost-average")); },
      },
      {
        voice: v("Hər qaydanın altında onun parametrlərinə keçid var. ƏDV, hesablar planı və ilk qalıqlar da belə açılır. Hamısını bir siyahıda görmək üçün yuxarıda «Bütün parametrlər» basın.",
          "Под каждым правилом есть вход в его настройки. Так же открываются НДС, план счетов и начальные остатки. Чтобы увидеть всё одним списком, нажмите вверху «Все настройки».",
          "Under every rule there is a way into its settings. VAT, the chart of accounts and the opening balances open the same way. To see everything in one list, press All settings at the top."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await show(p, h, tid("rule-form")); await h.holdUntil(0.34); await press(p, h, tid("rule-vat")); await h.holdUntil(0.48); await press(p, h, tid("rule-chart")); await h.holdUntil(0.82); await top(p); await h.sleep(400); await h.moveTo([HREF("/accounting/settings")]); },
      },
    ],
  },

  "accounting-policy": {
    route: "/accounting/settings/policy", title: v("Uçot siyasəti və vergilər", "Учётная политика и налоги", "Accounting Policy and Taxes"),
    scenes: [
      {
        ready: "main input[type=radio]",
        voice: v("Uçot siyasəti şirkətin öz qaydalarıdır. Birincisi: malın maya dəyəri hansı üsulla hesablanacaq. «Orta üzrə» — eyni malın bütün alışlarının orta qiyməti.",
          "Учётная политика — это собственные правила компании. Первое: каким способом считается себестоимость товара. «По средней» — это средняя цена всех покупок одного и того же товара.",
          "The accounting policy is the company's own rules. The first one: how the cost of goods is worked out. By the average means the average price of all purchases of the same item."),
        do: async (p, l, h) => { await h.holdUntil(0.45); await h.moveTo(["main input[type=radio] >> nth=0"]); await h.holdUntil(0.85); },
      },
      {
        voice: v("Hər qayda aydan işləyir. Onu dəyişəndə proqram hansı aydan tətbiq edəcəyini soruşur, əvvəlki isə tarixçədə qalır və köhnə aylar dəyişmir.",
          "Каждое правило действует с месяца. Когда вы его меняете, программа спрашивает, с какого месяца применять, а прежнее остаётся в истории, и старые месяцы не меняются.",
          "Every rule works from a month. When you change it, the program asks from which month to apply it; the previous one stays in the history, and past months do not change."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.click([BUTTON(l, { az: "Dəyişikliklərin tarixçəsi", ru: "История изменений", en: "History of changes" })]); await h.holdUntil(0.88); },
      },
      {
        route: "/accounting/settings/taxes", ready: tid("erp-tax-system"),
        voice: v("«Vergilər və hesabatlar»: vergi sistemi ümumidir. Sadələşdirilmiş vergi birinci versiyada yoxdur və ekran bunu açıq deyir.",
          "«Налоги и отчёты»: система налогообложения — общая. Упрощённого налога в первой версии нет, и экран говорит об этом прямо.",
          "Taxes and reports: the tax system is the general one. The simplified tax is not in the first version, and the screen says so openly."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.moveTo([`${tid("erp-tax-system")} input >> nth=0`]); await h.holdUntil(0.6); await h.moveTo([`${tid("erp-tax-system")} input >> nth=1`]); },
      },
      {
        voice: v("İkinci səhifə ƏDV-dir. Birinci versiya ƏDV ödəyən təşkilat üçündür, azad olanlar üçün rejim sonra gələcək. Bu qayda da ay üzrə tarixçə ilə saxlanılır.",
          "Вторая страница — НДС. Первая версия рассчитана на плательщика НДС, режим для освобождённых появится позже. Это правило тоже хранится с историей по месяцам.",
          "The second page is VAT. The first version is for an organization that pays VAT; the mode for exempt ones comes later. This rule too is kept with a history by month."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await h.click([tid("erp-tax-page-vat")]); await waitFor(p, tid("erp-vat")); await h.holdUntil(0.5); await h.moveTo([`${tid("erp-vat")} label >> nth=0`, tid("erp-vat")]); },
      },
      {
        route: "/accounting/settings/parameters/vat", ready: tid("vat-calculation"),
        voice: v("Bu isə bütün şirkət üçün ümumidir: yeni sənəddə ƏDV qiymətin üstünə gəlir, yoxsa içindədir. Hər sənəddə bunu ayrıca da dəyişmək olar.",
          "А это общее для всей компании: в новом документе НДС идёт сверху цены или уже внутри неё. В каждом документе это можно поменять отдельно.",
          "And this is common for the whole company: in a new document VAT is added on top of the price, or is already inside it. You can change it in any document."),
        do: async (p, l, h) => { await h.holdUntil(0.4); await h.moveTo([tid("vat-calculation-on_top")]); await h.holdUntil(0.6); await h.moveTo([tid("vat-calculation-in_sum")]); },
      },
    ],
  },

  "accounting-chart": {
    route: "/accounting/settings/chart", title: v("Hesablar planı", "План счетов", "Chart of Accounts"),
    scenes: [
      {
        ready: "main table tbody tr",
        voice: v("Hesablar planı hazır gəlir: Azərbaycan mühasibat uçotunun hesabları doqquz bölmədə. Onu əl ilə yığmaq lazım deyil.",
          "План счетов приходит готовым: счета азербайджанского бухгалтерского учёта в девяти разделах. Собирать его вручную не нужно.",
          "The chart of accounts comes ready: the accounts of Azerbaijani bookkeeping in nine sections. You don't have to build it by hand."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.click(["main button[data-crm-filter] >> nth=1"]); await h.holdUntil(0.62); await h.click(["main button[data-crm-filter] >> nth=5"]); },
      },
      {
        voice: v("Hesabı kodu və ya adı ilə tapırsınız. Məsələn, iki yüz beş — mallar. Sətrə basanda onun təsviri açılır: növü, nəyə görə bölündüyü və subhesabları.",
          "Счёт находите по коду или названию. Например, двести пять — товары. Нажмите на строку, и откроется описание: вид счёта, по чему он делится и его субсчета.",
          "You find an account by its code or name. For example, two hundred and five is goods. Press the row, and its description opens: its kind, what it is split by, and its sub-accounts."),
        do: async (p, l, h) => { await h.holdUntil(0.05); await type(p, h, "main input[type=search], main input[placeholder]", "205", 0.3); await h.sleep(700); await h.holdUntil(0.55); await h.click(["main table tbody tr:has-text('205') button", "main table tbody tr:has-text('205')"]); },
      },
      {
        voice: v("Subkonto hesabın nəyə görə bölündüyünü deyir: mallar üçün — nomenklatura və partiya. Ona görə hesabda təkcə məbləğ yox, hansı mal olduğu da görünür.",
          "Субконто говорит, на что делится счёт: для товаров это номенклатура и партия. Поэтому на счёте видна не только сумма, но и какой именно это товар.",
          "The analytics say what an account is divided by: for goods it is the item and the batch. So the account shows not only the amount, but which goods it is."),
        do: async (p, l, h) => { await h.holdUntil(0.25); await h.moveTo(["main table tbody tr:has-text('205') td >> nth=5", "main table tbody tr:has-text('205')"]); await h.holdUntil(0.85); },
      },
      {
        voice: v("Öz subhesabınız lazımdırsa, «Yarat» basın: hansı hesaba əlavə etdiyinizi yazırsınız, kodu proqram özü təklif edir. Sizə qalan addır. Hazır hesablar isə silinmir.",
          "Нужен свой субсчёт — нажмите «Создать»: укажите, к какому счёту добавляете, код программа предложит сама. Вам остаётся название. А готовые счета не удаляются.",
          "If you need your own sub-account, press Create: name the account you add it to, and the program suggests the code itself. You only write the name. The supplied accounts are not deleted."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.1); await h.click([BUTTON(l, { az: "Yarat", ru: "Создать", en: "Create" })]); await waitFor(p, "#erp-account-parent"); await type(p, h, "#erp-account-parent", "205", 0.36); await type(p, h, "#erp-account-name", "Mağazadakı mallar", 0.74); },
      },
    ],
  },

  "accounting-eqaime": {
    route: "/accounting/eqaime", title: v("E-qaimə nömrələri", "Номера e-qaimə", "E-qaimə Numbers"),
    posterAfterScene: 1,
    scenes: [
      {
        ready: tid("eqaime-one"),
        voice: v("Mal gedib, amma e-qaimənin nömrəsi yazılmayıb. Belə sənədlər burada növbə ilə durur, ən gecikəni birincidir. Sağda sənədin özü var: kimə, nə, neçəyə.",
          "Товар ушёл, а номер электронной накладной не вписан. Такие документы стоят здесь в очереди, самый опоздавший — первым. Справа сам документ: кому, что, на сколько.",
          "The goods have gone, but the e-invoice number is not written. Such documents stand here in a queue, the most overdue first. On the right is the document itself: to whom, what, for how much."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await show(p, h, tid("eqaime-one")); await h.holdUntil(0.52); await h.moveTo([tid("eqaime-next"), tid("eqaime-one")]); await h.holdUntil(0.74); await h.moveTo([tid("document-paper")]); },
      },
      {
        voice: v("Nömrəni vergi portalı verir: e-qaiməni orada yazırsınız, proqram özü göndərmir. «MT» artıq durur, on iki rəqəmi yazırıq. Portaldan köçürüb yapışdırmaq da olar.",
          "Номер даёт налоговый портал: накладную вы выписываете там, сама программа её не отправляет. Буквы уже стоят, вписываем двенадцать цифр. Можно и вставить, скопировав с портала.",
          "The number comes from the tax portal: you write the e-invoice there, the program does not send it. The letters are already in place; we type twelve digits. You can also paste the number copied from the portal."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.45); await type(p, h, tid("eqaime-digits"), "261215000140", 0.76); },
      },
      {
        voice: v("Tarixi də yazırıq və «Yaz, sonrakı» basırıq. Sənəd növbədən çıxdı, sonrakı özü açıldı. Onlarla sənədi belə bir-birinin ardınca bağlayırsınız.",
          "Ставим дату и нажимаем «Записать, дальше». Документ ушёл из очереди, следующий открылся сам. Так десятки документов закрывают один за другим.",
          "We set the date and press Write, next. The document has left the queue, and the next one opened by itself. This way you close dozens of documents one after another."),
        do: async (p, l, h) => { await h.holdUntil(0.06); await setDay(p, h, tid("eqaime-date"), "2026-12-15"); await h.holdUntil(0.26); await press(p, h, tid("eqaime-write")); await waitFor(p, tid("eqaime-written"), 15000); await h.holdUntil(0.6); await h.moveTo([tid("eqaime-one")]); },
      },
      {
        voice: v("Rəqəm çatmırsa, proqram neçə dənə qaldığını deyir. Nömrə hələ yoxdursa, «Hələ yoxdur» basıb sonra qayıdırsınız.",
          "Если цифр не хватает, программа скажет, сколько осталось. Если номера ещё нет, нажмите «Номера ещё нет» и вернитесь позже.",
          "If digits are missing, the program says how many are left. If there is no number yet, press Not yet and come back later."),
        do: async (p, l, h) => { await type(p, h, tid("eqaime-digits"), "26121800", 0.2); await h.holdUntil(0.26); await press(p, h, tid("eqaime-write")); await waitFor(p, tid("eqaime-short")); await h.holdUntil(0.5); await h.moveTo([tid("eqaime-short")]); await h.holdUntil(0.74); await h.moveTo([tid("eqaime-later"), tid("eqaime-write")]); },
      },
      {
        voice: v("Vaxt qaydası sadədir: mal getdiyi gün nömrə də yazılmalıdır, ertəsi gün artıq gecikmiş sayılır. Siyahını çap etmək və ya Excel-ə çıxarmaq üçün «Cədvəl» görünüşü var.",
          "Правило срока простое: номер вписывают в день, когда ушёл товар, на следующий день он уже опаздывает. Чтобы напечатать список или выгрузить в Excel, есть вид «Таблица».",
          "The rule is simple: the number is written on the day the goods leave; the next day it is already late. To print the list or save it to Excel, there is the Table look."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.55); await h.click([tid("look-sheet")]); await waitFor(p, tid("report-form")); await h.holdUntil(0.72); await h.click([tid("report-form")]); await waitFor(p, tid("report-table")); },
      },
    ],
  },
};
