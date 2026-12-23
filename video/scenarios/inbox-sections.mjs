/**
 * Three inbox sections (owner 2026-12-23: «потом обновишь видео гайд по тем разделам которые ты разрабатывал»):
 * «Cavabsız müştəri xəbərdarlığı», «Susan müştərilər» and «AI müştərini xatırlayır».
 *
 * Recorded on a stand with an invented company (scripts/help-video/inbox-sections-film-seed.ts). What each film ends
 * with — the notice in the bell, the reminder and the customer's answer after it, the AI's answer — was made by the
 * application, not drawn. Seed again before every language: a take saves the settings, answers Murad and wipes the
 * AI's memory of Elçin. The names in the selectors are the seed's.
 */
const tid = (id) => `[data-testid='${id}']`;
const waitFor = (p, selector, ms = 12000) => p.locator(selector).first().waitFor({ state: "visible", timeout: ms }).catch(() => {});
const visible = (p, selector) => p.locator(selector).first().isVisible().catch(() => false);
const centre = (p, selector) => p.locator(selector).first().evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" }), null, { timeout: 4000 }).catch(() => {});
const missing = (selector) => console.log(`    ! not on the screen: ${selector}`);
// h.click falls back to the middle of <main> when nothing matches: here that would press a random button.
const press = async (p, h, selector) => {
  await centre(p, selector); await h.sleep(500);
  if (await visible(p, selector)) await h.click([selector]); else missing(selector);
};
const show = async (p, h, selector) => {
  await centre(p, selector); await h.sleep(500);
  if (await visible(p, selector)) await h.moveTo([selector]); else missing(selector);
};
/** A native list opens outside the page and is never in the frame: the cursor comes to it and the choice changes. */
const choose = async (p, h, selector, value) => {
  await show(p, h, selector);
  await p.locator(selector).first().selectOption(value, { timeout: 4000 }).catch(() => missing(`${selector} = ${JSON.stringify(value)}`));
};
const v = (az, ru = "", en = "") => ({ az, ru, en });

const CONVERSATION = (name) => `${tid("inbox-conversation-list")} [role='button']:has-text('${name}')`;
const THREAD = tid("inbox-thread-messages");
const MESSAGE = (text) => `${tid("inbox-message-row")}:has-text('${text}')`;
const LAST_MESSAGE = `${tid("inbox-message-row")} >> nth=-1`;
const BELL = "[data-testid='global-header-actions'] button:has(svg.lucide-bell)";
const REPLY = `${tid("inbox-reply-box")} textarea, textarea${tid("inbox-reply-box")}, ${tid("inbox-composer")} textarea`;

const ALERT = "/inbox/analytics/unanswered-alert";
const REPLIES = "/inbox/chatbot-rules";
const AGENT = "/inbox/ai-agent";
const STEP = (n) => `${tid("follow-up-step")} >> nth=${n - 1}`;
const inStep = (n, id) => `${STEP(n)} >> ${tid(id)}`;

