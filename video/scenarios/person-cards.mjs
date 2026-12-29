/**
 * «Kontaktlar» and «Lidlər» (owner 2026-12-24: «оба… потом видео гайд»): the two lists and the two cards rebuilt that
 * day. Recorded on the stand of events-surveys.mjs, over the same made-up training centre
 * (scripts/help-video/person-cards-film-seed.ts runs after its seed).
 *
 * Everything pressed is really done: the new contact, the talk, the WhatsApp answer (the stand's stand-in takes it), the
 * payment, the lead's stage and the deal. Seed again before every take.
 */
import { button, film, lift, press, quoted, say, show, v, visible, waitFor, write } from "./events-surveys.mjs";

const T = (id) => `main [data-testid='${id}']`;
const NEW_CONTACT = "Nihad Ələkbərov";
const NEW_LEAD = "Səbuhi Kazımov";
const COLUMN = (l, key) => `main [data-tour-id='leads-convert'] div.h-full:has(> div > div > span:text-is(${quoted(say(l, `leads.${key}`))}))`;
const CARD = (name) => `main [data-tour-id='leads-convert'] [draggable='true']:has-text(${JSON.stringify(name)})`;

/** A card taken by the mouse and let go over another column: the page hears a real drag. */
const drag = async (p, h, from, to) => {
  await h.moveTo([from]);
  const target = await p.locator(to).first().boundingBox().catch(() => null);
  if (!target) return;
  await p.mouse.down();
  const [x, y] = [target.x + target.width / 2, target.y + 150];
  const start = await p.locator(from).first().boundingBox();
  // During a drag the page is told «dragover», not «mousemove»: the drawn cursor is led by hand.
  for (let step = 1; step <= 24; step += 1) {
    const [cx, cy] = [start.x + start.width / 2 + ((x - start.x - start.width / 2) * step) / 24, start.y + 40 + ((y - start.y - 40) * step) / 24];
    await p.mouse.move(cx, cy);
    await p.evaluate(([a, b]) => { const cursor = document.getElementById("ld-pilot-cursor"); if (cursor) cursor.style.transform = `translate(${a}px, ${b}px)`; }, [cx, cy]).catch(() => {});
    await h.sleep(28);
  }
  await p.mouse.up();
  await h.sleep(500);
};

