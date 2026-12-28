"use client"

/** One customer invoice (rewritten 2026-12-27 with the screen). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function InvoiceDetailHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Bir hesabı açmısınız" goal="Hesabın harada qaldığını bilmək və növbəti addımı atmaq">
        Siyahıda müştərinin adını basın. Tünd paneldə hesabın vəziyyəti, bir əsas düymə və qalan məbləğ durur.
      </HelpScenario>

      <HelpSection title="Hesabın yolu">
        <HelpStep n={1}>
          <p>Panelin altındakı dörd addıma baxın: qaralama, göndərilib, müştəri açıb, ödənilib.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">«Müştəri açıb» müştəri linki ilk dəfə açanda özü yazılır. Sizin baxmağınız sayılmır.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Müştəriyə göndərmək">
        <HelpStep n={1}>
          <p>Qaralamada <HelpKey>Göndər</HelpKey> basın, məktub və ya WhatsApp seçin.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Məktubla hesabın linki və PDF-i gedir. Hesabı özünüz vermisinizsə, <HelpKey>Göndərilmiş kimi qeyd et</HelpKey> basın.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="CRM özü xatırlatsın">
        <HelpStep n={1}>
          <p><HelpKey>CRM özü xatırladır</HelpKey> açarını yandırın. Günləri <HelpKey>Günləri dəyiş</HelpKey> ilə dəyişin.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Hər gün üçün müştəriyə bir xatırlatma gedir: WhatsApp yandırılıbsa mesaj, yoxdursa məktub, səhər 9-dan axşam 6-ya qədər. Hesab ödəniləndə dayanır. Yandırmasanız, müştəriyə yalnız siz yazırsınız.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Müştəri WhatsApp-da cavab yazıbsa, <HelpKey>3 gün sonra</HelpKey>, <HelpKey>Bir həftə sonra</HelpKey> və ya <HelpKey>Daha yazma</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Müştərinin sözü səhifənin yuxarısında durur. Siz seçənə qədər CRM bu hesab üzrə yazmır.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Səhvi düzəltmək">
        <HelpStep n={1}>
          <p>Sətir və ya məbləğ səhvdirsə, <HelpKey>Redaktə et</HelpKey> basın. Ödəniş səhvdirsə, administrator «Ödənişlər» blokunda <HelpKey>Geri al</HelpKey> basır.</p>
        </HelpStep>
        <HelpStep n={2}>
          <p>Hesab lazım deyilsə, <HelpKey>Daha çox</HelpKey> → <HelpKey>Hesabı ləğv et</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Hesab borca düşmür, siyahıda qalır və istənilən vaxt geri qaytarılır. Ödənişi olan hesab ləğv edilmir.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="security">Möhürlü PDF <HelpKey>PDF</HelpKey> düyməsindədir; möhürsüzü, surət çıxarmaq və təhvil-təslim aktı <HelpKey>Daha çox</HelpKey> altındadır.</HelpCallout>
    </div>
  )
}
