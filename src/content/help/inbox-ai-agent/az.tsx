"use client"

/**
 * «AI agent» help (Azerbaijani) — the one page since 2026-12-07: who answers each channel, its
 * rules and knowledge, how it learns, and the rules for every channel (components/inbox-learning).
 */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function InboxaiagentHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Siz müştərilərlə yazışmaya cavabdeh olan administratorsunuz" goal="Hər kanalda kimin cavab verdiyini seçmək, AI-ı əməkdaşlarınız kimi cavab verməyə öyrətmək və hazır olanda kanalı ona vermək">
        Yazışma AI-ı haqqında hər şey bir səhifədədir: <HelpKey>Omni-Channel › AI agent</HelpKey>. Yuxarıda kanallarınızın kartları var: Instagram, WhatsApp, Facebook, Telegram. Kanal seçin — aşağıdakı hər şey ona aiddir.
      </HelpScenario>

      <HelpSection title="Səhifədə nə var">
        <dl className="rounded-md border p-3">
          <HelpDef term="Kim cavab verir">Kanalda bir seçim: «Əməkdaşlar», «AI öyrənir» və ya «AI cavab verir». Başqa açar yoxdur — burada nə seçilibsə, o işləyir.</HelpDef>
          <HelpDef term="Hazırlıq">AI öyrənərkən müştərilərin suallarına səssizcə cavab yazmağa çalışır və öz cavabını əməkdaşın cavabı ilə müqayisə edir. Dairə neçə sualda eyni cavab verəcəyini göstərir.</HelpDef>
          <HelpDef term="Xarakter">AI necə danışır. Birinci sətir — özünüzün yazdığınız «Sizin qaydalarınız»; aşağıda AI-ın əməkdaşların cavablarından öyrəndikləri: ton, müraciət, uzunluq, dil.</HelpDef>
          <HelpDef term="Biliklər">AI nə bilir. Birinci sətir — «Şirkət haqqında mətn»; aşağıda qiymətlər, xidmətlər, tez-tez verilən suallara cavablar, ünvanlar. Yazışmalardan gələn qiymətləri AI müştərilərə yalnız «Təsdiqlə»-dən sonra deyir.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Ümumi mətn və kanalın mətni">
        <p>«Sizin qaydalarınız» və «Şirkət haqqında mətn» ümumi ola bilər — <HelpKey>bütün kanallar</HelpKey> nişanı — və ya kanalın özünün — <HelpKey>yalnız bu kanal</HelpKey>. Ümumi mətn öz mətni olmayan bütün kanallarda işləyir: onu dəyişdiniz — hamısını dəyişdiniz. <HelpKey>Bu kanal üçün ayrıca yaz</HelpKey> ümumi mətnin surətini çıxarır və sonra onu digər kanallara toxunmadan dəyişmək olar. <HelpKey>Ümumi mətnə qayıt</HelpKey> kanalın öz mətnini silir.</p>
        <p>Əlavə etdiyiniz və ya dəyişdiyiniz bilik üçün <HelpKey>Bütün kanallarda istifadə et</HelpKey> seçə bilərsiniz — onda onu hər kanalın AI-ı alacaq, siyahılarda isə «bütün kanallar» nişanı ilə görünəcək.</p>
      </HelpSection>

      <HelpSection title="Addım-addım: öyrənmədən AI cavablarına qədər">
        <HelpStep n={1}>
          <p>Yuxarıda kanal seçin və «Kim cavab verir» blokunda <HelpKey>AI öyrənir</HelpKey> düyməsini basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">AI dərhal son 21 günün yazışmasını oxuyur. Müştərilərə əvvəlki kimi əməkdaşlar cavab verir, AI onlara yazmır.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>«Xarakter»-də «Sizin qaydalarınız»-ı, «Biliklər»-də «Şirkət haqqında mətn»-i yazın — və ya boş saxlayın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Öz qaydalarınız olmadan AI standart qaydalarla cavab verir. Yazılan qaydalar onları əvəz edir.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>«AI harada fərqli cavab verərdi»-ni yoxlayın və qiymətləri təsdiqləyin.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">«Əməkdaşın cavabını yadda saxla» AI-ı öyrədir; qiymətlər və endirimlər «Təsdiqlə»-ni gözləyir.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Hazırlıq yüksək olanda <HelpKey>AI cavab verir</HelpKey> düyməsini basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Pəncərə soruşacaq: əvvəlcə əməkdaş üçün qaralama, yoxsa birbaşa müştərilərə. Hazırlıq hədəfdən aşağı olanda qaralama daha təhlükəsizdir.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Aşağıdakı bükülü bloklar">
        <dl className="rounded-md border p-3">
          <HelpDef term="Bu kanalın əlavə ayarları">AI nə vaxt cavab verir (həmişə, yalnız iş vaxtı və ya yalnız ondan kənar), kanalın iş saatları, cavab dili, salam və Telegram-da qaralamalar.</HelpDef>
          <HelpDef term="Bütün kanallar üçün qaydalar">Yazışmanın əməkdaşa ötürülməsi, yazışmadan lid və tapşırıqlar, cavabsız qalmış köhnə yazışmalar, 24 saat susqunluqdan sonra xatırlatma, AI-ın cavab vermədiyi sözlər və bilik bazası.</HelpDef>
        </dl>
        <HelpCallout kind="warning"><p>Model, «temperatur», yazışma payı və «ehtiyatlılıq» artıq göstərilmir: onların əvvəlki dəyərləri işləməyə davam edir (Haiku 5.5-də temperatur yoxdur, onun üçün bu rəqəm heç nəyi dəyişmir). Kanalda köhnə yazışma payı və ya ehtiyatlılıq qalıbsa, «Bu kanalın əlavə ayarları»-nda sarı sətir və «Hamısına cavab versin» düyməsi olacaq.</p></HelpCallout>
      </HelpSection>
    </div>
  )
}
