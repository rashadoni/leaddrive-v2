/**
 * «Təchizatçılar»: a supplier by its VÖEN (owner 2026-12-29). Filmed on the trading company of «Anbar»; its two suppliers come
 * from scripts/help-video/shelf-film-seed.mjs … buying. The supplier it already has is told by the application itself; the tax
 * registry stands outside the stand, so its answer for the new company is given here. The company is made up.
 */
import { press, quoted, say, show, v, visible, waitFor, write } from "./events-surveys.mjs";

const W = "procurement.suppliers";
const DIALOG = "[role='dialog']";
const D = (id) => `${DIALOG} [data-testid='${id}']`;
const FIELD = (id) => `${DIALOG} #supplier-${id}`;
const WORDS = (l, key) => `${DIALOG} button:has-text(${quoted(say(l, `${W}.${key}`))})`;
const ADD = (l) => `main button:has-text(${quoted(say(l, `${W}.add`))})`;
const ROW = (name) => `main a[href*='/procurement/suppliers/']:has-text(${quoted(name)})`;
const toastGone = (p) => p.locator("[data-sonner-toast]").first().waitFor({ state: "hidden", timeout: 6000 }).catch(() => {});

const NEW_VOEN = "1700445561", KNOWN_VOEN = "1402233441";
const CARD = { name: "«Nümunə Qablaşdırma» MMC", director: "Elçin Nümunəli Rauf oğlu", address: "AZ1010, BAKI ŞƏHƏRİ NƏSİMİ RAYONU, NÜMUNƏ KÜÇ., ev 45", city: "Bakı", active: true, vatPayer: true };
const NOTE = v("Ödəniş: maldan sonra 15 gün.", "Оплата: через 15 дней после товара.", "Payment: 15 days after delivery.");
const ABROAD = "Anadolu Nümunə A.Ş.";
/** The registry's answer; about a supplier the company has, the application answers itself. */
const registry = (p) => p.route("**/procurement/suppliers/by-voen", (route) => (JSON.parse(route.request().postData() ?? "{}").voen === NEW_VOEN
  ? route.fulfill({ json: { success: true, data: { supplier: null, company: null, card: CARD, problem: null } } }) : route.fallback()));

