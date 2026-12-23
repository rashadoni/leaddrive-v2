/**
 * «Anbar» and «Mühasibat uçotu» (owner 2026-12-22: guides «с реальными примерами работы, так, как будто объясняешь принцип
 * работы человеку, который первый раз будет работать с этими разделами»; 2026-12-23: «если не делал вообще для какого-то
 * модуля гайд, то также создай»).
 *
 * Recorded on a stand with a made-up company (scripts/help-video/warehouse-film-seed.mjs): «warehouse-start» on its first
 * day (`start`), everything else after three weeks of work (`month`). The films press the real buttons — a receipt is
 * posted, a sale beyond the stock is refused, a count makes a write-off — so the stand goes back to its saved state before
 * every film. Names and quantities in the selectors are the seed's.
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
/** A native list opens outside the page and is never in the frame: the cursor comes to it and the choice changes. */
const choose = async (p, h, selector, option) => {
  await show(p, h, selector);
  await p.locator(selector).first().selectOption(option, { timeout: 4000 }).catch(() => missing(`${selector} = ${JSON.stringify(option)}`));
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
const party = async (p, h, letters, name, until) => {
  await type(p, h, tid("document-counterparty"), letters, until);
  await waitFor(p, tid("counterparty-results"));
  await h.click([`${tid("counterparty-results")} button:has-text('${name}')`]);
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
const ROW = (text) => `main table tr:has-text('${text}') a`;
const BUTTON = (l, words) => `main button:has-text('${words[l]}')`;
const SAVE = { az: "Yadda saxla", ru: "Сохранить", en: "Save" };
const MAIN = { label: "Əsas anbar" };
const SHOP = { label: "Mağaza anbarı" };

export default {
  // ── Anbar: the panel and the one rule of the section ─────────────────────
  "warehouse": {
    route: "/warehouse", title: v("Anbar necə işləyir", "Как работает «Склад»", "How the Warehouse Works"),
    scenes: [
      {
        ready: tid("warehouse-panel"),
        voice: v("«Anbar» bölməsinin bir qaydası var: qalığı heç kim əllə yazmır. Mal gəldi — sənəd, mal getdi — sənəd. Anbarda nə qədər mal olduğunu proqram bu sənədlərdən özü hesablayır.",
          "У раздела «Склад» одно правило: остаток никто не пишет руками. Товар пришёл — документ, товар ушёл — документ. Сколько чего лежит на складе, программа считает по этим документам сама.",
          "The Warehouse section has one rule: nobody writes the balance by hand. Goods came in — a document; goods went out — a document. How much is in stock, the program works out from these documents itself."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.moveTo([tid("panel-receive")]); await h.holdUntil(0.55); await h.moveTo([tid("panel-sale")]); await h.holdUntil(0.8); await show(p, h, tid("panel-stock")); },
      },
      {
        voice: v("Panel elə işlərdən qurulub. «Mal gəldi» — qəbul, sayımda artıq çıxan və ilk qalıqlar. «Mal gedir» — satış, şirkətin öz ehtiyacı və silinmə.",
          "Панель собрана из дел. «Товар пришёл» — приёмка, лишнее после инвентаризации и первые остатки. «Товар уходит» — продажа, свои нужды компании и списание.",
          "The panel is made of jobs. Goods in: receiving, what a count found over, and the first balances. Goods out: sales, the company's own use, and write-offs."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.28); await h.moveTo([tid("panel-receive")]); await h.holdUntil(0.45); await h.moveTo([tid("panel-opening")]); await h.holdUntil(0.66); await h.moveTo([tid("panel-sale")]); await h.holdUntil(0.88); await h.moveTo([tid("panel-writeoff")]); },
      },
      {
        voice: v("Altında yerdəyişmə, sayım, qalıqlar və nəzarət hesabatları durur. Hər plitə bir işdir, lazım olanı basırsınız. Məsələn, «Malı qəbul et».",
          "Ниже — перемещение, инвентаризация, остатки и отчёты для контроля. Каждая плитка — одно дело, нажимаете нужную. Например, «Принять товар».",
          "Below are transfers, counts, balances and the control reports. Every tile is one job; press the one you need. For example, receiving goods."),
        do: async (p, l, h) => { await show(p, h, tid("panel-transfer")); await h.holdUntil(0.25); await h.moveTo([tid("panel-count")]); await h.holdUntil(0.45); await h.moveTo([tid("panel-turnover")]); await h.holdUntil(0.78); await press(p, h, tid("panel-receive")); await waitFor(p, tid("documents-table")); },
      },
      {
        ready: tid("documents-table"),
        voice: v("Bu, qəbulların siyahısıdır: nə vaxt, kimdən, hansı məbləğə. Sənədlərin bütün siyahıları belədir. Birini açaq.",
          "Это список приёмок: когда, от кого, на какую сумму. Все списки документов устроены так же. Откроем один.",
          "This is the list of receipts: when, from whom, and for how much. Every list of documents looks like this. Let's open one."),
        do: async (p, l, h) => { await h.moveTo([`${tid("documents-table")} tbody tr >> nth=0`]); await h.holdUntil(0.5); await h.moveTo([`${tid("documents-table")} tbody tr >> nth=2`]); await h.holdUntil(0.8); await h.click([`${tid("documents-table")} tbody tr:has-text('Çay Evi') a`]); await waitFor(p, tid("document-posted")); },
      },
      {
        ready: tid("document-posted"),
        voice: v("Yaşıl zolaq deyir ki, sənəd keçirilib: mal artıq anbardadır. «Yaz» basılmış, amma keçirilməmiş sənəd isə qaralamadır, o, qalığa toxunmur.",
          "Зелёная полоса говорит, что документ проведён: товар уже на складе. А документ записанный, но не проведённый — это черновик, остатка он не трогает.",
          "The green line says the document is posted: the goods are already in stock. A document that is saved but not posted is a draft, and it does not touch the balance."),
        do: async (p, l, h) => { await h.moveTo([tid("document-posted")]); await h.holdUntil(0.5); await h.moveTo([tid("command-write")]); await h.holdUntil(0.75); await h.moveTo([tid("command-post")]); },
      },
      {
        voice: v("Səhv tapdınız? Yeni sənəd lazım deyil. Elə burada düzəldib yenidən «Keçir» basın: nömrə və tarix qalır, anbardakı qalıq isə yenidən hesablanır.",
          "Нашли ошибку? Новый документ не нужен. Исправьте прямо здесь и нажмите «Провести» ещё раз: номер и дата остаются, а остаток на складе пересчитывается.",
          "Found a mistake? You don't need a new document. Correct it right here and post it again: the number and the date stay, and the balance is worked out anew."),
        do: async (p, l, h) => { await show(p, h, tid("line-quantity-1")); await h.holdUntil(0.45); await top(p); await h.sleep(500); await h.moveTo([tid("command-post")]); await h.holdUntil(0.8); await h.moveTo([tid("document-posted")]); },
      },
      {
        route: "/warehouse/reports/stock", ready: tid("report-form"),
        voice: v("Bütün bu sənədlərin nəticəsini «Qalıqlar» göstərir. «Formalaşdırmaq» basırıq: hər malın hansı anbarda nə qədər olduğu qarşınızdadır.",
          "Итог всех этих документов показывают «Остатки». Нажимаем «Сформировать»: сколько какого товара и на каком складе — перед вами.",
          "The result of all these documents is in the balances report. Press Form, and you see how much of every item is in each warehouse."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.click([tid("report-form")]); await waitFor(p, tid("report-table")); await h.holdUntil(0.7); await h.moveTo([`${tid("report-table")} tbody tr >> nth=1`]); },
      },
      {
        route: "/warehouse", ready: tid("warehouse-directories"),
        voice: v("Aşağıda məlumat kitabçaları var: mallar, anbarlar, kontragentlər. Anbara yeni başlayırsınızsa, növbəti videoya baxın — orada uçotu sıfırdan qururuq.",
          "Внизу — справочники: товары, склады, контрагенты. Если вы только начинаете, посмотрите следующий урок: там мы строим учёт с нуля.",
          "At the bottom are the directories: goods, warehouses, counterparties. If you are just starting, watch the next video: there we set the accounting up from zero."),
        do: async (p, l, h) => { await show(p, h, tid("warehouse-directories")); await h.holdUntil(0.35); await h.moveTo([`${tid("warehouse-directories")} a >> nth=1`]); await h.holdUntil(0.6); await h.moveTo([`${tid("warehouse-directories")} a >> nth=2`]); },
      },
    ],
  },

  // ── The first day: five steps from nothing to the first balances ─────────
  "warehouse-start": {
    route: "/accounting/settings/organizations/new", title: v("Anbar uçotuna başlayırıq", "Начинаем складской учёт", "Starting Stock Accounting"),
    posterAfterScene: 5,
    scenes: [
      {
        ready: "#erp-org-shortName",
        voice: v("Anbar uçotuna beş addımla başlayırıq. Birincisi təşkilatdır: bütün sənədlər onun adından yazılır. Qısa adı yazın, qalan adlar özü dolacaq.",
          "Складской учёт начинаем с пяти шагов. Первый — организация: от её имени пишутся все документы. Введите краткое название, остальные заполнятся сами.",
          "We start stock accounting in five steps. The first is the organization: every document is written in its name. Type the short name, and the other names fill in by themselves."),
        do: async (p, l, h) => { await h.holdUntil(0.4); await type(p, h, "#erp-org-shortName", "Nümunə Ticarət MMC", 0.75); await p.keyboard.press("Tab"); await h.holdUntil(0.85); await h.moveTo(["#erp-org-name"]); },
      },
      {
        voice: v("VÖEN və prefiks əlavə edirik. Prefiks sənəd nömrələrinin əvvəlində duran iki hərfdir. «Yadda saxla» — təşkilat hazırdır.",
          "Добавляем ВОЕН и префикс. Префикс — две буквы, которые стоят в начале номера документа. «Сохранить» — организация готова.",
          "We add the tax number and the prefix. The prefix is two letters at the start of every document number. Save, and the organization is ready."),
        do: async (p, l, h) => { await type(p, h, "#erp-org-voen", "1700123451", 0.22); await type(p, h, "#erp-org-prefix", "NT", 0.45); await h.holdUntil(0.72); await press(p, h, BUTTON(l, SAVE)); },
      },
      {
        route: "/warehouse/file-load", ready: tid("load-next"),
        voice: v("İkinci addım mallardır. Onları bir-bir yazmaq lazım deyil, siyahı Excel-dən yüklənir. «Nomenklatura» seçilib, «Növbəti» basırıq.",
          "Второй шаг — товары. Вводить их по одному не нужно, список загружается из Excel. «Номенклатура» уже выбрана, нажимаем «Далее».",
          "The second step is the goods. You don't have to type them one by one: the list is loaded from Excel. Nomenclature is already chosen, so press Next."),
        do: async (p, l, h) => { await h.holdUntil(0.35); await h.moveTo([tid("load-catalog-nomenclature")]); await h.holdUntil(0.78); await h.click([tid("load-next")]); },
      },
      {
        voice: v("Boş blankı burada yadda saxlayıb Excel-də doldurursunuz: ad, qrup, artikul, vahid, ƏDV. Qalın yazılmış sütunlar məcburidir.",
          "Здесь вы сохраняете пустой бланк и заполняете его в Excel: название, группа, артикул, единица, НДС. Колонки жирным шрифтом обязательны.",
          "Here you save an empty form and fill it in Excel: name, group, article, unit, VAT. The columns in bold are required."),
        do: async (p, l, h) => { await h.moveTo([tid("load-blank")]); await h.holdUntil(0.38); await h.click(["main details summary"]); await h.holdUntil(0.72); await h.moveTo([`${tid("blank-columns")} li >> nth=1`]); },
      },
      {
        voice: v("Doldurulmuş faylı seçirik. Proqram hər sətri yoxladı: on bir mal hazırdır, bir sətirdə isə vahid tanınmadı, səbəbi yanında yazılıb. Hələ heç nə yazılmayıb.",
          "Выбираем заполненный файл. Программа проверила каждую строку: одиннадцать товаров готовы, а в одной строке не узнала единицу, и причина написана рядом. Пока ничего не записано.",
          "We choose the filled file. The program checked every row: eleven items are ready, and in one row it did not recognise the unit; the reason is written beside it. Nothing has been saved yet."),
        do: async (p, l, h) => { await file(p, h, "main label:has(input[type=file]), main button:has-text('.xlsx'), main input[type=file]", tid("load-file"), `${FILES}/mallar.xlsx`); await waitFor(p, tid("load-plan")); await show(p, h, tid("load-plan")); await h.holdUntil(0.6); await show(p, h, tid("load-bad-rows")); },
      },
      {
        voice: v("Düzgün sətirləri yükləyirik. Mallar qovluqları ilə birlikdə nomenklaturadadır, səhv sətri sonra düzəldib ayrıca əlavə edərsiniz.",
          "Загружаем верные строки. Товары вместе со своими папками уже в номенклатуре, а ошибочную строку исправите и добавите потом отдельно.",
          "We load the correct rows. The goods are in the nomenclature together with their folders; the wrong row you can correct and add later."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await press(p, h, tid("load-apply")); await waitFor(p, tid("load-done"), 20000); await top(p); await h.holdUntil(0.6); await h.moveTo([tid("load-done")]); },
      },
      {
        route: "/warehouse/warehouses/new", ready: "#warehouse-name",
        voice: v("Üçüncü addım — anbarlar. «Əsas anbar» proqramda hazır gəlir. Mağaza üçün ikincisini yaradırıq: adı və ona cavabdeh olan şəxs.",
          "Третий шаг — склады. «Основной склад» есть в программе сразу. Для магазина создаём второй: название и человек, который за него отвечает.",
          "The third step is the warehouses. The main warehouse is there from the start. For the shop we create a second one: its name and the person in charge."),
        do: async (p, l, h) => { await h.holdUntil(0.35); await type(p, h, "#warehouse-name", "Mağaza anbarı", 0.6); await type(p, h, "#warehouse-responsible", "Nigar Səfərova", 0.84); await press(p, h, tid("warehouse-save-close")); },
      },
      {
        route: "/warehouse/counterparties/new", ready: "#counterparty-name",
        voice: v("Dördüncü — kontragentlər: kimdən alırsınız, kimə satırsınız. Ad və VÖEN bəsdir. Bunlar CRM-dəki şirkətlərin özüdür, orada olan burada da var.",
          "Четвёртый — контрагенты: у кого покупаете и кому продаёте. Хватит названия и ВОЕН. Это те же компании, что в CRM: что есть там, есть и здесь.",
          "The fourth is the counterparties: who you buy from and who you sell to. A name and a tax number are enough. These are the same companies as in the CRM: what is there is here too."),
        do: async (p, l, h) => { await h.holdUntil(0.18); await type(p, h, "#counterparty-name", "Kofe İdxal MMC", 0.42); await type(p, h, "#counterparty-voen", "1402233441", 0.62); await h.holdUntil(0.84); await press(p, h, tid("counterparty-save")); },
      },
      {
        route: "/warehouse/opening-stock/new", ready: tid("opening-file"),
        voice: v("Beşinci addım — bu gün rəflərdə nə var. Sayıb yazdığınız siyahını yenə fayldan yükləyirik: mal, anbar, miqdar və dəyər. On səkkiz sətir sənəddədir.",
          "Пятый шаг — что сегодня лежит на полках. Список, который вы посчитали, тоже загружаем из файла: товар, склад, количество и стоимость. В документе восемнадцать строк.",
          "The fifth step is what is on the shelves today. The list you counted is loaded from a file too: item, warehouse, quantity and cost. There are eighteen lines in the document."),
        do: async (p, l, h) => { await h.holdUntil(0.28); await file(p, h, tid("opening-pick"), "main input[type=file]", `${FILES}/qaliqlar.xlsx`); await waitFor(p, tid("opening-read")); await h.holdUntil(0.7); await show(p, h, tid("line-quantity-3")); },
      },
      {
        voice: v("«Keçir» basırıq. İlk qalıqlar anbarlardadır. Bundan sonra malı əllə yox, sənədlərlə dəyişirsiniz: qəbul, satış, yerdəyişmə.",
          "Нажимаем «Провести». Первые остатки на складах. Дальше товар меняется не руками, а документами: приёмка, продажа, перемещение.",
          "Press Post. The first balances are in the warehouses. From now on goods are changed not by hand but by documents: receipts, sales, transfers."),
        do: async (p, l, h) => { await top(p); await h.sleep(500); await h.click([tid("command-post")]); await posted(p); await h.holdUntil(0.55); await h.moveTo([tid("document-posted")]); },
      },
    ],
  },

  // ── Goods come ───────────────────────────────────────────────────────────
  "warehouse-receipts": {
    route: "/warehouse/receipts", title: v("Malı qəbul edirik", "Принимаем товар", "Receiving Goods"),
    posterAfterScene: 6,
    scenes: [
      {
        ready: tid("documents-table"),
        voice: v("Təchizatçı mal gətirdi. Onu «Daxil olma» sənədi ilə qəbul edirik. Siyahıda əvvəlki qəbullardır, yenisi üçün «Yarat» basırıq.",
          "Поставщик привёз товар. Принимаем его документом «Поступление». В списке — прежние приёмки, для новой нажимаем «Создать».",
          "A supplier has brought goods. We take them in with a receipt. The list holds the earlier ones; for a new one, press Create."),
        do: async (p, l, h) => { await h.holdUntil(0.4); await h.moveTo([`${tid("documents-table")} tbody tr >> nth=1`]); await h.holdUntil(0.78); await h.click([tid("document-create")]); await waitFor(p, tid("line-add")); },
      },
      {
        ready: tid("document-counterparty"),
        voice: v("Təchizatçını adının ilk hərfləri və ya VÖEN-i ilə tapırıq. Yanında malın hansı anbara düşəcəyini seçirik: bu dəfə əsas anbar.",
          "Поставщика находим по первым буквам названия или по ВОЕН. Рядом выбираем, на какой склад ляжет товар: в этот раз — основной.",
          "We find the supplier by the first letters of the name or by the tax number. Next to it we choose the warehouse the goods go to: this time, the main one."),
        do: async (p, l, h) => { await party(p, h, "Kofe", "Kofe İdxal", 0.35); await h.holdUntil(0.7); await choose(p, h, tid("document-warehouse"), MAIN); },
      },
      {
        voice: v("«Qaimə nömrəsi» təchizatçının verdiyi elektron qaimədəndir: «MT» və on iki rəqəm. Qaimə hələ gəlməyibsə, boş saxlayın, sonra yazarsınız.",
          "Номер накладной — из электронной накладной поставщика: «МТ» и двенадцать цифр. Если её ещё не прислали, оставьте поле пустым и впишите позже.",
          "The invoice number comes from the supplier's electronic invoice: the letters M T and twelve digits. If it has not arrived yet, leave the field empty and write it later."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await type(p, h, tid("document-incoming-number"), "MT261223001204", 0.5); await setDay(p, h, tid("document-incoming-date"), "2026-12-23"); },
      },
      {
        voice: v("İndi mal. «Sətir əlavə et» basıb adından bir neçə hərf yazırıq və siyahıdan seçirik. Alış qiyməti ilə ƏDV dərəcəsi malın kartından özü gəlir.",
          "Теперь товар. Нажимаем «Добавить строку», пишем несколько букв названия и выбираем из списка. Цена покупки и ставка НДС сами приходят из карточки товара.",
          "Now the goods. Press Add a line, type a few letters of the name, and choose it from the list. The purchase price and the VAT rate come from the item's card by themselves."),
        do: async (p, l, h) => { await line(p, h, 1, "dənəli", "Qəhvə dənəli 1 kq", 0.42); await h.holdUntil(0.68); await h.moveTo([tid("line-price-1")]); await h.holdUntil(0.85); await h.moveTo([tid("line-rate-1")]); },
      },
      {
        voice: v("Bizə miqdarı yazmaq qalır. Məbləği, ƏDV-ni və cəmi proqram hesablayır. ƏDV qiymətin üstünə gəlir, ya da onun içindədir — bunu «Qiymətlər və valyuta» bölümündə seçirsiniz.",
          "Нам остаётся вписать количество. Сумму, НДС и итог программа считает сама. НДС идёт сверху цены или уже внутри неё — это выбирается в блоке «Цены и валюта».",
          "We only have to write the quantity. The amount, the VAT and the total are worked out by the program. VAT is added on top of the price or is already inside it: you choose this in Prices and currency."),
        do: async (p, l, h) => { await type(p, h, tid("line-quantity-1"), "30", 0.15); await h.holdUntil(0.28); await show(p, h, tid("document-totals")); await h.holdUntil(0.62); await show(p, h, tid("price-mode-in_sum")); },
      },
      {
        voice: v("«Keçir» basırıq. Sənəd nömrəsini aldı, yaşıl zolaq çıxdı: otuz paket qəhvə anbardadır.",
          "Нажимаем «Провести». Документ получил номер, появилась зелёная полоса: тридцать пачек кофе на складе.",
          "Press Post. The document has its number, and the green line has appeared: thirty packs of coffee are in stock."),
        do: async (p, l, h) => { await top(p); await h.sleep(500); await h.click([tid("command-post")]); await posted(p); await h.holdUntil(0.7); await h.moveTo([tid("document-posted")]); },
      },
      {
        voice: v("Qəbul edilən malı dərhal mağazaya göndərmək və ya satmaq olar: «Əsasında yaratmaq» yeni sənəd açır, sətirlər ora özü köçür.",
          "Принятый товар можно сразу отправить в магазин или продать: «Создать на основании» открывает новый документ, и строки переходят в него сами.",
          "The goods you received can be sent to the shop or sold at once: Create based on opens a new document, and the lines move into it by themselves."),
        do: async (p, l, h) => { await h.holdUntil(0.4); await h.click([tid("command-basedOn")]); await h.holdUntil(0.7); await h.moveTo([`${tid("based-on-menu")} button >> nth=0`, `${tid("based-on-menu")} a >> nth=0`]); },
      },
      {
        voice: v("Sənəd səhvən keçirilibsə, «Keçirilməni ləğv et» malı anbardan çıxarır. Sənəd silinmir, qaralama kimi siyahıda qalır.",
          "Если документ проведён по ошибке, «Отменить проведение» снимает товар со склада. Документ не удаляется, он остаётся в списке черновиком.",
          "If a document was posted by mistake, Cancel posting takes the goods out of stock. The document is not deleted: it stays in the list as a draft."),
        do: async (p, l, h) => { await p.keyboard.press("Escape"); await h.click([tid("command-basedOn")]); await h.holdUntil(0.35); await h.moveTo([tid("command-unpost")]); await h.holdUntil(0.85); },
      },
    ],
  },

  // ── Goods leave ──────────────────────────────────────────────────────────
  "warehouse-sales": {
    route: "/warehouse/sales", title: v("Malı satırıq", "Продаём товар", "Selling Goods"),
    posterAfterScene: 6,
    scenes: [
      {
        ready: tid("documents-table"),
        voice: v("Müştəriyə mal buraxanda «Realizasiya» yazılır. Bu sənəd malı anbardan çıxarır. «Yarat» basırıq.",
          "Когда товар отпускают клиенту, пишут «Реализацию». Этот документ снимает товар со склада. Нажимаем «Создать».",
          "When goods are handed to a customer, you write a sale. This document takes the goods out of stock. Press Create."),
        do: async (p, l, h) => { await h.holdUntil(0.35); await h.moveTo([`${tid("documents-table")} tbody tr >> nth=1`]); await h.holdUntil(0.75); await h.click([tid("document-create")]); await waitFor(p, tid("line-add")); },
      },
      {
        ready: tid("document-counterparty"),
        voice: v("Alıcını və malın çıxacağı anbarı seçirik. Qiymətlər sənədə hər malın kartından, satış qiymətindən gələcək.",
          "Выбираем покупателя и склад, с которого уйдёт товар. Цены придут в документ из карточки каждого товара — цена продажи.",
          "We choose the buyer and the warehouse the goods leave from. The prices come from every item's card: the sale price."),
        do: async (p, l, h) => { await party(p, h, "Sahil", "Sahil Kafe", 0.3); await h.holdUntil(0.5); await choose(p, h, tid("document-warehouse"), MAIN); },
      },
      {
        voice: v("Malı «Seçmə» pəncərəsindən götürmək rahatdır: burada hər maldan anbarda nə qədər qaldığı yazılıb. Qəhvəni tapıb bilərəkdən çox yazırıq — iki yüz ədəd.",
          "Товар удобно брать из окна «Подбор»: здесь у каждого написано, сколько его осталось на складе. Находим кофе и нарочно пишем слишком много — двести.",
          "It is convenient to take goods from the picking window: beside every item it says how much is left in the warehouse. We find the coffee and write too much on purpose: two hundred."),
        do: async (p, l, h) => { await press(p, h, tid("line-pick")); await waitFor(p, tid("pick-window")); await h.holdUntil(0.35); await h.moveTo([`${tid("pick-items")} tr:has-text('Qəhvə dənəli') [data-testid^='pick-stock-']`, "[data-testid^='pick-stock-']"]); await h.holdUntil(0.62); await type(p, h, `${tid("pick-window")} tr:has-text('Qəhvə dənəli') [data-testid^='pick-quantity-']`, "200", 0.8); await h.holdUntil(0.88); await h.click([tid("pick-take")]); },
      },
      {
        voice: v("«Keçir» basırıq — və proqram sənədi buraxmır: anbarda bu qədər qəhvə yoxdur, nə qədər çatmadığı da yazılıb. Olmayan malı satmaq mümkün deyil.",
          "Нажимаем «Провести» — и программа не пропускает документ: столько кофе на складе нет, и написано, сколько не хватает. Продать то, чего нет, нельзя.",
          "Press Post, and the program does not let the document through: there is not that much coffee, and it says how much is missing. You cannot sell what you do not have."),
        do: async (p, l, h) => { await top(p); await h.sleep(400); await h.click([tid("command-post")]); await waitFor(p, tid("document-failed"), 15000); await h.holdUntil(0.45); await show(p, h, tid("document-failed")); },
      },
      {
        voice: v("Düzgün miqdarı yazırıq — iyirmi — və yenidən keçiririk.",
          "Пишем верное количество — двадцать — и проводим снова.",
          "We write the right quantity, twenty, and post again."),
        do: async (p, l, h) => { await type(p, h, tid("line-quantity-1"), "20", 0.4); await h.holdUntil(0.6); await top(p); await h.sleep(300); await h.click([tid("command-post")]); await posted(p); },
      },
      {
        ready: tid("document-posted"),
        voice: v("İyirmi paket anbardan çıxdı. Mal müştəridən geri qayıtmayıb, sadəcə sənəd səhvdirsə, keçirilməni ləğv edirsiniz: mal anbara qayıdır.",
          "Двадцать пачек ушли со склада. Если ошибся не клиент, а сам документ неверный, проведение отменяют: товар возвращается на склад.",
          "Twenty packs have left the warehouse. If the document itself was a mistake, cancel its posting, and the goods return to stock."),
        do: async (p, l, h) => { await h.moveTo([tid("document-posted")]); await h.holdUntil(0.6); await h.moveTo([tid("command-unpost")]); },
      },
      {
        voice: v("Satış üçün elektron qaimə vermək lazımdır. Vergi kabinetində alınan nömrəni bura yazıb «Yaz» basırsınız. Sənəd keçirilmiş olsa da, bunu etmək olar — qalıq dəyişmir.",
          "За продажу нужно выставить электронную накладную. Номер, полученный в налоговом кабинете, впишите сюда и нажмите «Записать». Это можно сделать и в проведённом документе: остаток не меняется.",
          "A sale needs an electronic invoice. Write the number you got in the tax cabinet here, and press Write. You can do it in a posted document too: the balance does not change."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await type(p, h, tid("document-incoming-number"), "MT261223000143", 0.5); await setDay(p, h, tid("document-incoming-date"), "2026-12-23"); await h.holdUntil(0.75); await press(p, h, tid("command-write")); },
      },
    ],
  },

  // ── «Hesab-fakturalar»: an invoice from nothing to its payment (a screen that never had a film) ──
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

  // ── The CRM's invoice and the goods ──────────────────────────────────────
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
        do: async (p, l, h) => { await show(p, h, tid("invoice-shipment")); await h.holdUntil(0.45); await h.click([tid("invoice-based-on")]); await h.holdUntil(0.78); await h.click([tid("invoice-based-on-sale")]); await waitFor(p, tid("line-quantity-1"), 20000); },
      },
      {
        ready: tid("line-quantity-1"),
        voice: v("Heç nə yenidən yazılmır: alıcı, mallar, miqdar və qiymətlər hesabdan özü köçdü. Anbarı yoxlayırıq.",
          "Ничего не пишется заново: покупатель, товары, количество и цены перешли из счёта сами. Проверяем склад.",
          "Nothing is written again: the buyer, the goods, the quantities and the prices came from the invoice by themselves. We check the warehouse."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await h.moveTo([tid("document-counterparty")]); await h.holdUntil(0.4); await show(p, h, tid("line-quantity-2")); await h.holdUntil(0.75); await choose(p, h, tid("document-warehouse"), MAIN); },
      },
      {
        voice: v("«Keçir» basırıq. Mal anbardan çıxdı. «Əlaqəli sənədlər» bu satışın hansı hesaba aid olduğunu göstərir.",
          "Нажимаем «Провести». Товар ушёл со склада. «Связанные документы» показывают, к какому счёту относится эта продажа.",
          "Press Post. The goods have left. Linked documents shows which invoice this sale belongs to."),
        do: async (p, l, h) => { await top(p); await h.sleep(400); await h.click([tid("command-post")]); await posted(p); await h.holdUntil(0.55); await h.click([tid("command-linked")]); await waitFor(p, tid("linked-documents")); },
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
    route: "/warehouse/transfers", title: v("Anbardan anbara", "Со склада на склад", "Between Warehouses"),
    posterAfterScene: 4,
    scenes: [
      {
        ready: tid("documents-table"),
        voice: v("Mağazada yaşıl çay azalıb, əsas anbarda isə çoxdur. Malı bir anbardan o birinə «Yerdəyişmə» aparır. «Yarat» basırıq.",
          "В магазине кончается зелёный чай, а на основном складе его много. Товар с одного склада на другой ведёт «Перемещение». Нажимаем «Создать».",
          "The shop is running out of green tea, while the main warehouse has plenty. A transfer takes goods from one warehouse to another. Press Create."),
        do: async (p, l, h) => { await h.holdUntil(0.5); await h.moveTo([`${tid("documents-table")} tbody tr >> nth=0`]); await h.holdUntil(0.8); await h.click([tid("document-create")]); await waitFor(p, tid("line-add")); },
      },
      {
        ready: tid("document-to-warehouse"),
        voice: v("Göndərən — əsas anbar, alan — mağaza anbarı. Alıcı, qiymət və ƏDV yoxdur: mal şirkətin öz içində qalır, heç kimə satılmır.",
          "Отправитель — основной склад, получатель — склад магазина. Покупателя, цены и НДС здесь нет: товар остаётся внутри компании, его никому не продают.",
          "The sender is the main warehouse, the recipient is the shop. There is no buyer, no price and no VAT here: the goods stay inside the company, nobody is buying them."),
        do: async (p, l, h) => { await choose(p, h, tid("document-warehouse"), MAIN); await h.holdUntil(0.3); await choose(p, h, tid("document-to-warehouse"), SHOP); await h.holdUntil(0.6); await h.moveTo([tid("document-head")]); },
      },
      {
        voice: v("Malı və miqdarı yazırıq: yaşıl çay, otuz qutu. Çəki ilə satılan malda kəsr də olar, məsələn, iyirmi beş yarım kilo.",
          "Пишем товар и количество: зелёный чай, тридцать пачек. У весового товара бывает и дробное количество, например двадцать пять с половиной килограммов сахара.",
          "We write the item and the quantity: green tea, thirty packs. Goods sold by weight can have a fraction, for example twenty-five and a half kilos of sugar."),
        do: async (p, l, h) => { await line(p, h, 1, "Yaşıl", "Yaşıl çay 100 q", 0.35); await type(p, h, tid("line-quantity-1"), "30", 0.52); await h.holdUntil(0.65); await line(p, h, 2, "Şəkər", "Şəkər tozu", 0.8); await type(p, h, tid("line-quantity-2"), "25.5", 0.96); },
      },
      {
        voice: v("«Keçir» basırıq: mal bir anbardan çıxdı, eyni anda o birinə daxil oldu. Şirkətdə malın ümumi sayı dəyişmir, yalnız yeri dəyişir.",
          "Нажимаем «Провести»: товар ушёл с одного склада и в ту же минуту пришёл на другой. Общее количество в компании не меняется, меняется только место.",
          "Press Post: the goods left one warehouse and arrived in the other at the same moment. The total in the company does not change, only the place does."),
        do: async (p, l, h) => { await top(p); await h.sleep(400); await h.click([tid("command-post")]); await posted(p); await h.holdUntil(0.5); await h.moveTo([tid("document-posted")]); },
      },
      {
        route: "/warehouse/reports/turnover", ready: tid("report-form"),
        voice: v("Yoxlayaq. «Mallar üzrə cədvəl»də yaşıl çay əsas anbarda məxaric, mağazada mədaxil kimi görünür, ikisi də otuzdur.",
          "Проверим. В «Ведомости по товарам» зелёный чай на основном складе стоит в расходе, а в магазине — в приходе, и там и там тридцать.",
          "Let's check. In the stock movement report green tea is an expense in the main warehouse and an income in the shop: thirty in both."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await h.click([tid("report-form")]); await waitFor(p, tid("report-table")); await h.holdUntil(0.45); await show(p, h, `${tid("report-table")} tr:has-text('Yaşıl çay') >> nth=0`); await h.holdUntil(0.75); await show(p, h, `${tid("report-table")} tr:has-text('Yaşıl çay') >> nth=1`); },
      },
    ],
  },

  // ── The count, the shortage and the surplus ──────────────────────────────
  "warehouse-stocktaking": {
    route: "/warehouse/stocktakings/new", title: v("Sayım: çatmayan və artıq mal", "Инвентаризация: недостача и излишек", "Stocktaking: Shortage and Surplus"),
    posterAfterScene: 4,
    scenes: [
      {
        ready: tid("line-fill"),
        voice: v("Sayım bir suala cavab verir: rəfdəki mal proqramdakı ilə düz gəlirmi? Mağazanı sayırıq. Anbarı seçirik, ona cavabdeh olan şəxs özü yazılır.",
          "Инвентаризация отвечает на один вопрос: совпадает ли товар на полке с тем, что в программе? Считаем магазин. Выбираем склад, и ответственный за него подставляется сам.",
          "A count answers one question: do the goods on the shelf match the program? We are counting the shop. Choose the warehouse, and the person in charge of it is filled in."),
        do: async (p, l, h) => { await h.holdUntil(0.5); await choose(p, h, tid("document-warehouse"), SHOP); await h.holdUntil(0.82); await h.moveTo([tid("document-responsible")]); },
      },
      {
        voice: v("«Doldurmaq», sonra «Anbarda qalıqlar üzrə doldurmaq». Proqramda bu anbarda nə varsa, hamısı sətirlərdədir. Siyahı ilə rəfin yanına gedib sayırsınız.",
          "«Заполнить», потом «Заполнить по остаткам на складе». Всё, что числится на этом складе, уже в строках. С этим списком вы идёте к полке и считаете.",
          "Press Fill, then Fill in by the warehouse's stock. Everything the program has in this warehouse is now in the lines. You take this list to the shelf and count."),
        do: async (p, l, h) => { await press(p, h, tid("line-fill")); await h.holdUntil(0.25); await h.click([tid("fill-byStock"), `${tid("fill-menu")} button >> nth=0`]); await h.sleep(500); if (await visible(p, tid("fill-yes"))) await h.click([tid("fill-yes")]); await waitFor(p, tid("line-quantity-3")); await h.holdUntil(0.75); await show(p, h, tid("line-quantity-3")); },
      },
      {
        voice: v("Saydığınızı «Fakt say» sütununa yazın. Qara çay yetmiş yox, altmış səkkiz qutudur. Zeytun yağı isə səkkiz yox, doqquz. «Yayınma» fərqi dərhal göstərir.",
          "То, что насчитали, впишите в колонку «Количество факт». Чёрного чая не семьдесят, а шестьдесят восемь пачек. А оливкового масла не восемь, а девять бутылок. «Отклонение» сразу показывает разницу.",
          "Write what you counted in the Counted column. There are not seventy packs of black tea but sixty-eight. And there are nine bottles of olive oil, not eight. The deviation is shown at once."),
        do: async (p, l, h) => {
          const at = async (name) => 1 + (await p.locator("[data-testid^='line-item-']").evaluateAll((all, n) => all.findIndex((one) => (one.value || one.textContent || "").includes(n)), name));
          const tea = await at("Qara çay"); const oil = await at("Zeytun yağı");
          await h.holdUntil(0.18); await type(p, h, tid(`line-quantity-${tea}`), "68", 0.42);
          await h.holdUntil(0.52); await type(p, h, tid(`line-quantity-${oil}`), "9", 0.72);
          await h.holdUntil(0.8); await h.moveTo([tid(`line-deviation-${oil}`)]);
        },
      },
      {
        voice: v("Keçiririk. Diqqət edin: sayımın özü qalığı dəyişmir, o, yalnız fərqi qeyd edir. Fərqi iki ayrı sənəd bağlayır.",
          "Проводим. Обратите внимание: сама инвентаризация остаток не меняет, она только записывает разницу. Разницу закрывают два отдельных документа.",
          "We post it. Note that the count itself does not change the balance: it only records the difference. Two separate documents close it."),
        do: async (p, l, h) => { await top(p); await h.sleep(400); await h.click([tid("command-post")]); await posted(p); await h.holdUntil(0.45); await h.moveTo([tid("document-posted")]); },
      },
      {
        voice: v("Çatmayan iki qutu çay üçün «Əsasında yaratmaq» — «Malların silinməsi». Sətir hazırdır, yalnız çatmayan mal var.",
          "Для двух недостающих пачек чая — «Создать на основании», «Списание товаров». Строка готова, в ней только то, чего не хватает.",
          "For the two missing packs of tea: Create based on, then a write-off. The line is ready, and it holds only what is missing."),
        do: async (p, l, h) => { await h.holdUntil(0.25); await h.click([tid("command-basedOn")]); await h.holdUntil(0.5); await h.click([tid("based-on-writeoff")]); await waitFor(p, tid("line-quantity-1"), 15000); },
      },
      {
        ready: tid("line-quantity-1"),
        voice: v("Keçiririk: iki qutu proqramdan silindi. İndi sayıma qayıdıb artıq çıxan yağı da yazaq.",
          "Проводим: две пачки списаны и в программе. Вернёмся к инвентаризации и запишем лишнее масло.",
          "We post it: the two packs are written off in the program too. Now back to the count, to record the extra oil."),
        do: async (p, l, h) => { await h.click([tid("command-post")]); await posted(p); await h.holdUntil(0.7); await press(p, h, tid("document-inventory-open")); await waitFor(p, tid("command-basedOn")); },
      },
      {
        ready: tid("command-basedOn"),
        voice: v("Eyni düymə, bu dəfə «Malların mədaxilə yazılması». Bir şüşə yağ anbara daxil olur.",
          "Та же кнопка, но теперь «Оприходование товаров». Одна бутылка масла приходит на склад.",
          "The same button, but this time it is a surplus. One bottle of oil comes into stock."),
        do: async (p, l, h) => { await h.click([tid("command-basedOn")]); await h.holdUntil(0.45); await h.click([tid("based-on-surplus")]); await waitFor(p, tid("line-quantity-1"), 15000); },
      },
      {
        ready: tid("line-quantity-1"),
        voice: v("Keçiririk. Artıq proqramdakı qalıq rəfdəki ilə eynidir, fərqin haradan gəldiyi isə sənədlərdə qalır.",
          "Проводим. Теперь остаток в программе такой же, как на полке, а откуда взялась разница, навсегда видно по документам.",
          "We post it. Now the balance in the program is the same as on the shelf, and the documents keep the story of where the difference came from."),
        do: async (p, l, h) => { await h.click([tid("command-post")]); await posted(p); await h.holdUntil(0.6); await h.moveTo([tid("document-posted")]); },
      },
    ],
  },

  // ── For the company itself, and what is lost ─────────────────────────────
  "warehouse-own-use": {
    route: "/warehouse/requisitions", title: v("Öz ehtiyacımız və silinmə", "Свои нужды и списание", "Own Use and Write-offs"),
    posterAfterScene: 3,
    scenes: [
      {
        ready: tid("documents-table"),
        voice: v("Mal anbardan satılmadan da çıxır. Birinci hal — şirkət onu özü işlədir: ofisə qəhvə, vitrinə lent. Bunun üçün «Tələbnamə qaiməsi» var.",
          "Товар уходит со склада и без продажи. Первый случай — компания тратит его сама: кофе в офис, лента на витрину. Для этого есть «Требование-накладная».",
          "Goods leave the warehouse without a sale too. The first case: the company uses them itself — coffee for the office, ribbon for the shop window. For this there is a requisition."),
        do: async (p, l, h) => { await h.holdUntil(0.45); await h.moveTo([`${tid("documents-table")} tbody tr >> nth=0`]); await h.holdUntil(0.85); await h.click([tid("document-create")]); await waitFor(p, tid("line-add")); },
      },
      {
        ready: tid("line-add"),
        voice: v("Anbarı seçirik, sonra malı və miqdarı yazırıq: ofis üçün iki paket qəhvə. Burada nə alıcı var, nə qiymət, nə də ƏDV: mal heç kimə satılmır, şirkət onu özünə götürür.",
          "Выбираем склад, потом товар и количество: две пачки кофе для офиса. Здесь нет ни покупателя, ни цены, ни НДС: товар никому не продают, компания берёт его себе.",
          "We choose the warehouse, then the item and the quantity: two packs of coffee for the office. There is no buyer, no price and no VAT: nobody is buying the goods, the company takes them for itself."),
        do: async (p, l, h) => { await choose(p, h, tid("document-warehouse"), MAIN); await line(p, h, 1, "dənəli", "Qəhvə dənəli 1 kq", 0.4); await type(p, h, tid("line-quantity-1"), "2", 0.55); await h.holdUntil(0.8); await h.moveTo([tid("document-lines")]); },
      },
      {
        voice: v("«Keçir» — mal anbardan verildi. Hesabatda bu, satış kimi yox, tələbnamə kimi görünəcək.",
          "«Провести» — товар выдан со склада. В отчёте это будет не продажа, а требование.",
          "Press Post: the goods are given out. In the report this is shown not as a sale but as a requisition."),
        do: async (p, l, h) => { await top(p); await h.sleep(400); await h.click([tid("command-post")]); await posted(p); await h.holdUntil(0.6); await h.moveTo([tid("document-posted")]); },
      },
      {
        route: "/warehouse/write-offs/new", ready: tid("document-basis"),
        voice: v("İkinci hal — mal xarab olub, itib və ya vaxtı keçib. Onda «Malların silinməsi» yazırıq. Səbəbi «Əsas» sahəsində qeyd edirik.",
          "Второй случай — товар испортился, потерялся или у него вышел срок. Тогда пишем «Списание товаров». Причину указываем в поле «Основание».",
          "The second case: the goods are spoiled, lost or out of date. Then we write them off. The reason goes into the Basis field."),
        do: async (p, l, h) => { await h.holdUntil(0.45); await choose(p, h, tid("document-warehouse"), MAIN); await h.holdUntil(0.65); await type(p, h, tid("document-basis"), "Daşınma zamanı qırılıb", 0.92); },
      },
      {
        voice: v("Yolda üç şüşə zeytun yağı qırılıb. Malı seçib miqdarı yazırıq, qiymət burada da lazım deyil.",
          "По дороге разбились три бутылки оливкового масла. Выбираем товар и пишем количество, цена и здесь не нужна.",
          "Three bottles of olive oil broke on the way. We choose the item and write the quantity; no price is needed here either."),
        do: async (p, l, h) => { await line(p, h, 1, "Zeytun", "Zeytun yağı 1 l", 0.55); await type(p, h, tid("line-quantity-1"), "3", 0.85); },
      },
      {
        voice: v("«Keçir» — üç şüşə anbardan silindi. İllər sonra da görünəcək ki, mal niyə yoxdur, bunu kim və nə vaxt yazıb.",
          "«Провести» — три бутылки списаны со склада. И через годы будет видно, почему товара нет, кто и когда это записал.",
          "Press Post: the three bottles are out of stock. Years later you will still see why the goods are gone, and who wrote it and when."),
        do: async (p, l, h) => { await top(p); await h.sleep(300); await h.click([tid("command-post")]); await posted(p); await h.holdUntil(0.6); await h.moveTo([tid("document-posted")]); },
      },
    ],
  },

  // ── The three reports ────────────────────────────────────────────────────
  "warehouse-reports": {
    route: "/warehouse/reports/stock", title: v("Anbar hesabatları", "Отчёты склада", "Warehouse Reports"),
    posterAfterScene: 4,
    scenes: [
      {
        ready: tid("report-form"),
        voice: v("Anbarın üç hesabatı var. Birincisi — «Malların qalıqları»: seçdiyiniz günə nə qədər mal var. Tarixi yazıb «Formalaşdırmaq» basırıq.",
          "У склада три отчёта. Первый — «Остатки товаров»: сколько товара есть на выбранный день. Ставим дату и нажимаем «Сформировать».",
          "The warehouse has three reports. The first is Stock on hand: how much there is on the day you choose. Set the date and press Form."),
        do: async (p, l, h) => { await h.holdUntil(0.55); await h.moveTo([tid("report-date")]); await h.holdUntil(0.8); await h.click([tid("report-form")]); await waitFor(p, tid("report-table")); },
      },
      {
        ready: tid("report-table"),
        voice: v("Tarix keçmiş gün də ola bilər: on dekabrda nə vardı? Şərti dəyişəndə hesabatı yenidən formalaşdırmaq lazımdır, proqram bunu xatırladır.",
          "Дата может быть и прошлой: что лежало десятого декабря? Когда условие поменялось, отчёт нужно сформировать заново, и программа об этом напоминает.",
          "The date can be in the past too: what was in stock on the tenth of December? When you change a condition, the report has to be formed again, and the program reminds you."),
        do: async (p, l, h) => { await h.holdUntil(0.15); await setDay(p, h, tid("report-date"), "2026-12-10"); await h.holdUntil(0.6); await h.moveTo([tid("report-stale")]); await h.holdUntil(0.82); await h.click([tid("report-form")]); },
      },
      {
        voice: v("Hazır hesabatı çap edirsiniz və ya Excel-ə çıxarırsınız, ekranda nə varsa, faylda da odur.",
          "Готовый отчёт можно напечатать или выгрузить в Excel: что на экране, то и в файле.",
          "You can print the finished report or save it to Excel: the file holds exactly what is on the screen."),
        do: async (p, l, h) => { await h.holdUntil(0.15); await h.moveTo([tid("report-print")]); await h.holdUntil(0.45); await h.moveTo([tid("report-file")]); await h.holdUntil(0.8); await h.moveTo([tid("report-title")]); },
      },
      {
        route: "/warehouse/reports/turnover", ready: tid("report-form"),
        voice: v("İkincisi — «Mallar üzrə cədvəl». O, ayın hekayəsidir: əvvəldə nə vardı, nə gəldi, nə getdi və sonda nə qaldı.",
          "Второй — «Ведомость по товарам». Это история месяца: что было в начале, что пришло, что ушло и что осталось.",
          "The second is Stock movement. It is the story of the month: what there was at the start, what came in, what went out, and what is left."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await h.click([tid("report-form")]); await waitFor(p, tid("report-table")); await h.holdUntil(0.5); await h.moveTo([`${tid("report-table")} th[data-column='opening']`]); await h.holdUntil(0.64); await h.moveTo([`${tid("report-table")} th[data-column='income']`]); await h.holdUntil(0.76); await h.moveTo([`${tid("report-table")} th[data-column='expense']`]); await h.holdUntil(0.9); await h.moveTo([`${tid("report-table")} th[data-column='closing']`]); },
      },
      {
        voice: v("Rəqəm sizə qəribə gəlir? «Sənədə qədər detallaşdırma»nı yandırın: hər malın altında onu gətirən və aparan sənədlər çıxır, üstünə basanda sənədin özü açılır.",
          "Цифра кажется странной? Включите «Детализацию до регистратора»: под каждым товаром появятся документы, которые его принесли и унесли. Нажмите на документ, и он откроется.",
          "Does a number look odd? Switch on Down to documents: under every item you see the documents that brought it in and took it out. Press one, and it opens."),
        do: async (p, l, h) => { await h.holdUntil(0.15); if (!(await visible(p, tid("report-detail")))) await press(p, h, tid("report-settings-open")); await press(p, h, tid("report-detail")); await h.holdUntil(0.4); await press(p, h, tid("report-form")); await h.sleep(900); await h.holdUntil(0.65); await show(p, h, `${tid("report-table")} tr[data-level='2'] a >> nth=1`); },
      },
      {
        route: "/warehouse/reports/negative", ready: tid("report-form"),
        voice: v("Üçüncüsü — mənfi qalıqların nəzarəti: harada mal sıfırdan aşağı düşüb. Burada boşdursa, hər şey qaydasındadır, belə də olmalıdır.",
          "Третий — контроль отрицательных остатков: где товар ушёл ниже нуля. Если здесь пусто, всё в порядке, так и должно быть.",
          "The third one checks for negative balances: where the goods went below zero. If it is empty, everything is fine, and that is how it should be."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.click([tid("report-form")]); await waitFor(p, tid("report-table")); await h.holdUntil(0.7); await h.moveTo([tid("report-empty")]); },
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
        do: async (p, l, h) => { await h.click([`${tid("items-table")} a:has-text('Qəhvə dənəli')`]); await waitFor(p, tid("item-form")); await h.holdUntil(0.4); await h.moveTo(["#item-sku"]); await h.holdUntil(0.65); await show(p, h, "#item-unit"); },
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
        do: async (p, l, h) => { await type(p, h, "#item-name", "Kakao tozu 200 q", 0.35); await type(p, h, "#item-sku", "QH-003", 0.5); await h.holdUntil(0.68); await press(p, h, tid("item-save-close")); },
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

  // ── Warehouses, counterparties and the posting rule ──────────────────────
  "warehouse-directories": {
    route: "/warehouse/warehouses", title: v("Anbarlar və kontragentlər", "Склады и контрагенты", "Warehouses and Counterparties"),
    scenes: [
      {
        ready: tid("warehouses-table"),
        voice: v("Anbar malın durduğu yerdir: topdan anbar, mağazanın arxa otağı, maşın. Qalıq hər birində ayrıca sayılır.",
          "Склад — это место, где лежит товар: оптовый склад, подсобка магазина, машина. Остаток в каждом считается отдельно.",
          "A warehouse is a place where goods are kept: a wholesale warehouse, the back room of a shop, a van. The balance of each is counted separately."),
        do: async (p, l, h) => { await h.holdUntil(0.35); await h.moveTo([`${tid("warehouses-table")} tbody tr >> nth=0`]); await h.holdUntil(0.7); await h.moveTo([`${tid("warehouses-table")} tbody tr >> nth=1`]); },
      },
      {
        voice: v("Ulduz sizin öz tənzimləmənizdir: yeni sənədləriniz bu anbarla açılacaq. Mağazada işləyən həmkarınız özü üçün mağazanı seçir.",
          "Звёздочка — ваша личная настройка: новые документы будут открываться с этим складом. Коллега из магазина выберет для себя магазин.",
          "The star is your own setting: your new documents will open with this warehouse. A colleague who works in the shop chooses the shop."),
        do: async (p, l, h) => { await h.holdUntil(0.15); await h.click([`${tid("warehouses-table")} tr:has-text('Əsas anbar') button`]); await h.holdUntil(0.65); await h.moveTo([`${tid("warehouses-table")} tr:has-text('Mağaza') button`]); },
      },
      {
        voice: v("Kartda məsul şəxs yazılır. O dəyişəndə yeni adı yazırsınız, əvvəlki isə tarixçədə qalır: hansı gün kimin cavabdeh olduğu həmişə məlumdur.",
          "В карточке записан ответственный. Когда он меняется, вы пишете новое имя, а прежнее остаётся в истории: всегда известно, кто отвечал в какой день.",
          "The card names the person in charge. When it changes, you write the new name, and the previous one stays in the history: you always know who was in charge on which day."),
        do: async (p, l, h) => { await h.click([`${tid("warehouses-table")} a:has-text('Mağaza')`]); await waitFor(p, "#warehouse-responsible"); await h.holdUntil(0.3); await h.moveTo(["#warehouse-responsible"]); await h.holdUntil(0.6); await h.click([tid("responsible-history")]); },
      },
      {
        route: "/warehouse/counterparties", ready: tid("counterparties-table"),
        voice: v("Kontragentlər — təchizatçılar və alıcılar. Bunlar CRM-dəki şirkətlərdir: satış meneceri şirkəti yaradıbsa, anbardar onu ikinci dəfə yazmır.",
          "Контрагенты — поставщики и покупатели. Это компании из CRM: если менеджер продаж уже завёл компанию, кладовщик не вводит её второй раз.",
          "Counterparties are your suppliers and buyers. They are the companies from the CRM: if a sales manager has already created one, the storekeeper does not type it again."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.moveTo([`${tid("counterparties-table")} tbody tr >> nth=1`]); await h.holdUntil(0.7); await h.moveTo([`${tid("counterparties-table")} tbody tr >> nth=4`]); },
      },
      {
        voice: v("Kartda sənədlərin götürdüyü məlumatlar var. Ən vacibi VÖEN-dir: onsuz bu şirkətə elektron qaimə göndərmək olmaz.",
          "В карточке — то, что берут из неё документы. Самое важное — ВОЕН: без него этой компании нельзя отправить электронную накладную.",
          "The card holds what documents take from it. The most important is the tax number: without it you cannot send this company an electronic invoice."),
        do: async (p, l, h) => { await h.click([`${tid("counterparties-table")} a:has-text('Dəniz Otel')`]); await waitFor(p, "#counterparty-voen"); await h.holdUntil(0.55); await show(p, h, "#counterparty-voen"); },
      },
      {
        route: "/warehouse/posting", ready: tid("posting-form"),
        voice: v("Bir qayda da var: proqram anbarda olandan artıq malı buraxmır. Qalığın mənfiyə düşməsinə icazə verən tənzimləmə söndürülüb, birinci versiyada onu yandırmaq olmaz.",
          "И ещё одно правило: программа не выпускает товара больше, чем есть на складе. Настройка, которая разрешает остатку уйти в минус, выключена, и в первой версии включить её нельзя.",
          "And there is one more rule: the program does not let out more goods than the warehouse has. The setting that allows a balance below zero is off, and the first version does not let you switch it on."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.moveTo([`${tid("posting-form")} label`, tid("posting-form")]); await h.holdUntil(0.65); await h.moveTo([tid("negative-stock-closed")]); },
      },
    ],
  },

  // ── Mühasibat uçotu ──────────────────────────────────────────────────────
  "accounting": {
    route: "/accounting", title: v("Mühasibat uçotu: haradan başlamaq", "Бухгалтерия: с чего начать", "Accounting: Where to Start"),
    posterAfterScene: 2,
    scenes: [
      {
        ready: [tid("panel-late-eqaime"), tid("erp-accounting-empty")],
        voice: v("«Mühasibat uçotu» anbarla bir bazadadır: sənədi anbardar yazır, mühasib onu ikinci dəfə yazmır. Panel dərhal nəyin gecikdiyini deyir — nömrəsi yazılmamış elektron qaimələr.",
          "«Бухгалтерия» и склад — одна база: документ пишет кладовщик, бухгалтер не вводит его второй раз. Панель сразу говорит, что просрочено, — электронные накладные без номера.",
          "Accounting and the warehouse share one database: the storekeeper writes a document, and the accountant does not type it again. The panel says at once what is late: electronic invoices without a number."),
        do: async (p, l, h) => { await h.holdUntil(0.55); await h.moveTo([tid("panel-late-eqaime")]); await h.holdUntil(0.9); },
      },
      {
        route: "/accounting/settings", ready: "main h1",
        voice: v("Başlamaq üçün «Sazlanmalar»a keçirik. Yuxarıda ardıcıllıq var, soldan sağa gedirsiniz: əvvəlcə qaydalar, qalıqlar isə ən sonda.",
          "Чтобы начать, переходим в «Настройки». Вверху — порядок, по нему идёте слева направо: сначала правила, а остатки в самом конце.",
          "To start, we go to Settings. At the top is the order, and you follow it from left to right: first the rules, and the balances at the very end."),
        do: async (p, l, h) => { await h.holdUntil(0.35); await h.moveTo([HREF("/accounting/settings/functionality")]); await h.holdUntil(0.55); await h.moveTo([HREF("/accounting/settings/policy")]); await h.holdUntil(0.75); await h.moveTo([HREF("/accounting/settings/taxes")]); },
      },
      {
        route: "/accounting/settings/functionality", ready: "main h1",
        voice: v("«Funksionallıq» dürüst siyahıdır: uçotda nə artıq işləyir, birinci versiyada nə hələ yoxdur. Nəyi gözləmək olar, nəyi yox — işə başlamazdan əvvəl buradan bilirsiniz.",
          "«Функциональность» — честный список: что в учёте уже работает и чего в первой версии ещё нет. Чего ждать, а чего нет, вы узнаёте здесь до начала работы.",
          "Functionality is an honest list: what already works in the books, and what the first version does not have yet. You learn here what to expect before you start."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.moveTo(["main section >> nth=0", "main ul >> nth=0"]); await h.holdUntil(0.6); await p.mouse.wheel(0, 420); },
      },
      {
        route: "/accounting/settings/organizations", ready: "main h1",
        voice: v("«Təşkilatlar»da uçotu aparılan şirkət durur. İki hüquqi şəxsiniz varsa, ikincisini də əlavə edirsiniz: mallar ümumidir, sənədlər və qalıqlar hərəsinin özünündür.",
          "В «Организациях» стоит компания, по которой ведётся учёт. Если юридических лиц два, добавьте второе: товары общие, а документы и остатки у каждого свои.",
          "Organizations holds the company whose books you keep. If you have two legal entities, add the second one: the goods are shared, but documents and balances belong to each."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await h.moveTo(["main a[href^='/accounting/settings/organizations/']:has-text('Nümunə')"]); await h.holdUntil(0.5); await h.moveTo([HREF("/accounting/settings/organizations/new")]); await h.holdUntil(0.86); await h.click(["main a[href^='/accounting/settings/organizations/']:has-text('Nümunə')"]); },
      },
      {
        ready: "#erp-org-shortName",
        voice: v("Kartda ad, VÖEN, bank və ünvan. Üçüncü vərəqdə sənədləri kimin imzaladığı yazılır: direktor və baş mühasib. İmza da tarixlə qalır.",
          "В карточке — название, ВОЕН, банк и адрес. На третьей вкладке записано, кто подписывает документы: директор и главный бухгалтер. Подпись тоже хранится с датой.",
          "The card has the name, the tax number, the bank and the address. The third tab says who signs the documents: the director and the chief accountant. A signature is kept with its date too."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await h.moveTo(["#erp-org-voen"]); await h.holdUntil(0.35); await h.click(["#erp-org-tab-print"]); await h.holdUntil(0.7); await h.moveTo(["#erp-org-panel-print"]); },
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
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.25); await h.click([BUTTON(l, { az: "Yarat", ru: "Создать", en: "Create" })]); await waitFor(p, "#erp-account-parent"); await type(p, h, "#erp-account-parent", "205", 0.5); await type(p, h, "#erp-account-name", "Mağazadakı mallar", 0.86); },
      },
    ],
  },
  "accounting-eqaime": {
    route: "/accounting/eqaime", title: v("E-qaimələr: nə gecikib", "E-qaimə: что просрочено", "E-qaimə: What Is Late"),
    posterAfterScene: 1,
    scenes: [
      {
        ready: tid("report-form"),
        voice: v("Mal satılanda elektron qaimə elə həmin gün verilməlidir. Bu hesabat nömrəsi yazılmamış sənədləri tapır. «Formalaşdırmaq» basırıq.",
          "Когда товар продан, электронную накладную выставляют в тот же день. Этот отчёт находит документы, где её номер не вписан. Нажимаем «Сформировать».",
          "When goods are sold, the electronic invoice has to be given on the same day. This report finds the documents without its number. Press Form."),
        do: async (p, l, h) => { await h.holdUntil(0.72); await h.click([tid("report-form")]); await waitFor(p, tid("report-table")); },
      },
      {
        ready: tid("report-table"),
        voice: v("İki satışın nömrəsi yoxdur, müddəti keçib və qırmızı yazılıb. Yuxarıda say da var: neçəsi nömrəsizdir, neçəsi gecikib.",
          "У двух продаж номера нет, срок прошёл, и он написан красным. Вверху есть и счёт: сколько без номера и сколько просрочено.",
          "Two sales have no number: the term has passed, and it is written in red. The count is at the top too: how many have no number and how many are late."),
        do: async (p, l, h) => { await h.moveTo([`${tid("report-table")} tr[data-late] >> nth=0`]); await h.holdUntil(0.45); await h.moveTo([`${tid("report-table")} tr[data-late] td[data-cell='due'] >> nth=0`]); await h.holdUntil(0.72); await h.moveTo([tid("eqaime-late")]); },
      },
      {
        voice: v("Sənədi elə buradan açırıq. Qaiməni vergi kabinetində verib, aldığınız nömrəni bura yazırsınız.",
          "Документ открываем прямо отсюда. Вы выставляете накладную в налоговом кабинете и вписываете сюда полученный номер.",
          "We open the document right from here. You give the invoice in the tax cabinet, and write the number you got here."),
        do: async (p, l, h) => { await h.click([`${tid("report-table")} tr[data-late] a >> nth=0`]); await waitFor(p, tid("document-incoming-number")); await h.holdUntil(0.6); await type(p, h, tid("document-incoming-number"), "MT261223000144", 0.95); },
      },
      {
        voice: v("Tarixi yazıb «Yaz» basırıq. Sənəd keçirilmiş qalır, mal yerindədir. Nömrəni kimin və nə vaxt yazdığı isə altında görünür.",
          "Ставим дату и нажимаем «Записать». Документ остаётся проведённым, товар на месте. А кто и когда вписал номер, видно под ним.",
          "Set the date and press Write. The document stays posted and the goods stay where they are. Who wrote the number, and when, is shown below it."),
        do: async (p, l, h) => { await setDay(p, h, tid("document-incoming-date"), "2026-12-23"); await h.holdUntil(0.3); await press(p, h, tid("command-write")); await waitFor(p, tid("document-eqaime-entry")); await h.holdUntil(0.72); await show(p, h, tid("document-eqaime-entry")); },
      },
      {
        route: "/accounting/eqaime", ready: tid("report-form"),
        voice: v("Hesabatı yenidən açırıq: bir sətir qaldı. Ayı bağlamazdan əvvəl bu siyahı boş olmalıdır.",
          "Открываем отчёт снова: осталась одна строка. До закрытия месяца этот список должен быть пустым.",
          "We open the report again: one line is left. Before the month is closed, this list should be empty."),
        do: async (p, l, h) => { await h.holdUntil(0.08); await h.click([tid("report-form")]); await waitFor(p, tid("report-table")); await h.holdUntil(0.6); await h.moveTo([`${tid("report-table")} tr[data-late] >> nth=0`]); },
      },
    ],
  },
};
