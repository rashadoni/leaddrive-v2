"use client"

/** «Büdcələr» (Azərbaycan dili). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function ProcurementBudgetsHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Rəhbər və ya maliyyə" goal="Şöbənin satınalmaya nə qədər xərcləyə biləcəyini qurmaq və nə qədər qaldığını görmək">Büdcə sifariş təsdiqə göndəriləndə işləyir: məbləğ ondan çıxılır, sifariş rədd və ya ləğv ediləndə geri qayıdır. Məbləğlər ƏDV daxil, şirkətin öz valyutasındadır.</HelpScenario>

      <HelpSection title="Səhifədə nə var">
        <dl className="rounded-md border p-3">
          <HelpDef term="Mal gəlib">qəbul edilmiş mal; hissə-hissə gələn sifarişdə yalnız gələn hissə.</HelpDef>
          <HelpDef term="Sifariş verilib">təsdiqlənmiş, amma hələ gəlməmiş mal.</HelpDef>
          <HelpDef term="Təsdiq gözləyir">təsdiqə göndərilmiş sifarişlər.</HelpDef>
          <HelpDef term="Qalıb">büdcədən bu üçünü çıxanda qalan pul.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Addım-addım">
        <HelpStep n={1}>
          <p><HelpKey>Yeni büdcə</HelpKey> basın və üç suala cavab verin: kim alır, hansı dövr üçün, nə qədər.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Yanda «Belə olacaq» kartı cavablarınızı dərhal göstərir.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Satınalma sorğusunda <HelpKey>Kim üçün alırıq?</HelpKey> sualında şöbəni seçin.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Dərhal «Büdcədə … qalıb» yazılır. Sorğudan yaranan sifariş şöbəni özü götürür.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Sifarişi təsdiqə göndərin.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Büdcə çatmasa, səbəb soruşulur. Səbəbi təsdiqləyən sifarişdə, sonra isə hamı büdcənin tarixçəsində görür.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Dövr bitəndə büdcəni açın və <HelpKey>Qalığı növbəti dövrə keçir</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Qalan pul növbəti dövrün büdcəsinə gəlir, köhnəsi bağlanır.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="warning">Məbləği dəyişəndə səbəb yazılır; köhnə məbləğ tarixçədə qalır. Şöbənin öz növü üçün büdcəsi varsa, sifariş əvvəlcə ondan götürür, yoxdursa — «Bütün alışlar» büdcəsindən.</HelpCallout>

      <HelpCallout kind="tip">Excel-dən çox büdcəni birdən yükləmək olar: <HelpKey>Excel-dən yüklə</HelpKey>. Əvvəlcə hər sətir yoxlanır, səhv sətirlər yazılmır.</HelpCallout>

      <HelpCallout kind="security">Büdcəni rəhbər, maliyyə və administrator dəyişir. Alış qiymətlərini görməyən əməkdaş sorğuda məbləği yox, yalnız pulun olub-olmadığını görür. Şöbəsi yazılmamış sifariş heç bir büdcədən pul götürmür.</HelpCallout>
    </div>
  )
}
