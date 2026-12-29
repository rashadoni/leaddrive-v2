/**
 * «Təsdiq limitləri»: who approves an order to a supplier (owner 2026-12-29, the screen drawn anew). Filmed on the trading
 * company of «Anbar» with fourteen orders of its own and no rule yet (scripts/help-video/shelf-film-seed.mjs … limits); nobody
 * there has the role «Maliyyə», so the warning in the frame is the application's own. The company is made up.
 */
import { press, quoted, say, show, v, waitFor } from "./events-surveys.mjs";

const W = "procurement.approvalSettings";
const D = (id) => `main [data-testid='${id}']`;
/** The sum as the page writes it: «2 400 ₼», «2,400 ₼». */
const sum = (l, value) => quoted(`${l === "en" ? value.toLocaleString("en-US") : value.toLocaleString("en-US").replaceAll(",", " ")} ₼`);
const SUM = (l, value) => `${D("limits-rule")} button:has-text(${sum(l, value)})`;
const READY_SUM = (l, value) => `${D("step-editor-1")} button:has-text(${sum(l, value)})`;
const POINT = (l, key) => `main section div:has(> b:has-text(${quoted(say(l, `${W}.guide.${key}.title`))}))`;
const MOVE = (l, key, name) => `${D("step-queue")} button[aria-label=${JSON.stringify(say(l, `${W}.edit.${key}`).replace("{name}", name))}]`;
const PERSON = (name) => `${D("add-people")} button:has-text(${quoted(name)})`;
const AYSEL = "Aysel Məmmədova";

