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
        voice: v("Müştəri yazıb, cavab isə yoxdur. Rəhbər bunu vaxtında bilməlidir. «Gələnlər analitikası» səhifəsində «Xəbərdarlıq qur» düyməsini basın."),
        do: async (p, l, h) => {
          await h.holdUntil(0.35);
          await show(p, h, tid("alert-callout"));
          await h.holdUntil(0.75);
          await press(p, h, `${tid("alert-callout")} a`);
          await waitFor(p, tid("alert-enabled"));
        },
      },
      {
        voice: v("Xəbərdarlığı yandırın və neçə dəqiqə gözləyəcəyini seçin. Altında öz rəqəminiz yazılıb: son yeddi gündə söhbətlərin neçə faizi bundan gec cavab alıb."),
        do: async (p, l, h) => {
          await press(p, h, tid("alert-enabled"));
          await h.holdUntil(0.4);
          await press(p, h, "main button:has-text('10 dəq')");
          await h.holdUntil(0.62);
          await show(p, h, tid("alert-stat"));
        },
      },
      {
        voice: v("Sağda canlı nümunə var: uydurma müştərilər yazır, bir saniyə bir dəqiqə sayılır. Sayğac on dəqiqəyə çatır — və rəhbərin telefonuna xəbər gəlir."),
        do: async (p, l, h) => {
          await centre(p, tid("alert-example"));
          await h.sleep(400);
          await press(p, h, tid("example-again"));
          await h.holdUntil(0.75);
          await h.moveTo([tid("example-notice"), tid("example-phone")]);
        },
      },
      {
        voice: v("Xəbərin kimə getdiyini siz seçirsiniz. Heç kimi seçməsəniz, bütün menecer və administratorlara gedir. Hər kəs yalnız ona açıq olan səhifələr haqqında xəbər alır."),
        do: async (p, l, h) => {
          await h.holdUntil(0.1);
          await press(p, h, `${tid("alert-person")}:has-text('Aynur')`);
          await h.holdUntil(0.55);
          await show(p, h, `${tid("alert-person")}:has-text('Rauf')`);
        },
      },
      {
        voice: v("CRM-dəki bildiriş həmişə gəlir. «Telefona push və Telegram» işarələnibsə, xəbər telefona da gedir. Telegram-da onun «Götür» düyməsi var: bir toxunuşla yazışma əməkdaşın olur."),
        do: async (p, l, h) => {
          await h.holdUntil(0.3);
          await show(p, h, tid("alert-push"));
        },
      },
      {
        voice: v("Bundan sonra da cavab yoxdursa, ikinci pillə işləyir: xəbər bir dəfə başqa adama gedir. Məsələn, iyirmi dəqiqə sonra Raufa."),
        do: async (p, l, h) => {
          await h.holdUntil(0.25);
          await press(p, h, tid("alert-second"));
          await waitFor(p, tid("alert-second-person"), 4000);
          await h.holdUntil(0.7);
          await choose(p, h, tid("alert-second-person"), { label: "Rauf Kərimli" });
        },
      },
      {
        voice: v("Xəbər yalnız iş saatlarında da gələ bilər: gecə yazan müştərilər səhər bir bildirişdə toplanır. AI cavabı da cavab sayılır, amma AI «menecerə ötürürəm» yazıbsa, saat işləməyə davam edir."),
        do: async (p, l, h) => {
          await show(p, h, tid("alert-hours-work"));
          await h.holdUntil(0.5);
          await show(p, h, tid("alert-ai-yes"));
        },
      },
      {
        voice: v("«Yadda saxla» basın. Bu andan sonra yazan müştərilər sayılır, köhnə yazışmalara görə xəbər gəlmir."),
        do: async (p, l, h) => { await press(p, h, tid("alert-save")); },
      },
      {
        voice: v("İndi baxaq. Murad on dörd dəqiqədir cavab gözləyir, və zəng işarəsində bildiriş var. Bildirişə basın — onun yazışması açılır."),
        do: async (p, l, h) => {
          await h.holdUntil(0.3);
          await press(p, h, BELL);
          await h.holdUntil(0.75);
          await press(p, h, "[data-radix-popper-content-wrapper] div.cursor-pointer:has-text('14 dəq cavabsızdır')");
          await waitFor(p, MESSAGE("1 otaqlı"));
        },
      },
      {
        voice: v("Cavab yazın və göndərin. Müştəri cavab alan kimi sayğac dayanır: ikinci xəbər artıq getmir."),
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
        voice: v("Siz cavab yazmısınız, müştəri isə susur. Sistem ona özü xatırlada bilər. «Avtomatik cavablar»da «Susan müştərilər» bölməsini açın."),
        do: async (p, l, h) => {
          await h.holdUntil(0.7);
          await press(p, h, tid("ar-tab-silent"));
          await waitFor(p, tid("follow-up-enabled"));
        },
      },
      {
        voice: v("Qaydanı yandırın və kanalları seçin: WhatsApp və Instagram. Qayda bu andan sonra susan söhbətlərə işləyir, köhnə yazışmalara heç nə getmir."),
        do: async (p, l, h) => {
          await press(p, h, tid("follow-up-enabled"));
          await h.holdUntil(0.3);
          await press(p, h, tid("follow-up-channel-whatsapp"));
          await press(p, h, tid("follow-up-channel-instagram"));
        },
      },
      {
        voice: v("«Addım əlavə et» basın. Birinci addım: cavab gəlməsə, üç saat sonra. Mətni öz sözlərinizlə yazın, müştərinin adını isə sistem özü qoyur."),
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
        voice: v("Yanında müştərinin nə görəcəyi göstərilir. «Cavab yazdı» seçin: müştəri yazan kimi xatırlatma dayanır, söhbəti siz davam etdirirsiniz."),
        do: async (p, l, h) => {
          await show(p, h, tid("follow-up-example-thread"));
          await h.holdUntil(0.4);
          await press(p, h, tid("follow-up-scenario-replied"));
          await h.holdUntil(0.92);
          await h.click([tid("follow-up-scenario-silent")]);
        },
      },
      {
        voice: v("İkinci addım iki gün sonradır. Müştərinin mesajından iyirmi üç saat keçəndən sonra WhatsApp və Instagram adi mətni qəbul etmir. Bu, Meta-nın qaydasıdır, və burada iki çıxış yolu var."),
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
        voice: v("Birincisi, WhatsApp üçün təsdiqlənmiş ödənişli şablon. Mətni və bir mesajın təxmini qiyməti altında yazılıb. Bir müştəriyə otuz gündə ikidən çox belə mesaj getmir."),
        do: async (p, l, h) => {
          await press(p, h, inStep(2, "follow-up-late-template"));
          await waitFor(p, inStep(2, "follow-up-late-template-name"), 4000);
          await choose(p, h, inStep(2, "follow-up-late-template-name"), "operator_reply");
          await h.holdUntil(0.5);
          await show(p, h, inStep(2, "follow-up-late-price"));
        },
      },
      {
        voice: v("İkincisi, əməkdaşa tapşırıq. Instagram-da ödənişli şablon yoxdur, ona görə müştəriyə əməkdaş özü yazır və ya zəng edir. Tapşırığın kimə gedəcəyini aşağıda seçin."),
        do: async (p, l, h) => {
          await press(p, h, inStep(2, "follow-up-late-task"));
          await h.holdUntil(0.7);
          await press(p, h, `${tid("follow-up-task-person")}:has-text('Rauf')`);
        },
      },
      {
        voice: v("Xatırlatma nə vaxt dayanır? Müştəri yazanda, «maraqlı deyil» deyəndə, başqa kanalda yazanda və ya sövdələşmə bağlananda. Gecəyə düşən mesaj isə səhəri gözləyir."),
        do: async (p, l, h) => {
          await show(p, h, tid("follow-up-stop-otherChannel"));
          await h.holdUntil(0.45);
          await show(p, h, tid("follow-up-stop-deal"));
          await h.holdUntil(0.75);
          await show(p, h, tid("follow-up-hours-from"));
        },
      },
      {
        voice: v("«Yadda saxla» basın. Qalanını sistem özü edir."),
        do: async (p, l, h) => { await press(p, h, tid("follow-up-save")); },
      },
      {
        route: "/inbox", ready: CONVERSATION("Orxan Həsənov"),
        voice: v("Söhbətdə belə görünür. Orxan üç saat susub, ona «Xatırlatma» gedib — və o, cavab yazıb: planları göndərin."),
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
        voice: v("Sevinc iki gün susub. Ona adi mətn getmirdi, şablon isə gedib, və söhbət yenidən başlayıb."),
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
        voice: v("«Nəticə»də son otuz gün: neçə müştəriyə xatırlatma gedib, neçəsi sonra yazıb, neçə tapşırıq verilib. Ödənişli şablonların təxmini xərci də buradadır."),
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
        voice: v("Müştəri bir həftə sonra qayıdır və soruşur: «Qiymət necə idi?» AI əvvəlki söhbəti bilməsə, hər şeyi yenidən soruşacaq. «AI agent» səhifəsini açın."),
        do: async (p, l, h) => {
          await h.holdUntil(0.75);
          await show(p, h, tid("ai-memory-card"));
        },
      },
      {
        voice: v("«AI müştərini xatırlayır» kartında nümunə var. Söndürülü olanda AI yalnız sonuncu mesajı görür və hansı qiymətdən söhbət getdiyini bilmir."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await show(p, h, tid("ai-memory-example")); },
      },
      {
        voice: v("Yandırın — dərhal yadda saxlanılır. İndi AI bütün yazışmanı oxuyur: bir həftə əvvəlkini də, əməkdaşlarınızın yazdıqlarını da. Bu, bütün kanallara aiddir."),
        do: async (p, l, h) => {
          await press(p, h, `${tid("ai-memory-card")} button[role='switch']`);
          await h.holdUntil(0.5);
          await show(p, h, tid("ai-memory-example-sum"));
        },
      },
      {
        route: "/inbox", ready: CONVERSATION("Elçin Quliyev"),
        voice: v("Məsələn, Elçin. Bir həftə əvvəl mənzili Raufla danışıb, və Rauf ona qiymət yazıb: yüz yetmiş iki min manat."),
        do: async (p, l, h) => {
          await press(p, h, CONVERSATION("Elçin Quliyev"));
          await waitFor(p, THREAD);
          await h.holdUntil(0.6);
          await show(p, h, MESSAGE("Sizin üçün 172 000"));
        },
      },
      {
        voice: v("Bu gün Elçin yenə yazıb, və ona AI cavab verib. AI mənzili də, Raufun yazdığı qiyməti də xatırlayır, yenidən tanış olmur."),
        do: async (p, l, h) => {
          await show(p, h, MESSAGE("Qiymət necə idi"));
          await h.holdUntil(0.45);
          await show(p, h, LAST_MESSAGE);
        },
      },
      {
        voice: v("Qiymətdə qayda sadədir. Əməkdaşın yazdığını AI təkrarlaya bilər. Müştərinin dediyi və ya AI-ın özünün əvvəl yazdığı qiymət isə fakt sayılmır: onu AI yalnız sizin biliklərinizdən götürür."),
        do: async (p, l, h) => {
          await show(p, h, MESSAGE("Sizin üçün 172 000"));
          await h.holdUntil(0.5);
          await show(p, h, MESSAGE("Büdcəm 175 000"));
        },
      },
      {
        voice: v("AI-ın nə xatırladığını siz də görürsünüz. Müştəri kartında «AI nəyi xatırlayır» var: əvvəlki söhbətin xülasəsi və CRM-dən gördükləri — açıq sövdələşmə, planlaşdırılmış tapşırıq."),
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
        voice: v("Müştəri «məni unudun» desə, «Yaddaşı sil» basın. AI bu günə qədər yazılanları daha oxumayacaq. Yazışmanın özü və CRM-dəki məlumat yerində qalır."),
        do: async (p, l, h) => {
          await press(p, h, tid("ai-memory-forget"));
          await h.holdUntil(0.6);
          await press(p, h, "[role='dialog'] button:has-text('Yaddaşı sil')");
          await h.holdUntil(0.85);
          await show(p, h, tid("ai-memory-forgotten"));
        },
      },
      {
        route: AGENT, ready: tid("ai-memory-card"),
        voice: v("Bir şeyi nəzərə alın: AI daha çox oxuduğu üçün hər cavab bir qədər baha başa gəlir. Xərci «AI və xərclər» bölməsində görəcəksiniz."),
        do: async (p, l, h) => { await h.holdUntil(0.25); await show(p, h, `${tid("ai-memory-card")} p:has-text('baha başa gəlir')`); },
      },
    ],
  },
};
