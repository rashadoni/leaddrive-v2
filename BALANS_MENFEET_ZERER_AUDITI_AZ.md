# Balans və mənfəət və zərər hesabatının auditi

Tarix: 29.12.2026. Budaq: `erp/047o-balance-sheet-and-profit-report`. Ekran: `/accounting/reports/forms`.

Hesablama yalnız təcrid edilmiş sınaq bazasında, uydurma məlumatlarla yoxlanılıb. Real bazaya qoşulma, real yazılış, bağlanmış dövrün açılması olmayıb.

## Nəticə

| Göstərici | 2026 | 2025 |
|---|---:|---:|
| Cəmi aktivlər | 125 000,00 | 95 000,00 |
| Cəmi kapital və öhdəliklər | 125 000,00 | 95 000,00 |
| **Balans fərqi** | **0,00** | **0,00** |
| Əməliyyat mənfəəti | 33 000,00 | 27 000,00 |
| Vergidən əvvəl mənfəət | 30 000,00 | 25 000,00 |
| Mənfəət vergisi | 6 000,00 | 5 000,00 |
| **Xalis mənfəət** | **24 000,00** | **20 000,00** |

Rəqəmlər 31.12.2024 ilkin qalıqlarından və iki ilin yazılışlarından yığılıb. Sənədin E bölməsinin bütün sətirləri iki il üzrə düz gəlir.

## Düzəldilmiş səhvlər

| № | Səhv | Əvvəl | İndi | Fərq | Yer |
|---|---|---|---|---:|---|
| 1 | Bir alıcının avansı başqa alıcının borcundan çıxılırdı | Sətir 21 = 3 000, sətir 54 = 0 | Sətir 21 = 5 000, sətir 54 = 2 000 | 2 000 (hər iki tərəfdə) | `forms.ts` → `bothSides`; `forms-store.ts` → `readPieces`, `readBalance` |
| 2 | Xərclər növlər üzrə: «Sair əməliyyat xərcləri» (731) «Digər əməliyyat xərcləri»nə də düşürdü | Digər = 50 | Digər = 0, 50 yalnız sair xərclərdə | 50 | `forms.ts` → `natureOf` |
| 3 | Hazır məhsulun silinməsi və artıq çıxması istehsalın artımı sayılırdı | Artım = 470, digər = 95 | Artım = 500, digər = 70 | 30 və 25 | `forms.ts` → `natureOf` |
| 4 | Kapital yazılandan sonra 000 hesabında qalan fərq yenə «kapital» adlanır, 343-ə yazmaq təklif olunurdu | «Kapitalı yaz» addımı | «000 hesabında fərq qalıb» addımı, hesabın kartına keçid. 343 dəyişmir | 1,00 | `forms-store.ts` → `capitalNamed`; `forms-steps.tsx` |
| 5 | Məlumatı olmayan əvvəlki il sıfır kimi çap olunurdu | «—» | Boş xana və izah | – | `form-words.ts` → `paperFigure` |
| 6 | Hazır olmayan hesabatın PDF və Excel faylında bu yazılmırdı | Qeyd yox idi | «İLKİN VARİANT» | – | `forms-pdf.ts`, `export/route.ts` |

1, 2, 3 və 4-cü səhvlər üçün yeni sınaqlar düzəlişdən əvvəlki kodda işə salınıb və keçməyib. 5 və 6-cı səhvlərin köhnə nəticəsi kodun oxunması ilə müəyyən edilib.

Əlavə olunub: xərclərin xarakteri üzrə forma (`profitByNatureRows`). Qaydaların 2 nömrəli əlavəsində iki forma var, sənədin E bölməsi ikincisi ilə yazılıb. Hər iki formanın xalis mənfəəti eynidir.

## 20 bənd

