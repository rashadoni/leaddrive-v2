"use client"

/**
 * «Təchizat hesabatları» — pul, vaxt və marja (Azərbaycan dili).
 */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function ProcurementReportsHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Rəhbər, maliyyə və ya təchizat" goal="Dövr üzrə alışa baxmaq: nə qədər pul getdi, kim vaxtında gətirir, satışdan bizə nə qaldı">
        Hesabatda seçilmiş dövrdə yaradılan təchizatçı sifarişləri var. Hesabatları və onların fayllarını rəhbərlik, maliyyə və təchizat görür.
      </HelpScenario>

      <HelpSection title="Səhifədə nə var">
        <dl className="rounded-md border p-3">
          <HelpDef term="Tünd zolaq">bir cümlə ilə cavab: təsdiqlənmiş sifarişlərə nə qədər pul getdi, neçə çatdırılma vaxtında gəldi. Sağda sifariş sayı, vaxtında gələnlərin faizi, orta gecikmə və təsdiqin neçə saat çəkdiyi.</HelpDef>
          <HelpDef term="Nəyə baxmaq lazımdır">ən çox gecikən sifariş, tez-tez gecikən təchizatçı (iki və daha çox, sifarişlərin ən azı üçdə biri) və ən az qazandıran sövdələşmə. Deməyə bir şey yoxdursa, blok görünmür.</HelpDef>
          <HelpDef term="Kim vaxtında gətirir?">hər kvadrat bir sifarişdir: yaşıl vaxtında gəlib, qırmızıda neçə gün gecikdiyi yazılıb, boş kvadrat hələ yoldadır və ya təsdiq gözləyir.</HelpDef>
          <HelpDef term="Satışdan bizə nə qaldı?">müştəri nə qədər ödəyir, mal neçəyə başa gəlib, bizə nə qalır. Başqa valyutada sifariş varsa, hesablanmır.</HelpDef>
          <HelpDef term="Pul hansı ayda getdi?">hər sütun bir aydır.</HelpDef>
          <HelpDef term="Sifarişlər">hamısı, gecikən, yolda olan, təsdiq gözləyən, qəbul edilən və ləğv edilən.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Addım-addım">
        <HelpStep n={1}>
          <p>Yuxarıda dövrü seçin: <HelpKey>30 gün</HelpKey>, <HelpKey>3 ay</HelpKey>, <HelpKey>Yarım il</HelpKey>, <HelpKey>Bir il</HelpKey> və ya <HelpKey>Öz tarixim</HelpKey>.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Bütün səhifə həmin dövr üzrə yenilənir.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Təchizatçıya basın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Onun son sifarişləri və kartına keçid açılır.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Aya basın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Aşağıda yalnız həmin ayın sifarişləri qalır. <HelpKey>Bütün aylar</HelpKey> hamısını qaytarır.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Rəhbərə göndərmək üçün <HelpKey>PDF yüklə</HelpKey> və ya <HelpKey>Excel yüklə</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Seçilmiş dövrün eyni rəqəmləri fayl kimi yüklənir.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">Gecikmə təqvim günləri ilə hesablanır: gözlənilən tarixlə faktiki qəbul arasında. Müddəti yazılmayan sifariş nə vaxtında, nə də gecikən sayılır.</HelpCallout>

      <HelpCallout kind="warning">Valyutalar toplanmır: hər valyuta ayrıca yazılır, aylar üzrə sütunlarda isə valyutanı özünüz seçirsiniz.</HelpCallout>
    </div>
  )
}
