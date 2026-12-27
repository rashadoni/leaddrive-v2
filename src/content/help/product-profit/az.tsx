"use client"

/** «Məhsul üzrə qazanc» (/reports/products): sales less the cost of goods, by product. */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function ProductProfitHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Şirkətin satışına cavabdehsiniz" goal="Hansı malın qazandırdığını, hansının zərərinə satıldığını görmək">
        Menyudan <HelpKey>Məhsul üzrə qazanc</HelpKey> bölməsini açın. Yuxarıda ən çox zərər gətirən məhsul yazılır; belə məhsul yoxdursa, bu da deyilir.
      </HelpScenario>

      <HelpSection title="Hesabata necə baxmalı">
        <HelpStep n={1}>
          <p>Dövrü seçin: bu ay, keçən ay, bu rüb və ya bu il.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Satış, maya dəyəri və qazanc həmin günlərin keçirilmiş sənədlərindən hesablanır, ƏDV-siz. Geri qaytarılan mal çıxılır.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Məhsulun sətrinə basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Satış, maya dəyəri, orta qiymət və biri üçün qazanc açılır. Zərərinə satılanda ən az hansı qiymətin lazım olduğu yazılır.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p><HelpKey>Zərər gətirən</HelpKey> və ya <HelpKey>Çox satılan</HelpKey> düyməsini basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Sıra dəyişir: əvvəlcə zərərli, ya da ən çox satılan məhsullar gəlir.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p><HelpKey>Excel</HelpKey> düyməsini basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Eyni rəqəmlər cədvəl kimi yüklənir.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Nəyi bilmək lazımdır">
        <p>Kirayə, maaş və digər xərclər burada yoxdur: yalnız malın öz qazancı sayılır. Maya dəyəri yazılmayan məhsul aşağıda ayrıca durur, qazancı uydurulmur.</p>
      </HelpSection>
    </div>
  )
}
