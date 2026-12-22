"use client"

/** Loyalty module (src/app/(dashboard)/loyalty/promo-codes/page.tsx): the forms ask one question at a time since 2026-12-22. */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function LoyaltyPromoCodesHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Loyallıq proqramına cavabdehsiniz" goal="Müştəriyə endirim kodu vermək və kassanın onu düzgün hesabladığına əmin olmaq">
        Bölmə: <HelpKey>Loyallıq</HelpKey> → <HelpKey>Promo kodlar</HelpKey>. Siyahıda hər kodun endirimi, şərti və neçə dəfə istifadə olunduğu görünür.
      </HelpScenario>

      <HelpSection title="Kod yaratmaq">
        <HelpStep n={1}>
          <strong>Endirim və kod.</strong> <HelpKey>Yeni kod</HelpKey> düyməsini basın. Endirimi faizlə və ya sabit məbləğlə seçin, sonra müştərinin deyəcəyi sözü yazın: latın hərfləri və rəqəmlər. Hazır nümunələr bir kliklə doldurur.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Müddət.</strong> <HelpKey>Həmişə</HelpKey>, hazır müddət və ya öz tarixləriniz. Son gün də sayılır: kod həmin gün axşama qədər işləyir.
        </HelpStep>
        <HelpStep n={3}>
          <strong>Şərtlər.</strong> Ən az alış məbləği, cəmi istifadə sayı və bir müştəri üçün istifadə sayı. Heç nə yazmasanız, kod hamıya və limitsiz işləyir.
        </HelpStep>
        <HelpStep n={4}>
          <strong>Yoxlamaq.</strong> Yandakı kuponda alış məbləğini dəyişin: kassa eyni hesabı aparır. Kod bu alışa işləmirsə, səbəbi yazılır.
        </HelpStep>
      </HelpSection>

      <HelpSection title="Sonra">
        <HelpStep n={1}>
          <strong>Söndürmək.</strong> Siyahıdakı açar kodu dərhal dayandırır, tarixçəsi qalır.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Dəyişmək.</strong> <HelpKey>Redaktə et</HelpKey>. Kodun özü və endirimin növü dəyişmir, qalan hər şey dəyişir.
        </HelpStep>
        <HelpStep n={3}>
          <strong>Silmək.</strong> Yalnız heç istifadə olunmamış kod silinir. İstifadə olunmuş kodu söndürün.
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip" label="Məsləhət">
        Reklam kampaniyası üçün cəmi istifadə sayı, ilk alış endirimi üçün isə bir müştəriyə 1 dəfə qoyun.
      </HelpCallout>
    </div>
  )
}