export default {
  // ── Cavabsız müştəri xəbərdarlığı ────────────────────────────────────────
  "inbox-unanswered-alert": {
    route: "/inbox/analytics", title: v("Cavabsız müştəri xəbərdarlığı", "Клиент без ответа", "Unanswered Customer Alert"),
    posterAfterScene: 3,
    scenes: [
      {
        ready: tid("alert-callout"),
        voice: v(
          "Müştəri yazıb, cavab isə yoxdur. Rəhbər bunu vaxtında bilməlidir. «Gələnlər analitikası» səhifəsində «Xəbərdarlıq qur» düyməsini basın.",
          "Клиент написал, а ответа нет. Руководитель должен узнать об этом вовремя. На странице «Аналитика входящих» нажмите «Настроить оповещение».",
          "A customer wrote, and nobody answered. A manager should hear about it in time. On «Inbox analytics», press «Set up the alert»."),
        do: async (p, l, h) => {
          await h.holdUntil(0.35);
          await show(p, h, tid("alert-callout"));
          await h.holdUntil(0.75);
          await press(p, h, `${tid("alert-callout")} a`);
          await waitFor(p, tid("alert-enabled"));
        },
      },
      {
        voice: v(
          "Xəbərdarlığı yandırın və neçə dəqiqə gözləyəcəyini seçin. Altında öz rəqəminiz yazılıb: son yeddi gündə söhbətlərin neçə faizi bundan gec cavab alıb.",
          "Включите оповещение и выберите, сколько минут ждать. Ниже стоит ваша собственная цифра: какая доля разговоров за последние семь дней получила ответ позже.",
          "Switch the alert on and choose how many minutes to wait. Below is your own figure: how many conversations of the last seven days were answered later than that."),
        do: async (p, l, h) => {
          await press(p, h, tid("alert-enabled"));
          await h.holdUntil(0.4);
          await press(p, h, `main button:has-text('${{ az: "10 dəq", ru: "10 мин", en: "10 min" }[l]}')`);
          await h.holdUntil(0.62);
          await show(p, h, tid("alert-stat"));
        },
      },
      {
        voice: v(
          "Sağda canlı nümunə var: uydurma müştərilər yazır, bir saniyə bir dəqiqə sayılır. Sayğac on dəqiqəyə çatır — və rəhbərin telefonuna xəbər gəlir.",
          "Справа живой пример: пишут выдуманные клиенты, одна секунда считается минутой. Счётчик доходит до десяти минут — и руководителю на телефон приходит сообщение.",
          "On the right is a live example: made-up customers write, and one second counts as a minute. The counter reaches ten minutes, and a message lands on the manager's phone."),
        do: async (p, l, h) => {
          await centre(p, tid("alert-example"));
          await h.sleep(400);
          await press(p, h, tid("example-again"));
          await h.holdUntil(0.75);
          await h.moveTo([tid("example-notice"), tid("example-phone")]);
        },
      },
      {
        voice: v(
          "Xəbərin kimə getdiyini siz seçirsiniz. Heç kimi seçməsəniz, bütün menecer və administratorlara gedir. Hər kəs yalnız özünə açıq olan səhifələr haqqında xəbər alır.",
          "Кому придёт сообщение, решаете вы. Если никого не выбрать, его получат все менеджеры и администраторы. Каждый узнаёт только о тех страницах, которые ему открыты.",
          "You choose who is told. If you choose nobody, every manager and administrator is. Each person hears only about the pages that are open to them."),
        do: async (p, l, h) => {
          await h.holdUntil(0.1);
          await press(p, h, `${tid("alert-person")}:has-text('Aynur')`);
          await h.holdUntil(0.55);
          await show(p, h, `${tid("alert-person")}:has-text('Rauf')`);
        },
      },
      {
        voice: v(
          "CRM-dəki bildiriş həmişə gəlir. «Telefona push və Telegram» işarələnibsə, xəbər telefona da gedir. Telegram-da onun «Götür» düyməsi var: bir toxunuşla yazışma əməkdaşın olur.",
          "Уведомление в системе приходит всегда. Если отмечено «Пуш на телефон и Telegram», оно придёт и на телефон. В Telegram у него есть кнопка: одно нажатие — и переписка ваша.",
          "The notification in the CRM always comes. With «Phone push and Telegram» ticked, it reaches the phone too. In Telegram it has a button: one tap, and the conversation is yours."),
        do: async (p, l, h) => {
          await h.holdUntil(0.3);
          await show(p, h, tid("alert-push"));
        },
      },
      {
        voice: v(
          "Bundan sonra da cavab yoxdursa, ikinci pillə işləyir: xəbər bir dəfə başqa adama gedir. Məsələn, iyirmi dəqiqə sonra Raufa.",
          "Если ответа нет и после этого, срабатывает вторая ступень: один раз сообщение уходит другому человеку. Например, через двадцать минут Рауфу.",
          "If there is still no answer, the second step works: one more message, to another person. For example, to Rauf, twenty minutes later."),
        do: async (p, l, h) => {
          await h.holdUntil(0.25);
          await press(p, h, tid("alert-second"));
          await waitFor(p, tid("alert-second-person"), 4000);
          await h.holdUntil(0.7);
          await choose(p, h, tid("alert-second-person"), { label: "Rauf Kərimli" });
        },
      },
      {
        voice: v(
          "Xəbər yalnız iş saatlarında da gələ bilər: gecə yazan müştərilər səhər bir bildirişdə toplanır. AI cavabı da cavab sayılır, amma AI «menecerə ötürürəm» yazıbsa, saat işləməyə davam edir.",
          "Сообщения могут приходить только в рабочие часы: кто написал ночью, утром соберутся в одном уведомлении. Ответ искусственного интеллекта — тоже ответ, но если он написал «передаю менеджеру», счётчик продолжает идти.",
          "Messages can come in business hours only: whoever wrote at night is gathered into one notification in the morning. The AI's reply counts as an answer, but if the AI said it is passing the customer to a manager, the clock keeps running."),
        do: async (p, l, h) => {
          await show(p, h, tid("alert-hours-work"));
          await h.holdUntil(0.5);
          await show(p, h, tid("alert-ai-yes"));
        },
      },
      {
        voice: v(
          "«Yadda saxla» basın. Bu andan sonra yazan müştərilər sayılır, köhnə yazışmalara görə xəbər gəlmir.",
          "Нажмите «Сохранить». Считаются клиенты, которые напишут после этой минуты, о старых переписках сообщений не будет.",
          "Press «Save». Customers who write from this minute on are counted; old conversations bring no messages."),
        do: async (p, l, h) => { await press(p, h, tid("alert-save")); },
      },
      {
        voice: v(
          "İndi baxaq. Murad on dörd dəqiqədir cavab gözləyir, və zəng işarəsində bildiriş var. Bildirişə basın — onun yazışması açılır.",
          "Посмотрим. Мурад ждёт ответа четырнадцать минут, и у колокольчика есть уведомление. Нажмите на него — откроется его переписка.",
          "Let's see. Murad has waited fourteen minutes, and the bell has a notification. Press it, and his conversation opens."),
        do: async (p, l, h) => {
          await h.holdUntil(0.3);
          await press(p, h, BELL);
          await h.holdUntil(0.75);
          await press(p, h, "[data-radix-popper-content-wrapper] div.cursor-pointer:has-text('Murad')");
          await waitFor(p, MESSAGE("1 otaqlı"));
        },
      },
      {
        voice: v(
          "Cavab yazın və göndərin. Müştəri cavab alan kimi sayğac dayanır: ikinci xəbər artıq getmir.",
          "Напишите ответ и отправьте. Как только клиент его получил, счётчик останавливается: второе сообщение уже не уйдёт.",
          "Write the answer and send it. As soon as the customer has it, the clock stops: the second message will not go."),
        do: async (p, l, h) => {
          await h.typeIn([REPLY], "Salam, Murad! Bəli, satılır. Sabah baxmaq istərdinizmi?", 0.55);
          await press(p, h, tid("inbox-send"));
        },
      },
    ],
  },

  // ── Susan müştərilər ─────────────────────────────────────────────────────
  "inbox-silent-customers": {
    route: REPLIES, title: v("Susan müştərilər", "Клиенты, которые замолчали", "Customers Who Went Silent"),
    posterAfterScene: 5,
    scenes: [
      {
        ready: tid("ar-tab-silent"),
        voice: v(
          "Siz cavab yazmısınız, müştəri isə susur. Sistem ona özü xatırlada bilər. «Avtomatik cavablar»da «Susan müştərilər» bölməsini açın.",
          "Вы ответили, а клиент молчит. Система может напомнить ему сама. В «Автоответах» откройте раздел «Молчащие клиенты».",
          "You answered, and the customer went silent. The system can remind them by itself. In «Auto-replies», open «Silent customers»."),
        do: async (p, l, h) => {
          await h.holdUntil(0.7);
          await press(p, h, tid("ar-tab-silent"));
          await waitFor(p, tid("follow-up-enabled"));
        },
      },
      {
        voice: v(
          "Qaydanı yandırın və kanalları seçin: WhatsApp və Instagram. Qayda bu andan sonra susan söhbətlərə işləyir, köhnə yazışmalara heç nə getmir.",
          "Включите правило и выберите каналы: WhatsApp и Instagram. Правило работает для разговоров, которые замолчат после этой минуты, в старые переписки ничего не уходит.",
          "Switch the rule on and choose the channels: WhatsApp and Instagram. It works for conversations that go silent from this minute on; nothing is sent into old ones."),
        do: async (p, l, h) => {
          await press(p, h, tid("follow-up-enabled"));
          await h.holdUntil(0.3);
          await press(p, h, tid("follow-up-channel-whatsapp"));
          await press(p, h, tid("follow-up-channel-instagram"));
        },
      },
      {
        voice: v(
          "«Addım əlavə et» basın. Birinci addım: cavab gəlməsə, üç saat sonra. Mətni öz sözlərinizlə yazın, müştərinin adını isə sistem özü qoyur.",
          "Нажмите «Добавить шаг». Первый шаг: если ответа нет — через три часа. Текст пишете своими словами, а имя клиента система подставит сама.",
          "Press «Add a step». The first step: no answer, three hours later. Write the text in your own words; the system puts in the customer's name."),
        do: async (p, l, h) => {
          await press(p, h, tid("follow-up-step-add"));
          await waitFor(p, STEP(1), 4000);
          await h.holdUntil(0.4);
          await show(p, h, inStep(1, "follow-up-step-n"));
          await h.holdUntil(0.7);
          await show(p, h, inStep(1, "follow-up-step-text"));
        },
      },
      {
        voice: v(
          "Yanında müştərinin nə görəcəyi göstərilir. «Cavab yazdı» seçin: müştəri yazan kimi xatırlatma dayanır, söhbəti siz davam etdirirsiniz.",
          "Рядом видно, что увидит клиент. Выберите «Ответил»: как только клиент написал, напоминания прекращаются, и разговор продолжаете вы.",
          "Beside it you see what the customer will see. Choose «Answered»: once the customer writes, the reminders stop, and you carry on the conversation."),
        do: async (p, l, h) => {
          await show(p, h, tid("follow-up-example-thread"));
          await h.holdUntil(0.4);
          await press(p, h, tid("follow-up-scenario-replied"));
          await h.holdUntil(0.92);
          await h.click([tid("follow-up-scenario-silent")]);
        },
      },
      {
        voice: v(
          "İkinci addım iki gün sonradır. Müştərinin mesajından iyirmi üç saat keçəndən sonra WhatsApp və Instagram adi mətni qəbul etmir. Bu, Meta-nın qaydasıdır, və burada iki çıxış yolu var.",
          "Второй шаг — через два дня. Когда от сообщения клиента прошло двадцать три часа, WhatsApp и Instagram обычный текст уже не принимают. Это правило компании Meta, и здесь есть два выхода.",
          "The second step is two days later. Once twenty-three hours have passed since the customer's message, WhatsApp and Instagram no longer take ordinary text. That is Meta's rule, and there are two ways out."),
        do: async (p, l, h) => {
          await press(p, h, tid("follow-up-step-add"));
          await waitFor(p, STEP(2), 4000);
          await show(p, h, inStep(2, "follow-up-step-n"));
          await h.fill([inStep(2, "follow-up-step-n")], "2");
          await h.holdUntil(0.6);
          await show(p, h, inStep(2, "follow-up-late"));
        },
      },
      {
        voice: v(
          "Birincisi, WhatsApp üçün təsdiqlənmiş ödənişli şablon. Mətni və bir mesajın təxmini qiyməti altında yazılıb. Bir müştəriyə otuz gündə ikidən çox belə mesaj getmir.",
          "Первый — одобренный платный шаблон для WhatsApp. Под ним стоят текст и примерная цена одного сообщения. Больше двух таких сообщений за тридцать дней один клиент не получит.",
          "The first is an approved, paid template for WhatsApp. Its text and the approximate price of one message are shown below it. One customer gets no more than two of these in thirty days."),
        do: async (p, l, h) => {
          await press(p, h, inStep(2, "follow-up-late-template"));
          await waitFor(p, inStep(2, "follow-up-late-template-name"), 4000);
          await choose(p, h, inStep(2, "follow-up-late-template-name"), "operator_reply");
          await h.holdUntil(0.5);
          await show(p, h, inStep(2, "follow-up-late-price"));
        },
      },
      {
        voice: v(
          "İkincisi, əməkdaşa tapşırıq. Instagram-da ödənişli şablon yoxdur, ona görə müştəriyə əməkdaş özü yazır və ya zəng edir. Tapşırığın kimə gedəcəyini aşağıda seçin.",
          "Второй — задача сотруднику. В Instagram платных шаблонов нет, поэтому клиенту пишет или звонит сам сотрудник. Кому уйдёт задача, выберите ниже.",
          "The second is a task for an employee. Instagram has no paid templates, so the employee writes or calls. Choose below who gets the task."),
        do: async (p, l, h) => {
          await press(p, h, inStep(2, "follow-up-late-task"));
          await h.holdUntil(0.7);
          await press(p, h, `${tid("follow-up-task-person")}:has-text('Rauf')`);
        },
      },
      {
        voice: v(
          "Xatırlatma nə vaxt dayanır? Müştəri yazanda, «maraqlı deyil» deyəndə, başqa kanalda yazanda və ya sövdələşmə bağlananda. Gecəyə düşən mesaj isə səhəri gözləyir.",
          "Когда напоминания останавливаются? Когда клиент написал, когда он ответил «не интересно», написал в другом канале или когда сделка закрыта. А сообщение, которое выпало на ночь, ждёт утра.",
          "When do the reminders stop? When the customer writes, says they are not interested, writes on another channel, or when the deal is closed. A message that falls at night waits for the morning."),
        do: async (p, l, h) => {
          await show(p, h, tid("follow-up-stop-otherChannel"));
          await h.holdUntil(0.45);
          await show(p, h, tid("follow-up-stop-deal"));
          await h.holdUntil(0.75);
          await show(p, h, tid("follow-up-hours-from"));
        },
      },
      {
        voice: v(
          "«Yadda saxla» basın. Qalanını sistem özü edir.",
          "Нажмите «Сохранить». Остальное система делает сама.",
          "Press «Save». The system does the rest."),
        do: async (p, l, h) => { await press(p, h, tid("follow-up-save")); },
      },
      {
        route: "/inbox", ready: CONVERSATION("Orxan Həsənov"),
        voice: v(
          "Söhbətdə belə görünür. Orxan üç saat susub, ona «Xatırlatma» gedib — və o, cavab yazıb: planları göndərin.",
          "Вот как это выглядит в переписке. Орхан молчал три часа, ему ушло напоминание — и он ответил: присылайте планы.",
          "This is how it looks in the conversation. Orkhan was silent for three hours, a reminder went out, and he answered: send the plans."),
        do: async (p, l, h) => {
          await press(p, h, CONVERSATION("Orxan Həsənov"));
          await waitFor(p, THREAD);
          await h.holdUntil(0.4);
          await show(p, h, MESSAGE("sualınız qaldısa"));
          await h.holdUntil(0.75);
          await show(p, h, MESSAGE("Bəli, göndərin"));
        },
      },
      {
        voice: v(
          "Sevinc iki gün susub. Ona adi mətn getmirdi, şablon isə gedib, və söhbət yenidən başlayıb.",
          "Севиндж молчала два дня. Обычный текст к ней уже не шёл, а шаблон ушёл, и разговор начался снова.",
          "Sevinj was silent for two days. Ordinary text could no longer reach her; the template did, and the conversation started again."),
        do: async (p, l, h) => {
          await press(p, h, CONVERSATION("Sevinc Rəhimova"));
          await h.holdUntil(0.45);
          await show(p, h, MESSAGE("Sorğunuzla bağlı"));
          await h.holdUntil(0.8);
          await show(p, h, MESSAGE("Hesablayın"));
        },
      },
      {
        route: `${REPLIES}?tab=silent`, ready: tid("follow-up-results"),
        voice: v(
          "«Nəticə»də son otuz gün: neçə müştəriyə xatırlatma gedib, neçəsi sonra yazıb, neçə tapşırıq verilib. Ödənişli şablonların təxmini xərci də buradadır.",
          "В «Итоге» — последние тридцать дней: скольким клиентам ушло напоминание, сколько написали после него, сколько задач получили сотрудники. Там же примерный расход на платные шаблоны.",
          "«Result» shows the last thirty days: how many customers were reminded, how many wrote afterwards, how many tasks employees got. The approximate cost of paid templates is there too."),
        do: async (p, l, h) => {
          await show(p, h, tid("follow-up-result-reminded"));
          await h.holdUntil(0.35);
          await show(p, h, tid("follow-up-result-answered"));
          await h.holdUntil(0.6);
          await show(p, h, tid("follow-up-result-tasks"));
          await h.holdUntil(0.78);
          await show(p, h, tid("follow-up-results-paid"));
        },
      },
    ],
  },

  // ── AI müştərini xatırlayır ──────────────────────────────────────────────
  "inbox-ai-memory": {
    route: AGENT, title: v("AI müştərini xatırlayır", "Искусственный интеллект помнит клиента", "AI Remembers the Customer"),
    posterAfterScene: 5,
    scenes: [
      {
        ready: tid("ai-memory-card"),
        voice: v(
          "Müştəri bir həftə sonra qayıdır və soruşur: «Qiymət necə idi?» AI əvvəlki söhbəti bilməsə, hər şeyi yenidən soruşacaq. «AI agent» səhifəsini açın.",
          "Клиент вернулся через неделю и спрашивает: «Какая была цена?» Если искусственный интеллект не знает прошлого разговора, он начнёт всё заново. Откройте страницу агента.",
          "A customer comes back a week later and asks: what was the price? If the AI does not know the earlier conversation, it starts from the beginning. Open the «AI agent» page."),
        do: async (p, l, h) => {
          await h.holdUntil(0.75);
          await show(p, h, tid("ai-memory-card"));
        },
      },
      {
        voice: v(
          "«AI müştərini xatırlayır» kartında nümunə var. Söndürülü olanda AI yalnız sonuncu mesajı görür və hansı qiymətdən söhbət getdiyini bilmir.",
          "В карточке памяти есть пример. Пока она выключена, искусственный интеллект видит только последнее сообщение и не знает, о какой цене шла речь.",
          "The card «The AI remembers the customer» has an example. While it is off, the AI sees only the last message and does not know which price is meant."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await show(p, h, tid("ai-memory-example")); },
      },
      {
        voice: v(
          "Yandırın — dərhal yadda saxlanılır. İndi AI bütün yazışmanı oxuyur: bir həftə əvvəlkini də, əməkdaşlarınızın yazdıqlarını da. Bu, bütün kanallara aiddir.",
          "Включите — сохраняется сразу. Теперь он читает всю переписку: и то, что было неделю назад, и то, что писали ваши сотрудники. Это относится ко всем каналам.",
          "Switch it on: it is saved at once. Now the AI reads the whole conversation, last week's part and what your employees wrote. This applies to every channel."),
        do: async (p, l, h) => {
          await press(p, h, `${tid("ai-memory-card")} button[role='switch']`);
          await h.holdUntil(0.5);
          await show(p, h, tid("ai-memory-example-sum"));
        },
      },
      {
        route: "/inbox", ready: CONVERSATION("Elçin Quliyev"),
        voice: v(
          "Məsələn, Elçin. Bir həftə əvvəl mənzili Raufla danışıb, və Rauf ona qiymət yazıb: yüz yetmiş iki min manat.",
          "Например, Эльчин. Неделю назад он обсуждал квартиру с Рауфом, и Рауф написал ему цену: сто семьдесят две тысячи манатов.",
          "Take Elchin. A week ago he discussed a flat with Rauf, and Rauf wrote him the price: one hundred and seventy-two thousand manats."),
        do: async (p, l, h) => {
          await press(p, h, CONVERSATION("Elçin Quliyev"));
          await waitFor(p, THREAD);
          await h.holdUntil(0.6);
          await show(p, h, MESSAGE("Sizin üçün 172 000"));
        },
      },
      {
        voice: v(
          "Bu gün Elçin yenə yazıb, və ona AI cavab verib. AI mənzili də, Raufun yazdığı qiyməti də xatırlayır, yenidən tanış olmur.",
          "Сегодня Эльчин написал снова, и ему ответил искусственный интеллект. Он помнит и квартиру, и цену, которую написал Рауф, и не знакомится заново.",
          "Today Elchin wrote again, and the AI answered. It remembers both the flat and the price Rauf wrote, and does not start from the beginning."),
        do: async (p, l, h) => {
          await show(p, h, MESSAGE("Qiymət necə idi"));
          await h.holdUntil(0.45);
          await show(p, h, LAST_MESSAGE);
        },
      },
      {
        voice: v(
          "Qiymətdə qayda sadədir. Əməkdaşın yazdığını AI təkrarlaya bilər. Müştərinin dediyi və ya AI-ın özünün əvvəl yazdığı qiymət isə fakt sayılmır: onu AI yalnız sizin biliklərinizdən götürür.",
          "С ценой правило простое. Цену, которую написал сотрудник, можно повторить. А та, что назвал клиент или раньше назвал сам искусственный интеллект, фактом не считается: её он берёт только из ваших знаний.",
          "The rule about prices is simple. The AI may repeat a price an employee wrote. A price the customer named, or the AI itself named earlier, is not a fact: the AI takes prices only from your knowledge."),
        do: async (p, l, h) => {
          await show(p, h, MESSAGE("Sizin üçün 172 000"));
          await h.holdUntil(0.5);
          await show(p, h, MESSAGE("Büdcəm 175 000"));
        },
      },
      {
        voice: v(
          "AI-ın nə xatırladığını siz də görürsünüz. Müştəri kartında «AI nəyi xatırlayır» var: əvvəlki söhbətin xülasəsi və CRM-dən gördükləri — açıq sövdələşmə, planlaşdırılmış tapşırıq.",
          "Что он помнит, видно и вам. В карточке клиента есть раздел о памяти: краткий пересказ прошлого разговора и то, что видно из системы, — открытая сделка, запланированная задача.",
          "You can see what the AI remembers. The customer's card has «What the AI remembers»: a summary of the earlier conversation, and what it sees in the CRM, an open deal and a planned task."),
        do: async (p, l, h) => {
          if (!(await visible(p, tid("inbox-contact-panel")))) await press(p, h, tid("inbox-contact-panel-toggle"));
          await waitFor(p, tid("inbox-panel-ai-memory"));
          await h.holdUntil(0.4);
          await show(p, h, tid("ai-memory-summary"));
          await h.holdUntil(0.72);
          await show(p, h, tid("ai-memory-crm"));
        },
      },
      {
        voice: v(
          "Müştəri «məni unudun» desə, «Yaddaşı sil» basın. AI bu günə qədər yazılanları daha oxumayacaq. Yazışmanın özü və CRM-dəki məlumat yerində qalır.",
          "Если клиент просит забыть его, нажмите «Стереть память». Всё, что было написано до этой минуты, искусственный интеллект больше не прочтёт. Сама переписка и данные в системе остаются.",
          "If a customer asks to be forgotten, press «Erase memory». The AI will no longer read anything written before this minute. The conversation itself and the data in the CRM stay."),
        do: async (p, l, h) => {
          await press(p, h, tid("ai-memory-forget"));
          await h.holdUntil(0.6);
          await press(p, h, "[role='dialog'] button >> nth=-1");
          await h.holdUntil(0.85);
          await show(p, h, tid("ai-memory-forgotten"));
        },
      },
      {
        route: AGENT, ready: tid("ai-memory-card"),
        voice: v(
          "Bir şeyi nəzərə alın: AI daha çox oxuduğu üçün hər cavab bir qədər baha başa gəlir. Xərci «AI və xərclər» bölməsində görəcəksiniz.",
          "Учтите одно: читает он больше, поэтому каждый ответ стоит немного дороже. Расход видно в разделе расходов на искусственный интеллект.",
          "Keep one thing in mind: the AI reads more, so each answer costs a little more. You will see the cost under «AI and spend»."),
        do: async (p, l, h) => { await h.holdUntil(0.25); await show(p, h, `${tid("ai-memory-card")} p:has-text('${{ az: "baha başa gəlir", ru: "дороже", en: "costs" }[l]}')`); },
      },
    ],
  },
};
