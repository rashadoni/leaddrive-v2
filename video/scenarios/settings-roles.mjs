/**
 * «Rollar və giriş» (owner 2027-01-01, docs/mockups/roles): what a role opens, how to change one, how to make the company's
 * own and give it to somebody. Filmed on an invented company with every section a role is about and six people in it
 * (scripts/help-video/personnel-film-seed.mjs roles); the cashier is made and given to Zaur in the frame, by the program itself.
 */
import { lift, press, show, v, waitFor } from "./events-surveys.mjs";

const D = (id) => `[data-testid='${id}']`;
const ROLE = (id) => `main button[data-role='${id}']`;
const LEVEL = (scope, level) => `${D("role-detail")} [data-scope='${scope}'] [data-level='${level}']`;
const MENU = (id) => `${D("role-menu")} [data-menu='${id}']`;
const WINDOW = "[role='dialog']";
const ZAUR = `${WINDOW} li[data-person]:has-text('Zaur')`;

export default {
  "settings-roles": {
    route: "/settings/roles", title: v("Rollar və giriş", "Роли и доступ", "Roles and Access"), posterAfterScene: 2,
    scenes: [
      {
        ready: D("role-detail"),
        voice: v(
          "Hər işçinin bir rolu var. Rol ona nəyin göründüyünü və nəyi dəyişə biləcəyini müəyyən edir. Hazır rollar burada plitkalarla durur: satıcı, mühasib, anbardar, kadr mütəxəssisi. Hər birində neçə nəfər olduğu yazılıb.",
          "У каждого сотрудника одна роль. Она решает, что ему видно и что он может менять. Готовые роли стоят здесь плитками: продавец, бухгалтер, кладовщик, кадровик. На каждой написано, сколько человек с этой ролью.",
          "Every employee has one role. It decides what they see and what they may change. The ready roles stand here as tiles: salesperson, accountant, storekeeper, human resources. Each one says how many people have it."),
        do: async (p, l, h) => { await h.holdUntil(0.34); await show(p, h, ROLE("sales")); await h.holdUntil(0.5); await show(p, h, ROLE("accountant")); await h.holdUntil(0.62); await show(p, h, ROLE("storekeeper")); await h.holdUntil(0.8); await show(p, h, ROLE("sales")); },
      },
      {
        voice: v(
          "Satıcıya basırıq. Yuxarıda bir neçə cümlə ilə yazılıb: bu rol nəyi tam aparır, nəyi dəyişir, nəyə yalnız baxır. Sağda isə bu adamın menyusu görünür. Üstündən xətt çəkilən bölmələr onda yoxdur.",
          "Нажимаем на продавца. Наверху коротко написано, что эта роль полностью ведёт, что меняет и на что только смотрит. А справа видно меню этого человека. Зачёркнутых разделов у него нет.",
          "We press the salesperson. At the top it says in short what this role runs, what it changes and what it only looks at. On the right is this person's menu. The sections that are crossed out are not in it."),
        do: async (p, l, h) => { await h.holdUntil(0.04); await press(p, h, ROLE("sales")); await h.holdUntil(0.2); await lift(p, h, D("role-detail")); await show(p, h, D("role-sentence")); await h.holdUntil(0.62); await show(p, h, D("role-menu")); await h.holdUntil(0.84); await show(p, h, MENU("accounting")); },
      },
      {
        voice: v(
          "Hər bölmənin dörd səviyyəsi var: yoxdur, baxır, dəyişir, hamısı. Satıcı müqavilələrə baxır. Görməsin istəyiriksə, «Yoxdur» basırıq. Sağdakı menyuda müqavilələrin üstündən dərhal xətt çəkildi.",
          "У каждого раздела четыре уровня: нет, смотрит, меняет, всё. Сейчас продавец смотрит договоры. Если он не должен их видеть, нажимаем «Нет». В меню справа договоры сразу зачеркнулись.",
          "Every section has four levels: none, looks, changes, all. Now the salesperson looks at contracts. If they should not see them, we press «None». In the menu on the right, contracts are crossed out at once."),
        do: async (p, l, h) => { await h.holdUntil(0.14); await show(p, h, LEVEL("contracts", "view")); await h.holdUntil(0.62); await press(p, h, LEVEL("contracts", "none")); await h.holdUntil(0.8); await show(p, h, MENU("contracts")); },
      },
      {
        voice: v(
          "Aşağıda daha iki sual var. Birincisi: kimin yazılarını görür? Yalnız özününkülər, öz komandasının və ya bütün şirkətin. İkincisi: nə gizli qalsın? Müştərilərin e-poçtunu gizlədirik. O nə ekranda, nə də PDF və Excel fayllarında görünəcək.",
          "Ниже ещё два вопроса. Первый: чьи записи видит? Только свои, своей команды или всей компании. Второй: что скрыть? Скрываем почту клиентов. Её не будет видно ни на экране, ни в файлах PDF и Excel.",
          "Below there are two more questions. First: whose records does it see? Only their own, their team's or the whole company's. Second: what stays hidden? We hide customers' e-mail. It will not be shown on the screen, nor in PDF and Excel files."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await show(p, h, `${D("role-reach")} [data-reach='own']`); await h.holdUntil(0.32); await press(p, h, `${D("role-reach")} [data-reach='team']`); await h.holdUntil(0.66); await press(p, h, `${D("role-hidden")} [data-hide='email']`); },
      },
      {
        voice: v(
          "Hələ heç nə dəyişməyib. Aşağıdakı zolaq neçə dəyişiklik etdiyimizi yazır. Səhv basmısınızsa, «Əvvəlki kimi qaytar» hər şeyi geri qaytarır. Bizdə hər şey düzdür, «Yadda saxla» basırıq.",
          "Пока ничего не изменилось. Полоса внизу говорит, сколько изменений мы сделали. Нажали не то — «Вернуть как было» вернёт всё назад. У нас всё верно, нажимаем «Сохранить».",
          "Nothing has changed yet. The bar at the bottom says how many changes we have made. If you pressed the wrong thing, «Put it back» returns everything. Ours is right, so we press «Save»."),
        do: async (p, l, h) => { await h.holdUntil(0.24); await h.moveTo([`${D("roles-bar")} [role='status']`]); await h.holdUntil(0.5); await h.moveTo([D("roles-undo")]); await h.holdUntil(0.9); await h.click([D("roles-save")]); },
      },
      {
        voice: v(
          "Hazır rollar kifayət etmirsə, özünüzünkünü yaradın. Yuxarıda «Yeni rol» basırıq və kimə oxşadığını seçirik. Bizə kassir lazımdır. Adı özü yazıldı, onu dəyişmək də olar. «Rolu yarat» basırıq.",
          "Если готовых ролей не хватает, сделайте свою. Наверху нажимаем «Новая роль» и выбираем, на кого она похожа. Нам нужен кассир. Название подставилось само, его можно поменять. Нажимаем «Создать роль».",
          "If the ready roles are not enough, make your own. At the top we press «New role» and choose whom it resembles. We need a cashier. The name filled itself in, and it can be changed. We press «Create the role»."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await press(p, h, D("role-new")); await waitFor(p, `${WINDOW} [data-template='cashier']`); await h.holdUntil(0.56); await h.click([`${WINDOW} [data-template='cashier']`]); await h.holdUntil(0.7); await h.moveTo([`${WINDOW} #role-name`]); await h.holdUntil(0.93); await h.click([D("role-make")]); await waitFor(p, D("role-rename")); },
      },
      {
        voice: v(
          "Kassirdə kassa açıqdır, satıcının sövdələşmələri isə bağlıdır. İndi rolu adama veririk. «Bu rolu kimə verək?» basırıq və Zauru tapırıq. Proqram xəbərdarlıq edir: o, yenidən daxil olmalıdır. «Bəli, ver» basırıq.",
          "У кассира открыта касса, а сделки продавца закрыты. Теперь даём роль человеку. Нажимаем «Кому дать эту роль» и находим Заура. Программа предупреждает: ему нужно будет войти заново. Нажимаем «Да, дать».",
          "The cashier has the till open and the salesperson's deals closed. Now we give the role to a person. We press «Give this role to someone» and find Zaur. The program warns us: he will have to sign in again. We press «Yes, give it»."),
        do: async (p, l, h) => { await lift(p, h, D("role-detail")); await h.holdUntil(0.06); await show(p, h, MENU("pos")); await h.holdUntil(0.38); await press(p, h, D("role-give")); await waitFor(p, ZAUR); await h.holdUntil(0.54); await press(p, h, `${ZAUR} ${D("who-give")}`); await h.holdUntil(0.92); await press(p, h, `${ZAUR} ${D("who-sure")}`); await h.sleep(900); },
      },
      {
        voice: v(
          "Rolları yan-yana görmək üçün «Rolları müqayisə et» basırıq. Hər rəng bir səviyyədir, xanaya basanda səviyyə dəyişir. Administratorun rolu dəyişmir: o, həmişə hər şeyi görür. Vəssalam.",
          "Чтобы увидеть роли рядом, нажимаем «Сравнить роли». Каждый цвет — это уровень, нажатие на клетку его меняет. Роль администратора не меняется: он всегда видит всё. Вот и всё.",
          "To see the roles side by side, we press «Compare roles». Each colour is a level, and pressing a cell changes it. The administrator's role does not change: they always see everything. That is all."),
        do: async (p, l, h) => { await p.keyboard.press("Escape"); await h.sleep(300); await press(p, h, "main button[data-view='all']"); await waitFor(p, D("roles-compare")); await h.holdUntil(0.3); await lift(p, h, `${D("roles-compare")} table`); await show(p, h, `${D("roles-compare")} [data-cell='sales:contacts']`); },
      },
    ],
  },
};
