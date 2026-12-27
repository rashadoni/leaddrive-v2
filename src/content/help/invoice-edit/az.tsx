"use client"

/** The correction of customer invoice (rewritten 2026-12-27 with the screen). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function InvoiceEditHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Yazılmış hesabı düzəldirsiniz" goal="Səhvi düzəltmək, qalanını olduğu kimi saxlamaq">
        Hesabı açın və <HelpKey>Redaktə et</HelpKey> basın. Bu, yeni hesabın eyni formasıdır, sadəcə doludur.
      </HelpScenario>

      <HelpSection title="Nəyi dəyişmək olar">
        <HelpStep n={1}>
          <p>«Kimə?» — son müştərilərdən birini basın və ya şirkətin adını yazın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Şirkət siyahıda yoxdursa, elə burada yaradılır.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>«Nəyə görə?» — kataloqdan basın və ya <HelpKey>Boş sətir</HelpKey> ilə özünüz yazın. Sayı və qiyməti düzəldin.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Məbləğ sağda dərhal hesablanır. ƏDV lazımdırsa, sətirlərin altındakı açarı yandırın: qiymətlər ƏDV-siz yazılır.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>«Nə vaxta qədər ödəsin?» — günlərin sayını seçin və ya <HelpKey>Başqa gün</HelpKey> basın.</p>
        </HelpStep>
        <HelpStep n={4}>
          <p><HelpKey>Yadda saxla</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Qalıq özü yenidən hesablanır, ödənişlər yerində qalır. Müştəri köhnə linkdən düzəldilmiş hesabı görür.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Əlavə məlumat">
        <HelpStep n={1}>
          <p>Əlaqədar şəxs, sövdələşmə, müqavilə, endirim, valyuta, sənədin dili, imzalayan və qeyd <HelpKey>Əlavə məlumat</HelpKey> altındadır. Heç biri məcburi deyil.</p>
        </HelpStep>
        <HelpStep n={2}>
          <p>Bir sətrə izah və ya endirim lazımdırsa, sətrin altında <HelpKey>İzah və ya endirim əlavə et</HelpKey> basın.</p>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="security">Tam ödənilmiş hesab dəyişdirilmir. Lazımdırsa, <HelpKey>Daha çox</HelpKey> → <HelpKey>Surətini çıxar</HelpKey> ilə yenisini hazırlayın.</HelpCallout>
    </div>
  )
}
