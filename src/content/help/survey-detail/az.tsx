/**
 * Survey card — help article (Azerbaijani). The names of buttons and fields are the screen's own words (messages, the module's namespace).
 */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function SurveyDetailHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="Bir sorğunu aparırsınız"
        goal="Cavabları oxumaq, sualları dəyişmək və özü gedən göndərməni açmaq"
      >
        Sorğunu siyahıdan açın. Yuxarıda seçdiyiniz dövrün rəqəmləri, aşağıda ayarlar və cavabların özü durur.
      </HelpScenario>

      <HelpSection title="Cavabları oxumaq">
        <p><HelpKey>Son cavablar</HelpKey> blokunda hər cavabın balı, müştərinin adı və şərhi var. Ad müştərinin kartına, müraciətin nömrəsi müraciətə aparır.</p>
        <p>Adam ümumi linklə cavab verib və özünü təqdim etməyibsə, ad olmur.</p>
        <p>NPS-də 0-dan 6-ya qədər bal veriləndə administratorlar, menecerlər və dəstək dərhal bal və şərhlə bildiriş və məktub alır.</p>
      </HelpSection>

      <HelpSection title="Özü göndərsin">
        <HelpStep n={1}><HelpKey>Nə vaxt özü göndərsin</HelpKey> blokunda hadisələri seçin: <HelpKey>Müraciət həll olunanda</HelpKey>, <HelpKey>Sövdələşmə qazanılanda</HelpKey>, <HelpKey>Lid sövdələşməyə çevriləndə</HelpKey>, <HelpKey>Hesab ödəniləndə</HelpKey>.</HelpStep>
        <HelpStep n={2}><HelpKey>SMS ilə də göndər</HelpKey> eyni linki SMS ilə də göndərəcək. SMS ödənişlidir.</HelpStep>
        <HelpStep n={3}><HelpKey>Yadda saxla</HelpKey> düyməsini basın.</HelpStep>
        <HelpCallout kind="tip">Sorğu bir adamdan 90 gündə bir dəfədən çox soruşmur. Hər müraciət barədə isə bir dəfə, müraciət yenidən açılsa belə.</HelpCallout>
      </HelpSection>

      <HelpSection title="Sualları dəyişmək">
        <p><HelpKey>Suallar</HelpKey> blokunda mətni düzəldin, sual əlavə edin və məcburi olanları seçin, sonra <HelpKey>Sualları yadda saxla</HelpKey> düyməsini basın. Əvvəlki cavablar qalır.</p>
      </HelpSection>

      <HelpSection title="Kimə yazmamaq">
        <p><HelpKey>Abunəlikdən imtina</HelpKey> — məktubda «Abunəlikdən çıx» basanlar və SMS-ə STOP cavabı verənlər. Müştəri bunu başqa cür xahiş edibsə, ünvanı və ya telefonu özünüz əlavə edə bilərsiniz.</p>
      </HelpSection>

      <HelpSection title="Yükləmək">
        <p><HelpKey>CSV ixrac</HelpKey> bütün cavabları cədvəl kimi saxlayır.</p>
      </HelpSection>
    </div>
  )
}
