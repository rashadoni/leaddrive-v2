"use client"

/** «Tenderlər» (Azərbaycan dili). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function ProcurementTendersHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Təchizat" goal="Böyük alışı ədalətli keçirmək: qiymətləri son tarixədək heç kim görməsin, qərarın səbəbi yazılı qalsın">Tender satınalma sorğusundan yaranır. Təchizatçılar linki açıb qiymətini yazır, qeydiyyat lazım deyil. Qiymət möhürlənir və son tarixədək heç kimə göstərilmir.</HelpScenario>

      <HelpSection title="Sözlər">
        <dl className="rounded-md border p-3">
          <HelpDef term="Zərf">təchizatçının möhürlənmiş cavabı. Möhürün nömrəsi ona məktubla gedir, protokolda da eyni nömrə olur.</HelpDef>
          <HelpDef term="Hissə">ayrıca qalibi ola bilən mövqelər.</HelpDef>
          <HelpDef term="Bal">qiyməti və müddəti proqram hesablayır, keyfiyyətə siz ulduz verirsiniz.</HelpDef>
          <HelpDef term="Gözləmə">qərardan sonrakı günlər: iştirakçılar etiraz edə bilər, sifariş verilmir.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Addım-addım">
        <HelpStep n={1}>
          <p>Sorğunu açın və <HelpKey>Tender keçir</HelpKey> basın. Beş addım var: nə, necə seçirik, nə soruşuruq, kim və nə vaxt, yoxla. «Nə soruşuruq»da qiymətdən başqa bilmək istədiklərinizi yazın: zəmanət, çatdırılma, təcrübə.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Sonda nə olacağı yazılır: neçə məktub gedəcək, zərflər nə vaxt açılacaq.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Sual gəlsə, <HelpKey>Cavabla</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Cavabı bütün iştirakçılar görür, kimin soruşduğu yazılmır.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Son tarixdən sonra <HelpKey>Zərfləri aç</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Bütün zərflər birlikdə açılır, qiymətlər və ballar yan-yana görünür.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Ulduz verin, qalibi seçin, <HelpKey>Qərar ver</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Hamıya məktub gedir. Ən yaxşısını seçməsəniz, səbəb soruşulur.</HelpCallout>
        </HelpStep>
        <HelpStep n={5}>
          <p>Gözləmə bitəndə <HelpKey>Sifarişləri yarat</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Hər qalib üçün bir sifariş yaranır və adi qaydada təsdiqə gedir. Müqavilənin qaralaması «Müqavilələr»də özü yaranır; rekvizit çatmırsa, hansı olduğu yazılır.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Auksion: qiymət gözünüzün qabağında düşür">
        <p>Auksionda təchizatçılar ən aşağı qiyməti görür və ondan aşağı yazır, kimin qiyməti olduğunu bilmirlər. Eyni malı çoxları satanda işə yarayır.</p>
        <HelpStep n={1}>
          <p>Sorğuda <HelpKey>Auksion keçir</HelpKey> basın: nə vaxt başlasın, nə qədər getsin, ən azı neçə faiz endirsinlər və kimi çağırırıq.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Dəvət məktubları gedir. Təchizatçı qeydiyyatsız, öz linki ilə girir.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Saatı çatanda səhifəni açıq saxlayın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Ən aşağı qiymət, qalan vaxt və qiymətin necə düşdüyü öz-özünə yenilənir. Son 5 dəqiqədə yeni ən aşağı qiymət gəlsə, vaxt 5 dəqiqə uzanır.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Vaxt bitəndə qalibi seçin.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Sifariş qaralama kimi yaranır, iştirakçılara nəticə yazılır. Ən aşağı qiyməti seçməsəniz, səbəbi soruşacağıq.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="warning">Müddəti yalnız uzatmaq olar. Son tarixdən əvvəl zərfi açmaq mümkün deyil: bunu baza özü qadağan edir.</HelpCallout>

      <HelpCallout kind="tip">Bütün iş «Protokol» düyməsi ilə PDF-də saxlanılır: kim dəvət olunub, möhürlər, ballar, səbəblər.</HelpCallout>

      <HelpCallout kind="security">Qiymətləri yalnız alış qiymətlərini görmək hüququ olanlar görür. Tender gedən sorğudan başqa yolla sifariş vermək olmur. Hansı məbləğdən tender lazım olduğunu administrator «Təsdiq limitləri»ndə yazır.</HelpCallout>
    </div>
  )
}