| Bənd | Vəziyyət | Proqramda necədir | Sınaq |
|---:|---|---|---|
| 1 | Düzdür | Hesabın ilk iki rəqəmi sətirdir, istisnalar `lineOf`-dadır. Sətri olmayan hesab ayrıca addımda göstərilir | 31 hal, keçdi |
| 2 | **Düzəldildi** | Qalıqlar kontragent və müqavilə üzrə ayrılır, sonra toplanır | 5 000 / 2 000, keçdi |
| 3 | Düzdür, seçim var | 243 → 24. Artıq vergi 521-in debetindən 24-ə keçir. 531-in debet qalığı 24-də göstərilir | Keçdi |
| 4 | Düzdür | 241 və 521.02 ayrı göstərilir, hesabat əvəzləşdirmə yazmır | 3 000 / 5 000 → 0 / 2 000, keçdi |
| 5 | Düzdür | Proqram satış ƏDV-sini 217.АВ-nin kreditində saxlayır, 54-cü sətirdə göstərir. 545 də həmin sətrə düşür | 1 800 → 1 200 / 600, keçdi |
| 6 | Düzdür | 224.04.1 → 22. İstifadə məhdudiyyəti qeydlərdə yazılmalıdır | Keçdi |
| 7 | **Düzəldildi** | 243, 244 → 24, 543 → 54. 244 üzrə işçilər də bir-birindən ayrılır | Keçdi |
| 8 | Düzdür | 533, 538 → 53, 521, 522 → 52 | Keçdi |
| 9 | Düzdür | 341-də 0, 10 000 və ya 24 000 tanınanda sətir 34 = 55 000 | Keçdi |
| 10 | Seçim tələb edir | 801 → 341 → 343 hesabatda düz oxunur. Proqramın öz bağlanışı isə mənfəəti seçilmiş 342 və ya 343-ə köçürür | Hesabat üzrə keçdi |
| 11 | **Düzəldildi** | Kapitalı insan təsdiqləyir. Sonradan qalan fərq ayrıca səhvdir | 1,00 və 0,01, keçdi |
| 12 | Düzdür | 701.05.1 satışın içindəki ƏDV-dir, gəlirdən bir dəfə çıxılır | 11 800 və 10 000 → 10 000, keçdi |
| 13 | Düzdür | 611.08 və 731.08 sair sətirlərdədir, 63 və 75 ayrıdır | Keçdi |
| 14 | Düzdür, seçim var | ƏDV ödəməyən şirkətdə vergi malın dəyərinə düşür | 1 180, keçdi |
| 15 | Düzdür | Xərc hesabatda qalır, vergi bazası ayrıca artır | 30 000 / 7 000 / 23 000, keçdi |
| 16 | **Düzəldildi** | 701 bütövlükdə material sayılmır, xərc ilkin mənbəyinə görə ayrılır | Ticarət və istehsal, keçdi |
| 17 | **Düzəldildi** | Tutulmalar əlavə xərc deyil. «Digər» və «Sair» ayrıdır | Keçdi |
| 18 | Qeyd əlavə olundu | Ekranda yazılır ki, bu iki hesabat tam dəst deyil. Qalan hesabatlar proqramda yoxdur | – |
| 19 | Tətbiq olunmayıb | Proqram hesabatı heç yerə göndərmir. Tarix ekranda yazılmır, çünki 97 nömrəli qərarı yoxlamaq mümkün olmadı | – |
| 20 | **Düzəldildi** | Keçidədək hissə bir dəfə əlavə olunur. Yazılmayıbsa, naməlum göstərilir | 120 000 + 180 000 = 300 000, keçdi |

## Məcburi sınaqlar

Tapşırıqdakı 15 sınağın hamısı keçdi. Əlavə yoxlanılıb: boş dövr, 0,01 AZN fərq, 31 dekabr 23:59:59 və 1 yanvar 00:00, eyni hesabdan istifadə edən iki müəssisə, sənədin ləğvi və ondan sonrakı oxunuş, balansı bərabər saxlayan səhv təsnifat, 2026-cı ilin bağlanmasının 2025 hesabatına təsir etməməsi. Hesabat iki dəfə açılıb, PDF və Excel çıxarılıb: bazada yeni yazılış yaranmayıb. Bu ekranda ayrıca keş yoxdur, hər açılış bazadan oxunur.