export default {
  "procurement-suppliers": {
    route: "/procurement/suppliers", title: v("Təchizatçılar", "Поставщики", "Suppliers"), posterAfterScene: 3,
    scenes: [
      {
        ready: ROW("Kofe İdxal"),
        voice: v(
          "Burada mal və xidmət aldığınız şirkətlər var. Onlar müştərilərinizdən ayrı saxlanılır. Yeni təchizatçı üçün yuxarıdakı qara düyməyə basırıq.",
          "Здесь компании, у которых вы покупаете товары и услуги. Они хранятся отдельно от ваших клиентов. Чтобы записать нового поставщика, нажмём чёрную кнопку сверху.",
          "Here are the companies you buy goods and services from. They are kept apart from your customers. For a new supplier, we press the black button at the top."),
        do: async (p, l, h) => { await registry(p); await h.holdUntil(0.15); await show(p, h, ROW("Kofe İdxal")); await h.holdUntil(0.62); await show(p, h, ADD(l)); await h.holdUntil(0.93); await press(p, h, ADD(l)); },
      },
      {
        ready: FIELD("voen"),
        voice: v(
          "Pəncərədə birinci xana VÖEN-dir, kursor da artıq oradadır. Şirkətin adını və ünvanını axtarmaq lazım deyil. Hesab-fakturadan on rəqəmi yazırıq.",
          "Первым в окне стоит VÖEN, и курсор уже в нём. Искать название и адрес компании не нужно. Вписываем десять цифр со счёта.",
          "The first field in the window is the VÖEN, and the cursor is already there. There is no need to look for the company's name and address. We type the ten digits from its invoice."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await show(p, h, D("supplier-voen-hint")); await h.holdUntil(0.6); await write(p, h, FIELD("voen"), NEW_VOEN, 0.95); await waitFor(p, D("supplier-card")); },
      },
      {
        ready: D("supplier-card"),
        voice: v(
          "Onuncu rəqəmdən sonra proqram vergi reyestrindən adı, rəhbəri, şəhəri və ünvanı özü yazdı. Yaşıl qutuda görürük: şirkət aktivdir və ƏDV ödəyicisidir. Aktiv olmasaydı, qutu sarı olardı və proqram bizi xəbərdar edərdi.",
          "После десятой цифры программа сама взяла из реестра налоговой название, руководителя, город и адрес. В зелёной рамке видно: компания действует и платит ƏDV. Если бы она не действовала, рамка была бы жёлтой, и программа нас предупредила бы.",
          "After the tenth digit the program took the name, the director, the city and the address from the tax registry by itself. The green box says that the company is active and pays VAT. If it were not active, the box would be yellow and the program would warn us."),
        do: async (p, l, h) => { await h.holdUntil(0.08); await show(p, h, D("from-registry-name")); await h.holdUntil(0.24); await show(p, h, FIELD("director")); await h.holdUntil(0.36); await show(p, h, FIELD("address")); await h.holdUntil(0.5); await show(p, h, D("supplier-card")); },
      },
      {
        voice: v(
          "Telefon və e-poçt reyestrdə yoxdur, onları özümüz yazırıq. E-poçt vacibdir: sifarişi proqram ora göndərəcək.",
          "Телефона и почты в реестре нет, их вписываем сами. Почта важна: на неё программа отправит заказ.",
          "The registry has no phone or e-mail, so we type them ourselves. The e-mail matters: the program will send the order there."),
        do: async (p, l, h) => { await h.holdUntil(0.08); await write(p, h, FIELD("phone"), "+994 12 555 11 45", 0.42); await h.holdUntil(0.5); await write(p, h, FIELD("email"), "satis@numune.example", 0.85); },
      },
      {
        voice: v(
          "Ödəniş şərtini də qeyd edək ki, sonra soruşmayaq. «Sayt və qeyd əlavə et» düyməsinə basırıq, qeydi yazırıq və yadda saxlayırıq.",
          "Запишем и условие оплаты, чтобы потом не спрашивать. Нажимаем «Добавить сайт и заметку», пишем заметку и сохраняем.",
          "Let us also write down how we pay, so that nobody has to ask later. We press «Add a website and a note», write the note and save."),
        do: async (p, l, h) => { await h.holdUntil(0.32); await press(p, h, WORDS(l, "more")); await waitFor(p, FIELD("description")); await h.holdUntil(0.55); await write(p, h, FIELD("description"), NOTE[l], 0.82); await h.holdUntil(0.9); await press(p, h, `${DIALOG} button[type='submit']`); },
      },
      {
        ready: ROW("Nümunə Qablaşdırma"),
        voice: v(
          "Yeni təchizatçı siyahıdadır. Adına bassanız, onun kartı açılır: əlaqə, fayllar və tarixçə orada qalır.",
          "Новый поставщик уже в списке. Нажмите на название, и откроется его карточка: там контакты, файлы и история.",
          "The new supplier is in the list. Press its name and its card opens: contacts, files and history are kept there."),
        do: async (p, l, h) => { await h.holdUntil(0.1); await show(p, h, ROW("Nümunə Qablaşdırma")); await h.holdUntil(0.45); await show(p, h, `${ROW("Nümunə Qablaşdırma")} b`); await toastGone(p); },
      },
      {
        voice: v(
          "Bəs bu şirkəti həmkarınız artıq yazıbsa? Yenə «Təchizatçı əlavə et» basırıq və kofe aldığımız şirkətin VÖEN-ini yazırıq.",
          "А если эту компанию уже записал коллега? Снова нажимаем «Добавить поставщика» и вписываем VÖEN компании, у которой берём кофе.",
          "And what if a colleague has already written this company down? We press «Add supplier» again and type the VÖEN of the company we buy coffee from."),
        do: async (p, l, h) => { await h.holdUntil(0.4); await press(p, h, ADD(l)); await waitFor(p, FIELD("voen")); await h.holdUntil(0.6); await write(p, h, FIELD("voen"), KNOWN_VOEN, 0.93); await waitFor(p, D("supplier-known")); },
      },
      {
        ready: D("supplier-known"),
        voice: v(
          "Proqram dərhal deyir: bu şirkət artıq təchizatçılarınızdadır. Qara düymə onun kartını açır. İkinci kart lazım deyil, yoxsa alışlar iki yerə bölünər.",
          "Программа сразу говорит: эта компания уже есть среди ваших поставщиков. Чёрная кнопка открывает её карточку. Вторая карточка не нужна, иначе закупки разделятся на две.",
          "The program says at once that this company is already among your suppliers. The black button opens its card. A second card is not needed, or the purchases would be split between the two."),
        do: async (p, l, h) => { await h.holdUntil(0.12); await show(p, h, D("supplier-known")); await h.holdUntil(0.48); await show(p, h, D("open-known-supplier")); },
      },
      {
        voice: v(
          "Xarici şirkətin VÖEN-i olmur. Onda xananı boş saxlayırıq və adı özümüz yazırıq. Çox təchizatçınız varsa, bir-bir yazmayın: siyahını «Excel-dən idxal» ilə birdəfəyə yükləyin.",
          "У иностранной компании VÖEN нет. Тогда оставляем поле пустым и пишем название сами. Если поставщиков много, не вписывайте их по одному: загрузите весь список кнопкой «Импорт из Excel».",
          "A foreign company has no VÖEN. Then we leave the field empty and type the name ourselves. If you have many suppliers, do not type them one by one: load the whole list with «Import from Excel»."),
        do: async (p, l, h) => {
          if (await visible(p, FIELD("voen"))) await p.locator(FIELD("voen")).fill("");
          await waitFor(p, FIELD("name")); await h.holdUntil(0.24); await write(p, h, FIELD("name"), ABROAD, 0.46);
          await h.holdUntil(0.56); await press(p, h, WORDS(l, "cancel")); await h.holdUntil(0.8); await show(p, h, `main button:has-text(${quoted(say(l, "excelImport.button"))})`);
        },
      },
    ],
  },
};
