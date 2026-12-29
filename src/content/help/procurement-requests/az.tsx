"use client"

/**
 * «Satınalma sorğuları» — müştəri sifarişi altında alışın başlanğıcı (Azərbaycan dili).
 */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function ProcurementRequestsHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Satış meneceri və ya təchizat əməkdaşı" goal="Müştərinin sifarişi üçün lazım olanı təchizatdan istəmək və təchizatçılardan ən yaxşı qiyməti seçmək">
        Modul «Təchizat» təşkilatınızda açıq olmalıdır. Sorğunu satış yaradır, qiymətləri təchizat toplayır; alış qiymətlərini yalnız rəhbərlik, maliyyə və təchizat görür.
      </HelpScenario>

      <HelpSection title="Bütün yol bir baxışda">
        <p>Satış müştəri ilə razılaşır və sövdələşməyə məhsulları əlavə edir → təchizatdan alış istəyir → təchizat təchizatçılardan təkliflər toplayır və ən yaxşısını seçir → təklifdən təchizatçıya sifariş yaranır → sifariş limitlərə görə təsdiqlənir, göndərilir və mal qəbul edilir → sövdələşmədə real maya dəyəri və marja görünür. Yuxarıdakı video bu yolu əvvəldən axıra göstərir.</p>
      </HelpSection>

      <HelpSection title="Səhifədə nə var">
        <dl className="rounded-md border p-3">
          <HelpDef term="Siyahı">hər sorğunun nömrəsi (PR-0001), adı, sövdələşməsi, statusu və mövqelərinin sayı.</HelpDef>
          <HelpDef term="Süzgəclər"><HelpKey>Açıq</HelpKey>, <HelpKey>Qaralama</HelpKey>, <HelpKey>Sifariş edilib</HelpKey>, <HelpKey>Bağlanıb</HelpKey>, <HelpKey>Hamısı</HelpKey>.</HelpDef>
          <HelpDef term="Statuslar">Qaralama → Təchizata göndərilib → Təchizatda → Sifariş edilib → Bağlanıb; və ya Ləğv edilib.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Addım-addım: sövdələşmədən sorğu">
        <HelpStep n={1}>
          <p>Sövdələşməni açın, <HelpKey>Təchizat</HelpKey> vərəqinə keçin və <HelpKey>Satınalma istə</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Pəncərə: sövdələşmənin sətirləri ölçü vahidi ilə birlikdə artıq doldurulub; miqdarı dəyişmək, sətri silmək, lazım olan tarixi və qeyd yazmaq olar.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Dərhal təchizata göndər</HelpKey> işarəli qalsın və <HelpKey>Yarat</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Sorğu siyahıda «Təchizata göndərilib» statusu ilə görünür, təchizat əməkdaşı bildiriş alır. Sövdələşmə olmadan sorğu üçün bu səhifədə <HelpKey>Yeni sorğu</HelpKey> düyməsi var.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: təchizatçılar qiyməti özləri yazır">
        <HelpStep n={1}>
          <p>Sorğunu açın və <HelpKey>Qiymət istə</HelpKey> düyməsini basın. Təchizatçıları işarələyin, son günü seçin və <HelpKey>Göndər</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">E-poçtu olana dərhal öz linki ilə məktub gedir. Qalanlarına linki <HelpKey>WhatsApp</HelpKey> düyməsi ilə özünüz göndərin.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Təchizatçı linki qeydiyyatsız açır, qiymətləri yazır və göndərir. Müştərini, sövdələşməni və başqa təchizatçıları görmür.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Qiymətləri müqayisədə özü görünür, sizə bildiriş gəlir. Son günədək onları dəyişə bilər; susanlara CRM özü xatırladır.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p><HelpKey>Qiymət sorğusu</HelpKey> blokunda kimin cavab verdiyi, kimin açıb susduğu, kimin imtina etdiyi görünür. Oradan xatırlatmaq, təchizatçı və ya çertyoj əlavə etmək, vaxtı uzatmaq olar.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Gün keçəndən sonra cavab qəbul olunmur. Yeni gün qoysanız, sorğu yenidən açılır.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: təkliflər və sifariş">
        <HelpStep n={1}>
          <p>Sorğunu açın və <HelpKey>İşə götür</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Kartın yuxarısında «Təchizatçıların qiymətləri lazımdır» yazılır, sorğu sizin üzərinizdədir. Tünd zolaq həmişə sorğunun vəziyyətini, içindəki açıq rəngli düymə isə indi nə etmək lazım olduğunu göstərir.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Təklif əlavə et</HelpKey>: təchizatçını seçin, <HelpKey>Çatdırılma müddəti, gün</HelpKey>, <HelpKey>Şərtlər</HelpKey> və hər mövqe üçün <HelpKey>Vahidin qiyməti</HelpKey> yazın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Təklif cədvəldə ayrıca sütun kimi görünür; hər sətirdə ən aşağı qiymət yaşıl ilə seçilir (yalnız eyni valyutadakı qiymətlər müqayisə olunur), aşağıda hər təklifin məbləği. «3 mövqedən 2» — təchizatçı hamısına qiymət verməyib, ona görə məbləği azdır.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Açıq rəngli <HelpKey>Sifariş et: …</HelpKey> düyməsini basın — o, bütün mövqelər üzrə ən ucuz olanı təklif edir — və ya başqa təklifin altında <HelpKey>Sifariş et</HelpKey> basıb təsdiqləyin.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Təchizatçıya sifariş qaralama kimi yaranır və «Bu sorğu üzrə sifarişlər» bölməsində görünür; sorğunun statusu «Sifariş edilib» olur. Təchizatçı gecikəndə zolaq bunu qırmızı ilə yazır, hamısı gələndə sorğunu bağlamağı təklif edir.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">Lazım olmayan təklifi silmək lazım deyil — <HelpKey>Rədd et</HelpKey> basın, sonra fikrinizi dəyişsəniz, <HelpKey>Qaytar</HelpKey> ilə geri qaytarın. Sorğunu ləğv etmək və ya vaxtından əvvəl bağlamaq — <HelpKey>Daha çox</HelpKey> içindədir.</HelpCallout>

      <HelpCallout kind="warning">Sorğu göndərildikdən sonra sövdələşmə dəyişərsə (miqdar, mövqe, müştərinin təsdiqi), sorğu «sövdələşmə dəyişib — yoxlayın» qeydi alır və təchizat bildiriş alır.</HelpCallout>

      <HelpCallout kind="security">Satış öz sorğusunu izləyir, amma təchizatçıların qiymətlərini görmür: «Qiymətləri rəhbərlik, maliyyə və təchizat görür».</HelpCallout>
    </div>
  )
}