Excel yenidən açılıb və dörd vərəqin bütün məbləğləri ekranla tutuşdurulub. Balansın və xarakter üzrə formanın PDF-i yenidən açılıb, əsas məbləğlər mətnində tapılıb.

## İcra edilmiş əmrlər

| Əmr | Nəticə |
|---|---|
| `vitest run erp-forms-postgres.test.ts` | 12 sınaq keçdi |
| `vitest run erp-forms.test.ts erp-forms-ui.test.ts` | 15 sınaq keçdi |
| Mənfəət vergisi, ilkin qalıqlar, yazılışlar, ekspress yoxlama və ay müqayisəsinin baza sınaqları | Keçdi |
| Mühasibatlığın bazasız sınaqları və ümumi qoruyucu sınaqlar | 1 783 keçdi, 57 baza tələb etdiyi üçün buraxıldı |
| `eslint` dəyişən fayllar üzrə | Səhv yoxdur |
| `tsc` yalnız dəyişən fayllar üzrə, baza tipləri əvəzlənməklə | Bu fayllarda yeni səhv yoxdur |
| Tərcümələr, RLS, modul sərhədi yoxlamaları | Keçdi |

## İcra olunmayıb

- Layihənin tam yığımı, tam tip yoxlaması və brauzerdə tam sınaq. Bu serverdə qadağandır, onları GitHub edir.
- `frameworks.e-qanun.az` açılmadı. Qaydaların mətni Maliyyə Nazirliyinin saytındakı PDF-dən yoxlanıldı: 1 və 2 nömrəli əlavələr, 545 → 521 yazılışı, 341, 342, 343 hesablarının adları. 97 nömrəli qərar, Mühasibat uçotu haqqında Qanun və Vergi Məcəlləsinin 166-cı maddəsi yoxlanılmayıb.
- Real şirkətin doldurulmuş hesabatı ilə tutuşdurma.

## Təsdiq tələb edən uçot seçimləri

1. **Həll olunub, 30.12.2026.** İlin mənfəəti: dekabrda 801 → 341 → 343 (Qaydalar, 32.2 və 32.5), zərər əks tərəfə. 342 qaydalara görə uçot siyasəti dəyişiklikləri və əhəmiyyətli səhvlər üçündür (32.3), ehtiyatlar isə 33-cü bölmədədir. «Köhnə proqramdakı kimi» 342 seçim olaraq qalır, əvvəl seçilmiş ayar dəyişmir.
2. **Həll olunub, 30.12.2026.** 531-in debet qalığı avans sayılır, sətir 24 (26.9). İstifadəçi balansda «Geri istəyirik» seçəndə həmin aydan debitor borcu kimi sətir 21-ə keçir. Yazılışlar və aktivlərin cəmi dəyişmir.
3. **Həll olunub, 30.12.2026.** Əvəzləşdirilməyən ƏDV alınanın dəyərinə daxil olur (11.19, 12.13, 12.14.4): malda ilkin dəyərə, xidmətdə həmin xərc hesabına. İşçinin çekləri də belədir. 731.10 yalnız mühasib özü seçəndə yazılır. Əvvəl keçirilmiş sənədlər dəyişdirilməyib. İstifadəyə verilmiş avadanlığın qaiməsində ƏDV-ni dəyərə proqram əlavə etmir, mühasib hesabı özü seçir.
4. Kontragenti yazılmamış əl əməliyyatları əvvəlcə əks tərəfin borcunu bağlayır. Dəqiq nəticə üçün əməliyyatda kontragent və müqavilə yazılmalıdır.
5. İlin ortasında keçiddə 000-dan 343-ə yazılan məbləğə cari ilin keçidədək mənfəəti də düşür. Sətir 34 düzdür, lakin keçmiş və cari ilin payı hesablarda ayrılmır.
6. Müəssisənin kateqoriyası və standartı. Formalar kiçik və orta sahibkarlıq subyektləri üçündür.

