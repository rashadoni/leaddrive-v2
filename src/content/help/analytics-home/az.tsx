"use client"

/** /reports — what the figures are and where they come from (lib/reports/home). */
import { HelpSection, HelpStep } from "@/components/help/help-content"

export default function AnalyticsHomeHelpAz() {
  return (
    <div className="space-y-6">
      <HelpSection title="Səhifəni necə oxumalı">
        <HelpStep n={1}><p>Yuxarıdakı cümlə əsas rəqəmi və ən çox pisləşəni deyir. Altında ən vacib dörd rəqəm durur.</p></HelpStep>
        <HelpStep n={2}><p>Dövrü sağ yuxarıda seçin: həftə, ay, rüb və ya il. Müqayisə əvvəlki dövrün eyni günləri ilədir: 1–25 dekabr 1–25 noyabrla.</p></HelpStep>
        <HelpStep n={3}><p>«Nə dəyişib» blokunda əvvəl pisləşənlər gəlir. Rəqəmin altında ən çox dəyişən müştəri və ya əməkdaş yazılır. Bu, qeydlərdən oxunan faktdır, səbəb haqqında təxmin deyil.</p></HelpStep>
        <HelpStep n={4}><p>İstənilən rəqəmə basın: sağda onu yaradan qeydlər açılır. Satış qrafikində qazanılmış ayın sütununa da basmaq olar.</p></HelpStep>
      </HelpSection>
      <HelpSection title="Rəqəmlər haqqında bilin">
        <HelpStep n={1}><p>Bloklar yalnız qoşulmuş və sizə açıq olan bölmələr üçündür. Siz yalnız öz siyahılarınızda gördüyünüz qeydləri sayılmış görürsünüz.</p></HelpStep>
        <HelpStep n={2}><p>«Bu günə» yazılan rəqəmlər (gecikmiş borc, gecikən tapşırıqlar, cavabsız təkliflər) indiki vəziyyətdir, onların əvvəlki dövrlə müqayisəsi yoxdur.</p></HelpStep>
        <HelpStep n={3}><p>Müxtəlif valyutalar toplanmır. Bir neçə valyuta varsa, yuxarıda valyutanı seçin.</p></HelpStep>
        <HelpStep n={4}><p>«İlk cavab, adətən» — yazışmaların yarısında cavab bundan tez verilib. Bir uzun gözləmə bu rəqəmi dəyişmir.</p></HelpStep>
      </HelpSection>
      <HelpSection title="Öz sualınız">
        <HelpStep n={1}><p>Aşağıdakı sahəyə sualı yazın və ya hazır suala basın. Da Vinci sualı hesabata çevirir, rəqəmi isə CRM özü hesablayır. Nəyin hesablandığı cavabın üstündə yazılır.</p></HelpStep>
        <HelpStep n={2}><p>Hesabatları saxlamaq hüququnuz varsa, cavabı hər həftə e-poçtunuza göndərə bilərsiniz. Göndərməni «Hesabat konstruktoru»nda dayandırırlar.</p></HelpStep>
      </HelpSection>
    </div>
  )
}
