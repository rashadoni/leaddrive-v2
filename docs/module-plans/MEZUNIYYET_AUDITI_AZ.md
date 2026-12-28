# Məzuniyyət haqqının auditi — 28.12.2026

Əsas: mühasibin 28.12.2026 tarixli cavabı (Əmək Məcəlləsi, maddə 111). Yoxlanıb: «Kadr uçotu» → «Əmək haqqı», «Son haqq-hesab», hesablama
vərəqəsi (ekran, PDF, Kabinet, Time), 1C üçün Excel, saytdakı kalkulyatorlar. Bütün məbləğlər vergi və sığortadan əvvəldir. Sınaqlarda uydurma
şəxslər və məbləğlər var; istehsal bazasına və təsdiqlənmiş aylara toxunulmayıb.

## Nəticə

| Yoxlama | Əvvəl | İndi | Layihənin öz kodu ilə təsdiqlənib |
|---|---:|---:|---|
| A. Faktiki məzuniyyət, 1–21 fevral 2027 | 690,79 | **750,00** | Bəli |
| D. İşdən çıxanda 21 istifadə edilməmiş gün | 690,79 | **690,79** | Bəli, müqayisəsiz |
| C. İki ay (300,00 + 280,00) | 560,00 | **580,00** | Bəli |

## Səbəb

Məzuniyyət yalnız `leavePay` ilə hesablanırdı: orta aylıq ÷ 30,4 × təqvim günləri. Müqavilə maaşı ilə müqayisə heç yerdə yox idi, çünki 25.12.2026
tarixli on iki cavabda bu qayda yazılmamışdı. Qüsur düzəlişdən əvvəl sınaqla göstərilib: A üçün gözlənilən 750,00, alınan 690,79.

İkinci boşluq «Son haqq-hesab»da idi. İşçi son ayda həqiqətən məzuniyyətdə olubsa, həmin günlər nə maaşda, nə də ayrıca sətirdə görünürdü; səhifə
yalnız «ödənilməyibsə, əlavə edin» yazırdı və məbləği vermirdi.

## Nə dəyişib

| Fayl | Funksiya | Dəyişiklik |
|---|---|---|
| `src/lib/mtm/payroll-rules.ts` | `leaveDue`, `LEAVE_FLOOR_FROM` | Qayda: hər ayda və hər məzuniyyətdə iki məbləğdən böyüyü. Dəqiq kəsrlə müqayisə, bir dəfə yuvarlaqlaşdırma |
| `src/lib/mtm/leave-pay.ts` (yeni) | `leaveAverage`, `leavePartsOf`, `earnedIn` | Orta qazanc, ayın təqvim və iş günləri, məzuniyyət başlayan gün qüvvədə olan maaş |
| `src/lib/mtm/payroll-facts.ts` | `factsOf` | Ay üçün müqayisə göstəriciləri. Köhnə orta hesab saxlanılıb, yalnız ortaq fayla köçürülüb |
| `src/lib/mtm/payroll.ts` | `leaveByRule`, `leaveLacks`, `readPayrollAnswer`, `calculatePayroll`, `leaveInHand` | Aylıq hesab, çatışmayan məlumatın sorğusu, əvvəlcədən verilən məbləğ |
| `src/lib/mtm/final-settlement-store.ts` | `takenLeave` | Son ayda faktiki məzuniyyət eyni qayda ilə sayılır və ayrıca sətir kimi təklif olunur |
| `payroll-paper.ts`, `payslip-words.ts` | `howText`, `how` | Vərəqədə hər iki baza, günlər, ödənilən məbləğ və fərq |
| `attendance-payroll-question.tsx`, `attendance-employee-settlement.tsx`, `kabinet-pay.tsx`, `messages/{az,ru,en}.json` | | Ekran və mətnlər |

Dəyişməyib, sınaqla təsdiqlənib:

- `src/lib/mtm/final-settlement.ts` — kompensasiya yalnız orta gündəlik qazancla sayılır. Ayırma əməliyyat növünə görədir: qalıq günlər və faktiki
  məzuniyyət iki ayrı sətirdir.
