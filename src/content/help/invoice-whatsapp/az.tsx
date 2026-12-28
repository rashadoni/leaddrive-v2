"use client"

/** Payment reminders from the company's own WhatsApp number (2026-12-28, docs/mockups/whatsapp-reminders). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function InvoiceWhatsappHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Müştəriləriniz ödənişi unudur" goal="Xatırlatma şirkətin WhatsApp nömrəsindən özü getsin">
        «Hesab-fakturalar» siyahısının üstündə <HelpKey>WhatsApp xatırlatmaları</HelpKey> düyməsini basın.
      </HelpScenario>

      <HelpSection title="Necə yandırmalı">
        <HelpStep n={1}>
          <p>Nömrəni seçin, günlərə baxın və <HelpKey>Yandır</HelpKey> basın. Bunu administrator edir.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Meta mətni yoxlayır: adətən bir neçə dəqiqə, bəzən bir gün. Təsdiq olunanda bildiriş gəlir. O vaxta qədər xatırlatmalar məktubla gedir.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Günü bir gün irəli və ya geri çəkmək üçün onun altındakı düymələri, yenisi üçün <HelpKey>Gün əlavə et</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Günlər yeni hesablara aiddir. Köhnə hesabda günləri hesabın öz səhifəsində dəyişin.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p><HelpKey>Özümə sınaq göndər</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Mesaj profilinizdəki nömrəyə gəlir. Bu, xatırlatma sayılmır.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Müştəri cavab yazanda">
        <HelpStep n={1}>
          <p>Bildiriş gəlir, hesab <HelpKey>Cavab yazıblar</HelpKey> siyahısına düşür. <HelpKey>Cavab yaz</HelpKey> ilə yazışmanı açın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">CRM bu hesab üzrə özü daha yazmır, qərarınızı gözləyir.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Hesabın səhifəsində seçin: <HelpKey>3 gün sonra</HelpKey>, <HelpKey>Bir həftə sonra</HelpKey> və ya <HelpKey>Daha yazma</HelpKey>.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Seçdiyiniz gün xatırlatma yenə gedir, əgər ödəniş gəlməyibsə.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Bir xatırlatmanı dayandırmaq">
        <HelpStep n={1}>
          <p><HelpKey>Bu gün gedəcək</HelpKey> siyahısında hesabın yanında <HelpKey>Getməsin</HelpKey> basın. Fikriniz dəyişsə, <HelpKey>Qoy getsin</HelpKey> basın.</p>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Mesaj kimə məktubla gedir">
        <HelpStep n={1}>
          <p>WhatsApp-ı olmayan, nömrəsi yazılmayan və ya STOP yazan müştəriyə CRM məktub göndərir.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Səbəb hesabın yanında yazılır. Nömrəni müştərinin kartında düzəldin.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">Mesajın mətni dəyişmir: Meta onu xidməti mətn kimi təsdiqləyir, bir mesaj təxminən 4 qəpikdir. Pulu Meta sizin WhatsApp hesabınızdan tutur.</HelpCallout>
      <HelpCallout kind="security">WhatsApp xatırlatmalarını administrator yandırır və söndürür. Göndərmək və dayandırmaq administrator, menecer və maliyyəçinin işidir. Müştərinin yazdığını yalnız «Gələnlər»i açıq olanlar oxuyur.</HelpCallout>
    </div>
  )
}
