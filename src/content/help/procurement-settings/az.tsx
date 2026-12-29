"use client"

/**
 * «Təsdiq limitləri» — təchizatçı sifarişini məbləğə görə kim təsdiqləyir (Azərbaycan dili).
 */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function ProcurementSettingsHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Administrator" goal="Təchizatçı sifarişinə kimin və hansı ardıcıllıqla baxacağını qurmaq">
        Qaydanı yalnız administrator dəyişir, qalanlar baxır. Qayda qurulmayıbsa, hər sifarişi rəhbər təsdiqləyir.
      </HelpScenario>

      <HelpSection title="Səhifədə nə var">
        <dl className="rounded-md border p-3">
          <HelpDef term="Tünd lövhə">bütün qayda bir cümlə ilə. Altındakı xətdə məbləği sürüşdürün: sifarişin kimdən keçəcəyi adbaad görünür.</HelpDef>
          <HelpDef term="Pillə">bir məbləğdən o birinə qədər olan sifarişlər və onları təsdiqləyənlər. Pillələr bir-birinin ardınca gəlir, arada boşluq qalmır.</HelpDef>
          <HelpDef term="Sarı xəbərdarlıq">seçilən vəzifədə heç kim yoxdur və ya seçilən adam artıq işləmir. Belə sifarişi yalnız administrator keçirə bilər.</HelpDef>
          <HelpDef term="Tender hansı məbləğdən lazımdır?">bu məbləğ və daha böyük sifariş tenderlə alınır; tendersiz göndərəndə səbəb soruşulur. Basan kimi yadda saxlanılır.</HelpDef>
          <HelpDef term="Kimdən almaq olar?">hamıdan və ya yalnız təsdiqlədiyiniz təchizatçıdan. Bağlanmış təchizatçıya heç bir halda sifariş getmir.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Addım-addım">
        <HelpStep n={1}>
          <p>Qayda hələ yoxdursa, üç hazır qaydadan birini seçin: <HelpKey>Hər şeyi bir nəfər</HelpKey>, <HelpKey>Böyüklərə ikinci adam</HelpKey> və ya <HelpKey>Üç pillə</HelpKey>. Qayda varsa, pillənin yanındakı <HelpKey>Dəyiş</HelpKey> düyməsini basın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Pillə yerindəcə açılır. Dəyişdiyiniz hər şey yuxarıdakı lövhədə dərhal görünür.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Pillənin hansı məbləğdən başladığını yazın və ya hazır məbləği basın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Son 3 ayda bu məbləğdən böyük neçə sifariş olduğu yazılır: həddi buna görə seçmək asandır.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p><HelpKey>Kimi əlavə edək?</HelpKey> altında vəzifəni və ya adamı seçin. Ardıcıllığı oxlarla dəyişin, artıq olanı × ilə çıxarın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Vəzifə seçsəniz, o vəzifədə olan istənilən adam təsdiqləyə bilər. Ad seçsəniz, yalnız o adam.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Lazımdırsa, <HelpKey>Daha böyük sifarişlər üçün pillə əlavə et</HelpKey> basın. Sonda <HelpKey>Yadda saxla</HelpKey>.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">«Qayda yadda saxlanıldı». Fikrinizi dəyişsəniz, saxlamazdan əvvəl <HelpKey>Əvvəlki kimi qalsın</HelpKey> basın.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">Xarici valyutada sifariş günün məzənnəsi ilə öz valyutanıza çevrilir və limitlə belə müqayisə olunur. Məzənnə bilinmirsə, sifariş ən yuxarı pillədən keçir.</HelpCallout>

      <HelpCallout kind="warning">Yeni qayda yeni sifarişlər üçündür: artıq təsdiqdə olan sifariş köhnə qayda ilə gedir.</HelpCallout>

      <HelpCallout kind="security">Sifarişi yazan adam onu özü təsdiqləyə bilməz. Bir adam iki addımı təsdiqləmir, əgər ikincisinə başqası baxa bilirsə. Administrator istənilən addımı təsdiqləyə bilər. Maliyyə təsdiqləyə bilər, amma satınalmanı aparmır.</HelpCallout>
    </div>
  )
}
