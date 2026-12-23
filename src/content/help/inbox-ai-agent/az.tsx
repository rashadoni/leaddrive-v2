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
          <HelpDef term="Kim cavab verir">Kanalda bir seçim: «Əməkdaşlar», «AI öyrənir» və ya «AI cavab verir». Burada nə seçilibsə, o işləyir. Bir istisna var — əməkdaşın telefonunda da açıq olan WhatsApp nömrəsi: onun haqqında aşağıdakı bölmədə.</HelpDef>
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

      <HelpSection title="Telefonda da açıq olan WhatsApp nömrəsi">
        <p>Nömrə WhatsApp Business tətbiqi ilə birlikdə qoşulubsa, kartında <HelpKey>AI gözləyir</HelpKey> yazılır: AI seçilib, amma müştəri eyni suala iki cavab almasın deyə yazmır. Belə nömrədə «Kim cavab verir» seçiminin altında <HelpKey>AI bu nömrədə özü cavab versin</HelpKey> açarı var. O, basılan kimi yadda saxlanır.</p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Söndürülüb">Müştərilərə əməkdaşlar cavab verir — telefondan və ya CRM-dən. Mesajlar həmişəki kimi «Gələnlər»ə düşür.</HelpDef>
          <HelpDef term="Yandırılıb">AI müştəriyə dərhal cavab verir. Avtomatik cavablar və görüşə yazılış da dərhal işə düşür.</HelpDef>
          <HelpDef term="Əməkdaş telefondan yazıb">Həmin söhbətdə AI əməkdaşın son mesajından sonra 24 saat susur, qalan müştərilərə cavab verir. AI bu söhbətə sonra da yazmasın deyə «Gələnlər»də onun «AI rejimi»ni söndürün.</HelpDef>
        </dl>
        <HelpCallout kind="warning"><p>Əməkdaş və AI eyni saniyədə yazsa, müştəri iki cavab ala bilər. Kimin birinci cavab verdiyini komanda ilə razılaşdırın.</p></HelpCallout>
      </HelpSection>

      <HelpSection title="AI müştərini xatırlayır">
        <p>Səhifənin aşağısında, «Bütün kanallar üçün qaydalar»-dan əvvəl bir açar var: <HelpKey>AI müştərini xatırlayır</HelpKey>. O, bütün kanallar üçün birdir və basılan kimi yadda saxlanır. Yanındakı kiçik nümunə açarın hər vəziyyətində AI-ın yazışmanın hansı mesajlarını gördüyünü göstərir.</p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Söndürülüb">AI yalnız son bir saatın söhbətini və yalnız öz cavablarını görür. Bir saat sükutdan sonra hər şeyi sıfırdan başlayır, əməkdaşın həmin yazışmada nə yazdığını isə heç vaxt bilmir.</HelpDef>
          <HelpDef term="Yandırılıb">AI cavab yazanda bu müştəri ilə yazışmanın özünü oxuyur — son 30 mesajı, nə qədər əvvəl yazılsa da. Hər sətrin kimin yazdığını bilir: müştəri, özü, əməkdaş və ya avtomatik mesaj; aradan neçə gün keçdiyini də görür. Yazışma ilə birlikdə AI müştəri haqqında CRM-də olanı da alır: lidin statusu və məsul əməkdaş, açıq sövdələşmənin mərhələsi, göndərilmiş təklif, təyin olunmuş görüş və eyni müştərinin başqa kanalda yazdığı. Sövdələşmənin adı və məbləği, tapşırığın mətni AI-a verilmir.</HelpDef>
          <HelpDef term="Əməkdaşın yazdığı qiymət">Əməkdaşın bu yazışmada müştəriyə yazdığı qiyməti AI təkrarlaya bilər — bu, şirkətin sözüdür. AI-ın yazdığı, əməkdaşın isə təsdiqləyib göndərdiyi qaralama da əməkdaşın sözü sayılır.</HelpDef>
          <HelpDef term="Yaddaşdan gələn qiymət">AI-ın özünün əvvəl dediyi və ya müştərinin «mənə belə demişdilər» dediyi qiymət fakt deyil. Belə cümlə müştəriyə getmir: AI qiyməti menecerin təsdiqləməli olduğunu deyir və əməkdaş çağırılır — açar söndürüləndə olduğu kimi.</HelpDef>
          <HelpDef term="Əvvəl nə olub">Yazışmada 30-dan çox mesaj varsa, daha əvvəlkiləri AI qısa xülasə kimi saxlayır: müştəri nə istəyirdi, nə barədə razılaşdılar, harada dayandılar. Xülasəni CRM özü yazır — yazışma yarım saat sakitləşəndə; qiymət və mövcudluq ora yazılmır. Eyni mətni əməkdaş «Gələnlər»də müştəri panelində, <HelpKey>AI nəyi xatırlayır</HelpKey> blokunda görür.</HelpDef>
          <HelpDef term="Yaddaşı sil">Müştəri panelindəki eyni blokda düymə. Ondan sonra AI bu müştəri ilə həmin dəqiqəyədək yazılanların heç birini oxumur — nə mesajları, nə xülasəni. Yazışmanın özü və CRM-dəki müştəri kartı qalır; geri qaytarmaq olmur. «Gələnlər»də cavab yaza bilən əməkdaş basa bilər. Kontaktın silinməsi də yaddaşı eyni cür silir.</HelpDef>
        </dl>
        <HelpCallout kind="tip"><p>Açarı yandırmaq müştərilərə heç nə göndərmir və köhnə yazışmalara toxunmur: dəyişən yalnız AI-ın növbəti cavabdan əvvəl nə oxuduğudur. AI daha çox mətn oxuduğu üçün hər cavab bir qədər baha başa gəlir — xərc <HelpKey>Parametrlər › AI və xərclər</HelpKey>-də görünür.</p></HelpCallout>
        <HelpCallout kind="warning"><p>Yaddaş yalnız AI-ın avtomatik cavablarına aiddir. «AI cavab təklifi» düyməsi və öyrənmədəki sınaq cavabları yazışmanı əvvəlki kimi oxuyur. Müştəridən gəlmiş və hücum kimi tanınmış köhnə mesaj AI-a göstərilmir.</p></HelpCallout>
      </HelpSection>

      <HelpSection title="AI fayl göndərir">
        <p>Yaddaşın altında bütün kanallar üçün ikinci açar var: <HelpKey>AI fayl göndərir</HelpKey>. Yandırılanda AI cavaba <HelpKey>Materiallar</HelpKey> bölməsindən fayl əlavə edir.</p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Nədən seçir">Hər cavab üçün AI ən çox beş uyğun material görür: adını və «Nə vaxt göndərilsin?» cümləsini. Bu cümlə nə qədər dəqiq olsa, seçim o qədər düzgün olur.</HelpDef>
          <HelpDef term="Nə vaxt göndərir">Müştəri fayl istəyəndə və ya təklifə razı olanda. Müştəri istəməyibsə, AI əvvəl soruşur: «Göndərim?». Bir cavabda ən çox iki fayl olur.</HelpDef>
          <HelpDef term="Əməkdaşı nə vaxt çağırır">Fayl materiallarda yoxdur, kanal onu qəbul etmir və ya fayl çatmayıb. AI belə faylı vəd etmir, komandaya isə bildiriş gəlir.</HelpDef>
          <HelpDef term="Qaralama">Kanalda AI qaralama yazırsa, qaralamada faylın adı göstərilir. Faylla və ya faylsız göndərmək olar.</HelpDef>
        </dl>
        <HelpCallout kind="tip"><p>Açarın altında müştəri kimi sual yazın: sağda onun telefonuna nə gələcəyi görünür. Heç kimə heç nə göndərilmir.</p></HelpCallout>
        <HelpCallout kind="warning"><p>Fayllar WhatsApp, Instagram, Messenger və Telegram-a gedir. İstənilən material gedə bilər, ona görə daxili qiymətləri və müqavilələri orada saxlamayın.</p></HelpCallout>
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