- Orta qazancın dövrü məzuniyyətin başladığı aya bağlıdır və növbəti ayda yenilənmir.
- Vergi və sığorta ayın bütün gəlirindən bir dəfə hesablanır, fərq üçün ikinci güzəşt yaranmır.
- 1C üçün Excel sətri vərəqədəki yekunu götürür (kod `VACATION_PAY`), fərq ayrıca yazılmır.
- Saytdakı kalkulyatorlar (staffdrive.app) A, E, F və iki ay üçün eyni nəticəni verir, kompensasiyanı orta ilə sayır. Orada kod dəyişməyib.

## Sınaqlar

Gözlənilən məbləğlər cədvəldən götürülüb və ya sınağın yanında əl ilə hesablanıb. Əsas fayl: `src/__tests__/lib-mtm-leave-pay.test.ts`.

| Sınaq | Gözlənilən | Alınan | Vəziyyət |
|---|---|---|---|
| A. Minimum təminat | 690,79 / 750,00 / fərq 59,21 | eyni | Keçib |
| A1. Aylıq hesab | maaş 250,00, məzuniyyət 750,00, cəmi 1 000,00 | eyni; tutulma 151,00 | Keçib |
| B. Maaşın tərkibi (900 + 70 + 30, birdəfəlik 200) | 1 000,00 | eyni; 200 yalnız orta qazancdadır | Keçib |
| C. İki ay | 300,00 + 280,00 = 580,00 | eyni | Keçib |
| D. Kompensasiya | 690,79 | eyni | Keçib |
| E. Orta yüksəkdir | 280,00 | eyni | Keçib |
| F. Bərabərlik | 280,00, fərq 0 | eyni | Keçib |
| Dekabr–yanvar, vergi 3 % və 5 % | 163,64 və 300,00 | eyni | Keçib |
| Altıgünlük həftə | 240,00 | eyni | Keçib |
| Növbəli qrafik | 14 gündən 7 iş günü | eyni | Keçib |
| Ayda yalnız istirahət günləri | orta: 65,79 | eyni | Keçib |
| Məzuniyyətə düşən bayram günü | 6 təqvim, 4 iş günü | eyni | Keçib |
| Məzuniyyət zamanı maaş artımı | başlanğıcdakı maaş | eyni | Keçib |
| 12 aydan az staj | tam ayların ortası | eyni | Keçib |
| Sıfır norma, yazılmamış maaş | hesablanmır, məbləğ soruşulur | eyni | Keçib |
| Təkrar hesablama, əvvəlcədən verilən pul | nəticə dəyişmir, pul bir dəfə çıxılır | eyni | Keçib |
| Əvvəl təsdiqlənmiş ay | vərəqə dəyişmir, fərq 59,21 bir dəfə | eyni | Keçib |

Həqiqi PostgreSQL-də, layihənin öz marşrutları ilə: 22 iş günlük dekabr, maaş 2 200, 10 gün məzuniyyət — orta 723,68, maaşla 800,00, ödənilən
800,00; 31 dekabrda başlayan məzuniyyətin yanvar hissəsi; işdən çıxan şəxsin son günündəki məzuniyyət.

## İcra edilən əmrlər

| Əmr | Nəticə |
|---|---|
| `npx vitest run src/__tests__/lib-mtm-leave-pay.test.ts` (düzəlişdən əvvəl) | 4 sınaqdan 4-ü qırmızı: 690,79 alınıb |
| Eyni əmr (düzəlişdən sonra) | 20 sınaq keçib |
| «Kadr uçotu»nun bazasız sınaqları | 175 fayl keçib |
| «MTM attendance database gate», 19 fayl, həqiqi PostgreSQL | 19 fayl keçib. Biri ilk dəfə yaddaş çatmadığı üçün kəsilib, ayrıca təkrar edilib |
| `node scripts/check-test-baseline.mjs` (bütün layihə) | Yeni xəta yoxdur. Telefon xəttinin 6 faylı bu kompüterdəki Python 3.13-də `audioop` olmadığına görə dayanıb, Python 3.12 ilə keçib |
| `npx tsc --noEmit`, `check-typecheck-gate.sh`, `check-typecheck-baseline.mjs` | Hər iki qapı keçib: 58 cütdən 58-i əvvəlki kimidir |
| `node scripts/check-translations.js` | Üç dil uyğundur |
| `python3 scripts/rls/find-context-gaps.py` | 0 boşluq |
| `npx next build --webpack` | **Başa çatmayıb.** Üç cəhddə bu kompüterin yaddaşı (15 GB) çatmayıb, kod xətası göstərilməyib. Yığım GitHub-da, buraxılışdan əvvəl yoxlanılmalıdır |
| Lokal brauzer, uydurma şirkət | Sual və vərəqə kompüterdə və telefon ölçüsündə baxılıb |

