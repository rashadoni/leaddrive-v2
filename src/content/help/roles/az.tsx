"use client"

/** «Rollar və giriş» — help article (az): what a role is made of, how to change one and how to make your own. */
import { HelpCallout, HelpDef, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function RolesHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Siz təşkilatın administratorusunuz" goal="Hər işçiyə işi üçün lazım olanı vermək">
        Səhifə belə açılır: <HelpKey>Parametrlər</HelpKey> → <HelpKey>Rollar və İcazələr</HelpKey>. Hər adamın bir rolu olur.
      </HelpScenario>

      <HelpSection title="Səhifədə nə var">
        <p>Yuxarıda rol plitələri: hazır rollar və şirkətinizin yaratdıqları, neçə nəfər olduğu ilə. Rola basın, aşağıda ona nəyin açıq olduğu görünəcək. Yanında bu adamın menyusunun necə olacağı görünür.</p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Yoxdur">bu rol üçün bölmə yoxdur.</HelpDef>
          <HelpDef term="Baxır">yalnız oxuyur.</HelpDef>
          <HelpDef term="Dəyişir">əlavə edir və dəyişir, silmir.</HelpDef>
          <HelpDef term="Hamısı">silə də bilir.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Rolu dəyişmək">
        <HelpStep n={1}>Rolun plitəsinə basın.</HelpStep>
        <HelpStep n={2}>Hər bölmədə səviyyəni basın. Blokun yuxarısındakı düymələr onu bütöv dəyişir.</HelpStep>
        <HelpStep n={3}>Aşağıda rolun kimin yazılarını gördüyünü seçin: özününkülər, komandasının və ya bütün şirkətin. Nəyin gizli qalacağını da seçin: telefon, e-poçt, sövdələşmə məbləği, VÖEN.</HelpStep>
        <HelpStep n={4}>«Yadda saxla» basın. Ona qədər heç nə dəyişmir, «Əvvəlki kimi qaytar» basdıqlarınızı geri alır.</HelpStep>
      </HelpSection>

      <HelpSection title="Öz rolunuzu yaratmaq">
        <HelpStep n={1}>«Yeni rol» basın və nümunə seçin: kassir, hüquqşünas, logist, analitik, təcrübəçi, boş vərəq və ya istənilən hazır rol.</HelpStep>
        <HelpStep n={2}>Adını yazın və «Rolu yarat» basın.</HelpStep>
        <HelpStep n={3}>Səviyyələri düzəldin və «Bu rolu kimə verək?» basın. Adam proqramdan çıxacaq və yenidən daxil olacaq.</HelpStep>
        <HelpCallout kind="warning">Administrator rolu dəyişmir və şirkətin parametrləri yalnız ona açıqdır. Öz rolunuzu onda heç kim olmayanda silmək olar.</HelpCallout>
        <HelpCallout kind="tip">Anbardar və mühasib üçün anbar və uçot «Mühasibat → Kim nə edir» səhifəsində qurulur. Bölməni bir adamdan «İstifadəçilər»dəki kartında gizlətmək olar.</HelpCallout>
      </HelpSection>
    </div>
  )
}
