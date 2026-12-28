"use client"

/** Reconciliation with customers — the list, the letter, the difference, the customer's page (Azerbaijani; 2026-12-28). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function InvoicesReconcileHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Müştərilərin sizinlə eyni borcu görüb-görmədiyini bilmirsiniz" goal="Hamı ilə üzləşmək və fərqi tapmaq">
        <HelpKey>Hesab-fakturalar</HelpKey> bölməsini açın və <HelpKey>Üzləşmə</HelpKey> görünüşünü seçin. Halqa neçə müştərinin razı olduğunu göstərir. Aşağıda birinci razı olmayanlar durur.
      </HelpScenario>

      <HelpSection title="Aktı necə göndərmək olar">
        <HelpStep n={1}>
          <p>Yuxarıda dövrü seçin: il və ya rüb. Hesablar və ödənişlər proqramdadır, akt özü yığılır.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Hər müştərinin sətrində dövrün son gününə borcu yazılıb.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Hamıya göndər</HelpKey> basın. Göndərmək istəmədiyinizin işarəsini götürün və göndərin.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Məktub şirkətinizin poçtundan gedir: içində PDF və cavab düyməsi var. E-poçtu olmayan müştəri üçün <HelpKey>Link</HelpKey> basın və linki özünüz, məsələn WhatsApp ilə göndərin.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Susanlara <HelpKey>Xatırlat</HelpKey> basın. Bir müştəriyə gündə bir dəfədən çox yazılmır.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Sətirdə müştərinin aktı açıb-açmadığı görünür.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Müştəri nə görür">
        <HelpStep n={1}>
          <p>Müştəri linki açır, qeydiyyat lazım deyil. Orada borc, hesablar, ödənişlər və iki düymə var: <HelpKey>Hər şey düzdür</HelpKey> və <HelpKey>Uyğun gəlmir</HelpKey>.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Göndərilmiş aktın kartında <HelpKey>Müştəri necə görür?</HelpKey> həmin səhifəni açır.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Uyğun gəlmirsə, müştəri səbəbi seçir: <HelpKey>Ödənişimiz görünmür</HelpKey>, <HelpKey>Bu hesab bizim deyil</HelpKey> və ya <HelpKey>Bizdə qalıq başqadır</HelpKey>.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Cavab gələn kimi sizə bildiriş gəlir, müştəri siyahıda birinci sıraya qalxır.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Fərqi necə tapmaq olar">
        <HelpStep n={1}>
          <p><HelpKey>Fərqə bax</HelpKey> basın. Kartda üç rəqəm yan-yana durur: <HelpKey>Sizdə</HelpKey>, <HelpKey>Müştəridə</HelpKey>, <HelpKey>Fərq</HelpKey>.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Altında müştərinin sözü və əlavə etdiyi ödəniş sənədi var.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Müştəri ödənişdən danışırsa, proqram onu bank çıxarışında axtarır. <HelpKey>Bankda tapıldı</HelpKey> yazılıbsa, <HelpKey>Hesaba yaz</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Pul ən köhnə hesablara yazılır, artığı müştərinin avansı olur. Bunu Bankda geri almaq olar.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Bankda belə ödəniş yoxdursa, <HelpKey>Özüm yazım</HelpKey> basın və ya müştəriyə <HelpKey>Cavab yaz</HelpKey>.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Cavabınız müştərinin səhifəsində görünür və ona məktubla gedir.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Rəqəmlər dəyişəndən sonra <HelpKey>Yeni aktı göndər</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Köhnə link də yeni aktı açır.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Kağızda imza lazımdırsa">
        <HelpStep n={1}>
          <p>Kartda <HelpKey>PDF</HelpKey> basın: aktda hər iki tərəfin imza və möhür yeri var.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Linkdəki cavab imza deyil. Hüquqi qüvvəli akt lazımdırsa, PDF-i çap edib imzalayın.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">Hər valyuta üçün ayrıca akt olur. Qaralama və ləğv edilmiş hesablar akta düşmür, müştərinin qabaqcadan ödədiyi pul isə düşür.</HelpCallout>
      <HelpCallout kind="security">Şirkətdə «Mühasibat» açıqdırsa, borclar orada aparılır və aktlar da orada yazılır. Siyahını hesab-fakturalar açıq olanlar görür, bankdakı ödənişi hesaba isə maliyyəyə yaza bilənlər yazır.</HelpCallout>
    </div>
  )
}
