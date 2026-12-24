"use client"

/** The answers of a survey (/surveys/[id], src/components/surveys/survey-results.tsx) — help article, Azerbaijani. The names of buttons are the screen's own words. */
import { HelpCallout, HelpDef, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function SurveyDetailHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Müştərilərin rəyini toplayan əməkdaş" goal="Kimin narazı olduğunu görüb dərhal zəng etmək və cavabların nə dediyini anlamaq">Sorğunu siyahıdan açın. Yuxarıda indi nə etmək lazım olduğu, aşağıda rəqəmlər və hər cavab ayrıca durur.</HelpScenario>

      <HelpSection title="Səhifədə nə var">
        <dl className="rounded-md border p-3">
          <HelpDef term="Əsas addım">Aşağı bal verib hələ zəng almayan müştərilərin sayı. Yalnız son 45 günün cavabları sayılır, sonra danışılıbsa, sıradan çıxır.</HelpDef>
          <HelpDef term="Müştərilərin əhvalı">Bütün ballar bir rəqəmdə. Tövsiyə sualında bu, razıların faizi ilə narazıların faizinin fərqidir (NPS), digər sorğularda orta baldır.</HelpDef>
          <HelpDef term="Kim neçə bal verib">Hər balı neçə nəfərin verdiyi.</HelpDef>
          <HelpDef term="Nədən danışırlar">Rəylərdə ən azı iki nəfərin yazdığı sözlər: yaşıl razılar, qırmızı narazılar.</HelpDef>
          <HelpDef term="Neçəsi cavab verib">Neçə nəfərə göndərildiyi və neçəsinin cavab verdiyi.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Narazı müştəriyə zəng etmək">
        <HelpStep n={1}>
          <p><HelpKey>Birincidən başla</HelpKey> və ya cavabın altında <HelpKey>Zəng et</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə olacaq">Müştərinin nömrəsi açılır. Zəng telefonunuzdan, telefoniya qoşulubsa, brauzerdən də gedir.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Söhbətdən sonra <HelpKey>Danışdıq</HelpKey> basın, nəticəni seçin və yadda saxlayın.</p>
          <HelpCallout kind="see" label="Nə olacaq">Söhbət müştərinin kartına yazılır, cavabda «danışılıb» görünür, növbəti narazı irəli çıxır.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Götürmədisə, <HelpKey>Götürmədi</HelpKey> basın və vaxt seçin.</p>
          <HelpCallout kind="see" label="Nə olacaq">Tapşırıq yaranır. Müştəri «zəng gözləyir» sırasında qalır.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Cavabları seçmək">
        <HelpStep n={1}>
          <p>Bal sütununa və ya sözə basın.</p>
          <HelpCallout kind="see" label="Nə olacaq">Aşağıda yalnız həmin cavablar qalır. <HelpKey>Hamısını göstər</HelpKey> siyahını qaytarır.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Razı müştərinin cavabında <HelpKey>Təşəkkür et</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə olacaq">WhatsApp-ınız hazır mətnlə açılır, mesajı özünüz göndərirsiniz.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p><HelpKey>Kartını aç</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə olacaq">Müştərinin bütün tarixçəsi olan kartı açılır.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Cavab verməyənlərə xatırlatmaq">
        <HelpStep n={1}>
          <p><HelpKey>… nəfərə xatırlat</HelpKey> basın və təsdiqləyin.</p>
          <HelpCallout kind="see" label="Nə olacaq">E-poçtla dəvət alıb iki gün ərzində cavab verməyənlərə eyni link bir dəfə də gedir. Hər adama yalnız bir dəfə xatırladılır.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Sorğunun ayarları">
        <dl className="rounded-md border p-3">
          <HelpDef term="Nə vaxt özü göndərsin">Müraciət həll olunanda, sövdələşmə qazanılanda, lid çevriləndə və ya hesab ödəniləndə sorğu özü gedir. Bir adamdan 90 gündə bir dəfədən çox soruşulmur.</HelpDef>
          <HelpDef term="Suallar">Mətni dəyişin, sual əlavə edin və yadda saxlayın. Əvvəlki cavablar qalır.</HelpDef>
          <HelpDef term="Vaxt üzrə statistika">Günlər və kanallar üzrə qrafiklər.</HelpDef>
          <HelpDef term="İmtina edənlər">Sorğu almaq istəməyənlər. Ünvanı və ya nömrəni özünüz də əlavə edə bilərsiniz.</HelpDef>
        </dl>
      </HelpSection>

      <HelpCallout kind="tip"><p>Müştəri ümumi linklə cavab verib adını yazmayıbsa, ona zəng etmək olmur: şəxsi linki «Dəvət göndər» göndərir.</p></HelpCallout>
      <HelpCallout kind="tip"><p><HelpKey>Cavabları yüklə</HelpKey> bütün cavabları cədvəl kimi yükləyir.</p></HelpCallout>
      <HelpCallout kind="security"><p>Müştərilərin nömrələri sizdən gizlədilibsə, burada da görünmür.</p></HelpCallout>
    </div>
  )
}