## Verilən qərarlar

1. **Aylar üzrə müqayisə.** Açıq mənbələrdə iki üsul var: bəzi ekspert nümunəsi ayların maaş hissəsini toplayıb bir dəfə müqayisə edir. Mühasibin
   cavabı hər ayı ayrıca müqayisə etməyi göstərir; bu tətbiq olunub və işçi üçün heç vaxt az çıxmır.
2. **Bir ayda iki ayrı məzuniyyət.** Hər biri ayrıca müqayisə olunur. Orta aylıq isə ayda bir dəfə, birinci məzuniyyətin başlanğıcına görə götürülür və
   ekranda dəyişdirilə bilər.
3. **Daimi əlavə və mükafat.** Proqram onları maaşdan ayrı saxlamır. «Maaş» müqavilə üzrə ümumi məbləğdirsə, heç nə yazmaq lazım deyil; deyilsə,
   sualda «Müqavilədəki aylıq maaş» dəyişdirilir. Əvəzetmə əlavəsi müvəqqətidir və bu bazaya daxil edilməyib, orta qazanca daxildir.
4. **Son ayda faktiki məzuniyyət.** Məbləğ təklif olunur, özü əlavə edilmir: pul adətən məzuniyyətdən əvvəl verilir və bunu yalnız mühasib bilir.
5. **Təsdiqlənmiş aylar.** Vərəqə dəyişmir. Köhnə qayda ilə az ödənilmiş məzuniyyət həmin ayın səhifəsində fərq kimi görünəcək; onu ödəmək və
   düzəliş bəyannaməsi insanın qərarıdır.

## Açıq suallar

- **Qüvvəyə minmə tarixi.** Rəsmi səhifələr (e-qanun.az, president.az, sosial.gov.az, vergiler.az, mks.az) bu mühitdən açılmır, sənədin mətni birbaşa
  oxunmayıb. Axtarış nəticəsində bir ikinci dərəcəli mənbə qanunun 30.12.2025-də qəbul edildiyini və 16.01.2026-da qüvvəyə mindiyini yazır. Kodda bu
  tarix götürülüb (`LEAVE_FLOOR_FROM`): ondan əvvəl başlayan məzuniyyət yalnız orta qazancla sayılır. Tarix və keçid qaydası rəsmi mətnlə
  təsdiqlənməlidir.
- **Maaş artımında orta qazancın əmsallaşdırılması.** Proqram bunu əvvəl də etmirdi və indi də etmir. Qayda lazımdırsa, mühasib onu ayrıca yazmalıdır.
- **Əvəzlənən aylar.** Orta qazanc aylıq maaşla sayılır, xəstəlik və ödənişsiz məzuniyyət olan ay avtomatik əvəz edilmir. Mühasib orta məbləği sualda
  dəyişə bilər.
- **Təhsil, yaradıcılıq və atalıq məzuniyyətləri.** Açıq mənbədə nazirlik nümayəndəsinin bu qaydanın onlara da aid olduğunu dediyi yazılır. Proqram bu
  günlərin məbləğini hesablamır, mühasibdən soruşur; müqayisəni o aparmalıdır.
- **Time tətbiqi.** Fərq ödənilən sətirdə tətbiqin indiki versiyası məbləği düzgün göstərir, izahı isə yazmır. İzah növbəti versiyada əlavə olunmalıdır.
- Canlı şirkətin mühasibi ilə real ay üzrə tutuşdurma aparılmayıb.
