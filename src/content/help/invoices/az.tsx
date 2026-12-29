"use client"

/** Customer invoices — the list, who owes, what repeats every month (rewritten 2026-12-27 with the screen). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function InvoicesHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Müştərilərə hesab yazırsınız" goal="Kimin nə qədər borclu olduğunu görmək və pulu vaxtında almaq">
        Açın: <HelpKey>Hesab-fakturalar</HelpKey>. Yuxarıda müştərilərin borcu, altında hesabların siyahısı durur.
      </HelpScenario>

      <HelpSection title="Borcu necə oxumalı">
        <HelpStep n={1}>
          <p>Tünd paneldə ümumi borcu və bunun nə qədərinin gecikdiyini görürsünüz. Başqa valyuta ayrıca yazılır, manata qatılmır.</p>
        </HelpStep>
        <HelpStep n={2}>
          <p>Sütunlardan birinə basın: vaxtı gəlməyib, 1–30, 31–60 və ya 60 gündən çox.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Siyahıda yalnız həmin sütunun saydığı hesablar qalır. Yenidən basanda hamısı qayıdır.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Gecikənlərə necə xatırlatmalı">
        <HelpStep n={1}>
          <p><HelpKey>Gecikənlərə xatırlat</HelpKey> düyməsini basın, siyahıya baxın və <HelpKey>Göndər</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Hər hesaba bir xatırlatma gedir. Kimə WhatsApp, kimə məktub gedəcəyi sətrində yazılıb. Cavab yazmış müştəri işarəsiz durur, bu gün xatırladılanlar ikinci dəfə təklif olunmur.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Bir müştəriyə yazmaq üçün onun sətrində <HelpKey>Xatırlat</HelpKey> basın. Məktubun mətnini dəyişə və ya WhatsApp seçə bilərsiniz.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">WhatsApp xatırlatmaları yandırılıbsa, mesaj şirkətin nömrəsindən özü gedir. Yandırılmayıbsa, WhatsApp hazır mətnlə açılır və mesajı siz göndərirsiniz.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Pul gələndə">
        <HelpStep n={1}>
          <p>Hesabın sətrində <HelpKey>Ödənildi</HelpKey> basın. Məbləğ qalan borcdur, gün bu gündür; başqa cür ödənilibsə, dəyişin və <HelpKey>Ödənişi yaz</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Tam ödənilən hesab «Ödənilib» qrupuna keçir, qismən ödənilən qalığı ilə yerində qalır. Administrator səhvi elə bildirişdəki <HelpKey>Geri al</HelpKey> ilə qaytara bilər.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Başqa görünüşlər">
        <HelpStep n={1}>
          <p><HelpKey>Debitor borcları</HelpKey>: kim borcludur və ən köhnə borcu neçə gündür. <HelpKey>Hesabları</HelpKey> basanda onun hesabları açılır.</p>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Hər ay</HelpKey>: özü yaranan hesablar, nə qədər və hansı günlər. <HelpKey>Aç</HelpKey> müştərinin bütün aylarını göstərir; qiymət də orada dəyişir, ay da orada buraxılır, hesab da orada dayandırılır.</p>
        </HelpStep>
        <HelpStep n={3}>
          <p><HelpKey>Üzləşmə</HelpKey>: müştəri sizinlə eyni borcu görürmü. Hamıya akt gedir, müştəri linkdə cavab verir, uyğun gəlməyəndə proqram fərqi göstərir.</p>
        </HelpStep>
        <HelpStep n={4}>
          <p><HelpKey>Rəqəmlər</HelpKey> qrafikləri, <HelpKey>Excel</HelpKey> seçilmiş hesabları fayl kimi açır.</p>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="security">Hesabları «Maliyyə»si açıq olanlar görür. Yazmaq, xatırlatmaq və ödəniş qeyd etmək administrator, menecer və maliyyəçinin işidir.</HelpCallout>
    </div>
  )
}
