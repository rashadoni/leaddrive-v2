"use client"

/** «İstehsal sifarişləri» (docs/module-plans/manufacturing.md). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function ManufacturingOrdersHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Sex ustası və ya rəhbər" goal="Sifarişi sexə vermək və vaxtında hazır etmək">
        Sifariş sövdələşmənin sətrindən və ya burada yaranır. Tərkibi məhsuldan özü götürür: materiallar və mərhələlər.
      </HelpScenario>

      <HelpSection title="Səhifədə nə var">
        <dl className="rounded-md border p-3">
          <HelpDef term="Lövhə">üç sütun: Planlaşdırılıb, İşdə, Hazırdır. Kartı heç kim sürüşdürmür: mərhələ başlayanda və bitəndə status özü dəyişir.</HelpDef>
          <HelpDef term="Kart">məhsul və miqdar, müştəri, mərhələlərin zolağı, indi kim işləyir, müddət. Qırmızı yazı dayanmış və ya gecikən sifarişdir.</HelpDef>
          <HelpDef term="Sifarişin səhifəsi">yuxarıda indi lazım olan bir addım; aşağıda <HelpKey>Mərhələlər</HelpKey>, <HelpKey>Materiallar</HelpKey>, <HelpKey>Maya dəyəri</HelpKey> və <HelpKey>Tarixçə</HelpKey>.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Addım-addım">
        <HelpStep n={1}>
          <p><HelpKey>Yeni sifariş</HelpKey> basın, məhsulu, miqdarı və günü seçin. Sövdələşmədən vermək üçün sövdələşmənin «İstehsal» bölməsində <HelpKey>İstehsala ver</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Sifariş nömrə alır (İS-0001) və mərhələləri işçilərin telefonunda görünür.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Materiallar</HelpKey> bölməsində çatmayan materialı <HelpKey>Çatmır</HelpKey> ilə qeyd edin, sonra yuxarıda <HelpKey>Təchizata sorğu göndər</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Çatmayanlar bir sorğu ilə «Təchizat» bölməsinə gedir. Material gələndə <HelpKey>Gəldi</HelpKey> basın.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Hər mərhələdə kimin işləyəcəyini seçin. İşçi telefonda, siz isə buradan <HelpKey>Başla</HelpKey> və <HelpKey>Hazırdır</HelpKey> basa bilərsiniz.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Planlaşdırılan və həqiqi vaxt yan-yana görünür.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Son mərhələ bitəndə <HelpKey>Təhvil verildi</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Sifariş lövhədən «Təhvil verilib» siyahısına keçir.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">Mərhələ çoxdan başlayıbsa, sistem işin nə qədər çəkdiyini soruşur: gecə saatları iş vaxtı sayılmır.</HelpCallout>

      <HelpSection title="Şirkətdə «Anbar» varsa">
        <HelpStep n={1}>
          <p><HelpKey>Materiallar</HelpKey> bölməsində hər materialdan anbarda nə qədər olduğu və nə qədər gedəcəyi görünür. Anbarda varsa, heç nə qeyd etmək lazım deyil; təchizata yalnız çatmayan gedir.</p>
        </HelpStep>
        <HelpStep n={2}>
          <p>Sifariş hazırdır — <HelpKey>Anbara ver</HelpKey> basın. Materiallar silinir, hazır mal anbara girir, müştəriyə satış sonra yazılır.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Yalnız bir hissəsi hazırdır? Neçəsinin hazır olduğunu yazın: qalanı sifarişdə gözləyəcək.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="warning">«Anbar» modulu yoxdursa, CRM qalıqları saymır: «Var» qeydini usta qoyur.</HelpCallout>

      <HelpCallout kind="security">Satış sifarişin mərhələsini və müddətini görür, maya dəyərini görmür. Mərhələlərə adam təyin edən, müddəti dəyişən və ləğv edən — administrator və menecerdir.</HelpCallout>
    </div>
  )
}
