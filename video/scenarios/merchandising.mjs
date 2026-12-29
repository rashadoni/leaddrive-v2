/**
 * «Merçendayzinq» of «Marşrut & Sahə» (owner 2026-12-28: «сделай видеоурок по мерчендайзингу»): what the office sets, what
 * the agent does in a pharmacy on his phone — Route Field itself, beside the page — and what the office sees after it.
 *
 * Recorded on a made-up supplier of pharmacies (scripts/help-video/merch-film-seed.mjs) with FILM_PHONE=field. The words of
 * the buttons are the ones on the screens of the CRM and of the application: read them there before changing the voice.
 */
import { phoneOf, press, show, top, type, v, waitFor } from "./personnel-kit.mjs";

const TILE = (n) => `main [role='tab'] >> nth=${n}`;
const LEVEL = (part, level) => `main [role='radiogroup'] >> nth=${part} >> [role='radio'] >> nth=${level}`;
const DIALOG = "[role='dialog']";
const LAST = `${DIALOG} button >> nth=-1`;
const PRODUCT = "Vitarel Kids", OLD_STAND = "Döşəmə stendi";
const W = {
  settings: v("Parametrlər", "Параметры", "Settings"), add: v("Məhsul əlavə et", "Добавить товары", "Add products"), give: v("Aptekə stend ver", "Выдать стенд", "Give a stand"), broken: v("Xarabdır", "Сломан", "Broken"),
  vitamins: v("Vitaminlər", "Витамины", "Vitamins"), till: v("Kassa stendi", "Стенд у кассы", "Till stand"), comment: v("Sağdakının küncü qopub", "У правого отошёл угол", "A corner of the right one came off"),
  // The application's own words.
  route: v("Marşrut", "Маршрут", "Route"), openVisit: v("Ziyarəti aç", "Открыть визит", "Open visit"), merch: v("Merçendayzinq", "Мерчендайзинг", "Merchandising"), none: v("Yoxdur", "Нет", "None"),
  take: v("Şəkil çək", "Сделать фото", "Take a photo"), shutter: v("Foto çək", "Сделать фото", "Take photo"), keep: v("Fotonu saxla", "Сохранить фото", "Save photo"), replace: v("Dəyişmək lazımdır", "Нужно заменить", "To replace"),
};
const button = (words, l) => `main button:has-text('${words[l]}')`;
let phone;
/** The camera: the shutter, a look at the picture, «save». */
const shoot = async (l, picture, button) => {
  await phone.photo(picture); await phone.press(button);
  await phone.press(`[aria-label='${W.shutter[l]}'] >> nth=-1`); await phone.press(`text="${W.keep[l]}"`);
};

/** The page asks the server when it opens: it is left and opened again behind the phone, without a flash and with the menu as it was. */
const reread = async (p) => {
  await p.evaluate(() => window.next.router.push("/mtm/visits")); await p.waitForURL("**/mtm/visits**", { timeout: 8000 }).catch(() => console.log("    ! the page was not left"));
  await p.evaluate(() => window.next.router.push("/mtm/merchandising?tab=stock")); await waitFor(p, "main table tbody tr:has-text('Aptek Günəş')");
};

