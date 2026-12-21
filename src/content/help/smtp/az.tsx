"use client"

/**
 * «Şirkət poçtu» — kömək məqaləsi (azərbaycanca).
 * en.tsx-in güzgüsü. Yalnız səhifənin (src/components/settings/company-mail.tsx)
 * və serverin (src/lib/company-mail) etdikləri təsvir olunur.
 */
import {
  HelpSection,
  HelpStep,
  HelpCallout,
  HelpKey,
  HelpDef,
} from "@/components/help/help-content"

export default function SmtpHelpAz() {
  return (
    <div className="space-y-6">
      <HelpSection title="Bu nə üçündür">
        <p>
          Bu səhifədə CRM-in şirkətiniz adından müştərilərə yazdığı ünvan
          qoşulur: göndərişlər, müştəri kartından məktublar, hesablar. Müştəri
          poçtda sizin ünvanı və şirkətin adını görür, cavablar isə sizin
          qutuya gəlir.
        </p>
        <p>
          <strong>Göndərişlər yalnız şirkətin qoşulmuş domenindən gedir.</strong>{" "}
          Poçt qoşulmayana qədər göndəriş ustası bunu deyəcək və heç bir məktub
          göndərməyəcək. CRM-in digər məktubları qoşulmaya qədər şirkətinizin
          adı ilə LeadDrive-ın ümumi ünvanından gedir.
        </p>
      </HelpSection>

      <HelpSection title="Üç addımda qoşulma">
        <HelpStep n={1}>
          <p>
            Şirkətin domenində <HelpKey>Göndərmə ünvanı</HelpKey> — məsələn,{" "}
            <em>salam@sirket.az</em> — və <HelpKey>Göndərənin adı</HelpKey>{" "}
            göstərin. <HelpKey>Növbəti: domen üçün qeydlər</HelpKey> düyməsini
            basın. Belə ünvanlı qutu artıq varsa, əvvəlki kimi işləyəcək.
          </p>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Səhifə üç qeyd göstərəcək. Onları domeninizi və ya saytınızı aparan
            şəxs əlavə edir — registratorun panelində, DNS bölməsində.{" "}
            <HelpKey>Üçünü də kopyala</HelpKey> onları mütəxəssisə göndərmək
            üçün bir mətn kimi kopyalayır.
          </p>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            <HelpKey>Qeydləri yoxla</HelpKey> düyməsini basın. Səhifə hər qeyd
            haqqında deyəcək: <em>yerindədir</em> və ya <em>hələ görünmür</em>.
            Üçü də görünəndə poçt xidməti domeni təsdiqləyir — adətən bir neçə
            dəqiqəyə.
          </p>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Bu hansı qeydlərdir">
        <dl className="rounded-md border p-3">
          <HelpDef term="TXT resend._domainkey">Məktubların imzası: məktubu sizin göndərdiyinizi sübut edir</HelpDef>
          <HelpDef term="MX send">Poçt serverləri çatdırılmayan məktublar barədə buraya xəbər verir</HelpDef>
          <HelpDef term="TXT send">Domen adından məktub göndərməyə icazə</HelpDef>
        </dl>
        <p>
          Üçü də ayrıca adlarda durur, ona görə poçt qutularınız, yönləndirmə və
          sayt əvvəlki kimi işləyir.
        </p>
      </HelpSection>

      <HelpSection title="Nə qədər gözləmək lazımdır">
        <p>
          Yeni qeydlər bir neçə dəqiqədən bir günə qədər müddətdə görünür.
          Səhifəni bağlamaq olar: CRM qeydləri hər 10 dəqiqədən bir özü yoxlayır
          və poçt qoşulanda administratorlara zəngə və poçta bildiriş
          göndərəcək.
        </p>
        <p>
          Qeydlər iki həftə ərzində görünməsə, qoşulma özü ləğv olunacaq — bu
          barədə də bildiriş gələcək. İstənilən vaxt yenidən başlamaq olar.
        </p>
        <HelpCallout kind="warning">
          <p>
            Qoşulmuş poçtu CRM gündə bir dəfə yoxlayır. Domendən qeyd silinsə,
            «Şirkət poçtu işləmir» bildirişi gələcək və qeyd qayıdana qədər
            göndərişlər getməyəcək.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Niyə Gmail və ya mail.ru yox">
        <p>
          Ümumi poçt xidmətində (Gmail, mail.ru, Yandex, Outlook və s.) ünvan
          uyğun deyil: belə domeni siz təsdiqləyə bilməzsiniz, ondan gələn
          göndərişləri isə poçt saxta sayır və spamə atır. Şirkətin domenində
          ünvan lazımdır. Öz domeniniz yoxdur? Onu saytınızı hazırlayan şəxs və
          ya istənilən domen registratoru aça bilər.
        </p>
      </HelpSection>

      <HelpSection title="Poçt qoşulandan sonra">
        <dl className="rounded-md border p-3">
          <HelpDef term="Müştərilərin cavabları bura gəlir">Yeni məktublara cavabların gələcəyi ünvan. Adətən şirkətin qutusu; menecerin qutusunu da göstərmək olar</HelpDef>
          <HelpDef term="Özümə sınaq məktubu">Müştərinin onu necə gördüyünə baxmaq üçün öz ünvanınıza məktub</HelpDef>
          <HelpDef term="Göndəriş yarat">Göndəriş ustasını açır</HelpDef>
          <HelpDef term="Poçtu söndür">Poçt yenidən qoşulana qədər göndərişlər getmir</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Öz SMTP serveriniz">
        <p>
          Səhifənin aşağısındakı bükülmüş bölmə mütəxəssislər üçün əvvəlki
          ayardır. Yalnız serverinizin administratoru belə deyibsə lazımdır.
          Göndərişlər onun vasitəsilə getmir.
        </p>
      </HelpSection>

      <HelpCallout kind="security">
        <p>
          Poçtu yalnız təşkilatın administratoru qoşa və söndürə bilər. Bir
          domen yalnız bir LeadDrive təşkilatına qoşulur: domeniniz artıq
          məşğuldursa, səhifə bunu deyəcək — dəstəyə yazın.
        </p>
      </HelpCallout>
    </div>
  )
}
