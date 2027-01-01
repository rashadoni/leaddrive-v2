/**
 * «Bütün modullar»: the whole menu on one screen (filmed again 2027-01-02, when the sections of a module became tiles with
 * pictures of their own; docs/mockups/menu-section-tiles). Recorded on an invented company that has every module and nothing
 * in it yet (scripts/help-video/personnel-film-seed.mjs modules): the film shows the menu, not the records.
 */
import { v, visible, waitFor, write } from "./events-surveys.mjs";

const WALL = ".mw-screen";
const OPEN = "[data-tour-id='app-launcher']";
const MODULE = (id) => `${WALL} [data-module='${id}']`;
const PANEL = `${WALL} [data-testid='module-sections']`;
const SECTION = (href) => `${PANEL} a[href='${href}']`;
const SEARCH = `${WALL} input[type='search']`;
const FOUND = `${WALL} [data-testid='module-wall-results']`;
const CHIP = `${WALL} [data-testid='module-wall-shortcuts'] a`;
/** The cursor comes to a tile only when the wall has stopped moving: a smooth scroll under it left it beside the tile (rehearsal of 2027-01-01). */
const settle = async (p, h, selector) => {
  const moves = await p.locator(selector).first().evaluate((el) => {
    const box = el.getBoundingClientRect(); if (box.top > 90 && box.bottom < innerHeight - 20) return false;
    el.scrollIntoView({ block: "center", behavior: "smooth" }); return true;
  }, null, { timeout: 4000 }).catch(() => false);
  await h.sleep(moves ? 950 : 120);
  if (await visible(p, selector)) return true;
  console.log(`    ! not on the screen: ${selector}`); return false;
};
const show = async (p, h, selector) => { if (await settle(p, h, selector)) await h.moveTo([selector]); };
const press = async (p, h, selector) => { if (await settle(p, h, selector)) await h.click([selector]); };
/** What is typed: in Azerbaijani without the letters an ordinary keyboard has not. */
const WORD = v("muqavile", "договор", "contract");

