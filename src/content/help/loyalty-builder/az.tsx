"use client"

/** Loyalty module (src/app/(dashboard)/loyalty/builder/page.tsx): the forms ask one question at a time since 2026-12-22. */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function LoyaltyBuilderHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Loyallıq proqramına cavabdehsiniz" goal="Bütün proqramı bir səhifədən qurmaq və müştərinin nə alacağını əvvəlcədən görmək">
        Bölmə: <HelpKey>Loyallıq</HelpKey> → <HelpKey>Konstruktor</HelpKey>. Yuxarıdakı plitələr proqramın hissələridir, rəqəm orada neçə yazı olduğunu göstərir.
      </HelpScenario>

      <HelpSection title="Başlamaq">
        <HelpStep n={1}>
          <strong>Başlatma siyahısı.</strong> Yeddi addım, hər birinin vəziyyəti yazılıb. Qara düymə <HelpKey>Qurmanı davam et</HelpKey> növbəti addımı açır.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Sürətli başlanğıc.</strong> Hazır şablon bir düymə ilə qayda yaradır: alışa görə xal, xoş gəldin hədiyyəsi, ad günü, tövsiyə. Səviyyə yoxdursa, onları da qurur.
        </HelpStep>
        <HelpStep n={3}>
          <strong>Yoxlamaq.</strong> Sağdakı xal kalkulyatorunda məbləği yazın: hər səviyyənin neçə xal alacağı görünür. Altında promo kodu sınaya bilərsiniz.
        </HelpStep>
      </HelpSection>

      <HelpSection title="Bölmələr">
        <HelpStep n={1}>
          <strong>Səviyyələr, qazanma qaydaları, promo kodlar, mükafatlar.</strong> Plitəni basın və əlavə edin: forma bir-bir soruşur, yanda nəticə görünür.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Mükafatlar.</strong> Nə hədiyyə edirsiniz, neçə xala və neçə ədəd. Müştəri onu kassada və ya öz kabinetində alır.
        </HelpStep>
        <HelpStep n={3}>
          <strong>İştirakçılar.</strong> Proqrama qoşulan müştərilər: axtarış, səviyyə və xallar.
        </HelpStep>
      </HelpSection>

      <HelpSection title="Müştərilər üçün ayarlar">
        <HelpStep n={1}>
          <strong>Müştəri kartı özü alır.</strong> Administrator açarı yandırır, kassaya QR qoyur. Müştəri adını və WhatsApp nömrəsini yazır, kodu daxil edir — kart açılır. Hədiyyəni «Qeydiyyat bonusu» qaydası verir. Söndürsəniz, çap olunmuş QR açılmır.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Müştəriyə WhatsApp-da xəbər ver.</strong> Nömrəni seçin. Mətnləri CRM Meta-ya özü göndərir, təsdiqlənənə qədər mesaj getmir. Yandırmaq heç kimə heç nə göndərmir: müştəri növbəti xaldan xəbər tutur. Hər mesajda imtina yolu var (STOP).
        </HelpStep>
        <HelpStep n={3}>
          <strong>Kassada xalla ödəniş.</strong> Bir xalın dəyərini yazın, məsələn 0,05 ₼. Boşdursa, xallar yalnız mükafatlara gedir.
        </HelpStep>
        <HelpStep n={4}>
          <strong>Kartın qorunması.</strong> Mükafatı və xalla ödənişi müştərinin WhatsApp kodu təsdiqləyir: 5 dəqiqə, beş cəhd. WhatsApp yoxdursa, bunu yalnız administrator edir. Bir karta sutkada beş dəfədən çox xal yazılmır.
        </HelpStep>
        <HelpStep n={5}>
          <strong>Müştəri portalında göstər.</strong> Müştəri portalda xallarını, səviyyəsini və mükafatları görür.
        </HelpStep>
        <HelpStep n={6}>
          <strong>Ödənişdə avtomatik xal.</strong> Tam ödənilmiş hesab alış qaydası ilə xal verir. Yalnız kassa ilə işləyirsinizsə, addımı keçin.
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip" label="Məsləhət">
        Burada saxladığınız hər şey müştərilər üçün dərhal işə düşür. Hələ hazır deyilsə, söndürülmüş saxlayın.
      </HelpCallout>
    </div>
  )
}
