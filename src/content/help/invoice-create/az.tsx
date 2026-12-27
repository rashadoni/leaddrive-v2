"use client"

/** A new customer invoice — three questions (rewritten 2026-12-27 with the screen). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function InvoiceCreateHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Yeni hesab yazırsınız" goal="Hesabı bir dəqiqəyə hazırlayıb göndərmək">
        <HelpKey>Hesab-fakturalar</HelpKey> → <HelpKey>Yeni hesab</HelpKey>. Solda üç sual, sağda sənədin özü durur: nə yazırsınızsa, orada dərhal görünür.
      </HelpScenario>

      <HelpSection title="Necə yazmalı">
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
          <HelpCallout kind="see" label="Nə görəcəksiniz">Hər ay eyni hesabı yazırsınızsa, <HelpKey>Hər ay təkrarlansın</HelpKey> açarını yandırın: növbəti aydan qaralama özü yaranacaq.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p><HelpKey>Yoxla və göndər</HelpKey> basın. Hələ göndərməyəcəksinizsə, <HelpKey>Qaralama saxla</HelpKey>.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Hesab saxlanılır və göndərmə forması açılır. Müştəriyə yalnız siz orada göndərəndən sonra gedir.</HelpCallout>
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

      <HelpCallout kind="security">Hesabda sizin rekvizitləriniz və möhürünüz «Faktura parametrləri» bölməsindən götürülür.</HelpCallout>
    </div>
  )
}