export default {
  // ── Kontaktlar: the list ─────────────────────────────────
  contacts: {
    route: "/contacts", title: v("Müştərilərin siyahısı", "Список клиентов", "The List of Your Contacts"),
    scenes: [
      {
        ready: "main table tbody tr",
        voice: v(
          "«Kontaktlar» bütün müştərilərinizin siyahısıdır. Yuxarıda cəmi neçə nəfər olduğu, neçəsinin e-poçtu və telefonu yazıldığı görünür.",
          "«Контакты» — это список всех ваших клиентов. Сверху видно, сколько их всего и у скольких записаны почта и телефон.",
          "«Contacts» is the list of all your clients. At the top you see how many there are, and how many have an e-mail address and a phone number."),
        do: async (p, l, h) => {
          await h.holdUntil(0.35);
          await h.moveTo(["main [data-tour-id='contacts-stats'] > * >> nth=0"]);
          await h.holdUntil(0.7);
          await h.moveTo(["main [data-tour-id='contacts-stats'] > * >> nth=2"]);
        },
      },
      {
        voice: v(
          "Adamı tapmaq üçün axtarışa adını, e-poçtunu və ya telefonunun bir hissəsini yazın.",
          "Чтобы найти человека, напишите в поиске его имя, почту или часть телефона.",
          "To find someone, type the name, the e-mail address or a part of the phone number into the search."),
        do: async (p, l, h) => {
          await write(p, h, `main input[placeholder=${quoted(say(l, "contacts.searchPlaceholder"))}]`, "Şəbnəm", 0.6);
          await waitFor(p, "main table tbody tr:has-text(\"Şəbnəm\")");
          await h.moveTo(["main table tbody tr:has-text(\"Şəbnəm\")"]);
        },
      },
      {
        voice: v(
          "Yeni müştəri üçün «Kontakt əlavə et» basın. Ad və telefon kifayətdir, qalanını sonra yazarsınız.",
          "Для нового клиента нажмите «Добавить контакт». Достаточно имени и телефона, остальное допишете потом.",
          "For a new client, press «Add Contact». A name and a phone number are enough; you can fill in the rest later."),
        do: async (p, l, h) => {
          await press(p, h, "main [data-tour-id='contacts-new']");
          await waitFor(p, "#fullName");
          await write(p, h, "#fullName", NEW_CONTACT, 0.55);
          await write(p, h, "#phone", "+994 50 555 01 99", 0.85);
        },
      },
      {
        voice: v(
          "«Yarat» basın. Müştəri siyahıya düşür. Adına basanda kartı açılır.",
          "Нажмите «Создать». Клиент появится в списке. Нажмите на имя, и откроется его карточка.",
          "Press the «Create» button, and the new client joins the list. Find the person by name and press the name: the card opens."),
        do: async (p, l, h) => {
          await press(p, h, `[role='dialog'] button[type='submit']`);
          await p.locator("#fullName").waitFor({ state: "hidden", timeout: 9000 }).catch(() => {});
          await write(p, h, `main input[placeholder=${quoted(say(l, "contacts.searchPlaceholder"))}]`, "Nihad", 0.5);
          await waitFor(p, `main table tbody tr:has-text(${JSON.stringify(NEW_CONTACT)})`);
          await h.holdUntil(0.75);
          await press(p, h, `main table tbody tr:has-text(${JSON.stringify(NEW_CONTACT)}) >> text=${NEW_CONTACT}`);
          await waitFor(p, T("card-step"));
        },
      },
      {
        voice: v(
          "Kart boş deyil: birinci işi özü təklif edir. Zəng edin, tanış olun və nəticəni yazın.",
          "Карточка не пустая: она сразу предлагает первое дело. Позвоните, познакомьтесь и запишите итог.",
          "The card is not empty: it suggests the first thing to do. Call, introduce yourself and write down the result."),
        do: async (p, l, h) => {
          await h.holdUntil(0.3);
          await h.moveTo([T("card-step")]);
          await h.holdUntil(0.6);
          await h.moveTo([T("card-step-go")]);
        },
      },
    ],
  },

  // ── Kontakt kartı ─────────────────────────────────
  "contact-card": {
    get route() { return `/contacts/${film().contactId}`; }, title: v("Müştərinin kartı", "Карточка клиента", "The Client's Card"),
    posterAfterScene: 1,
    scenes: [
      {
        ready: T("card-step"),
        voice: v(
          "Müştərinin kartı bir baxışda danışır: bu kimdir, onunla sonuncu əlaqə nə vaxt olub və sizinlə hansı yolu keçib.",
          "Карточка клиента всё говорит с первого взгляда: кто это, когда вы общались в последний раз и какой путь он с вами прошёл.",
          "The client's card tells you everything at a glance: who this is, when you last spoke, and the path you have walked together."),
        do: async (p, l, h) => {
          await h.holdUntil(0.2);
          await h.moveTo([`${T("card-head")} h1`]);
          await h.holdUntil(0.45);
          await h.moveTo([T("card-last-touch")]);
          await h.holdUntil(0.72);
          await h.moveTo([T("card-path")]);
        },
      },
      {
        voice: v(
          "Tünd zolaqda iri hərflərlə ən vacib xəbər, yanında isə görüləcək iş durur. Şəbnəm sorğuda on baldan üç verib. Açıq rəngli «Zəng et» düyməsini basın.",
          "В тёмной полосе крупно написано самое важное, а светлая кнопка подсказывает, что сделать. Шабнам поставила в опросе три из десяти. Нажмите «Позвонить».",
          "The dark band says the most important thing in large letters, and the light button tells you what to do. This client gave you three out of ten in a survey. Press «Call»."),
        do: async (p, l, h) => {
          await h.holdUntil(0.2);
          await h.moveTo([`${T("card-step")} h2`]);
          await h.holdUntil(0.8);
          await press(p, h, T("card-step-go"));
        },
      },
      {
        voice: v(
          "Söhbətdən sonra «Danışdıq» basın, nəticəni seçin, bir neçəsi də ola bilər. İstəsəniz qeyd yazın.",
          "После разговора нажмите «Поговорили», выберите итог, можно и несколько сразу. Если нужно, допишите пару слов.",
          "After the call, press «We talked», choose the result, or several at once, and add a short note if you like."),
        do: async (p, l, h) => {
          await h.holdUntil(0.15);
          await press(p, h, T("card-talked"));
          await press(p, h, T("card-out-sorry"));
          await press(p, h, T("card-out-willFix"));
          await write(p, h, `${T("card-call")} textarea`, v("Dərsləri şənbə günü əvəz edirik.", "Уроки возместим в субботу.", "We make the lessons up on Saturday.")[l], 0.9);
        },
      },
      {
        voice: v(
          "Yadda saxlayın. Söhbət tarixçəyə yazılır, münasibət balı qalxır, kart isə növbəti işə keçir.",
          "Сохраните. Разговор попадёт в историю, оценка отношений вырастет, а карточка перейдёт к следующему делу.",
          "Save it. The talk goes into the history, the relationship score rises, and the card moves on to the next thing to do."),
        do: async (p, l, h) => {
          await press(p, h, T("card-talk-save"));
          await waitFor(p, `${T("card-step")}[data-step='reply']`);
          await h.holdUntil(0.5);
          await h.moveTo([T("card-mood")]);
          await h.holdUntil(0.8);
          await h.moveTo([`${T("card-step")} h2`]);
        },
      },
      {
        voice: v(
          "Müştəri WhatsApp-da sual verib. «Cavab yaz» basın və cavabı elə kartdan göndərin.",
          "Клиентка задала вопрос в WhatsApp. Нажмите «Ответить» и отправьте ответ прямо из карточки.",
          "The client has asked a question in WhatsApp. Press «Answer» and send the reply right from the card."),
        do: async (p, l, h) => {
          await h.holdUntil(0.2);
          await press(p, h, T("card-step-go"));
          await write(p, h, "#card-answer", v("Salam! Dərslər şənbə günü saat 11-də əvəz olunacaq.", "Здравствуйте! Уроки возместим в субботу в 11:00.", "Hello! The lessons will be made up on Saturday at 11.")[l], 0.75);
          await press(p, h, T("card-answer-send"));
        },
      },
      {
        voice: v(
          "Aşağıda pul, təklif və sövdələşmələr var. Ödəniş gələndə «Ödəniş yaz» basın: borc özü bağlanır.",
          "Ниже — деньги, предложение и сделки. Когда придёт оплата, нажмите «Записать оплату»: долг закроется сам.",
          "Below are the money, the quote and the deals. When a payment arrives, press «Record a payment», and the debt closes by itself."),
        do: async (p, l, h) => {
          await lift(p, h, T("card-money"));
          await h.moveTo([T("card-money")]);
          await h.holdUntil(0.5);
          await press(p, h, T("card-pay"));
          await h.holdUntil(0.75);
          await press(p, h, T("card-money-submit"));
        },
      },
      {
        voice: v(
          "Sövdələşmənin mərhələsini dəyişmək üçün zolağa basın. Başqa səhifəyə keçmək lazım deyil.",
          "Чтобы сменить этап сделки, нажмите на полосу. Переходить на другую страницу не нужно.",
          "To change the stage of a deal, press its bar. There is no need to go to another page."),
        do: async (p, l, h) => {
          await show(p, h, T("card-deals"));
          await h.holdUntil(0.35);
          await press(p, h, T("card-stage-film-deal-open-NEGOTIATION"));
        },
      },
      {
        voice: v(
          "Özünüzə tapşırıq yazın və günü seçin. Tapşırıq ümumi siyahınızda da görünəcək. Edəndə dairəyə basın.",
          "Запишите себе задачу и выберите день. Она появится и в вашем общем списке задач. Когда сделаете, нажмите на кружок.",
          "Write yourself a task and choose the day. It will also appear in your list of tasks. When it is done, press the circle."),
        do: async (p, l, h) => {
          await show(p, h, T("card-tasks"));
          await write(p, h, "#card-new-task", v("Şənbə dərsindən sonra zəng et", "Позвонить после субботнего урока", "Call after Saturday's lesson")[l], 0.5);
          await press(p, h, `${T("card-tasks")} button:has-text(${quoted(say(l, "personCard.task.week"))})`);
          await press(p, h, T("card-task-add"));
        },
      },
      {
        voice: v(
          "Tarixçədə zənglər, mesajlar, ödənişlər və rəylər bir yerdədir. Düymələrlə yalnız lazım olanı saxlayın.",
          "В истории всё вместе: звонки, сообщения, оплаты и отзывы. Кнопками можно оставить только нужное.",
          "The history keeps calls, messages, payments and reviews together. The buttons leave only what you need."),
        do: async (p, l, h) => {
          await lift(p, h, T("card-history"));
          await h.moveTo([`${T("card-feed-row")} >> nth=1`]);
          await h.holdUntil(0.62);
          await press(p, h, T("card-feed-money"));
        },
      },
      {
        voice: v(
          "Nəsə aydın deyilsə, sual işarəsinin üstünə gəlin. «Necə işləyir?» isə kartı addım-addım göstərir.",
          "Если что-то непонятно, наведите на знак вопроса. А «Как это работает?» покажет карточку по шагам.",
          "If something is unclear, point at the question mark. «How does it work?» walks you through the card step by step."),
        do: async (p, l, h) => {
          await p.locator("main h1").first().evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" })).catch(() => {});
          await h.sleep(700);
          await h.hover([`${T("card-mood")} button`]);
          await h.holdUntil(0.6);
          await press(p, h, T("card-more"));
          await h.hover([T("card-how")]);
        },
      },
    ],
  },

  // ── Lidlər: the board ─────────────────────────────────
  leads: {
    route: "/leads", title: v("Lidlər lövhəsi", "Доска лидов", "The Leads Board"),
    scenes: [
      {
        ready: "main [data-tour-id='leads-convert'] [draggable='true']",
        voice: v(
          "«Lidlər» maraqlanan, amma hələ almayan adamlardır. Hər sütun bir mərhələdir, kartda isə ad, bal və gözlənilən məbləğ yazılıb.",
          "«Лиды» — это люди, которые интересуются, но ещё не купили. Каждая колонка — этап, а на карточке имя, балл и ожидаемая сумма.",
          "«Leads» are people who are interested but have not bought yet. Each column is a stage, and a card shows the name, the score and the expected amount."),
        do: async (p, l, h) => {
          await h.holdUntil(0.35);
          await h.moveTo([CARD("Rauf Məmmədli")]);
          await h.holdUntil(0.7);
          await h.moveTo([CARD("Ramil Tağıyev")]);
        },
      },
      {
        voice: v(
          "Yeni müraciəti özünüz yazmaq üçün «Yeni lid» basın. Ad və telefon kifayətdir.",
          "Чтобы записать новую заявку самому, нажмите «Новый лид». Достаточно имени и телефона.",
          "To write down a new request yourself, press «New Lead». A name and a phone number are enough."),
        do: async (p, l, h) => {
          await press(p, h, button(l, "leads.newLead"));
          await waitFor(p, "form input[required]");
          await write(p, h, "form input[required] >> nth=0", NEW_LEAD, 0.6);
          await write(p, h, "form input[placeholder='+994 ...'] >> nth=0", "+994 50 555 01 88", 0.88);
        },
      },
      {
        voice: v(
          "«Yarat» basın: lid birinci sütuna düşür.",
          "Нажмите «Создать»: лид появится в первой колонке.",
          "Press the «Create» button, and the lead appears in the first column."),
        do: async (p, l, h) => {
          await press(p, h, "form button[type='submit']");
          await waitFor(p, CARD(NEW_LEAD));
          await h.moveTo([CARD(NEW_LEAD)]);
        },
      },
      {
        voice: v(
          "Mərhələni dəyişmək üçün kartı tutub qonşu sütuna aparın.",
          "Чтобы сменить этап, возьмите карточку и перетащите её в соседнюю колонку.",
          "To change the stage, take the card and drag it into the next column."),
        do: async (p, l, h) => {
          await h.holdUntil(0.2);
          await drag(p, h, CARD("Günay Sultanova"), COLUMN(l, "statusContacted"));
          await waitFor(p, `${COLUMN(l, "statusContacted")} [draggable='true']:has-text("Günay Sultanova")`, 6000);
        },
      },
      {
        voice: v(
          "Çox lid varsa, yuxarıdakı süzgəclərdən istifadə edin: mərhələ, mənbə və axtarış.",
          "Если лидов много, помогут фильтры сверху: этап, источник и поиск.",
          "When there are many leads, use the filters at the top: the stage, the source and the search."),
        do: async (p, l, h) => {
          await h.holdUntil(0.35);
          await press(p, h, `main [data-tour-id='leads-status-filter'] button:has-text(${quoted(say(l, "leads.statusQualified"))})`);
          await h.holdUntil(0.8);
          await press(p, h, `main [data-tour-id='leads-status-filter'] button:has-text(${quoted(say(l, "leads.all"))})`);
        },
      },
      {
        voice: v(
          "Karta basın: lidin öz səhifəsi açılır və indi nə etmək lazım olduğunu deyir.",
          "Нажмите на карточку: откроется страница лида, и она скажет, что сделать сейчас.",
          "Press a card: the lead's own page opens and says what to do now."),
        do: async (p, l, h) => {
          await h.holdUntil(0.1);
          await press(p, h, `${CARD("Rauf Məmmədli")} >> text=Rauf Məmmədli`);
          await waitFor(p, T("card-step"));
          await h.holdUntil(0.7);
          await h.moveTo([T("card-step")]);
        },
      },
    ],
  },

  // ── Lid kartı (yeni görünüş, 2026-12-25) ──────
  "lead-card": {
    get route() { return `/leads/${film().leadId}`; }, title: v("Lidin kartı: zəngdən sövdələşməyə", "Карточка лида: от звонка до сделки", "The Lead's Card: from a Call to a Deal"),
    posterAfterScene: 1,
    scenes: [
      {
        ready: T("card-step"),
        voice: v(
          "Lidin kartını açanda əsas şey yuxarıdadır: kimdir, nə qədər gözləyir və öz sözləri ilə nə istəyir.",
          "Открываете карточку лида, и главное сразу вверху: кто это, сколько ждёт и чего хочет своими словами.",
          "Open a lead's card and the main thing is at the top: who this is, how long they have waited and what they want in their own words."),
        do: async (p, l, h) => {
          await h.holdUntil(0.35);
          await h.moveTo([`${T("card-step")} h2`]);
          await h.holdUntil(0.7);
          await h.moveTo([`${T("card-step")} blockquote`]);
        },
      },
      {
        voice: v(
          "Altındakı oxlar mərhələlərdir: yeni, danışılıb, uyğundur, sövdələşmə. Sağdakı bal isə lidin almağa nə qədər yaxın olduğunu göstərir.",
          "Стрелки под ним — это этапы: новый, поговорили, подходит, сделка. А балл справа показывает, насколько лид близок к покупке.",
          "The arrows below are the stages: new, talked, fits, deal. The score on the right shows how close the lead is to buying."),
        do: async (p, l, h) => {
          await h.holdUntil(0.12);
          await h.moveTo([T("card-path")]);
          await h.holdUntil(0.6);
          await h.moveTo([T("card-mood")]);
        },
      },
      {
        voice: v(
          "Rauf zəng gözləyir. Nə qədər tez zəng etsəniz, satış ehtimalı o qədər yüksəkdir. «Zəng et» basın.",
          "Рауф ждёт звонка. Чем быстрее вы позвоните, тем вероятнее продажа. Нажмите «Позвонить».",
          "Rauf is waiting for a call. The sooner you call, the likelier the sale. Press «Call»."),
        do: async (p, l, h) => {
          await h.holdUntil(0.78);
          await press(p, h, T("card-step-go"));
        },
      },
      {
        voice: v(
          "Danışandan sonra nəticəni bir toxunuşla seçin: məsələn, maraqlanır. Yadda saxlayanda lid özü növbəti mərhələyə keçir.",
          "После разговора выберите итог одним нажатием: например, интересно. Когда сохраните, лид сам перейдёт на следующий этап.",
          "After the talk, choose the result in one press: interested, for example. Add a short note if you like, and save it: the lead moves to the next stage by itself."),
        do: async (p, l, h) => {
          await press(p, h, T("card-talked"));
          await press(p, h, T("card-out-interested"));
          await write(p, h, `${T("card-call")} textarea`, v("12 nəfər, yanvardan başlamaq istəyir.", "12 человек, хочет начать с января.", "12 people, wants to start in January.")[l], 0.62);
          await press(p, h, T("card-talk-save"));
          await waitFor(p, `${T("card-step")}[data-step='convert']`);
        },
      },
      {
        voice: v(
          "Aşağıda bloklar var. «Nə istəyir» blokunda məbləği yazın və prioriteti seçin: hər ikisi özü yadda qalır.",
          "Ниже стоят блоки. В блоке «Что нужно» впишите сумму и выберите приоритет: оба сохраняются сами.",
          "Below are the blocks. In «What they want» write the amount and choose the priority: both are saved by themselves."),
        do: async (p, l, h) => {
          await show(p, h, T("card-want"));
          await write(p, h, "main #lead-value", "4800", 0.55);
          await h.holdUntil(0.75);
          await press(p, h, T("lead-priority-high"));
        },
      },
      {
        voice: v(
          "Yanındakı blok balın səbəblərini göstərir. Müraciəti Da Vinci oxusun istəyirsinizsə, «Da Vinci ilə yenidən hesabla» düyməsi buradadır.",
          "Рядом видно, из чего сложился балл. Если хотите, чтобы заявку прочитал Да Винчи, кнопка пересчёта стоит здесь же.",
          "The next block shows what the score is made of. If you want Da Vinci to read the request, the «Recalculate with Da Vinci» button is right here."),
        do: async (p, l, h) => {
          await h.moveTo([T("card-score")]);
          await h.holdUntil(0.65);
          await h.moveTo([T("card-score-again")]);
        },
      },
      {
        voice: v(
          "Növbəti addımı unutmayın: hazır tapşırığı bir toxunuşla əlavə edin, məsələn, «Qiymət göndər».",
          "Чтобы не забыть следующий шаг, добавьте готовую задачу одним нажатием: например, «Отправить цену».",
          "So that the next step is not forgotten, add a ready task in one press: «Send a price», for example."),
        do: async (p, l, h) => {
          await h.holdUntil(0.6);
          await press(p, h, `${T("card-task-ready")} >> nth=0`);
        },
      },
      {
        voice: v(
          "Aşağıdakı zolaqda «Mən götürüm» basın: lidin kimin üzərində olduğu hamıya aydın olsun.",
          "В полосе ниже нажмите «Возьму себе»: всем будет ясно, кто ведёт этого лида.",
          "In the strip below press «I will take it»: everyone will know whose lead this is."),
        do: async (p, l, h) => {
          await show(p, h, T("card-facts"));
          await h.holdUntil(0.45);
          await press(p, h, T("lead-take"));
        },
      },
      {
        voice: v(
          "Müştəri hazırdırsa, «Sövdələşməyə çevir» basın. Kontakt, şirkət və sövdələşmə bir dəfəyə yaranır.",
          "Если клиент готов, нажмите «Превратить в сделку». Контакт, компания и сделка появятся разом.",
          "When the client is ready, press «Turn into a deal». The contact, the company and the deal are created at once."),
        do: async (p, l, h) => {
          await show(p, h, T("card-step"));
          await h.holdUntil(0.45);
          await press(p, h, T("card-step-go"));
          await waitFor(p, "#dealTitle");
          await h.moveTo(["#dealTitle"]);
        },
      },
      {
        voice: v(
          "Təsdiq edin. Sövdələşmə açılır, zənglər və qeydlər isə müştərinin kartında qalır: heç nə itmir.",
          "Подтвердите. Откроется сделка, а звонки и заметки останутся в карточке клиента: ничего не потеряется.",
          "Confirm. The deal opens, while the calls and notes stay on the client's card: nothing is lost."),
        do: async (p, l, h) => {
          await press(p, h, "[role='dialog'] button[type='submit']");
          await p.waitForURL(/\/deals\//, { timeout: 15000 }).catch(() => console.log("    ! the deal did not open"));
          await waitFor(p, "main h1");
          await h.moveTo(["main h1"]);
        },
      },
    ],
  },
};
