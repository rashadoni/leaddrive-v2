"use client"

/**
 * Öz Gemini açarı — yardım məqaləsi (Azərbaycan dili). Yalnız administratorlar üçün:
 * «Parametrlər → AI açarları» ekranından açılır. Google addımları Google AI Studio
 * sənədlərinə əsasən (açar və ödəniş), 2026-11-23 tarixində oxunub.
 */
import { HelpCallout, HelpDef, HelpKey, HelpLink, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function AiOwnKeyHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Təşkilatın administratoru" goal="AI üçün Google-a birbaşa ödəmək: öz Gemini açarını qoşmaq">
        Susmaya görə AI LeadDrive açarı ilə işləyir və heç nə etmək lazım deyil. Öz açarınız yalnız Google-a
        özünüz ödəmək qərarına gəldikdə lazımdır. Şirkətin Google hesabı və bank kartı lazım olacaq.
      </HelpScenario>

      <HelpSection title="Nə dəyişəcək">
        <dl className="rounded-md border p-3">
          <HelpDef term="Sizin açarla işləyəcək">Telefon zənglərində AI-ın danışığı və səsli assistent. Onların hesabını Google sizə göndərəcək.</HelpDef>
          <HelpDef term="LeadDrive açarında qalacaq">Xəttin səslə oxunuşu və zənglərdə nitqin tanınması — öz Google Cloud layihənizi qoşana qədər (aşağıda).</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Addım-addım">
        <HelpStep n={1}>
          <p><HelpKey>aistudio.google.com/apikey</HelpKey> ünvanını açın və şirkətin Google hesabına daxil olun.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Açarlar səhifəsi. Yeni istifadəçi üçün Google şərtləri qəbul etdikdən sonra layihəni və ilk açarı özü yaradır.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Siyahıda açar yoxdursa, <HelpKey>Create API key</HelpKey> düyməsini basın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Siyahıda yeni açar.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Ödənişi qoşun: layihənin sətrində, <HelpKey>Billing Tier</HelpKey> sütununda <HelpKey>Set up billing</HelpKey> düyməsini basın. Ölkəni və kartı göstərin, ilkin ödəniş edin (5 dollardan).</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Layihə pulsuz səviyyədən ödənişli səviyyəyə keçdi. Pulsuz səviyyədə limitlər azdır — zənglər üçün ödənişli səviyyə lazımdır.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Açarı tam kopyalayın.</p>
        </HelpStep>
        <HelpStep n={5}>
          <p>CRM-də <HelpKey>Parametrlər</HelpKey> → <HelpKey>AI açarları</HelpKey> bölməsini açın. Gemini kartında <HelpKey>Öz açarımı qoy</HelpKey> düyməsini basın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">«Gemini açarı» sahəsi.</HelpCallout>
        </HelpStep>
        <HelpStep n={6}>
          <p>Açarı yapışdırın və <HelpKey>Yoxla və yadda saxla</HelpKey> düyməsini basın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Gemini sətrində — «Sizin açar» və onun son 4 simvolu. Google açarı qəbul etməsə, CRM bunu bildirəcək və heç nə saxlamayacaq.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Zənglərdə səs — sizin Google Cloud layihənizdə">
        <p>Bunlar üçün sətir şəklində açar yox, Google Cloud layihənizdəki xidmət hesabının faylı lazımdır. O, həmin səhifədə «Danışır» addımının altında, <HelpKey>Google Cloud</HelpKey> yerində qoyulur.</p>
        <HelpStep n={1}>
          <p><HelpLink href="https://console.cloud.google.com/">console.cloud.google.com</HelpLink> saytını açın, yuxarıda şirkətin layihəsini seçin (və ya yenisini yaradın) və orada ödənişi aktiv edin.</p>
        </HelpStep>
        <HelpStep n={2}>
          <p>Layihədə iki API-ni aktiv edin — hər birinin səhifəsində <HelpKey>Enable</HelpKey> düyməsi var: <HelpLink href="https://console.cloud.google.com/apis/library/speech.googleapis.com">Cloud Speech-to-Text API</HelpLink> (nitqin tanınması) və <HelpLink href="https://console.cloud.google.com/apis/library/aiplatform.googleapis.com">Agent Platform API</HelpLink> (səsləndirmə; əvvəlki adı — Vertex AI API).</p>
        </HelpStep>
        <HelpStep n={3}>
          <p><HelpLink href="https://console.cloud.google.com/iam-admin/serviceaccounts">IAM &amp; Admin → Service Accounts</HelpLink> səhifəsini açın və <HelpKey>Create service account</HelpKey> düyməsini basın. Rollar addımında hesaba iki rol verin: <HelpKey>Cloud Speech Client</HelpKey> və <HelpKey>Agent Platform User</HelpKey> (əvvəlki adı — Vertex AI User). Başqa rol verməyin.</p>
        </HelpStep>
        <HelpStep n={4}>
          <p>Yaradılmış hesabda: <HelpKey>Keys</HelpKey> → <HelpKey>Add key</HelpKey> → <HelpKey>Create new key</HelpKey> → <HelpKey>JSON</HelpKey>.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Brauzer .json faylı yükləyəcək. Açar elə budur: onu parol kimi saxlayın.</HelpCallout>
        </HelpStep>
        <HelpStep n={5}>
          <p>CRM-də <HelpKey>Google Cloud</HelpKey> yanında <HelpKey>Öz açarımı qoy</HelpKey> düyməsini basın, faylı mətn redaktorunda açın, məzmununu bütöv yapışdırın və <HelpKey>Yoxla və yadda saxla</HelpKey> düyməsini basın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Sətirdə «Sizin açar» və layihənin adı görünür. Google faylı qəbul etməsə, CRM bunu deyəcək və heç nə saxlamayacaq.</HelpCallout>
        </HelpStep>
        <HelpCallout kind="warning" label="Vacibdir">Xəttin səsini sizin layihənizə LeadDrive keçirir — fayl saxlanandan sonra bizə yazın.</HelpCallout>
      </HelpSection>

      <HelpSection title="Sifariş xəttinə zənglər: OpenRouter açarı">
        <p>Bir OpenRouter açarı zəngin iki addımını ödəyir: «Eşidir» və «Cavab verir». O, yalnız telefonla sifariş xəttiniz varsa lazımdır.</p>
        <HelpStep n={1}><p><HelpLink href="https://openrouter.ai/settings/keys">openrouter.ai/settings/keys</HelpLink> səhifəsini açın, daxil olun və açar yaradın. OpenRouter hesabında pul olmalıdır.</p></HelpStep>
        <HelpStep n={2}><p>CRM-də <HelpKey>AI açarları</HelpKey> səhifəsində <HelpKey>OpenRouter</HelpKey> yanında <HelpKey>Öz açarımı qoy</HelpKey> düyməsini basın, açarı yapışdırın və <HelpKey>Yoxla və yadda saxla</HelpKey> düyməsini basın.</p></HelpStep>
        <HelpCallout kind="tip" label="Vacib">Hesabda pul bitsə, zəng qırılmır: LeadDrive açarında davam edir.</HelpCallout>
      </HelpSection>

      <HelpSection title="İşlədiyini necə yoxlamaq">
        <p>Kartda yaşıl «Sizin açar» nişanı, açarın son simvolları və yoxlandığı gün yazılıb. İşin haqqını artıq sizə xidmətin özü yazır.</p>
      </HelpSection>

      <HelpSection title="Əvvəlki kimi qaytarmaq">
        <p>Kartda <HelpKey>Öz açarımı götür</HelpKey> düyməsini basın. Xidmət yenidən LeadDrive açarında işləyir.</p>
      </HelpSection>

      <HelpCallout kind="warning" label="Vacibdir">
        Google zəng zamanı açarınızı rədd etsə (məsələn, hesabda pul bitibsə), zəng kəsilməyəcək: o, LeadDrive açarı ilə keçəcək və LeadDrive açarı üzrə xərcə düşəcək.
      </HelpCallout>
      <HelpCallout kind="security" label="Təhlükəsizlik">
        Açar şifrələnmiş saxlanılır. Ekranda yalnız son 4 simvolu görünür, o da yalnız administratorlara.
      </HelpCallout>
    </div>
  )
}
