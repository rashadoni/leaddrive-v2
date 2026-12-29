/**
 * The workshop: what it made comes into stock, and what one piece of it really cost (ERP cards 047a and 047b).
 *
 * Filmed on the trading company of «Anbar», which puts gift boxes together of its own coffee and tea; the workshop is added to its example by
 * scripts/help-video/workshop-film-seed.mjs. Names and quantities in the words and the selectors are the seed's. The cost is told of December: the
 * second film is taken before the month is over, or its words change.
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
const WORKSHOP = (name) => `[data-testid^='workshop-order-']:has-text('${name}')`;
const MATERIAL = (name) => `${tid("production-materials")} [data-testid^='material-']:has-text('${name}')`;
const MADE = (name) => `${tid("output-products")} [data-testid^='product-']:has-text('${name}')`;

export default {
  // ── İstehsaldan anbara (card 047a; the example — workshop-film-seed.mjs) ──
  "warehouse-production": {
    route: "/warehouse", title: v("İstehsaldan anbara", "Из цеха на склад", "From the Workshop to Stock"),
    read: ["panel"], posterAfterScene: 2,
    scenes: [
      {
        ready: tid("panel-production"),
        voice: v("Bu şirkət hədiyyə qutuları yığır: içində öz qəhvəsi və öz çayı. Sex işi bitirəndə iki şey dəyişir: materiallar azalır, hazır qutular anbara girir. İkisini bir sənəd edir.",
          "Эта компания собирает подарочные наборы: внутри её же кофе и чай. Когда цех закончил, меняются две вещи: материалов становится меньше, а готовые наборы приходят на склад. И то и другое делает один документ.",
          "This company puts gift boxes together, with its own coffee and tea inside. When the workshop is done, two things change: there are fewer materials, and the finished boxes come into stock. One document does both."),
        do: async (p, l, h) => { await h.holdUntil(0.4); await show(p, h, tid("panel-production")); await h.holdUntil(0.9); await press(p, h, tid("panel-production")); },
      },
      {
        ready: WORKSHOP("Səhər"),
        voice: v("Burada sexin sifarişləri durur. Zolaqlara baxın: narıncı hissə bu sifarişə gedəcək, yaşıl hissə anbarda qalacaq. İyirmi qutuluq sifariş hazırdır, material da çatır. Basırıq «Anbara qəbul et».",
          "Здесь стоят заказы цеха. Посмотрите на полоски: оранжевое уйдёт на этот заказ, зелёное останется на складе. Заказ на двадцать наборов готов, и материалов хватает. Нажимаем «Принять на склад».",
          "Here are the workshop's orders. Look at the bars: the orange part goes into this order, the green part stays in stock. The order for twenty boxes is ready, and there are enough materials. We press Receive into stock."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await show(p, h, WORKSHOP("Səhər")); await h.holdUntil(0.88); await press(p, h, `${WORKSHOP("Səhər")} [data-testid^='order-go-']`); },
      },
      {
        ready: tid("production-materials"),
        voice: v("Materiallar qutunun tərkibindən özü doldu: iyirmi qəhvə, qırx çay, iyirmi karton qutu, otuz metr lent. Əslində lent otuz iki metr gedib. Düzəldirik, proqram fərqi özü göstərir.",
          "Материалы заполнились сами, по составу набора: двадцать пачек кофе, сорок чая, двадцать коробок и тридцать метров ленты. На деле ленты ушло тридцать два метра. Исправляем, и программа сама показывает разницу.",
          "The materials filled themselves in from what a box is made of: twenty packs of coffee, forty of tea, twenty cartons and thirty metres of ribbon. In fact thirty-two metres of ribbon went. We correct it, and the program shows the difference itself."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await show(p, h, MATERIAL("Qəhvə")); await h.holdUntil(0.55); await type(p, h, `${MATERIAL("lenti")} input`, "32", 0.72); await p.keyboard.press("Tab"); await h.holdUntil(0.92); },
      },
      {
        voice: v("Sağda hər şey əvvəlcədən görünür: qutular artacaq, qəhvə, çay və lent azalacaq. Qutu hələlik plan qiyməti ilə girir. Ayın sonunda sexin maaşı və işıq da əlavə olunacaq. Yoxladıq, qəbul edirik.",
          "Справа всё видно заранее: наборов прибавится, кофе, чая и ленты убавится. Набор пока приходит по плановой цене. В конце месяца к ней добавятся зарплата цеха и свет. Проверили, принимаем.",
          "On the right you see everything in advance: there will be more boxes and less coffee, tea and ribbon. For now a box comes in at the planned price. At the end of the month the workshop's wages and light are added. We have checked it, so we receive."),
        do: async (p, l, h) => { await h.holdUntil(0.06); await show(p, h, tid("production-changes")); await h.holdUntil(0.4); await show(p, h, tid("production-plan")); await h.holdUntil(0.9); await press(p, h, tid("production-post")); },
      },
      {
        ready: tid("production-went"),
        voice: v("Hazırdır: iyirmi qutu anbardadır, materiallar silinib. Səhv etmisinizsə, bu sənədi düzəldib yenidən keçirmək olar. İndi ikinci sifarişə qayıdaq.",
          "Готово: двадцать наборов на складе, материалы списаны. Если ошиблись, этот документ можно исправить и провести заново. А теперь вернёмся ко второму заказу.",
          "Done: twenty boxes are in stock and the materials are written off. If you made a mistake, you can correct this document and post it again. Now let us go back to the second order."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await show(p, h, tid("production-went")); await h.holdUntil(0.88); await top(p); await press(p, h, tid("production-back")); },
      },
      {
        ready: WORKSHOP("Axşam"),
        voice: v("Altmış çay dəsti də hazırdır, amma qırmızı zolaq karton qutunun çatmadığını deyir. Belə olanda anbar sıfırdan aşağı düşə bilməz. Baxaq, nə etmək olar.",
          "Шестьдесят чайных наборов тоже готовы, но красная полоска говорит, что коробок не хватает. Склад не может уйти ниже нуля. Посмотрим, что можно сделать.",
          "Sixty tea sets are ready too, but the red bar says there are not enough cartons. Stock cannot go below zero. Let us see what can be done."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await show(p, h, WORKSHOP("Axşam")); await h.holdUntil(0.9); await press(p, h, `${WORKSHOP("Axşam")} [data-testid^='order-go-']`); },
      },
      {
        ready: tid("production-short"),
        voice: v("Proqram çıxış yollarını özü təklif edir: çatan qədərini, yəni otuz dəsti indi qəbul etmək və ya təchizata sorğu yazmaq. Otuzunu qəbul edirik, qalan otuzu sifarişdə gözləyəcək.",
          "Программа сама предлагает выходы: принять столько, на сколько хватает, то есть тридцать наборов, или написать в закупки. Принимаем тридцать, остальные тридцать подождут в заказе.",
          "The program suggests the ways out itself: receive as many as there is material for, that is thirty sets, or write to purchasing. We receive thirty, and the other thirty will wait in the order."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await show(p, h, tid("production-short")); await h.holdUntil(0.62); await press(p, h, tid("short-part")); await h.holdUntil(0.92); await press(p, h, tid("production-post")); },
      },
      {
        ready: tid("production-went"),
        voice: v("Vəssalam. Satışdan danışmadıq: hazır qutu adi mal kimi satılır. Yadda saxlayın: sex bitirdi, siz qəbul etdiniz, qalanını proqram özü hesablayır.",
          "Вот и всё. О продаже мы не говорили: готовый набор продают как обычный товар. Запомните: цех закончил, вы приняли, остальное программа считает сама.",
          "That is all. We have not spoken about selling: a finished box is sold like any other goods. Remember: the workshop finished, you received, and the program counts the rest."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await show(p, h, tid("production-went")); await h.holdUntil(0.9); await top(p); },
      },
    ],
  },

  // ── Hər məhsul neçəyə başa gəldi? (card 047b; the example — workshop-film-seed.mjs … made) ──
  "warehouse-output-cost": {
    route: "/accounting/month/output", title: v("Məhsul neçəyə başa gəlir?", "Во что обходится изделие?", "What Does a Product Really Cost?"),
    posterAfterScene: 1,
    scenes: [
      {
        ready: tid("output-products"),
        voice: v("Sex dekabrda hədiyyə qutuları və çay dəstləri yığıb. Anbara onlar plan qiyməti ilə girmişdi. Bəs əslində biri neçəyə başa gəlib? Bu səhifə məhz buna cavab verir.",
          "В декабре цех собирал подарочные наборы и чайные комплекты. На склад они пришли по плановой цене. А во что на самом деле обошёлся один? На это и отвечает эта страница.",
          "In December the workshop put together gift boxes and tea sets. They came into stock at the planned price. But what did one of them really come to? That is what this page answers."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await show(p, h, tid("output-products")); await h.holdUntil(0.92); },
      },
      {
        voice: v("Rəngli zolaq məhsulun neçəyə başa gəldiyidir, altındakı boz zolaq isə plandır. Hələ yalnız material var, ona görə məhsul plandan ucuz görünür. Aldanmayın: sexin maaşı və işıq hələ yazılmayıb.",
          "Цветная полоса показывает, во что изделие обошлось, серая под ней показывает план. Пока здесь только материалы, поэтому изделие кажется дешевле плана. Не обманитесь: зарплата цеха и свет ещё не вписаны.",
          "The coloured bar is what the product came to, and the grey one below is the plan. So far there are only materials, so the product looks cheaper than planned. Do not be misled: the workshop's wages and light are not entered yet."),
        do: async (p, l, h) => { await h.holdUntil(0.08); await show(p, h, MADE("Səhər")); await h.holdUntil(0.55); await show(p, h, tid("output-expenses")); await h.holdUntil(0.92); },
      },
      {
        voice: v("«Xərc əlavə et» basırıq və «Sexin maaşı»nı seçirik. Ay ərzində üç yüz manat hesablanıb, hamısı bütün məhsullara bölünəcək. Əlavə etdik, qiymətlər dərhal dəyişdi.",
          "Нажимаем «Добавить расход» и выбираем «Зарплата цеха». За месяц начислили триста манатов, они разделятся на все изделия. Добавили, и цены сразу изменились.",
          "We press Add a cost and choose Workshop wages. Three hundred manats were accrued for the month, and they are shared by all the products. We added it, and the prices changed at once."),
        do: async (p, l, h) => { await h.holdUntil(0.06); await press(p, h, tid("expense-add")); await h.holdUntil(0.22); await press(p, h, tid("expense-wages")); await type(p, h, tid("expense-sum"), "300", 0.5); await h.holdUntil(0.72); await press(p, h, tid("expense-save")); await waitFor(p, tid("spent-people")); await h.holdUntil(0.88); await show(p, h, MADE("Səhər")); },
      },
      {
        voice: v("İşıq da eyni qaydada: «Başqa xərc», adını və məbləğini yazırıq, pulun hansı hesabdan getdiyini seçirik. İşığın borcu təchizatçıyadır, yəni beş yüz otuz bir.",
          "Со светом так же: «Другое», пишем название и сумму и выбираем, с какого счёта. За свет мы должны поставщику, это счёт пятьсот тридцать один.",
          "The light goes the same way: Something else, we write the name and the sum and choose the account. We owe the supplier for electricity, so it is five hundred and thirty-one."),
        do: async (p, l, h) => { await h.holdUntil(0.05); await press(p, h, tid("expense-add")); await h.holdUntil(0.16); await press(p, h, tid("expense-other")); await type(p, h, tid("expense-name"), { az: "Sexin işığı", ru: "Свет цеха", en: "Workshop electricity" }[l], 0.36); await type(p, h, tid("expense-sum"), "45", 0.5); await press(p, h, tid("expense-account")); await p.keyboard.type("531.01", { delay: 60 }); await h.holdUntil(0.78); await p.keyboard.press("Enter"); await h.holdUntil(0.88); await press(p, h, tid("expense-save")); },
      },
      {
        voice: v("İndi zolaqda üç rəng var: material, maaş və qalan xərclər. Məhsula basanda qiymətin nədən ibarət olduğu açılır. Plandan bahadırsa, satış qiymətinə yenidən baxmaq vaxtıdır.",
          "Теперь на полосе три цвета: материалы, зарплата и остальное. Нажмите на изделие, и откроется, из чего сложилась цена. Если вышло дороже плана, самое время пересмотреть цену продажи.",
          "Now the bar has three colours: materials, wages and the rest. Press a product to see what its price is made of. If it came out above the plan, it is time to look at the selling price again."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.14); await show(p, h, MADE("Səhər")); await h.holdUntil(0.4); await press(p, h, `${MADE("Axşam")} button`); await h.holdUntil(0.92); },
      },
      {
        voice: v("Bu rəqəmlər hələ uçota yazılmayıb. Onları ayın bağlanması yazır. «Dekabrı bağla» basırıq, orada bir düymə daha var, və hər şey özü hesablanır.",
          "Эти цифры ещё не записаны в учёт. Записывает их закрытие месяца. Нажимаем «Закрыть декабрь», там ещё одна кнопка, и всё считается само.",
          "These figures are not in the books yet. The month close writes them. We press Close December, there is one more button there, and everything is counted by itself."),
        do: async (p, l, h) => { await h.holdUntil(0.4); await press(p, h, tid("output-close")); await waitFor(p, tid("month-run")); await h.holdUntil(0.84); await press(p, h, tid("month-run")); },
      },
      {
        ready: `${tid("month-state")}:has-text('Dekabr'), ${tid("month-state")}:has-text('Декабрь'), ${tid("month-state")}:has-text('December')`,
        voice: v("Ay bağlanıb. Anbarda qalan qutular həqiqi qiymətlə durur, satılmış qutuların fərqi isə satışın maya dəyərinə yazılıb. Deməli, qazancınız da indi doğrudur.",
          "Месяц закрыт. Наборы, оставшиеся на складе, стоят по настоящей цене, а разница по проданным ушла в себестоимость продаж. Значит, и ваша прибыль теперь верная.",
          "The month is closed. The boxes left in stock stand at their real price, and the difference on the ones sold went into the cost of sales. So your profit is right now too."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await show(p, h, tid("month-state")); await h.holdUntil(0.92); },
      },
    ],
  },
};
