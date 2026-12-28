"use client"

/**
 * The card of one campaign, /campaigns/[id] — help article (Azerbaijani).
 * The list, the wizard and the form are in the "campaigns" article.
 */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function CampaigndetailHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="Göndərişlərlə işləyirsiniz"
        goal="Bir göndərişi açmaq, yoxlamaq, göndərmək və nəticəsini görmək"
      >
        Kart siyahıda göndərişin üzərinə basanda açılır. Yuxarıdakı tünd zolaq göndərişin indi hansı vəziyyətdə olduğunu deyir və növbəti addımı təklif edir. Təfərrüatlar aşağıdadır.
      </HelpScenario>

      <HelpSection title="Səhifədə nə var">
        <p>Zolağın sağında göndərişi neçə nəfərin alacağı (və ya aldığı), nə vaxt gedəcəyi və büdcə yazılıb. Zolağın altında göndərişin yolu var: qaralama, təyin olunub, göndərilir, gedib.</p>
        <p>Zolaqdan aşağıda: insanlar nə alacaq, alıcılar kimlərdir, pul və göndəriş haqqında məlumat. Göndərişdən sonra yuxarıda nəticələr görünür.</p>
      </HelpSection>

      <HelpSection title="Yoxlamaq və göndərmək">
        <HelpStep n={1}>
          <p><HelpKey>İnsanlar nə alacaq</HelpKey> blokunu oxuyun. Orada mövzu və məktubun və ya mesajın özü var.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Mətn yoxdursa, kart «Göndərişin mətnini əlavə edin» yazır və indi nəyin gedəcəyini göstərir.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Alıcılar</HelpKey> blokuna baxın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Göndərişi neçə nəfərin alacağı və qalanların niyə almayacağı: ünvan yoxdur, abunəlikdən çıxıb, ünvan təkrardır.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p><HelpKey>Göndər</HelpKey> düyməsini basın və təsdiqləyin: <HelpKey>Bəli, göndər</HelpKey>.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Kart insanların sayını və kanalı deyir. Göndəriləni geri qaytarmaq olmur. Göndərmək mümkün deyilsə, səbəb görünür və göndəriş qaralama qalır.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Vaxt təyin etmək">
        <HelpStep n={1}>
          <p><HelpKey>Vaxt təyin et</HelpKey> düyməsini basın, gün və saatı seçin və təsdiqləyin.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Göndəriş həmin vaxt özü, bir dəfə gedəcək. O vaxta qədər vaxtını dəyişmək, dərhal göndərmək və ya <HelpKey>Göndərmə</HelpKey> düyməsini basmaq olar — onda yenidən qaralama olur.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Tarix yalnız formada yazılıbsa, göndəriş özü getməyəcək.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Kart bunu deyir. <HelpKey>Vaxt təyin et</HelpKey> düyməsini basın.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Nəticələr">
        <p>Göndərildi, açılışlar, kliklər və geri qayıdanlar — göndərilənlərdən payı ilə. Aşağıda abunəlikdən çıxanlar və spam var.</p>
        <p>Açılışlar, kliklər, geri qayıdanlar və spam yalnız məktublarda qeydə alınır. SMS, WhatsApp və Telegram-da onların yerində sıfır yox, «—» durur.</p>
        <p>A/B testində variantlar yan-yana durur. Test vaxtı bitəndə CRM ən yaxşı variantı qalanlara özü göndərir.</p>
      </HelpSection>

      <HelpSection title="WhatsApp: yoxlama və günlər üzrə göndəriş">
        <p>Göndərməzdən əvvəl yoxlama açılır: Meta nömrənizi necə qiymətləndirir, bir gündə neçə nəfərə yazmaq olar və kim sizə hələ yazmayıb. Böyük siyahını hissə-hissə, günlər üzrə göndərmək yaxşıdır.</p>
        <p>Meta nömrəni məhdudlaşdırsa, göndəriş özü dayanır və kart səbəbi deyir. <HelpKey>Davam etdir</HelpKey> qalanlara göndərir, <HelpKey>Bitir</HelpKey> göndərişi bitirir. Bu, bloklanma riskini azaldır, amma zəmanət vermir: qərarı Meta verir.</p>
      </HelpSection>

      <HelpSection title="Dəyişmək, surətini yaratmaq, silmək">
        <p>Qaralamanı <HelpKey>Dəyiş</HelpKey> düyməsi dəyişir. Sehrbazda hazırlanan məktubu <HelpKey>Sehrbazda aç</HelpKey> açır.</p>
        <p>Artıq getmiş göndərişdə yalnız ad, təsvir və büdcə dəyişir — <HelpKey>Daha çox</HelpKey> menyusunda. Yenidən göndərmək üçün <HelpKey>Surətini yarat</HelpKey> düyməsini basın: eyni mətn və alıcılarla yeni qaralama yaranır.</p>
        <p>Silmək <HelpKey>Daha çox</HelpKey> menyusundadır. Göndəriş nəticələri ilə birlikdə həmişəlik silinir. Başlanmış WhatsApp göndərişini silmək olmaz.</p>
      </HelpSection>

      <HelpCallout kind="tip"><p>Aşağıdakı <HelpKey>Sxem</HelpKey> komandanız üçün rəsmdir. Kimə və nə göndəriləcəyinə təsir etmir.</p></HelpCallout>
      <HelpCallout kind="security"><p>Yalnız öz şirkətinizin göndərişlərini görürsünüz. Düymələri göndərişləri dəyişmək icazəsi olan görür.</p></HelpCallout>
    </div>
  )
}