export default {
  "procurement-settings": {
    route: "/procurement/settings", title: v("Təsdiq limitləri", "Лимиты согласования", "Approval limits"), posterAfterScene: 2,
    scenes: [
      {
        ready: D("limits-ready"),
        voice: v(
          "Təchizatçıya sifariş pul xərcləmək deməkdir. Bu səhifədə qərar veririk: hansı məbləği kim təsdiqləyir. Hələ qayda yoxdur, ona görə hər sifarişi rəhbər təsdiqləyir. Biz istəyirik ki, böyük sifarişə ikinci adam da baxsın. Ortadakı hazır qaydanı seçirik.",
          "Заказ поставщику — это деньги компании. На этой странице решаем, кто какую сумму утверждает. Правила ещё нет, поэтому каждый заказ утверждает руководитель. Мы хотим, чтобы на крупный заказ смотрел ещё один человек. Выбираем готовое правило посередине.",
          "An order to a supplier spends the company's money. On this page we decide who approves which sum. There is no rule yet, so the manager approves every order. We want a second person to look at large orders. We choose the ready rule in the middle."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await show(p, h, D("limits-rule")); await h.holdUntil(0.72); await show(p, h, D("ready-2")); await h.holdUntil(0.93); await press(p, h, D("ready-2")); await waitFor(p, D("try-way")); },
      },
      {
        ready: D("try-way"),
        voice: v(
          "Qayda yuxarıda bir cümlə ilə yazıldı. İndi onu yoxlayaq. Üç yüz manatı basırıq: belə sifariş yalnız Elvindən keçir. İki min dörd yüz manatı basırıq: Elvindən sonra administrator da baxır. Yolda duran hər adam adı ilə görünür.",
          "Правило написано наверху одним предложением. Проверим его. Нажимаем триста манатов: такой заказ проходит только через Эльвина. Нажимаем две тысячи четыреста: после Эльвина смотрит ещё и администратор. Каждый, кто стоит на пути, назван по имени.",
          "The rule is written at the top in one sentence. Let us try it. We press three hundred manats: such an order goes through Elvin only. We press two thousand four hundred: after Elvin an administrator looks too. Everybody on the way is shown by name."),
        do: async (p, l, h) => { await h.holdUntil(0.06); await show(p, h, `${D("limits-rule")} h2`); await h.holdUntil(0.3); await press(p, h, SUM(l, 300)); await h.holdUntil(0.55); await press(p, h, SUM(l, 2400)); await h.holdUntil(0.82); await show(p, h, D("try-way")); },
      },
      {
        voice: v(
          "Həddi dəyişmək istəyiriksə, ikinci pillənin yanında «Dəyiş» basırıq. Proqram kömək edir: son üç ayda bu məbləğdən böyük neçə sifariş olduğunu yazır. İki min manatı basırıq, yuxarıdakı cümlə də dərhal dəyişir.",
          "Чтобы изменить границу, нажимаем «Изменить» рядом со второй ступенью. Программа помогает: пишет, сколько заказов на эту сумму и больше было за три месяца. Нажимаем две тысячи, и предложение наверху сразу меняется.",
          "To move the border, we press «Change» next to the second step. The program helps: it says how many orders of this sum or more there were in three months. We press two thousand, and the sentence at the top changes at once."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await press(p, h, D("limit-edit-1")); await waitFor(p, D("step-editor-1")); await h.holdUntil(0.45); await show(p, h, D("border-says")); await h.holdUntil(0.72); await press(p, h, READY_SUM(l, 2000)); await h.holdUntil(0.88); await show(p, h, `${D("limits-rule")} h2`); },
      },
      {
        voice: v(
          "İndi böyük sifarişə maliyyə də baxsın. «Kimi əlavə edək?» altında «Maliyyə» basırıq. Sarı xəbərdarlıq çıxdı: bu vəzifədə heç kim yoxdur. Belə sifariş orada qalacaq və onu yalnız administrator keçirə biləcək. Bunu indi bilmək yaxşıdır, sifariş gözləyəndə yox.",
          "Пусть на крупный заказ смотрят и финансы. Под «Кого добавить?» нажимаем «Финансы». Появилось жёлтое предупреждение: в этой роли никого нет. Такой заказ будет там ждать, и пропустить его сможет только администратор. Лучше узнать об этом сейчас, а не когда заказ уже стоит.",
          "Now let finance look at large orders too. Under «Whom to add?» we press «Finance». A yellow warning appears: nobody has this role. Such an order would wait there, and only an administrator could pass it. It is better to learn this now than when an order is already waiting."),
        do: async (p, l, h) => { await h.holdUntil(0.24); await press(p, h, D("add-finance")); await waitFor(p, D("limits-hole")); await h.holdUntil(0.42); await show(p, h, D("limits-hole")); },
      },
      {
        voice: v(
          "«Maliyyə»ni çıxarırıq və adamı adı ilə seçirik: mühasibimiz Aysel. Ad seçəndə yalnız o təsdiqləyə bilər. Siyahıda kim yuxarıdadırsa, birinci o baxır. Oxla Ayseli administratordan qabağa keçiririk.",
          "Убираем «Финансы» и выбираем человека по имени: нашего бухгалтера Айсель. Когда выбрано имя, утвердить может только этот человек. Кто в списке выше, тот смотрит первым. Стрелкой ставим Айсель перед администратором.",
          "We take «Finance» out and choose a person by name: our accountant Aysel. When a name is chosen, only that person can approve. Whoever is higher in the list looks first. With the arrow we put Aysel before the administrator."),
        do: async (p, l, h) => { await h.holdUntil(0.06); await press(p, h, D("add-finance")); await h.holdUntil(0.28); await press(p, h, PERSON(AYSEL)); await h.holdUntil(0.62); await show(p, h, D("step-queue")); await h.holdUntil(0.84); await press(p, h, MOVE(l, "up", AYSEL)); },
      },
      {
        voice: v(
          "«Hazırdır» basırıq və pillə bağlanır. Daha böyük sifarişlər üçün aşağıda daha bir pillə əlavə etmək olar. Qayda hələ yadda saxlanmayıb, bunu aşağıdakı zolaq xatırladır. «Yadda saxla» basırıq.",
          "Нажимаем «Готово», и ступень закрывается. Для ещё более крупных заказов ниже можно добавить ступень. Правило пока не сохранено, об этом напоминает полоса внизу. Нажимаем «Сохранить».",
          "We press «Done» and the step closes. For even larger orders you can add one more step below. The rule is not saved yet, and the bar at the bottom reminds us of it. We press «Save»."),
        do: async (p, l, h) => { await h.holdUntil(0.04); await press(p, h, D("step-done")); await h.holdUntil(0.34); await show(p, h, D("limit-add")); await h.holdUntil(0.66); await show(p, h, D("limits-unsaved")); await h.holdUntil(0.92); await press(p, h, D("limits-save")); },
      },
      {
        voice: v(
          "Aşağıda daha iki qayda var. Birincisi: hansı məbləğdən tender keçirmək lazımdır. İkincisi: hamıdan almaq olar, yoxsa yalnız təsdiqlədiyiniz təchizatçıdan. Bunlar basan kimi özləri yadda saxlanılır.",
          "Ниже есть ещё два правила. Первое: с какой суммы нужен тендер. Второе: покупать можно у всех или только у поставщиков, которых вы одобрили. Они сохраняются сами, как только нажали.",
          "Below there are two more rules. The first: from what sum a tender is needed. The second: whether to buy from anybody or only from suppliers you have approved. They save themselves as soon as you press."),
        do: async (p, l, h) => { await h.holdUntil(0.18); await show(p, h, D("tender-from")); await h.holdUntil(0.5); await show(p, h, D("only-approved")); },
      },
      {
        voice: v(
          "Üç şeyi yadda saxlayın, onlar «Necə işləyir?» düyməsindədir. Administratordan başqa heç kim öz sifarişini təsdiqləmir. Dollarla sifariş günün məzənnəsi ilə manata çevrilir və limitlə belə müqayisə olunur. Yeni qayda yeni sifarişlər üçündür: artıq təsdiqdə olanlar köhnə qayda ilə gedir.",
          "Запомните три вещи, они под кнопкой «Как это работает?». Свой заказ не утверждает никто, кроме администратора. Заказ в долларах пересчитывается в манаты по курсу дня и так сравнивается с лимитом. Новое правило — для новых заказов: те, что уже на утверждении, идут по прежнему.",
          "Remember three things; they are under «How does it work?». Nobody but an administrator approves their own order. An order in dollars is counted in manats at the rate of the day and compared with the limit that way. A new rule is for new orders: those already waiting go by the old one."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await press(p, h, D("limits-guide")); await h.holdUntil(0.24); await show(p, h, POINT(l, "own")); await h.holdUntil(0.4); await show(p, h, POINT(l, "sum")); await h.holdUntil(0.74); await show(p, h, POINT(l, "new")); },
      },
    ],
  },
};
