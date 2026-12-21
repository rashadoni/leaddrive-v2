"use client"

/**
 * «Satış ssenariləri» — yardım (azərbaycanca). ru.tsx və en.tsx ilə eyni.
 */
import { HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function SequencesHelpAz() {
  return (
    <div className="space-y-6">
      <HelpSection title="Nə üçündür">
        <p>
          <strong>Satış ssenarisi</strong> bir müştəriyə toxunuşların planıdır: bu gün zəng et, sabah məktub yaz,
          iki gün sonra WhatsApp-da xatırlat. CRM kimə, nə və nə vaxt olduğunu yadda saxlayır, menecer isə hər
          səhər öz siyahısını görür və toxunuşları bir-bir bağlayır. Toxunuşları insan edir — ssenari özü heç
          nə göndərmir.
        </p>
      </HelpSection>

      <HelpSection title="Toxunuşları harada görmək olar">
        <dl className="rounded-md border p-3">
          <HelpDef term="Lid və kontakt kartı">«Satış ssenarisi» bloku: hansı ssenari, bütün addımlar günləri ilə və bu gün nə etmək lazımdır</HelpDef>
          <HelpDef term="Sövdələşmə">eyni blok sövdələşmənin kontaktı üçün — «İndi nə etmək lazımdır» altında</HelpDef>
          <HelpDef term="Menyu">«Satış ssenariləri» yanındakı rəqəm — bu günün toxunuşları; gecikmiş varsa, qırmızı</HelpDef>
          <HelpDef term="Səhər">saat 9:00-da zəngə və telefona bir bildiriş: bu gün neçə toxunuş var, neçəsi gecikib</HelpDef>
          <HelpDef term="«Satış ssenariləri» bölməsi">«Bu günkü toxunuşlar» siyahısının hamısı</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Toxunuşu bağlamaq">
        <dl className="rounded-md border p-3">
          <HelpDef term="Məktub">mövzu və mətn artıq kartdadır, düzəldin və <HelpKey>Məktubu göndər</HelpKey> basın — şirkətin poçtundan gedir</HelpDef>
          <HelpDef term="Zəng">nömrə və nə danışmalı. <HelpKey>Danışdıq</HelpKey> və ya <HelpKey>Cavab vermədi</HelpKey> — plan davam edir, <HelpKey>Razılaşdıq</HelpKey> — plan bitir</HelpDef>
          <HelpDef term="WhatsApp və SMS"><HelpKey>WhatsApp-da aç</HelpKey> sizin WhatsApp-ı hazır mətnlə açır, sonra <HelpKey>Göndərdim</HelpKey></HelpDef>
          <HelpDef term="Tapşırıq"><HelpKey>Edildi</HelpKey></HelpDef>
        </dl>
        <p>
          <HelpKey>Sabaha keçir</HelpKey> toxunuşu bir gün sürüşdürür, <HelpKey>Ötür</HelpKey> növbəti addıma keçir,
          <HelpKey>Müştəri cavab yazdı</HelpKey> planı dayandırır: söhbəti siz davam etdirirsiniz. <HelpKey>Bir daha əlaqə saxlama</HelpKey> (siyahıda) ssenarini dayandırır və bu ünvana daha yazmır. Öz
          günündə edilməyən toxunuş bağlanana qədər gecikmiş qalır.
        </p>
        <p>
          Səhv basdınızsa — ekranın aşağısındakı mesajda və ya kartın özündə <HelpKey>Geri qaytar</HelpKey>, on dəqiqə
          ərzində. Göndərilmiş məktubu geri qaytarmaq olmur.
        </p>
      </HelpSection>

      <HelpSection title="Ssenarini başlatmaq">
        <HelpStep n={1}>
          <p>
            Liddən və ya kontaktdan — kartın başlığında <HelpKey>Ssenariyə əlavə et</HelpKey>. Toxunuşları lidin
            məsulu edir.
          </p>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Sövdələşmədən — «Satış ssenarisi» blokunda «Müştəri ilə indi vəziyyət necədir?» sualına cavab verin. Sağda
            hansı gün nə edəcəyiniz görünür; mətni oxumaq üçün addımın üstünə basın. Sonra <HelpKey>Planı başlat</HelpKey>.
            Dörd hazır plan dərhal var, öz ssenariləriniz aşağıdadır. Başladığınız plan «Satış ssenariləri» bölməsinə
            düşür — orada mətnləri və günləri bütün şirkət üçün dəyişmək olar. Addımları sövdələşmənin məsulu edir.
            Kontaktı olmayan sövdələşmədə başlatmaq olmur — blok bunu deyəcək.
          </p>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Özü: ssenarinin ayarlarında nə vaxt başlayacağını qeyd edin — saytdan və ya lendinqdən müraciət,
            sövdələşmənin seçilmiş mərhələyə keçməsi, müştəriyə göndərilən kommersiya təklifi. Məsula ssenarinin
            başladığı barədə bildiriş gəlir.
          </p>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Ssenari nə vaxt dayanır">
        <p>
          Özü — müştəri cavab verəndə, görüş təyin olunanda və ya sövdələşmə bağlananda (qazanılan və ya
          uduzulan); nəyin dayandırdığını ssenaridə seçirsiniz. Əl ilə — kartda <HelpKey>Planı dayandır</HelpKey>.
          Kart son ssenarinin necə bitdiyini göstərir.
        </p>
        <HelpCallout kind="tip">
          <p>
            Boş bölmə dörd hazır ssenari təklif edir: saytdan müraciət, təklifdən sonra, soyuq kontakt, müştərini
            qaytar. Uyğun olanı götürün və mətnləri özünüzə uyğunlaşdırın.
          </p>
        </HelpCallout>
      </HelpSection>
    </div>
  )
}
