/**
 * «Modulun qurulması» (owner 2026-12-29: «Да, снимай»): a new company answers five questions and its Route & Field menu
 * is built from them. Recorded on «Nümunə Təchizat» on its first day (merch-film-seed.mjs new): the film really builds
 * the module, so the menu on the left changes in the frame. The words in «» are the ones on the screen.
 */
import { press, show, top, v, waitFor } from "./personnel-kit.mjs";

const STEP = "[data-testid='field-setup-step']", MENU = "[data-testid='field-setup-menu']";
const at = (step) => `${STEP}[data-step='${step}']`;
const choice = (id) => `${STEP} [data-choice='${id}']`;
const row = (page) => `${MENU} [data-href='/mtm/${page}']`;
const NEXT = `${STEP} [data-crm-accent]`;
const W = { title: v("Modulun qurulması", "Настройка модуля", "Module setup") };
/** On to the next question, which begins at the top of the page. */
const next = async (p, h, step) => { await press(p, h, NEXT); await waitFor(p, at(step)); await top(p); };

export default {
  "mtm-setup": {
    route: "/mtm", title: W.title,
    scenes: [
      { voice: v(
        "«Marşrut & Sahə»ni təzə açmısınızsa, paneldə bu dəvəti görürsünüz. Bir neçə suala cavab verirsiniz və menyu sizin işinizə uyğun yığılır. «Başla» basın.",
        "Если вы только открыли «Маршруты и поле», на панели стоит это приглашение. Вы отвечаете на несколько вопросов, и меню собирается под вашу работу. Нажмите «Начать».",
        "If you have just opened «Route & Field», this invitation stands on the dashboard. You answer a few questions, and the menu is built around your work. Press the «Start» button."),
        ready: ["[data-testid='field-setup-invite']"],
        do: async (p, l, h) => { await h.holdUntil(0.3); await show(p, h, "[data-testid='field-setup-invite'] h2"); await h.holdUntil(0.84); await press(p, h, "[data-testid='field-setup-invite'] a"); await waitFor(p, at("profile")); } },
      { voice: v(
        "Birinci sual: şirkətiniz sahədə nə edir? Ən yaxın olanı seçin. Bizim nümunə şirkət mallarını mağazalara paylayır, ona görə «Distribütor» basırıq. Sağda dərhal menyunuzun necə olacağı görünür.",
        "Первый вопрос: чем ваша компания занимается в поле? Выберите самое похожее. Наша компания-пример развозит товар по магазинам, поэтому нажимаем «Дистрибьютор». Справа сразу видно, каким будет меню.",
        "The first question: what does your company do in the field? Choose the closest one. Our sample company supplies shops, so we press «Distributor». On the right you see at once what your menu will look like."),
        do: async (p, l, h) => { await top(p); await h.holdUntil(0.26); await h.hover([choice("pharma")]); await h.holdUntil(0.58); await press(p, h, choice("distributor")); await h.holdUntil(0.8); await h.hover([`${MENU} h2`]); await h.holdUntil(0.97); await next(p, h, "who"); } },
      { voice: v(
        "İkinci sual: sahəyə kim çıxır? Satış agentləri artıq seçilib. Rəfləri yoxlayan işçiləriniz də varsa, «Merçendayzerlər» basın. Menyuya «Planoqram» və «Merçendayzinq» əlavə olundu.",
        "Второй вопрос: кто выезжает на территорию? Торговые агенты уже отмечены. Если у вас есть и те, кто проверяет полки, нажмите «Мерчендайзеры». В меню добавились «Планограмма» и «Мерчендайзинг».",
        "The second question: who goes out? Sales agents are already ticked. If you also have people who check the shelves, press «Merchandisers». «Planogram» and «Merchandising» have been added to the menu."),
        do: async (p, l, h) => { await h.holdUntil(0.22); await h.hover([choice("agent")]); await h.holdUntil(0.54); await press(p, h, choice("merch")); await h.holdUntil(0.74); await h.hover([row("planograms")]); await h.holdUntil(0.86); await h.hover([row("merchandising")]); await h.holdUntil(0.97); await next(p, h, "work"); } },
      { voice: v(
        "Üçüncü sual: ünvanda nə iş görürlər? Lazım olmayanı söndürün. Məsələn, rəfi planla tutuşdurmursunuzsa, bu seçimi götürün və «Planoqram» menyudan çıxsın. Agentlər sifariş yazacaqsa, həmin bölməni sizə LeadDrive qoşur.",
        "Третий вопрос: что они делают на месте? Ненужное выключите. Например, вы не сверяете полку с планом: снимите эту отметку, и «Планограмма» уйдёт из меню. Если агенты будут писать заказы, этот раздел вам подключит LeadDrive.",
        "The third question: what do they do on site? Switch off what you do not need. For example, if you do not compare the shelf with a plan, clear this tick and «Planogram» leaves the menu. If agents are to take orders, LeadDrive connects that section for you."),
        do: async (p, l, h) => { await h.holdUntil(0.44); await press(p, h, choice("shelf")); await h.holdUntil(0.62); await h.hover([row("merchandising")]); await h.holdUntil(0.76); await show(p, h, choice("order")); await h.holdUntil(0.97); await next(p, h, "team"); } },
      { voice: v(
        "Dördüncü addım: komandanız böyükdürmü və nəyə nəzarət etmək istəyirsiniz? Kiçik komandaya az bölmə göstərilir. «Unudulmuş gün özü bağlansın» seçsəniz, agent günü bağlamağı unudanda onu proqram bağlayır.",
        "Четвёртый шаг: большая ли у вас команда и за чем следить? Маленькой команде показывается меньше разделов. Отметите «Забытый день закрывается сам» — и если агент забыл закрыть день, его закроет программа.",
        "The fourth step: how big is your team, and what should be watched? A small team is shown fewer sections. Tick «A forgotten day closes itself», and when an agent forgets to close the day, the program closes it."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await h.hover([choice("mid")]); await h.holdUntil(0.34); await h.hover([choice("small")]); await h.holdUntil(0.6); await press(p, h, choice("close")); await h.holdUntil(0.97); await next(p, h, "check"); } },
      { voice: v(
        "Son addımda hər şey bir yerdədir. İstədiyiniz bölməni burada yandırıb-söndürə bilərsiniz: məsələn, «Reytinq»i qaytaraq. Aşağıda nəyin dəyişəcəyi yazılıb. Oxuyun və «Modulu qur» basın.",
        "На последнем шаге всё в одном месте. Любой раздел можно включить или выключить прямо здесь: вернём, например, «Рейтинг». Ниже написано, что изменится. Прочитайте и нажмите «Собрать модуль».",
        "On the last step everything is in one place. Any section can be switched on or off right here: let us bring back «Leaderboard», for example. Below it says what will change. Read it and press the «Build the module» button."),
        do: async (p, l, h) => { await h.holdUntil(0.4); await press(p, h, choice("leaderboard")); await h.holdUntil(0.6); await show(p, h, "[data-testid='field-setup-changes'] h3"); await h.holdUntil(0.92); await press(p, h, NEXT); await waitFor(p, "[data-testid='field-setup-done']"); } },
      { voice: v(
        "Modul hazırdır, menyunuz artıq belədir. Burada ilk işləriniz sıra ilə yazılıb: müəssisələri Excel ilə yükləyin, agentləri əlavə edin, birinci marşrutu qurun. Hər sətrə basanda lazım olan səhifə açılır.",
        "Модуль готов, ваше меню уже такое. Здесь по порядку стоят первые дела: загрузите учреждения из Excel, добавьте агентов, постройте первый маршрут. Нажмёте на строку — откроется нужная страница.",
        "The module is ready, and your menu is already like this. Here are your first tasks in order: load institutions from Excel, add agents, build the first route. Press a line and the page you need opens."),
        do: async (p, l, h) => { await top(p); for (const [n, when] of [0.42, 0.56, 0.68].entries()) { await h.holdUntil(when); await h.hover([`[data-testid='field-setup-done'] li >> nth=${n}`]); } } },
      { voice: v(
        "Fikriniz dəyişsə, «Parametrlər»də «Modulun qurulması» basın. Gizlətdiyiniz bölmənin məlumatları silinmir, onu istənilən vaxt qaytara bilərsiniz. Bunu yalnız administrator edir. Uğurlar!",
        "Передумаете — откройте «Настройки» и нажмите «Настройка модуля». Данные скрытого раздела не удаляются, его можно вернуть в любой день. Делает это только администратор. Удачи!",
        "If you change your mind, press «Module setup» in «Settings». The data of a hidden section is not deleted, and you can bring it back any day. Only an administrator does this. Good luck!"),
        route: "/mtm/settings", ready: ["[data-testid='mtm-settings-setup']"],
        do: async (p, l, h) => { await h.holdUntil(0.18); await press(p, h, "[data-testid='mtm-settings-setup']"); await waitFor(p, `${STEP} [data-choice='alerts']`); await h.holdUntil(0.5); await show(p, h, choice("planograms")); await h.holdUntil(0.8); await top(p); } },
    ],
  },
};
