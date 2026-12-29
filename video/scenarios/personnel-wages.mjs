/**
 * An approved month of pay in the company's own books (ERP card 047d): one press in «Kadr uçotu», then who is owed how much in «Mühasibat».
 *
 * Filmed on the invented company of scripts/help-video/personnel-film-seed.mjs … books: it keeps its staff and its books here, the months before this one are approved
 * and none of them is in the books yet. The voice names no sum: the months, and what a month came to, are of the day of filming.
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
// Inside the application, as a press on the menu does it: a page loaded anew opens the menu and the row of lessons.
const open = async (p, path) => { const moved = await p.evaluate((to) => { if (!window.next?.router?.push) return false; window.next.router.push(to); return true; }, path).catch(() => false); if (!moved) await p.goto(new URL(path, p.url()).href, { waitUntil: "domcontentloaded" }).catch(() => missing(path)); };
const v = (az, ru, en) => ({ az, ru, en });
/** The month before this one: the last that is over, and approved. */
const LAST = () => { const now = new Date(); return new Date(Date.UTC(now.getFullYear(), now.getMonth() - 1, 1)).toISOString().slice(0, 7); };

export default {
  "personnel-wages": {
    route: "/accounting/wages", title: v("Əmək haqqı uçotda", "Зарплата в учёте", "Wages in the Books"),
    posterAfterScene: 4,
    scenes: [
      {
        ready: tid("wages-none"),
        voice: v("Kadrlarda keçən ayın maaşı hesablanıb və təsdiqlənib. Amma mühasibat bundan hələ xəbərsizdir: nə şirkətin xərci, nə əməkdaşlara, nə də dövlətə olan borc görünür. Gəlin ayı bir düymə ilə uçota yazaq.",
          "В кадрах зарплата за прошлый месяц посчитана и утверждена. А бухгалтерия о ней ещё не знает: не видно ни расхода компании, ни долга сотрудникам и государству. Запишем месяц в учёт одной кнопкой.",
          "In the staff section last month's pay is counted and approved. But the books do not know of it yet: neither the cost to the company nor what is owed to people and to the state. Let us write the month into the books with one press."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await show(p, h, tid("wages-none")); await h.holdUntil(0.94); await open(p, `/mtm/attendance/payroll?month=${LAST()}`); },
      },
      {
        ready: tid("payroll-books"),
        voice: v("«Kadr uçotu», «Əmək haqqı». Ay təsdiqlənib, sonuncu plitəni açırıq: «Mühasibat və 1C üçün».",
          "«Кадровый учёт», «Зарплата». Месяц утверждён, открываем последнюю плитку: «Для бухгалтерии и 1С».",
          "Staff, then Pay. The month is approved; we open the last tile, For accounting."),
        do: async (p, l, h) => { await h.holdUntil(0.4); await show(p, h, tid("payroll-books")); await h.holdUntil(0.86); await press(p, h, tid("payroll-books")); },
      },
      {
        ready: tid("own-books"),
        voice: v("Burada bir düymə var: «Mühasibata yaz». Uçota bir sənəd düşür: hansı şöbə neçəyə başa gəlib, kimə nə qədər borc var. Əməkdaşların adları və maaşları isə Kadrlarda qalır, mühasibatda onları heç kim görmür.",
          "Здесь одна кнопка: «Записать в бухгалтерию». В учёт ложится один документ: во что обошёлся каждый отдел и кому сколько должны. А имена и оклады остаются в кадрах, в бухгалтерии их не видит никто.",
          "There is one button here: Write to accounting. One document goes into the books: what each department came to and who is owed how much. The names and the salaries stay in the staff section; nobody sees them in the books."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await show(p, h, tid("own-books")); await h.holdUntil(0.26); await press(p, h, tid("own-books-send")); await waitFor(p, tid("own-books-open")); await h.holdUntil(0.9); await press(p, h, tid("own-books-open")); },
      },
      {
        ready: tid("wages-expense"),
        voice: v("Ay artıq mühasibatdadır və üç rəqəmlə danışır. Birincisi: maaş şirkətə sığorta ilə birlikdə neçəyə başa gəlib. İkincisi: əməkdaşların əlinə nə qədər çatmalıdır. Üçüncüsü: dövlətə nə qədər ödəmək lazımdır.",
          "Месяц уже в бухгалтерии и говорит тремя цифрами. Первая: во что зарплата обошлась компании вместе со страховкой. Вторая: сколько должны получить сотрудники на руки. Третья: сколько нужно заплатить государству.",
          "The month is in the books now and speaks in three figures. The first: what the pay came to with insurance. The second: how much people are to receive. The third: how much to pay to the state."),
        do: async (p, l, h) => { await h.holdUntil(0.28); await show(p, h, tid("wages-expense")); await h.holdUntil(0.56); await show(p, h, tid("wages-people")); await h.holdUntil(0.8); await show(p, h, tid("wages-state")); },
      },
      {
        voice: v("Dövlətə borc bir ödəniş deyil. Basırıq və hər vergi ilə sığorta ayrıca açılır: nə qədər işçidən tutulub, nə qədər şirkət əlavə edir. Hesabları əzbər bilməyə ehtiyac yoxdur.",
          "Долг государству — это не один платёж. Нажимаем, и каждый налог и взнос открывается отдельно: сколько удержано с сотрудника и сколько добавляет компания. Счета наизусть знать не нужно.",
          "What is owed to the state is not one payment. We press, and each tax and contribution opens by itself: how much was held from the employee and how much the company adds. There is no need to know the accounts by heart."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await press(p, h, tid("wages-pay-state")); await waitFor(p, tid("wages-taxes")); await h.holdUntil(0.5); await show(p, h, tid("wages-tax-income")); await h.holdUntil(0.72); await show(p, h, tid("wages-tax-social")); },
      },
      {
        voice: v("Gəlir vergisinin yanındakı «Ödə» sözünə basırıq: ödəniş hazır açılır, məbləğ və hesab artıq yazılıb. Bankda ödəyəndən sonra onu keçirirsiniz, borc özü bağlanır.",
          "Нажимаем «Заплатить» рядом с подоходным налогом: открывается готовый платёж, сумма и счёт уже вписаны. Заплатили в банке, провели его, и долг закрылся сам.",
          "We press Pay next to the income tax: a ready payment opens, with the sum and the account already written. When you have paid at the bank, post it, and the debt closes by itself."),
        do: async (p, l, h) => { await h.holdUntil(0.16); await press(p, h, `${tid("wages-tax-income")} a`); await waitFor(p, tid("payment-amount")); await h.holdUntil(0.5); await show(p, h, tid("payment-amount")); },
      },
      {
        voice: v("Qayıdırıq. Aşağıda şöbələr var: kim şirkətə neçəyə başa gəlir. Sexiniz varsa, onun maaşı ay bağlananda məhsulların maya dəyərinə keçəcək.",
          "Возвращаемся. Ниже стоят отделы: кто во что обходится компании. Если у вас есть цех, его зарплата при закрытии месяца войдёт в себестоимость изделий.",
          "We go back. Below are the departments: what each one costs the company. If you have a workshop, its wages go into the cost of its products when the month is closed."),
        do: async (p, l, h) => { await open(p, "/accounting/wages"); await waitFor(p, tid("wages-units")); await h.holdUntil(0.34); await show(p, h, tid("wages-units")); await h.holdUntil(0.95); },
      },
      {
        voice: v("Kadrlarda səhv tapılsa, ayı orada yenidən açın: yazı uçotdan özü çıxacaq, düzəldib təsdiqləyəndə isə yerinə qayıdacaq. İki yerdə düzəltmək lazım deyil.",
          "Нашли ошибку в кадрах — откройте месяц там заново: запись сама уйдёт из учёта, а когда исправите и утвердите, вернётся на место. Исправлять в двух местах не нужно.",
          "If a mistake is found in the staff section, open the month there again: the entry leaves the books by itself, and when you correct and approve it, it comes back. There is no need to correct it in two places."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.2); await show(p, h, tid("wages-title")); await h.holdUntil(0.95); },
      },
    ],
  },
};
