/**
 * «Sosial Monitorinq» (owner 2026-12-26: «Давай» to films of the new screens): five films, one for each section. Recorded on
 * a stand with a made-up maker of tea and sweets (scripts/help-video/social-monitoring-film-seed.ts), nothing sent or searched
 * outside (social-monitoring-film-net.cjs). Azerbaijani first; the other languages are written when they are filmed.
 *
 * Every press is really done: a post is answered, a task given, a brand saved. Seed again before every film.
 */
import { lift, press, show, waitFor, write } from "./events-surveys.mjs";

const T = (id) => `main [data-testid='${id}']`;
const view = (name) => `/social-monitoring?scope=all&view=${name}`;
const az = (text) => ({ az: text });
const CARD = `${T("finding")} >> nth=0`;

export default {
  // ── 1. Panel ─────────────────────────────────
  "social-monitoring": {
    route: view("overview"), title: { az: "Sosial Monitorinq: Panel", ru: "Соцмониторинг: Панель", en: "Social Monitoring: Panel" },
    scenes: [
      {
        ready: T("panel-step"),
        voice: az("Bu səhifə brendiniz haqqında nə yazıldığını göstərir. Ən yuxarıda əsas addım durur: qərar gözləyən narazı yazı."),
        do: async (p, l, h) => { await h.holdUntil(0.4); await h.moveTo([`${T("panel-step")} h2`]); },
      },
      {
        voice: az("Sağda insanların nə düşündüyü yazılıb: narazılar, neytral yazılar və razı qalanlar. Aşağıdakı cümlə narazıları əvvəlki yeddi günlə müqayisə edir."),
        do: async (p, l, h) => { await h.holdUntil(0.15); await h.moveTo([T("tone-bad")]); await h.holdUntil(0.45); await h.moveTo([T("tone-good")]); await h.holdUntil(0.65); await h.moveTo([T("panel-before")]); },
      },
      {
        voice: az("Sarı zolaq harada axtarılmadığını deyir. Orada yazı görünməməsi heç nə yazılmayıb demək deyil."),
        do: async (p, l, h) => { await show(p, h, T("panel-silent")); },
      },
      {
        voice: az("«Harada yazırlar» hissəsində hər yerin öz rəqəmi var: neçə yazı tapılıb və neçəsi narazıdır."),
        do: async (p, l, h) => { await show(p, h, T("place-instagram")); await h.holdUntil(0.6); await h.moveTo([T("place-tiktok")]); },
      },
      {
        voice: az("Sütunlar günləri göstərir, qırmızı hissə narazılardır. Yanında narazıların ən çox təkrar etdiyi sözlər durur."),
        do: async (p, l, h) => { await lift(p, h, `main h2:has-text("Günlər üzrə")`); await h.moveTo([`${T("panel-day")} >> nth=-1`]); await h.holdUntil(0.6); await h.moveTo([`${T("panel-topic")} >> nth=0`]); },
      },
      {
        voice: az("İstənilən rəqəmə və ya sözə basın. Məhz həmin yazılar açılacaq."),
        do: async (p, l, h) => { await h.holdUntil(0.35); await press(p, h, `${T("panel-topic")} >> nth=0`); await waitFor(p, T("findings-filter")); },
      },
    ],
  },

  // ── 2. Tapıntılar ─────────────────────────────────
  "social-monitoring-findings": {
    route: view("mentions"), title: { az: "Tapıntılar: yazıya qərar vermək", ru: "Находки: что делать с записью", en: "Findings: Decide on a Post" },
    scenes: [
      {
        ready: CARD,
        voice: az("Tapılan yazılar burada toplanır. Əvvəlcə baxılmamışlar görünür, narazılar ən yuxarıdadır. Hər bölmənin yanında yazıların sayı var."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.moveTo([T("shelf-new")]); await h.holdUntil(0.75); await h.moveTo([T("shelf-done")]); },
      },
      {
        voice: az("Hər yazıda kimin, harada və nə vaxt yazdığı göstərilir. Brendinizin adı mətndə rənglənir."),
        do: async (p, l, h) => { await show(p, h, `${CARD} >> [data-testid='finding-text']`); },
      },
      {
        voice: az("«Qərar ver» düyməsini basın. Cavab hazırlamaq, tapşırıq vermək və ya yazını dəstəyə ötürmək olar."),
        do: async (p, l, h) => { await press(p, h, `${CARD} >> [data-testid='finding-toggle']`); await h.holdUntil(0.45); await h.moveTo([T("act-reply")]); await h.holdUntil(0.65); await h.moveTo([T("act-task")]); await h.holdUntil(0.82); await h.moveTo([T("act-ticket")]); },
      },
      {
        voice: az("«Cavab hazırla» basın: mətni süni intellekt yazır. Onu düzəldin, kopyalayın və paylaşımın altında özünüz göndərin. Proqram özü heç nə yazmır."),
        do: async (p, l, h) => { await press(p, h, T("act-reply")); await waitFor(p, `${T("reply-done")}:enabled`); await h.holdUntil(0.4); await show(p, h, T("reply-text")); },
      },
      {
        voice: az("Cavabı göndərəndən sonra «Cavab yazdım» basın. Yazı baxılmışlar bölməsinə keçir."),
        do: async (p, l, h) => { await h.holdUntil(0.25); await press(p, h, T("reply-done")); await h.holdUntil(0.75); await h.moveTo([T("shelf-done")]); },
      },
      {
        voice: az("Növbəti yazını həmkarımıza tapşıraq. «Tapşırıq ver» basın və adı seçin. İş bitənə qədər yazı «İşdədir» bölməsində qalır."),
        do: async (p, l, h) => { await press(p, h, `${CARD} >> [data-testid='finding-toggle']`); await press(p, h, T("act-task")); await waitFor(p, T("task-person")); await press(p, h, `${T("task-person")} >> nth=0`); await h.holdUntil(0.7); await show(p, h, T("shelf-work")); },
      },
      {
        voice: az("Narazı olmayan yazıları bir düymə ilə bağlamaq olar. Narazılara o toxunmur."),
        do: async (p, l, h) => { await press(p, h, T("shelf-new")); await waitFor(p, T("all-calm-seen")); await press(p, h, T("all-calm-seen")); },
      },
    ],
  },

  // ── 3. Brendlər ─────────────────────────────────
  "social-monitoring-brands": {
    route: "/social-monitoring?view=monitors", title: { az: "Brendlər: kimi və harada axtarırıq", ru: "Бренды: кого и где ищем", en: "Brands: Whom We Look for and Where" },
    posterAfterScene: 2,
    scenes: [
      {
        ready: T("brands-list"),
        voice: az("Burada izlədiyiniz brendlər durur. Hər birində son yeddi günün yazıları görünür. Brendi açaq."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await h.moveTo([`${T("brand-week")} >> nth=0`]); await h.holdUntil(0.75); await press(p, h, `${T("brand-open")} >> nth=0`); },
      },
      {
        ready: T("brand-editor"),
        voice: az("İnsanlar adı fərqli yazır: Azərbaycan hərfləri olmadan, rusca, bitişik. Başqa yazılışı yazın və «Əlavə et» basın."),
        do: async (p, l, h) => { await show(p, h, T("words")); await h.holdUntil(0.4); await write(p, h, T("type-words"), "Numune Cay", 0.75); await press(p, h, T("add-words")); },
      },
      {
        voice: az("Oxşar, amma sizə aid olmayan sözləri «Bunlar sizin haqda deyil» siyahısına yazın. Bu sözlər olan yeni yazılar göstərilmir."),
        do: async (p, l, h) => { await write(p, h, T("type-not"), "çay dəsgahı", 0.5); await press(p, h, T("add-not")); },
      },
      {
        voice: az("Sağda harada axtarılacağını seçirsiniz. Hər yerin altında indi axtarılıb-axtarılmadığı yazılıb."),
        do: async (p, l, h) => { await show(p, h, T("place-instagram")); await h.holdUntil(0.6); await h.moveTo([T("place-youtube")]); },
      },
      {
        voice: az("Paylaşımların altındakı şərhlərin axtarışı ödənişlidir. Siz özünüz yandırmasanız, o işləmir."),
        do: async (p, l, h) => { await show(p, h, T("comments-price")); },
      },
      {
        voice: az("Sonda «Yadda saxla» basın. Növbəti axtarış yeni sözlərlə gedəcək."),
        do: async (p, l, h) => { await press(p, h, T("brand-save")); },
      },
      {
        voice: az("Brendi müvəqqəti dayandırmaq lazımdırsa, yuxarıda «Dayandır» düyməsi var. Tapılan yazılar yerində qalır."),
        do: async (p, l, h) => { await show(p, h, T("brand-turn")); },
      },
    ],
  },

  // ── 4. Hesabat ─────────────────────────────────
  "social-monitoring-report": {
    route: view("reports"), title: { az: "Hesabat: PDF və həftəlik məktub", ru: "Отчёт: PDF и письмо раз в неделю", en: "Report: PDF and a Weekly Letter" },
    scenes: [
      {
        ready: T("report-sheet"),
        voice: az("Hesabat bir vərəqdir. Solda brendi və dövrü seçin, sağda nəticə dərhal görünür. Son on dörd günü seçək."),
        do: async (p, l, h) => { await h.holdUntil(0.7); await press(p, h, T("days-14")); },
      },
      {
        voice: az("Vərəq ən vacibi ilə başlayır: neçə yazı tapılıb və neçəsi mənfidir. Rəqəmə basanda həmin yazılar açılır."),
        do: async (p, l, h) => { await h.moveTo([T("report-lead")]); await h.holdUntil(0.6); await h.moveTo([T("report-bad")]); },
      },
      {
        voice: az("Sonra günlər üzrə qrafik və yazıldığı yerlər gəlir, qırmızı hissə mənfilərdir. Ən aşağıda diqqət tələb edən yazılar və onlara verilən qərarlar durur."),
        do: async (p, l, h) => { await h.moveTo([T("report-days")]); await h.holdUntil(0.3); await h.moveTo([T("where-tiktok")]); await h.holdUntil(0.6); await p.locator(T("report-sheet")).first().evaluate((el) => el.scrollIntoView({ block: "end", behavior: "smooth" })).catch(() => {}); await h.sleep(700); await h.moveTo([`${T("report-sheet")} a >> nth=-1`]); },
      },
      {
        voice: az("«PDF endir» bu vərəqi fayl kimi verir. «Excel endir» isə dövrün bütün yazılarını."),
        do: async (p, l, h) => { await press(p, h, T("take-pdf")); await h.holdUntil(0.6); await h.moveTo([T("take-xlsx")]); },
      },
      {
        voice: az("İstəsəniz, hesabat hər bazar ertəsi e-poçtla özü gəlsin. Onu yandırın və kimin alacağını seçin. Məktubda bitən həftə olur."),
        do: async (p, l, h) => { await h.holdUntil(0.3); await press(p, h, T("mail-switch")); await h.holdUntil(0.62); await press(p, h, `${T("report-mail")} [data-testid^='gets-'] >> nth=-1`); },
      },
    ],
  },

  // ── 5. Parametrlər ─────────────────────────────────
  "social-monitoring-settings": {
    route: view("settings"), title: { az: "Parametrlər: kimə xəbər getsin", ru: "Настройки: кому сообщать", en: "Settings: Who Is Told" },
    posterAfterScene: 3,
    scenes: [
      {
        ready: T("tile-notice"),
        voice: az("Parametrlərdə hər plitə indi necə qurulduğunu yazır. Plitəyə basanda ayarı açılır, hər seçim dərhal yadda saxlanılır."),
        do: async (p, l, h) => { await h.holdUntil(0.2); await h.moveTo([T("now-notice")]); await h.holdUntil(0.55); await h.moveTo([T("now-tone")]); },
      },
      {
        voice: az("Birinci plitə narazı yazı çıxanda kimə xəbər getdiyini göstərir. Açaq və yandıraq."),
        do: async (p, l, h) => { await h.holdUntil(0.5); await press(p, h, T("tile-notice")); await press(p, h, T("notice-switch")); },
      },
      {
        voice: az("Adamları seçin. Xəbər on dəqiqə ərzində, ya da hər səhər gəlir. İstəsəniz, e-poçtla da göndərilir."),
        do: async (p, l, h) => { await press(p, h, `${T("open-notice")} [data-testid^='told-'] >> nth=-1`); await h.holdUntil(0.5); await press(p, h, T("when-morning")); await h.holdUntil(0.78); await press(p, h, T("notice-mail")); },
      },
      {
        voice: az("«Harada axtarırıq» hər yerin vəziyyətini göstərir: axtarılır, yoxsa yox."),
        do: async (p, l, h) => { await press(p, h, T("tile-where")); await h.holdUntil(0.6); await show(p, h, T("where-tiktok")); },
      },
      {
        voice: az("«Cavabların tonu» süni intellektin hazırladığı yeni qaralamalara aiddir. Tonu seçin və nümunəyə baxın. Cavab öz-özünə göndərilmir."),
        do: async (p, l, h) => { await press(p, h, T("tile-tone")); await h.holdUntil(0.45); await press(p, h, T("tone-warm")); await h.holdUntil(0.7); await h.moveTo([T("tone-sample")]); },
      },
      {
        voice: az("Aşağıda mütəxəssis üçün səhifələr var: axtarış mənbələri və qoşulmalar. Gündəlik işdə onlara ehtiyac yoxdur."),
        do: async (p, l, h) => { await show(p, h, T("expert-sources")); },
      },
    ],
  },
};
