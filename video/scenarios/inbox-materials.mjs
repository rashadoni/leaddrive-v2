/**
 * «Materiallar» — the files a company sends to customers (owner 2026-12-23: «потом покажешь мне видеогайдом как
 * теперь работает»).
 *
 * Recorded on a stand with an invented developer (scripts/help-video/inbox-materials-film-seed.ts). The library is
 * the application's own, the picture is really made lighter and uploaded in the take, and what the film ends with —
 * the catalogue under the bot's words — was sent by the application, not drawn. Seed again before every take: it
 * adds a material, answers Aysel and saves the rule. FILM_FILES_DIR — the folder the seed put the picture in.
 */
import { join } from "node:path";

const tid = (id) => `[data-testid='${id}']`;
const waitFor = (p, selector, ms = 12000) => p.locator(selector).first().waitFor({ state: "visible", timeout: ms }).catch(() => {});
const visible = (p, selector) => p.locator(selector).first().isVisible().catch(() => false);
const centre = (p, selector) => p.locator(selector).first().evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" }), null, { timeout: 4000 }).catch(() => {});
const missing = (selector) => console.log(`    ! not on the screen: ${selector}`);
const press = async (p, h, selector) => {
  await centre(p, selector); await h.sleep(500);
  if (await visible(p, selector)) await h.click([selector]); else missing(selector);
};
const show = async (p, h, selector) => {
  await centre(p, selector); await h.sleep(500);
  if (await visible(p, selector)) await h.moveTo([selector]); else missing(selector);
};
const v = (az, ru, en) => ({ az, ru, en });

const LIBRARY = "/inbox/materials";
const TILE = (l, names) => `${tid("materials-grid")} button:has-text('${names[l]}')`;
const PICK = (l, names) => `${tid("material-picker")} button:has-text('${names[l]}')`;
const PLAN = v("3 otaqlı mənzilin planı", "План трёхкомнатной квартиры", "Plan of the 3-room flat");
const CATALOGUE = v("Layihənin kataloqu", "Каталог проекта", "Project catalogue");
const CONVERSATION = (name) => `${tid("inbox-conversation-list")} [role='button']:has-text('${name}')`;
const REPLY = `${tid("inbox-reply-box")} textarea, textarea${tid("inbox-reply-box")}, ${tid("inbox-composer")} textarea`;
const LAST_MESSAGE = `${tid("inbox-message-row")} >> nth=-1`;
const RULE_EDIT = `${tid("ar-rule-0")} button >> nth=3`;