export default {
  "all-modules": {
    route: "/dashboard", title: v("Bütün modullar", "Все модули", "All Modules"), posterAfterScene: 3,
    scenes: [
      {
        ready: OPEN,
        voice: v(
          "Proqramda çox bölmə var. Lazım olanı tez tapmaq üçün yuxarıda «Bütün modullar» düyməsi durur. O, hər səhifədə var. Basırıq.",
          "В программе много разделов. Чтобы быстро найти нужный, наверху есть кнопка «Все модули». Она стоит на каждой странице. Нажимаем.",
          "The program has many sections. To find the right one quickly, there is the «All modules» button at the top. It is on every page. We press it."),
        do: async (p, l, h) => { await h.holdUntil(0.4); await h.moveTo([OPEN]); await h.holdUntil(0.88); await h.click([OPEN]); await waitFor(p, MODULE("crm")); },
      },
      {
        ready: MODULE("crm"),
        voice: v(
          "Bütün menyu bir ekranda açıldı. Modullar işə görə yığılıb: müştərilər və satış, ünsiyyət, maliyyə, komanda. Hər modulun öz şəkli və qısa izahı var. Yalnız sizə açıq olan modullar görünür.",
          "Всё меню открылось на одном экране. Модули собраны по делу: клиенты и продажи, общение, финансы, команда. У каждого свой рисунок и короткое пояснение. Видны только те модули, которые открыты вам.",
          "The whole menu is now on one screen. Modules are gathered by work: customers and sales, communication, finance, the team. Each has its own picture and a short explanation. You see only the modules that are open to you."),
        do: async (p, l, h) => { await h.holdUntil(0.24); await show(p, h, MODULE("sales")); await h.holdUntil(0.4); await show(p, h, MODULE("omni")); await h.holdUntil(0.62); await show(p, h, MODULE("finance")); await h.holdUntil(0.82); await show(p, h, MODULE("accounting")); },
      },
      {
        voice: v(
          "Modula basın, bölmələri dərhal altında açılacaq. Məsələn, «Mühasibat uçotu». İndi hər bölmə də şəkilli plitkadır: adı və nə üçün olduğu yazılıb.",
          "Нажмите на модуль, и его разделы откроются сразу под ним. Например, «Бухгалтерия». Каждый раздел — тоже плитка с рисунком: написано название и для чего он нужен.",
          "Press a module and its sections open right below it. Accounting, for example. Every section is a tile with a picture too: it says the name and what the section is for."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await press(p, h, MODULE("accounting")); await waitFor(p, SECTION("/accounting/bank")); await h.sleep(900); await h.holdUntil(0.55); await show(p, h, SECTION("/accounting/bank")); await h.holdUntil(0.8); await show(p, h, SECTION("/accounting/vat")); },
      },
      {
        voice: v(
          "Bölmələr qruplara ayrılıb. Pul bir yerdədir, borclar və vergilər bir yerdə, ayın sonu və hesabatlar ayrıca. Küncündə kiçik nişan olan plitka tənzimləmə səhifəsidir.",
          "Разделы разложены по группам. Деньги вместе, долги и налоги вместе, конец месяца и отчёты отдельно. Плитка с маленьким значком в углу — это страница настройки.",
          "The sections are in groups. Money is together, debts and taxes are together, month end and reports stand apart. A tile with a small mark in its corner is a page of settings."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await show(p, h, SECTION("/accounting/cash")); await h.holdUntil(0.36); await show(p, h, SECTION("/accounting/wages")); await h.holdUntil(0.52); await show(p, h, SECTION("/accounting/month")); await h.holdUntil(0.76); await show(p, h, SECTION("/accounting/settings")); },
      },
      {
        voice: v(
          "Tez-tez açdığınız bölməni əlinizin altında saxlayın. Plitkanın üstünə gəlin və ulduza basın. Bölmə yuxarıda, axtarışın altında qalacaq.",
          "Раздел, который вы открываете часто, держите под рукой. Наведите на плитку и нажмите звёздочку. Раздел останется наверху, под поиском.",
          "Keep a section you open often at hand. Point at its tile and press the star. The section stays at the top, under the search."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await show(p, h, SECTION("/accounting/bank")); await h.holdUntil(0.5); await press(p, h, `${PANEL} li:has(a[href='/accounting/bank']) .mw-pin`); await h.holdUntil(0.74); await show(p, h, `${CHIP}[href='/accounting/bank']`); },
      },
      {
        voice: v(
          "Bölmənin harada olduğunu bilmirsinizsə, adını yazın. Azərbaycan hərfləri olmasa da tapılır: «müqavilə» sözünü sadə hərflərlə yazırıq. Uyğun gələn bütün bölmələr görünür.",
          "Если не знаете, где раздел, напишите его название. Пишем «договор», и появляются все подходящие разделы, из какого бы модуля они ни были.",
          "If you do not know where a section is, type its name. We type «contract», and every matching section appears, whatever module it belongs to."),
        do: async (p, l, h) => { await h.holdUntil(0.25); await h.click([SEARCH]); await write(p, h, SEARCH, WORD[l], 0.7); await waitFor(p, `${FOUND} a`); await h.holdUntil(0.85); await show(p, h, `${FOUND} a[href='/contracts'] >> nth=-1`); },
      },
      {
        voice: v(
          "Şirkətin ümumi parametrləri ən aşağıdadır. «Bütün parametrlər» basırıq: istifadəçilər, kanallar, təhlükəsizlik. Onlar da eyni plitkalardır.",
          "Общие настройки компании стоят в самом низу. Нажимаем «Все настройки»: пользователи, каналы, безопасность. Это такие же плитки.",
          "The general settings of the company are at the very bottom. We press «All settings»: users, channels, security. They are the same tiles."),
        do: async (p, l, h) => {
          await press(p, h, `${WALL} .mw-search-clear`); await waitFor(p, `${WALL} .mw-link-all`);
          await h.holdUntil(0.4); await press(p, h, `${WALL} .mw-link-all`); await waitFor(p, SECTION("/settings/users")); await h.sleep(900);
          await h.holdUntil(0.6); await show(p, h, SECTION("/settings/users")); await h.holdUntil(0.8); await show(p, h, SECTION("/settings/security"));
        },
      },
      {
        voice: v(
          "Lazım olan plitkaya basırsınız və səhifə açılır. Menyunu seçim etmədən bağlamaq üçün «Bağla» basın. Vəssalam.",
          "Нажимаете на нужную плитку, и страница открывается. Чтобы закрыть меню без выбора, нажмите «Закрыть». Вот и всё.",
          "Press the tile you need and the page opens. To close the menu without choosing, press «Close». That is all."),
        do: async (p, l, h) => { await h.holdUntil(0.45); await show(p, h, `${WALL} .mw-bar-close`); await h.holdUntil(0.75); await h.click([`${WALL} .mw-bar-close`]); },
      },
    ],
  },
};