export default {
  "mtm-merchandising": {
    route: "/mtm/merchandising", title: W.merch,
    scenes: [
      { voice: v(
        "«Merçendayzinq» apteklərdə üç şeyi göstərir: məhsullarınızdan nə qədər qalıb, verdiyiniz stendlər yerindədirmi və vinillər nə vəziyyətdədir. Agent bunları ziyarətdə telefonunda yazır, siz isə burada görürsünüz.",
        "«Мерчендайзинг» показывает три вещи в аптеках: сколько осталось ваших товаров, на месте ли выданные стенды и в каком состоянии винилы. Агент записывает это на визите в телефоне, а вы видите здесь.",
        "«Merchandising» shows three things about pharmacies: how many of your products are left, whether the stands you gave are in place, and what condition the vinyls are in. The agent writes this down on the phone during a visit, and you see it here."),
        ready: [TILE(0)],
        do: async (p, l, h) => { await h.holdUntil(0.18); await h.hover([TILE(0)]); await h.holdUntil(0.34); await h.hover([TILE(1)]); await h.holdUntil(0.5); await h.hover([TILE(2)]); await h.holdUntil(0.8); await show(p, h, "main table tbody tr >> nth=0"); } },
      { voice: v(
        "Əvvəl nəyin yoxlanacağını seçin. «Parametrlər» basın. Hər yoxlamanın üç cavabı var: «Yoxdur», «Var» və «Məcburi». «Məcburi» olanı yoxlamadan agent ziyarəti bitirə bilmir.",
        "Сначала выберите, что проверять. Нажмите «Параметры». У каждой проверки три ответа: «Нет», «Есть» и «Обязательно». Без проверки с пометкой «Обязательно» агент не сможет закончить визит.",
        "First choose what is checked. Press «Settings». Every check has three answers: «Off», «On» and «Required». The agent cannot end the visit without a check marked «Required»."),
        do: async (p, l, h) => { await h.holdUntil(0.16); await press(p, h, button(W.settings, l)); await waitFor(p, LEVEL(0, 0)); await h.holdUntil(0.5); await h.hover([LEVEL(0, 0)]); await h.holdUntil(0.58); await h.hover([LEVEL(0, 1)]); await h.holdUntil(0.66); await h.hover([LEVEL(0, 2)]); await h.holdUntil(0.84); await press(p, h, LEVEL(1, 2)); } },
      { voice: v(
        "Aşağıda agentin sayacağı məhsullar durur. «Məhsul əlavə et» basın, adı ilə axtarın və seçin, sonra brendini yazın. Siyahı 1C-dən gəlir, 1C qoşulmayıbsa, «Məhsullar və xidmətlər» bölməsindən.",
        "Ниже стоят товары, которые агент будет считать. Нажмите «Добавить товары», найдите товар по названию и отметьте, потом впишите бренд. Список приходит из 1С, а если 1С не подключена — из раздела «Продукты и услуги».",
        "Below are the products the agent will count. Press «Add products», search by name and tick the product, then type its brand. The list comes from 1C, or, if 1C is not connected, from «Products and services»."),
        do: async (p, l, h) => { await h.holdUntil(0.16); await press(p, h, button(W.add, l)); await waitFor(p, "#merch-search"); await type(p, h, "#merch-search", PRODUCT); await waitFor(p, `${DIALOG} label:has-text('${PRODUCT}')`); await h.holdUntil(0.46); await press(p, h, `${DIALOG} label:has-text('${PRODUCT}')`); await h.holdUntil(0.56); await type(p, h, "#merch-brand", "Vitarel"); await type(p, h, "#merch-category", W.vitamins[l]); await h.holdUntil(0.9); await press(p, h, LAST); await waitFor(p, `main li:has-text('${PRODUCT}')`); } },
      { voice: v(
        "Aptekə stend verəndə onu burada yazın: adını, tarixini və hansı apteklərə verdiyinizi. Agent növbəti ziyarətdə onu yoxlayacaq.",
        "Когда выдаёте аптеке стенд, запишите его здесь: название, дату и в какие аптеки он пошёл. На следующем визите агент его проверит.",
        "When you give a pharmacy a stand, write it down here: its name, the date and which pharmacies got it. The agent will check on the next visit whether it is still there."),
        do: async (p, l, h) => { await top(p); await press(p, h, TILE(1)); await waitFor(p, button(W.give, l)); await press(p, h, button(W.give, l)); await waitFor(p, "#stand-name"); await type(p, h, "#stand-name", W.till[l]); for (const store of ["Aptek Bahar", "Aptek Lalə"]) await press(p, h, `${DIALOG} label:has-text('${store}')`); await h.holdUntil(0.82); await press(p, h, LAST); await waitFor(p, `main li:has-text('${W.till[l]}')`); } },
      { voice: v(
        "İndi agentin telefonuna baxaq. Elvin «Aptek Günəş»dədir. Ziyarəti açır, «Merçendayzinq» basır və bu aptekdə yoxlanacaq hər şeyi bir yerdə görür.",
        "Теперь посмотрим на телефон агента. Эльвин в аптеке «Günəş». Он открывает визит, нажимает «Мерчендайзинг» и видит всё, что нужно проверить в этой аптеке, в одном месте.",
        "Now let us look at the agent's phone. Elvin is in the pharmacy «Günəş». He opens the visit, presses «Merchandising» and sees everything to check in this pharmacy in one place, with what is still left to do."),
        do: async (p, l, h) => { phone = await phoneOf(p, h, l, "elvin"); await phone.waitFor(`text="${W.route[l]}" >> nth=-1`); await phone.come(); await h.holdUntil(0.28); await phone.press(`text="${W.route[l]}" >> nth=-1`); await h.holdUntil(0.42); await phone.press(`text="${W.openVisit[l]}"`); await h.holdUntil(0.56); await phone.press(`text="${W.merch[l]}"`); await phone.waitFor("merch-open-stock"); await h.holdUntil(0.8); await phone.see("merch-open-stands"); } },
      { voice: v(
        "«Stok»da hər məhsulun sayını yazır. Məhsul bitibsə, «Yoxdur» basır. Yanında keçən dəfəki say görünür. Sayı yazılmayan məhsul ofisdə sıfır kimi yox, yoxlanmamış kimi görünür.",
        "В «Стоке» он пишет количество каждого товара. Если товар закончился, нажимает «Нет». Рядом видно, сколько было в прошлый раз. Товар без числа в офисе стоит не нулём, а как непроверенный.",
        "In «Stock» he writes the quantity of every product. If a product has run out, he presses «None». The number from last time is shown beside it. A product with no number appears in the office not as zero but as not checked."),
        do: async (p, l, h) => {
          await phone.press("merch-open-stock"); await phone.type("[data-testid^='merch-count-'] >> nth=0", "9"); await h.holdUntil(0.3); await phone.press(`[aria-label='Dermavia əl kremi 75 ml: ${W.none[l]}']`); await h.holdUntil(0.46); await phone.press("merch-next-brand");
          for (const [n, count] of ["8", "4", "6"].entries()) await phone.type(`[data-testid^='merch-count-'] >> nth=${n}`, count);
          await h.holdUntil(0.88); await phone.press("merch-save"); await phone.waitFor("merch-open-stands");
        } },
      { voice: v(
        "«Stendlər»də hər stend üçün cavab seçir: yerindədir, xarabdır, yoxdur. Sonra onun şəklini çəkir. Burada bir rəf qopub, ona görə «Xarabdır» seçir.",
        "В «Стендах» он выбирает ответ для каждого стенда: на месте, сломан, нет. Потом снимает его на фото. Здесь оторвалась полка, поэтому он выбирает «Сломан».",
        "In «Stands» he picks an answer for every stand: in place, broken, missing. Then he takes a photo of it. Here one shelf has come off, so he chooses «Broken»."),
        do: async (p, l, h) => { await phone.press("merch-open-stands"); await h.holdUntil(0.34); await shoot(l, "stand", `text="${W.take[l]}"`); await h.holdUntil(0.8); await phone.press(`[aria-label='${OLD_STAND}: ${W.broken[l]}']`); await h.holdUntil(0.94); await phone.press("merch-save"); await phone.waitFor("merch-open-vinyl"); } },
      { voice: v(
        "«Vinillər»də şəkil çəkir, sayı və vəziyyəti yazır, lazım olsa, şərh əlavə edir. İnternet yoxdursa, hər şey telefonda qalır və sonra özü göndərilir.",
        "В «Винилах» он делает фото, пишет количество и состояние, если нужно — добавляет комментарий. Нет интернета — всё остаётся в телефоне и потом уйдёт само.",
        "In «Vinyls» he takes a photo, writes the number and the condition and, if needed, adds a comment. If there is no internet, everything stays on the phone and goes to the office by itself as soon as the connection is back."),
        do: async (p, l, h) => { await phone.press("merch-open-vinyl"); await shoot(l, "window", `text="${W.take[l]}"`); await phone.type("merch-count-vinyl", "2"); await h.holdUntil(0.45); await phone.press(`text="${W.replace[l]}"`); await phone.type("merch-comment", W.comment[l]); await h.holdUntil(0.88); await phone.press("merch-save"); await phone.waitFor("merch-next"); } },
      { voice: v(
        "Hər şey ofisə çatdı. «Stok»da bitmiş məhsul qırmızı ilə seçilir, hər sayın altında isə əvvəlki ziyarətdən fərqi yazılıb. «Bitənlər» basın və yalnız məhsulu bitmiş aptekləri görün.",
        "Всё пришло в офис. В «Стоке» закончившийся товар выделен красным, а под каждым числом стоит разница с прошлым визитом. Нажмите «Закончились» — останутся только аптеки, где товара нет.",
        "Everything has reached the office. In «Stock» a product that has run out stands in red, and under every number is the difference from the last visit. Press «Ran out» to see only the pharmacies that have none."),
        do: async (p, l, h) => { await reread(p); await phone.away(); await h.holdUntil(0.26); await show(p, h, "main table tbody tr >> nth=0 >> td >> nth=1"); await h.holdUntil(0.46); await show(p, h, "main table tbody tr >> nth=0 >> td >> nth=0"); await h.holdUntil(0.68); await press(p, h, `main button:has-text('${v("Bitənlər", "Закончились", "Ran out")[l]}')`); } },
      { voice: v(
        "«Stendlər»də «Xarabdır» basın: agentin çəkdiyi şəkil buradadır, nəyi düzəltməli olduğunuz görünür. «Vinillər»də isə sayı, vəziyyəti və agentin şərhini oxuyursunuz.",
        "В «Стендах» нажмите «Сломан»: фото агента здесь, и видно, что чинить. А в «Винилах» вы читаете количество, состояние и комментарий агента.",
        "In «Stands» press «Broken»: the agent's photo is here, and you see what to fix. In «Vinyls» you read the number, the condition and the agent's comment."),
        do: async (p, l, h) => { await top(p); await press(p, h, TILE(1)); await press(p, h, `main [role='group'] button:has-text('${W.broken[l]}')`); await waitFor(p, "main li:has-text('Aptek Günəş') img"); await show(p, h, "main li:has-text('Aptek Günəş') img"); await h.holdUntil(0.6); await top(p); await press(p, h, TILE(2)); await show(p, h, `main li:has-text('Aptek Günəş')`); } },
      { voice: v(
        "Cədvəl lazımdırsa, «Excel» basın. Bölmə menyuda görünmürsə, administrator onu «Marşrut & Sahə»nin parametrlərində yandırır. Uğurlar!",
        "Нужна таблица — нажмите «Excel». Если раздела нет в меню, администратор включает его в параметрах раздела «Маршруты и поле». Удачи!",
        "Need a table? Press «Excel». If the section is not in the menu, an administrator turns it on in the settings of «Route & Field». Good luck!"),
        do: async (p, l, h) => { await show(p, h, "main a:has-text('Excel'), main button:has-text('Excel')"); await h.holdUntil(0.55); await top(p); await h.hover([TILE(0)]); } },
    ],
  },
};