export default {
  "inbox-materials": {
    route: LIBRARY, title: v("Materiallar", "Материалы", "Materials"),
    posterAfterScene: 2,
    scenes: [
      {
        ready: TILE("az", v("PDF", "PDF", "PDF")),
        voice: v(
          "Müştərilər hər gün eyni şeyləri istəyir: plan, kataloq, video. İndi bu fayllar bir yerdədir — «Omni-Channel» menyusunda, «Materiallar» bölməsində.",
          "Клиенты каждый день просят одно и то же: план, каталог, видео. Теперь эти файлы лежат в одном месте — в меню Omni-Channel, в разделе «Материалы».",
          "Customers ask for the same things every day: a plan, a catalogue, a video. Now these files are in one place, in the Omni-Channel menu, under «Materials»."),
        do: async (p, l, h) => {
          await h.holdUntil(0.4);
          await show(p, h, TILE(l, PLAN));
        },
      },
      {
        voice: v(
          "Faylı açın. Hansı kanala getdiyi və niyə getmədiyi yazılıb. Bu kataloq otuz səkkiz meqabaytdır: WhatsApp və Telegram onu qəbul edir, Instagram və Messenger isə yox.",
          "Откройте файл. Здесь написано, в какой канал он уйдёт и почему нет. Этот каталог весит тридцать восемь мегабайт: WhatsApp и Telegram его принимают, а Instagram и Messenger нет.",
          "Open a file. It says which channel the file goes to, and why not. This catalogue is thirty-eight megabytes: WhatsApp and Telegram take it, Instagram and Messenger do not."),
        do: async (p, l, h) => {
          await press(p, h, TILE(l, CATALOGUE));
          await waitFor(p, tid("material-channels"));
          await h.holdUntil(0.45);
          await show(p, h, `${tid("material-channels")} li >> nth=0`);
          await h.holdUntil(0.78);
          await show(p, h, `${tid("material-channels")} li >> nth=1`);
        },
      },
      {
        voice: v(
          "Yeni fayl üçün «Material əlavə et» basın və faylı seçin. Şəkil çox ağırdırsa, CRM onu özü kiçildir ki, bütün kanallara getsin.",
          "Чтобы добавить файл, нажмите «Добавить материал» и выберите его. Если картинка слишком тяжёлая, система сама уменьшит её, чтобы она ушла во все каналы.",
          "To add a file, press «Add material» and choose it. If a picture is too heavy, the CRM makes it lighter by itself, so that it goes to every channel."),
        do: async (p, l, h) => {
          p.once("filechooser", (chooser) => chooser.setFiles(join(process.env.FILM_FILES_DIR ?? ".", "binanin-sekli.png")).catch(() => missing("the film's picture")));
          await press(p, h, tid("material-new"));
          await waitFor(p, tid("material-drop"));
          await h.holdUntil(0.35);
          await press(p, h, tid("material-drop"));
          await waitFor(p, "#material-name");
          await h.holdUntil(0.75);
          await show(p, h, `${tid("material-panel")} p.bg-emerald-50`);
        },
      },
      {
        voice: v(
          "Ad yazın — müştəri də onu görür. Sonra bir cümlə: bu fayl nə vaxt göndərilsin. Əməkdaşlar faylı bu sözlərlə tapır.",
          "Напишите название — его увидит и клиент. Затем одну фразу: когда этот файл отправлять. По этим словам его находят сотрудники.",
          "Write a name: the customer sees it too. Then one phrase: when to send this file. Your team finds it by these words."),
        do: async (p, l, h) => {
          await h.typeIn(["#material-name"], v("Binanın şəkli", "Фото дома", "Photo of the building")[l], 0.35);
          await h.holdUntil(0.42);
          await h.typeIn(["#material-when"], v("Binanın şəklini istəyəndə", "Когда просят фото дома", "When they ask for a photo of the building")[l], 0.85);
        },
      },
      {
        voice: v(
          "«Yadda saxla» basın — fayl siyahıdadır. Materialları yalnız administrator əlavə edir və silir, göndərmək isə hamıya açıqdır.",
          "Нажмите «Сохранить» — файл в списке. Добавляет и удаляет материалы только администратор, а отправлять могут все.",
          "Press «Save», and the file is in the list. Only an administrator adds and deletes materials; everybody can send them."),
        do: async (p, l, h) => {
          await press(p, h, tid("material-save"));
          await waitFor(p, tid("material-delete"));
          await h.holdUntil(0.55);
          await show(p, h, `${tid("materials-grid")} button >> nth=1`);
        },
      },
      {
        route: "/inbox", ready: CONVERSATION("Aysel Məmmədova"),
        voice: v(
          "İndi yazışmaya baxaq. Müştəri üç otaqlı mənzilin planını istəyir. Cavab xanasının altında «Materiallar» düyməsini basın və planı seçin.",
          "Теперь переписка. Клиентка просит план трёхкомнатной квартиры. Под полем ответа нажмите «Материалы» и выберите план.",
          "Now a conversation. The customer asks for the plan of a three-room flat. Under the reply field, press «Materials» and choose the plan."),
        do: async (p, l, h) => {
          await press(p, h, CONVERSATION("Aysel Məmmədova"));
          await waitFor(p, tid("inbox-materials-open"));
          await h.holdUntil(0.55);
          await press(p, h, tid("inbox-materials-open"));
          await waitFor(p, tid("material-picker"));
          await h.holdUntil(0.88);
          await press(p, h, PICK(l, PLAN));
        },
      },
      {
        voice: v(
          "Bir söz yazın və göndərin. Plan müştəriyə mətnlə birlikdə gedir — onu kompüterdə axtarmaq lazım deyil.",
          "Напишите пару слов и отправьте. План уходит клиентке вместе с текстом, искать его на компьютере не нужно.",
          "Write a word and send it. The plan goes to the customer together with the text, and nobody has to look for it on a computer."),
        do: async (p, l, h) => {
          await h.typeIn([REPLY], "Buyurun, 3 otaqlının planı. Baxışa gəlmək istərdinizmi?", 0.4);
          await press(p, h, tid("inbox-send"));
          await h.holdUntil(0.75);
          await show(p, h, LAST_MESSAGE);
        },
      },
      {
        route: "/inbox/chatbot-rules", ready: tid("ar-rule-0"),
        voice: v(
          "Faylı bot da göndərə bilər. «Avtomatik cavablar» bölməsində qaydanı açın: müştəri «kataloq» yazanda bot dərhal cavab verir.",
          "Файл может отправить и бот. В разделе «Автоответы» откройте правило: когда клиент пишет слово «каталог», бот отвечает сразу.",
          "The bot can send a file too. In «Auto-replies», open a rule: when a customer writes the word «catalogue», the bot answers at once."),
        do: async (p, l, h) => {
          await h.holdUntil(0.35);
          await show(p, h, tid("ar-rule-0"));
          await h.holdUntil(0.6);
          await press(p, h, RULE_EDIT);
          await waitFor(p, tid("ar-files"));
        },
      },
      {
        voice: v(
          "«Cavabla gedən fayllar» hissəsində kataloqu əlavə edin. Ən çox üç fayl olar. Instagram və Messenger bu kataloqu götürmür: orada yalnız mətn gedəcək, və bu, dərhal yazılır.",
          "В части «Файлы вместе с ответом» добавьте каталог. Можно до трёх файлов. Instagram и Messenger этот каталог не принимают: туда уйдёт только текст, и об этом сразу написано.",
          "Under «Files sent with the reply», add the catalogue. Three files at most. Instagram and Messenger do not take this catalogue: only the text goes there, and it says so at once."),
        do: async (p, l, h) => {
          await press(p, h, tid("ar-add-file"));
          await waitFor(p, tid("material-picker"));
          await h.holdUntil(0.3);
          await press(p, h, PICK(l, CATALOGUE));
          await h.sleep(300);
          await press(p, h, tid("ar-add-file"));
          await h.holdUntil(0.7);
          await show(p, h, tid("material-chosen"));
        },
      },
      {
        voice: v(
          "Sağda müştərinin nə görəcəyi göstərilir: əvvəl mətn, sonra fayl. Qaydanı yadda saxlayın.",
          "Справа видно, что получит клиент: сначала текст, потом файл. Сохраните правило.",
          "On the right you see what the customer gets: first the text, then the file. Save the rule."),
        do: async (p, l, h) => {
          await show(p, h, tid("ar-preview"));
          await h.holdUntil(0.65);
          await press(p, h, tid("ar-save"));
        },
      },
      {
        route: "/inbox", ready: CONVERSATION("Samir Quliyev"),
        voice: v(
          "Nəticə belədir. Samir kataloqu soruşub, bot isə ona özü cavab yazıb və kataloqu göndərib. Fayl çatmasa, yazışmada qırmızı görünür və komandaya bildiriş gəlir.",
          "Вот результат. Самир спросил про каталог, а бот сам ответил ему и прислал файл. Если файл не дошёл, в переписке это видно красным, и команда получает уведомление.",
          "Here is the result. The customer asked for the catalogue, and the bot answered and sent the file by itself. If a file does not arrive, the conversation shows it in red, and the team is notified."),
        do: async (p, l, h) => {
          await press(p, h, CONVERSATION("Samir Quliyev"));
          await waitFor(p, tid("inbox-thread-messages"));
          await h.holdUntil(0.4);
          await show(p, h, LAST_MESSAGE);
        },
      },
    ],
  },
};
