"use client"

/** The «Finance» panel: the money now, what waits today, the months and the sections (rewritten 2026-12-27 with the screen). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function FinanceoverviewHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Biznes sahibi, rəhbər və ya mühasibsiniz" goal="Bir baxışda nə qədər pul olduğunu, kimin borclu olduğunu və bu gün nə etmək lazım olduğunu görmək">
        Menyudan <HelpKey>Maliyyə paneli</HelpKey> bölməsini açın. Panel yalnız göstərir: burada heç nə dəyişmir, hər rəqəm isə aid olduğu ödənişləri açır.
      </HelpScenario>

      <HelpSection title="Yuxarıda pulunuz">
        <HelpStep n={1}>
          <p>Borc sətrinin üstünə basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Müştərilərin və ya ödənişlərin siyahısı açılır.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Qalıq məlum deyilsə, <HelpKey>Çıxarış yüklə</HelpKey> düyməsini basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz"><HelpKey>Bank</HelpKey> açılır. CRM qalığı uydurmur: çıxarış yoxdursa, bunu yazır.</HelpCallout>
        </HelpStep>
        <dl className="rounded-md border p-3">
          <HelpDef term="Bankda və kassada">Son çıxarışlardakı qalıq, ondan sonra yazılan ödənişlər və kassa.</HelpDef>
          <HelpDef term="Debitor borcları">Müştərilərin ödəmədiyi hesablar. Zolaqlı hissə hələ gəlməyən puldur.</HelpDef>
          <HelpDef term="Kreditor borcları">Təchizatçıların ödənilməmiş hesabları və ödəniş tapşırıqları.</HelpDef>
          <HelpDef term="Qalacaq">Hamı sizə ödəsə və siz hamıya ödəsəniz, nə qədər qalacaq.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Bu gün sizi nə gözləyir">
        <HelpStep n={1}>
          <p><HelpKey>Bu gün sizi gözləyir</HelpKey> siyahısında hər iş növünün bir sətri və bir düyməsi var.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Neçə iş olduğu, cəmi məbləğ və ən böyüyünün kim olduğu yazılır. İşlər çoxalanda siyahı uzanmır.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Düyməni basın: <HelpKey>Yoxla</HelpKey>, <HelpKey>Xatırlat</HelpKey>, <HelpKey>Ödə</HelpKey> və ya <HelpKey>Cavab ver</HelpKey>.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Həmin işin öz səhifəsi açılır, artıq lazımi siyahı ilə.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Aylar üzrə pul">
        <HelpStep n={1}>
          <p><HelpKey>Aylar üzrə pul</HelpKey> qrafikində ayın üstünə basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Altında o ay nə qədər gəlib, nə qədər gedib və <HelpKey>Nəyə gedib</HelpKey> açılır. <HelpKey>Bütün ili göstər</HelpKey> bütün ili bir yerdə göstərir.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Rəqəmin və ya xərcin üstünə, ya da <HelpKey>Ödənişlərin özünü göstər</HelpKey> düyməsinə basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz"><HelpKey>Bank</HelpKey> bölməsində məhz bu rəqəmi yaradan ödənişlər açılır.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p><HelpKey>Hələ yoxlanmayıb</HelpKey> sətrinə baxın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Bu, bankın göstərdiyi, amma nə olduğu hələ deyilməyən puldur. Cəmə daxildir; suallara cavab verdikcə azalır.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Bölmələr və Excel">
        <HelpStep n={1}>
          <p>Aşağıdakı bölmələrdən birinin üstünə basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Hər birinin altında indi orada nə olduğu yazılıb: neçə ödənilməmiş hesab, neçə yoxlanmamış qaimə.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Yuxarıda <HelpKey>Excel</HelpKey> düyməsini basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Göstərilən ilin hesabatı endirilir. Bütün valyutalar oradadır, hər biri öz sətrində.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="«Mühasibat» da işləyirsə">
        <HelpStep n={1}>
          <p>Uçotda yazılan pul bu rəqəmlərə bir dəfə daxil olur, heç nəyi təkrar yazmaq lazım deyil. <HelpKey>«Mühasibat»da qalan işlər</HelpKey> sətri orada nəyin cavab gözlədiyini və yalnız orada görünən borcları deyir.</p>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Çıxarışı aç</HelpKey> düyməsi cavab gözləyən əməliyyatlara, <HelpKey>Borcları aç</HelpKey> borclara aparır.</p>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <ul className="list-disc space-y-1 pl-5">
          <li>CRM-də məzənnə yoxdur, ona görə fərqli valyutalar toplanmır: o biri valyuta yanda yazılır, üstünə basanda panel ona keçir.</li>
          <li>Pul ödənişin öz ayında durur, hesabın yazıldığı ayda yox.</li>
          <li>Satış proqnozu doldurulubsa, qrafikdə qırıq xətt satış planıdır.</li>
        </ul>
      </HelpCallout>

      <HelpCallout kind="security">Paneli «Maliyyə» açıq olan əməkdaşlar görür. Rəqəmlər yalnız sizin şirkətinizindir.</HelpCallout>
    </div>
  )
}
