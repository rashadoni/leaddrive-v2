"use client"

/**
 * «Təchizatçı sifarişləri» — təsdiq, göndərmə, çatdırılma və qəbul (Azərbaycan dili).
 */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function ProcurementOrdersHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Təchizat əməkdaşı, rəhbər və ya maliyyə" goal="Sifarişi təsdiqdən keçirmək, təchizatçıya göndərmək və malı qəbul etmək">
        Sifariş satınalma sorğusundakı təchizatçı təklifindən yaranır. Kimin təsdiqlədiyini «Təsdiq limitləri» müəyyən edir.
      </HelpScenario>

      <HelpSection title="Səhifədə nə var">
        <dl className="rounded-md border p-3">
          <HelpDef term="Siyahı">nömrə (PO-0001), təchizatçı, sövdələşmə, status, gözlənilən tarix və məbləğ.</HelpDef>
          <HelpDef term="Süzgəclər"><HelpKey>Açıq</HelpKey>, <HelpKey>Təsdiq gözləyir</HelpKey>, <HelpKey>Yalnız gecikənlər</HelpKey>, <HelpKey>Qəbul edilib</HelpKey>, <HelpKey>Ləğv edilib</HelpKey>, <HelpKey>Hamısı</HelpKey>.</HelpDef>
          <HelpDef term="Statuslar">Qaralama → Təsdiq gözləyir → Təsdiqlənib → Təchizatçıya göndərilib → İstehsaldadır → Yoldadır → Qismən qəbul edilib → Qəbul edilib; həmçinin Rədd edilib və Ləğv edilib.</HelpDef>
          <HelpDef term="Sifarişin səhifəsi">yuxarıda — sifarişin indiki vəziyyəti, növbəti addımın düyməsi, tarix və məbləğ. Aşağıda <HelpKey>Mövqelər</HelpKey> (miqdar, qiymət, nə qədər qəbul edilib), <HelpKey>Təsdiq</HelpKey> (kim nə qərar verib), təchizatçının əlaqələri və adlarla <HelpKey>Tarixçə</HelpKey>. Qalan əməliyyatlar, məsələn ləğv, — <HelpKey>Daha çox</HelpKey> düyməsindədir.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Addım-addım: təsdiqdən göndərməyə">
        <HelpStep n={1}>
          <p>Qaralama sifarişi açın və <HelpKey>Təsdiqə göndər</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Status «Təsdiq gözləyir» olur; «Təsdiq» bölməsində məbləğə görə qurulan zəncir görünür — məsələn, «1. Lalə Quliyeva».</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Təsdiqləyən <HelpKey>Təsdiqlə</HelpKey> basır və ya <HelpKey>Rədd et</HelpKey> ilə səbəb yazır.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Təsdiqlənəndə status «Təsdiqlənib» olur; rədd edilmiş sifariş düzəldilib yeni redaksiya kimi yenidən göndərilə bilər.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p><HelpKey>Təchizatçıya göndər</HelpKey> basın. Sifariş məktubla getsin deyə <HelpKey>Sifarişin PDF-ini təchizatçıya e-poçtla göndər</HelpKey> işarəsini saxlayın, ünvanı və PDF-in dilini yoxlayın. İşarə olmasa, məktub getmir: yalnız status dəyişir.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Status «Təchizatçıya göndərilib» olur; məktubun nəticəsi tarixçəyə yazılır. PDF-i istənilən vaxt <HelpKey>PDF</HelpKey> düyməsi ilə açmaq olar.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: çatdırılma və qəbul">
        <HelpStep n={1}>
          <p>Təchizatçı xəbər verdikcə <HelpKey>Təchizatçı hazırlamağa başladı</HelpKey> və <HelpKey>Mal göndərilib</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Hər status dəyişikliyi tarixçədə qalır.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Müddət dəyişirsə — <HelpKey>Müddəti dəyiş</HelpKey>: yeni tarix və <HelpKey>Müddət niyə dəyişdi?</HelpKey>.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Yeni gözlənilən tarix başlıqda görünür; səbəbsiz göndərilmiş sifarişin tarixini dəyişmək olmur.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Mal gələndə <HelpKey>Malı qəbul et</HelpKey> basın və hər mövqe üzrə indi gələn miqdarı yazın. Hamısı gəlibsə, <HelpKey>Hamısı gəlib</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">«Qəbul edilib» sütununda məsələn «8 / 12» görünür, status «Qismən qəbul edilib» olur; hamısı gəldikdə — «Qəbul edilib».</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Təchizatçı, anbar və faktura">
        <HelpStep n={1}>
          <p>Sifarişi məktubla və ya <HelpKey>WhatsApp</HelpKey> linki ilə göndərin. Təchizatçı onu qeydiyyatsız açır və cavab verir: təsdiq edirəm, başqa gün, bacarmıram.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Cavab <HelpKey>Təchizatçının cavabı</HelpKey> blokunda görünür. Başqa gün istəyirsə, bir düymə ilə razılaşın. Öz fakturasını da orada əlavə edə bilər.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>«Anbar» varsa, <HelpKey>Anbara qəbul et</HelpKey> basın, neçə gəldiyini və hansı mal olduğunu yazın, mədaxili hazırlayın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">«Mədaxil» qaralaması açılır. Onu keçirəndə sifariş özü qeyd olunur. Keçirməni ləğv etsəniz, qeyd də götürülür.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>«Maliyyə» varsa, fakturanı <HelpKey>Faktura əlavə et</HelpKey> düyməsi ilə yazın və ya bu təchizatçının fakturalarından seçin.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">CRM nə sifariş olunduğunu, nə gəldiyini və nə qədər yazıldığını tutuşdurur. Düz gəlmirsə, başqa əməkdaş səbəbini yazanadək ödəniş gözləyir.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">Gözlənilən günün özündə sifariş hələ gecikmiş sayılmır. Gün bitib, mal qəbul edilməyibsə, sistem bunu hər saat yoxlayır: «Gecikir» qeydi qoyur və sövdələşmənin sahibini, sorğunu yaradanı və təchizatı bir dəfə xəbərdar edir.</HelpCallout>

      <HelpCallout kind="warning">Sifarişdən artığını qəbul etmək mümkün deyil. Sövdələşmə göndərildikdən sonra dəyişərsə, sifariş «sövdələşmə dəyişib — yoxlayın» qeydi alır: təchizatçı ilə danışın və «Yoxlanıldı» basın.</HelpCallout>

      <HelpCallout kind="security">Sifarişi yaradan öz sifarişini təsdiqləyə bilməz; administrator istənilən addımı təsdiqləyə bilər. Satış sifarişin statusunu görür, qiymətləri görmür.</HelpCallout>
    </div>
  )
}
