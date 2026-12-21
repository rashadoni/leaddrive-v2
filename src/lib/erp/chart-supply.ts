/**
 * The chart of accounts every tenant's books start with (ERP card 009): code | name | kind | flags |
 * analytics, as the Azerbaijani accounting program prints it. Data, not code: nobody edits a line by
 * hand — the test holds the fingerprint of the printed list these lines were taken from.
 *
 * Kind: A — active, P — passive, AP — both. Flags: V — currency, Q — quantity, O — off-balance.
 * Analytics: up to three, «~» — by turnover only.
 */
export const CHART_SUPPLY = `1|Uzunmüddətli aktivlər|A
2|Qısamüddətli aktivlər|A
3|Kapital|AP
4|Uzunmüddətli öhdəliklər|P
5|Qısamüddətli öhdəliklər|P
6|Gəlirlər|P
7|Xərclər|A
8|Mənfəətlər (zərərlər)|AP
9|Mənfəət vergisi|AP
10|Qeyri-maddi aktivlər|A
11|Torpaq, tikili və avadanlıqlar|A
12|İnvestisiya mülkiyyəti|A||fixedAssets
13|Bioloji aktivlər|A|Q
14|Təbii sərvətlər|A||fixedAssets
15|İştirak payı metodu ilə uçota alınmış investisiyalar|A||counterparties
16|Təxirə salınmış vergi aktivləri|A||assetKinds
17|Uzunmüddətli debitor borcları|A
18|Sair uzunmüddətli maliyyə aktivləri|A||counterparties
19|Sair uzunmüddətli aktivlər|A
20|Ehtiyatlar|A
21|Qısamüddətli debitor borcları|A
22|Pul vəsaitləri və onların ekvivalentləri|A
23|Sair qısamüddətli maliyyə aktivləri|A
24|Sair qısamüddətli aktivlər|A
30|Ödənilmiş nizamnamə (nominal) kapitalı|AP||counterparties
31|Emissiya gəliri|P||securities
32|Geri alınmış kapital (səhmlər)|A||counterparties
33|Kapital ehtiyatları|AP||estimatedLiabilities
34|Bölüşdürülməmiş mənfəət (ödənilməmiş zərər)|AP||profitUse
40|Uzunmüddətli faiz xərcləri yaradan öhdəliklər|P
41|Uzunmüddətli qiymətləndirilmiş öhdəliklər|P
42|Təxirə salınmış vergi öhdəlikləri|P||assetKinds
43|Uzunmüddətli kreditor borcları|P||counterparties,contracts
44|Sair uzunmüddətli öhdəliklər|P
50|Qısamüddətli faiz xərcləri yaradan öhdəliklər|P
51|Qısamüddətli qiymətləndirilmiş öhdəliklər|P
52|Vergi və sair məcburi ödənişlər üzrə öhdəliklər|AP
53|Qısamüddətli kreditor borcları|AP
54|Sair qısamüddətli öhdəliklər|P
60|Əsas əməliyyat gəlirləri|P||~itemGroups,~otherIncomeExpenses
61|Sair əməliyyat gəlirləri|P||~otherIncomeExpenses
62|Fəaliyyətin dayandırılmasından yaranan gəlirlər|P
63|Maliyyə gəlirləri|P||~otherIncomeExpenses
64|Fövqəladə gəlirlər|P||~otherIncomeExpenses
70|Satışın maya dəyəri üzrə xərclər|A||~itemGroups
71|Kommersiya xərcləri|A||costItems
72|İnzibati xərclər|A||~costItems
73|Sair əməliyyat xərcləri|A||~otherIncomeExpenses
74|Fəaliyyətin dayandırılmasından yaranan xərclər|A
75|Maliyyə xərcləri|A||~otherIncomeExpenses
76|Fövqəladə xərclər|A||~otherIncomeExpenses
80|Ümumi mənfəət (zərər)|AP||~profitLoss
81|Asılı və birgə müəssisələrin mənfəətlərində (zərərlərində) pay|AP
82|Digər mənfəət və zərər|AP
90|Mənfəət vergisi|AP
000|Köməkçi hesab|AP
001|İcarəyə götürülmüş əsas vəsaitlər|A|O|counterparties,fixedAssets
002|Məsuliyyətli mühafizəyə qəbul edilmiş mal-material qiymətliləri|A|QO|items,counterparties
003|Təkrar emala qəbul edilmiş materiallar|A|QO|counterparties,items
003.01|Anbarda olan materiallar|A|QO|counterparties,items
003.02|İstehsala verilmiş materiallar|A|QO|counterparties,items
004|Komissiyaya qəbul edilmiş mallar|A|QO|batches,items
004.01|Anbarda olan mallar|A|QO|batches,items
004.02|Komissiyaya verilmiş mallar|A|QO|batches,counterparties,items
004.К|Ötən dövr üzrə komisyon mallara düzəliş edilməsi|A|QO|batches,items
005|Quraşdırılmaya qəbul edilmiş avadanlıqlar|A|QO|counterparties,items
006|Ciddi hesabat blankları|A|QO|strictForms,warehouses
007|Zərərə silinmiş ümidsiz debitor borcları|A|O|counterparties,contracts
008|Alınmış ödənişlərin və öhdəliklərin təminatı|A|O|counterparties,contracts
009|Alınmış ödənişlərin və öhdəliklərin təminatı|A|O|counterparties,contracts
010|Əsas vəsaitlərin köhnəlməsi|A|O|fixedAssets
011|İcarəyə verilmiş əsas vəsaitlər|A|O|counterparties,fixedAssets
101|Qeyri-maddi aktivlərin dəyəri|A||intangibles
101.01|Təcrübə-konstruktor işlərinin dəyəri|A||intangibles
101.02|Ticarət markalarının dəyəri|A||intangibles
101.03|Proqram təminatının dəyəri|A||intangibles
101.04|Patentlərin dəyəri|A||intangibles
101.05|Müəllif hüquqlarının dəyəri|A||intangibles
101.06|Lisenziyaların dəyəri|A||intangibles
101.07|Qudvilin dəyəri|A||intangibles
101.08|Digər qeyri-maddi aktivlərin dəyəri|A||intangibles
102|Qeyri-maddi aktivlər üzrə yığılmış amortizasiya və qiymətdəndüşmə zərərləri|P||intangibles
102.01|Qeyri-maddi aktivlər üzrə yığılmış amortizasiya|P||intangibles
102.01.1|Təcrübə-konstruktor işləri üzrə yığılmış amortizasiya|P||intangibles
102.01.2|Ticarət markaları üzrə yığılmış amortizasiya|P||intangibles
102.01.3|Proqram təminatı üzrə yığılmış amortizasiya|P||intangibles
102.01.4|Patentlər üzrə yığılmış amortizasiya|P||intangibles
102.01.5|Müəllif hüquqları üzrə yığılmış amortizasiya|P||intangibles
102.01.6|Lisenziyalar üzrə yığılmış amortizasiya|P||intangibles
102.01.7|Digər qeyri-maddi aktivlər üzrə yığılmış amortizasiya|P||intangibles
102.01.8|Digər qeyri-maddi aktivlər (amortizasiya)|P||intangibles
102.02|Qeyri-maddi aktivlər üzrə qiymətdən düşmə zərərləri|P||intangibles
102.02.1|Təcrübə-konstruktor işləri üzrə qiymətdən düşmə zərərləri|P||intangibles
102.02.2|Ticarət markaları üzrə qiymətdən düşmə zərərləri|P||intangibles
102.02.3|Proqram təminatı üzrə qiymətdən düşmə zərərləri|P||intangibles
102.02.4|Patentlər üzrə qiymətdən düşmə zərərləri|P||intangibles
102.02.5|Müəllif hüquqları üzrə qiymətdən düşmə zərərləri|P||intangibles
102.02.6|Lisenziyalar üzrə qiymətdən düşmə zərərləri|P||intangibles
102.02.7|Qudvilin qiymətdən düşmə zərərləri|P||intangibles
102.02.8|Digər qeyri-maddi aktivlər üzrə qiymətdən düşmə zərərləri|P||intangibles
103|Qeyri-maddi aktivlərlə bağlı məsrəflərin kapitallaşdırılması|A
103.01|Qeyri-maddi aktivlər ilə bağlı məsrəflərin kapitallaşdırılması|A||research
103.02|Ticarət markaları ilə bağlı məsrəflərin kapitallaşdırılması|A||intangibles
103.03|Proqram təminatı ilə bağlı məsrəflərin kapitallaşdırılması|A||intangibles
103.04|Müəllif hüquqları ilə bağlı məsrəflərin kapitallaşdırılması|A||intangibles
103.05|Patentlərlə bağlı məsrəflərin kapitallaşdırılması|A||intangibles
103.06|Lisenziyalarla bağlı məsrəflərin kapitallaşdırılması|A||intangibles
103.07|Digər qeyri-maddi aktivlər ilə bağlı məsrəflərin kapitallaşdırılması|A||intangibles
103.08|Digər qeyri-maddi aktivlər ilə bağlı məsrəflərin kapitallaşdırılması|A||intangibles
111|Torpaq, tikili və avadanlıqların dəyəri|A||fixedAssets
111.01|Torpağın və binaların dəyəri|A||fixedAssets
111.02|Tikili və Qurğuların dəyəri|A||fixedAssets
111.03|Maşın və avadanlıqların dəyəri|A||fixedAssets
111.04|Nəqliyyat vasitələrinin dəyəri|A||fixedAssets
111.05|Digər əsas vəsaitlərin dəyəri|A||fixedAssets
111.06|Maddi qiymətlilərə qoyuluşlar|A||fixedAssets
111.07|Mülkiyyəti qeydə alınmayan daşınmaz əmlak obyektləri|A||fixedAssets
111.08|Maddi qiymətlilərə sərfəli investisiyalar|A||counterparties,fixedAssets
111.08.1|Təşkilatda olan maddi dəyərlər|A||fixedAssets
111.08.2|Müvəqqəti sahiblik və istifadəyə verilmiş maddi qiymətlilər|A||counterparties,fixedAssets
111.08.3|Müvəqqəti istifadəyə verilmiş maddi qiymətlilər|A||counterparties,fixedAssets
111.08.4|Sair qoyuluşlar|A||counterparties,fixedAssets
111.К|Kirayə edilmiş əmlakın dəyərinin tənzimlənməsi|A||fixedAssets
112|Torpaq, tikili və avadanlıqlar üzrə yığılmış amortizasiya və qiymətdəndüşmə zərərləri|P||fixedAssets
112.01|Torpaq və Binalar üzrə yığılmış amortizasiya|P||fixedAssets
112.01.1|Tikililər və Qurğular üzrə yığılmış amortizasiya|P||fixedAssets
112.01.2|Tikililər üzrə yığılmış amortizasiya|P||fixedAssets
112.01.3|Maşın və avadanlıqlar üzrə yığılmış amortizasiya|P||fixedAssets
112.01.4|Nəqliyyat vasitələri üzrə yığılmış amortizasiya|P||fixedAssets
112.01.5|Digər torpaq, tikili və avadanlıqlar üzrə yığılmış amortizasiya|P||fixedAssets
112.01.6|Maddi qiymətlilərə qoyuluşlar (amortizasiya)|P||fixedAssets
112.01.7|İcarəyə götürülmüş əmlakın köhnəlməsi|P||fixedAssets
112.02|Torpaq, tikili və avadanlıqlar üzrə qiymətdəndüşmə zərərləri|P||fixedAssets
112.02.1|Torpaq üzrə qiymətdəndüşmə zərərləri|P||fixedAssets
112.02.2|Tikililər üzrə qiymətdəndüşmə zərərləri|P||fixedAssets
112.02.3|Maşın və avadanlıqlar üzrə qiymətdəndüşmə zərərləri|P||fixedAssets
112.02.4|Nəqliyyat vasitələri üzrə qiymətdəndüşmə zərərləri|P||fixedAssets
112.02.5|Digər torpaq, tikili və avadanlıqlar üzrə qiymətdəndüşmə zərərləri|P||fixedAssets
113|Torpaq, tikili və avadanlıqlarla bağlı məsrəflərin kapitallaşdırılması|A
113.01|Təyinatı üzrə istismar edilməsi üçün əlavə məsrəflər tələb edən torpaq, tikili və avadanlıqlar|A|Q|items,batches
113.02|Təyinatı üzrə istismara hazır olan torpaq, tikili və avadanlıqlar|A||constructionObjects,~costItems
113.02.1|Torpaq sahələrinin əldə edilməsi|A||constructionObjects,~costItems
113.02.2|Təbiətdən istifadə obyektlərinin əldə edilməsi|A||constructionObjects,~costItems
113.02.3|Əsas vəsait obyektlərinin əldə edilməsi|A|Q
113.02.3.1|Əsas vəsaitlərin tərkib hissələrinin alınması|A|Q|items,batches
113.02.3.2|Əsas vəsaitlərin alınması|A||fixedAssets
113.02.4|Cavan heyvanların əsas sürüyə keçirilməsi|A|Q
113.02.5|Yaşlı heyvanların əldə edilməsi|A|Q
113.03|Tikilməkdə (istehsalatda) olan torpaq, tikili və avadanlıqlar|A||constructionObjects,~costItems,~constructionMethods
121|İnvestisiya mülkiyyətinin dəyəri|A||fixedAssets
121.01|Torpağın dəyəri|A||fixedAssets
121.02|Binaların dəyəri|A||fixedAssets
122|İnvestisiya mülkiyyəti üzrə yığılmış amortizasiya və qiymətdəndüşmə zərərləri|P||fixedAssets
122.01|İnvestisiya mülkiyyəti üzrə yığılmış amortizasiya|P||fixedAssets
122.01.1|Binalar üzrə yığılmış amortizasiya|P||fixedAssets
122.01.2|Binalar (amortizasiya)|P||fixedAssets
122.02|İnvestisiya mülkiyyəti üzrə qiymətdəndüşmə zərərləri|P||fixedAssets
122.02.1|Torpaq üzrə qiymətdəndüşmə zərərləri|P||fixedAssets
122.02.2|Binalar üzrə qiymətdəndüşmə zərərləri|P||fixedAssets
123|İnvestisiya mülkiyyəti ilə bağlı məsrəflərin kapitallaşdırılması|A||constructionObjects,~costItems
123.01|Torpaqla bağlı məsrəflərin kapitallaşdırılması|A||constructionObjects,~costItems
123.02|Binalarla bağlı məsrəflərin kapitallaşdırılması|A||constructionObjects,~costItems
131|Bioloji aktivlərin dəyəri|A||fixedAssets
131.01|Bitkilərin dəyəri|A||fixedAssets
131.02|Heyvanların dəyəri|A||fixedAssets
132|Bioloji aktivlər üzrə yığılmış amortizasiya və qiymətdəndüşmə zərərləri|P||fixedAssets
132.01|Bioloji aktivlər üzrə yığılmış amortizasiya|P||fixedAssets
132.01.1|Bitkilər üzrə yığılmış amortizasiya|P||fixedAssets
132.01.2|Heyvanlar üzrə yığılmış amortizasiya|P||fixedAssets
132.02|Bioloji aktivlər üzrə qiymətdəndüşmə zərərləri|P||fixedAssets
132.02.1|Bitkilər üzrə qiymətdəndüşmə zərərləri|P||fixedAssets
132.02.2|Heyvanlar üzrə qiymətdəndüşmə zərərləri|P||fixedAssets
141|Təbii sərvətlərin (ehtiyatların) dəyəri|A||fixedAssets
142|Təbii sərvətlərin (ehtiyatların) tükənməsi|P||fixedAssets
151|Asılı müəssisələrə investisiyalar|A||counterparties
151.01|Paylar və səhmlər|A||counterparties
151.01.1|Paylar|A||counterparties
151.01.2|Səhmlər|A|Q|counterparties,securities
151.02|Borc qiymətli kağızları|A|Q|counterparties,securities
151.04|Sadə yoldaşlıq müqaviləsi üzrə qoyuluşlar|A||counterparties,contracts
151.05|Maliyyə xidmətlərinin göstərilməsi çərçivəsində əldə edilmiş hüquqlar|A||counterparties,contracts
152|Birgə müəssisələrə investisiyalar|A||counterparties,contracts
153|Asılı və birgə müəssisələrə investisiyaların dəyərinin azalmasına görə düzəlişlər|A
153.01|Asılı müəssisələrə investisiyaların dəyərinin azalmasına görə düzəlişlər|A
153.02|Birgə müəssisələrə investisiyaların dəyərinin azalmasına görə düzəlişlər|A
161|Mənfəət vergisi üzrə təxirə salınmış vergi aktivlərı|A||assetKinds
162|Digər təxirə salınmış vergi aktivlərı|A||assetKinds
171|Alıcılar və sifarişçilərin uzunmüddətli debitor borcları|A||counterparties,contracts
171.01|Alıcıların uzunmüddətli debitor borcları (manatla)|A||counterparties,contracts
171.21|Alıcıların uzunmüddətli debitor borcları (valyutada)|A|V|counterparties,contracts
171.31|Alıcıların uzunmüddətli debitor borcları (şərti vahidlərdə)|A|V|counterparties,contracts
172|Törəmə (asılı) müəssisələrin uzunmüddətli debitor borcları|A
172.01|Törəmə cəmiyyətlərlə hesablaşmalar|AP||counterparties,contracts
172.02|Təsərrüfatdaxili hesablaşmalar|AP||divisions
172.02.1|Ayrılmış əmlak üzrə hesablaşmalar|AP||divisions
172.02.2|Cari əməliyyatlar üzrə hesablaşmalar|AP||divisions
172.02.3|Əmlakı etibarnamə ilə idarəetmə müqaviləsi üzrə hesablaşmalar|AP||counterparties,contracts
173|Əsas idarəetmə heyətinin uzunmüddətli debitor borcları|A||employees
173.01|Verilmiş borclar üzrə hesablaşmalar|A||employees
173.02|Maddi zərərin ödənilməsi üzrə hesablaşmalar|A||employees
173.03|Sair əməliyyatlar üzrə hesablaşmalar|A||employees
174|İcarə üzrə uzunmüddətli debitor borcları|A||counterparties,contracts
174.01|Maliyyə icarəsi üzrə uzunmüddətli debitor borcları|A||counterparties,contracts
174.02|Əməliyyat icarəsi üzrə uzunmüddətli debitor borcları|A||counterparties,contracts
175|Tikinti müqavilələri üzrə uzunmüddətli debitor borcları|A||counterparties,contracts
175.01|Tikinti müqavilələri üzrə uzunmüddətli debitor borcları (manatla)|A||counterparties,contracts
175.21|Tikinti müqavilələri üzrə uzunmüddətli debitor borcları (valyutada)|A|V|counterparties,contracts
175.31|Tikinti müqavilələri üzrə uzunmüddətli debitor borcları (şərti vahidlərdə)|A|V|counterparties,contracts
176|Faizlər üzrə uzunmüddətli debitor borcları|A||counterparties,contracts
177|Digər uzunmüddətli debitor borcları|A||counterparties,contracts
177.01|Alınmış veksellər|A||counterparties,contracts,securities
177.02|İddialar üzrə hesablaşmalar|A||counterparties,contracts
177.02.1|İddialar üzrə hesablaşmalar (manatla)|A||counterparties,contracts
177.02.2|İddialar üzrə hesablaşmalar (valyutada)|A|V|counterparties,contracts
177.02.3|İddialar üzrə hesablaşmalar (şərti vahidlərdə)|A|V|counterparties,contracts
177.03|Sair uzunmüddətli debitor borcları|A||counterparties,contracts
177.03.1|Sair uzunmüddətli debitor borcları (manatla)|AP||counterparties,contracts,settlementDocuments
177.03.2|Sair uzunmüddətli debitor borcları (valyutada)|AP|V|counterparties,contracts,settlementDocuments
177.03.3|Sair uzunmüddətli debitor borcları (şərtli vahidlərdə)|AP|V|counterparties,contracts,settlementDocuments
181|Ödənişə qədər saxlanılan uzunmüddətli investisiyalar|A||counterparties
182|Verilmiş uzunmüddətli borclar|A||counterparties,contracts
183|Digər uzunmüddətli investisiyalar|A||counterparties
184|Sair uzunmüddətli maliyyə aktivlərinin dəyərinin azalmasına görə düzəlişlər|P||counterparties,securities
191|Gələcək hesabat dövrlərinin xərcləri|A||deferredExpenses
191.01|Satışın maya dəyəri xərcləri üzrə gələcək hesabat dövrlərinin xərcləri|A||deferredExpenses
191.02|Kommersiya xərcləri üzrə gələcək hesabat dövrlərinin xərcləri|A||deferredExpenses
191.03|İnzibati xərclər üzrə gələcək hesabat dövrlərinin xərcləri|A||deferredExpenses
191.04|Maliyyə xərcləri üzrə gələcək hesabat dövrlərinin xərcləri|A||deferredExpenses
191.05|İnzibati xərclər üzrə gələcək hesabat dövrlərinin xərcləri|A||deferredExpenses
191.06|Maliyyə xərcləri üzrə gələcək hesabat dövrlərinin xərcləri|A||deferredExpenses,employees
191.21|Gələcək dövrlərin sair xərcləri|A||deferredExpenses
192|Verilmiş uzunmüddətli avanslar|A||counterparties,contracts
192.01|Verilmiş uzunmüddətli avanslar (manatla)|A||counterparties,contracts
192.21|Verilmiş uzunmüddətli avanslar (valyutada)|A|V|counterparties,contracts
192.31|Verilmiş uzunmüddətli avanslar (şərti vahidlərdə)|A|V|counterparties,contracts
193|Digər uzunmüddətli aktivlər|A
201|Material ehtiyatları|A|Q|items,batches
201.01|Xammal|A|Q|items,batches
201.02|Materiallar|A||items,batches
201.02.1|Satın alınmış yarımfabrikatlar, komplektləşdirici məmulatlar, konstruksiyalar və detallar|A|Q|items,batches
201.02.2|Yanacaq|A|Q|items,batches
201.02.3|Ehtiyat hissələri|A|Q|items,batches
201.02.4|Sair materiallar|A|Q|items,batches
201.02.5|Emal üçün kənara verilmiş materiallar|A|Q|counterparties,items,batches
201.02.6|Tikinti materialları|A|Q|items,batches
201.02.7|İnventar və təsərrüfat ləvazimatları|A|Q|items,batches
201.03|Qablaşdırma materialları|A|Q|items,batches
202|İstehsalat (iş və xidmət) məsrəfləri|A
202.01|İstehsalatda (işdə və xidmətdə) istifadə olunmuş xammal və materiallar|A||itemGroups,~costItems
202.02|İstehsalatla (işlə və xidmətlə) məşğul olan işçi heyəti ilə bağlı məsrəflər|A||~costItems
202.03|İstehsalatla (işlə və xidmətlə) məşğul olan işçi heyəti ilə bağlı məsrəflərə görə hesablanılan sosial sığorta ayırmaları|A||itemGroups,~costItems
202.03.1|Əsas istehsalat|A||itemGroups,~costItems
202.03.2|Sifarişçinin xammalından məhsul istehsalı|A|Q|items
202.04|İstehsalat (iş və xidmət) aktivlərinin amortizasiya məsrəfləri|A||itemGroups,~costItems
202.05|İstehsalatla (işlə və xidmətlə) bağlı sair məsrəflər|A||itemGroups,~costItems
203|Tikinti müqavilələri üzrə məsrəflər|A||divisions,itemGroups,~costItems
203.01|Tikintidə istifadə olunmuş xammal və materiallar|A
203.02|Tikinti ilə məşğul olan işçi heyəti ilə bağlı məsrəflər|A
203.03|Tikinti ilə məşğul olan işçi heyəti ilə bağlı məsrəflərə görə hesabalanılan sosial sığorta ayırmaları|A
203.04|Tikintidə istifadə edilən aktivlər üzrə amortizasiya məsrəfləri|A
203.04.1|Natamam tikintidə əsas vasitələrin amortizasiyası|A
203.04.2|Natamam tikintidə qeyri-maddi aktivlərin amortizasiyaları|A
203.05|Tikinti ilə bağlı sair məsrəflər|A
204|Hazır məhsul|A
204.01|İstehsaldan alınan hazır məhsul|A|Q|items,batches
204.02|Kənd təsərrüfatı məhsullarının yığımı üzrə hazır məhsul|A
205|Mallar|A|Q|items,batches
205.01|Anbarlarda olan mallar|A|Q|items,batches
205.02|Pərakəndə ticarətdə olan mallar (satınalma dəyəri)|A|Q|items,batches
205.03|Dolu və boş taralar|A|Q|items,batches
205.04|Satın alınan məmulatlar|A|Q|items,batches
205.05|Ticarət əlavəsi|P||items,batches
205.05.1|Avtomatlaşdırılmış ticarət nöqtələrində ticarət əlavəsi|P||items,warehouses,batches
205.05.2|Avtomatlaşdırılmamış ticarət nöqtələrində ticarət əlavəsi|P||items
205.11|Pərakəndə ticarətdə olan mallar (Avtomatlaşdırılmış ticarət nöqtələrində satınalma dəyəri)|A|Q|items,warehouses,batches
205.12|Pərakəndə ticarətdə olan mallar (Avtomatlaşdırılmamış ticarət nöqtələrində satınalma dəyəri)|A||warehouses
206|Satış məqsədi ilə saxlanılan digər aktivlər|A||items
207|Digər ehtiyatlar|A
207.01|Yüklənmiş mallar|A|Q|counterparties,items,batches
207.01.1|Satın alınmış yüklənmiş mallar|A|Q|counterparties,items,batches
207.01.2|Yüklənmiş hazır məhsul|A|Q|counterparties,items,batches
207.01.3|Sair yüklənmiş mallar|A|Q|counterparties,items,batches
207.01.4|Verilmiş daşınmaz əmlak obyektləri|A||counterparties,fixedAssets
207.02|Bitməmiş işlər üzrə yerinə yetirilmiş mərhələlər|A
207.03|Anbarda olan xüsusi avadanlıqlar və xüsusi geyimlər|A|Q
207.04|İstismarda olan xüsusi avadanlıqlar və xüsusi geyimlər|A|Q|items
207.04.1|İstismarda olan xüsusi geyimlər|A|Q|items,inUseBatches,employees
207.04.2|İstismarda olan xüsusi avadanlıqlar|A|Q|items,inUseBatches
208|Ehtiyatların dəyərinin azalmasına görə düzəlişlər|P||items
208.01|Materialların dəyərinin azalması üzrə ehtiyatlar|P||items
208.02|Malların dəyərinin azalması üzrə ehtiyatlar|P||items
208.03|Hazır məhsulun dəyərinin azalması üzrə ehtiyatlar|P||items
208.04|Bitməmiş istehsalın dəyərinin azalması üzrə ehtiyatlar|P||itemGroups
209|Öz istehsalının yarımfabrikatları|A|Q|items,batches
211|Alıcılar və sifarişçilərin qısamüddətli debitor borcları|A||counterparties,contracts,settlementDocuments
211.01|Alıcıların qısamüddətli debitor borcları (manatla)|A||counterparties,contracts,settlementDocuments
211.21|Alıcıların qısamüddətli debitor borcları (valyutada)|A|V|counterparties,contracts,settlementDocuments
211.31|Alıcıların qısamüddətli debitor borcları (şərti vahidlərdə)|A|V|counterparties,contracts,settlementDocuments
211.Р|Pərakəndə alıcıların qısamüddətli debitor borcları|A||warehouses
212|Törəmə (asılı) müəssisələrin qısamüddətli debitor borcları|A
212.01|Törəmə cəmiyyətlərlə hesablaşmalar|A||counterparties,contracts
212.02|Təsərrüfatdaxili hesablaşmalar|A||divisions
212.02.1|Ayrılmış əmlak üzrə hesablaşmalar|A||divisions
212.02.2|Cari əməliyyatlar üzrə hesablaşmalar|A||divisions
212.02.3|Əmlakı etibarnamə ilə idarəetmə müqaviləsi üzrə hesablaşmalar|A||counterparties,contracts
213|Əsas idarəetmə heyətinin qısamüddətli debitor borcları|A||employees
213.01|Verilmiş borclar üzrə hesablaşmalar|A||employees
213.02|Maddi zərərin ödənilməsi üzrə hesablaşmalar|A||employees
213.03|Sair əməliyyatlar üzrə hesablaşmalar|A||employees
214|İcarə üzrə qısamüddətli debitor borcları|A||counterparties,contracts
214.01|Qısamüddətli debitor borcları, maliyyə icarəsi|A||counterparties,contracts
214.02|Qısamüddətli debitor borcları, mövcud icarə|A||counterparties,contracts
215|Tikinti müqavilələri üzrə qısamüddətli debitor borcları|A||counterparties,contracts
215.01|Tikinti müqavilələri üzrə qısamüddətli debitor borcları (manatla)|A||counterparties,contracts
215.21|Tikinti müqavilələri üzrə qısamüddətli debitor borcları (valyutada)|A|V|counterparties,contracts
215.31|Tikinti müqavilələri üzrə qısamüddətli debitor borcları (şərti vahidlərdə)|A|V|counterparties,contracts
216|Faizlər üzrə qısamüddətli debitor borcları|A||counterparties,contracts
217|Digər qısamüddətli debitor borcları|A||counterparties,contracts
217.01|Alınmış veksellər|A||counterparties,contracts,securities
217.02|İddialar üzrə hesablaşmalar|A||counterparties,contracts
217.02.1|İddialar üzrə hesablaşmalar (manatla)|A||counterparties,contracts
217.02.2|İddialar üzrə hesablaşmalar (valyutada)|A|V|counterparties,contracts
217.02.3|İddialar üzrə hesablaşmalar (şərti vahidlərdə)|A|V|counterparties,contracts
217.03|Sair qısamüddətli debitor borcları|A||counterparties,contracts
217.03.1|Sair qısamüddətli debitor borcları (manatla)|A||counterparties,contracts
217.03.2|Sair qısamüddətli debitor borcları (valyutada)|A|V|counterparties,contracts
217.03.3|Sair qısamüddətli debitor borcları (şərti vahidlərdə)|A|V|counterparties,contracts
217.АВ|Avanslar və qabaqcadan edilmiş ödənişlər üzrə ƏDV|AP||counterparties,issuedInvoices
217.АВ.B|Avanslar və qabaqcadan edilmiş ödənişlər üzrə ƏDV (Valyutalı)|AP|V|counterparties,issuedInvoices
217.НА|Vergi agentinin öhdəliklərinin icrası zamanı ƏDV üzrə hesablaşmalar|AP||counterparties,contracts
218|Şübhəli borclar üzrə düzəlişlər|P||counterparties,contracts,settlementDocuments
221|Kassa|A||~cashFlowItems
221.01|Təşkilatın kassası|A||~cashFlowItems
221.02|Əməliyyat kassası|A||~cashFlowItems
221.21|Təşkilatın kassası (valyutada)|A|V|~cashFlowItems
222|Yolda olan pul köçürmələri|A
222.01|Yolda olan köçürmələr|A||~cashFlowItems
222.02|Xarici valyutanın əldə edilməsi|A||counterparties,contracts
222.03|Ödəniş kartları üzrə satışlar|A||counterparties,contracts
222.21|Yolda olan köçürmələr (valyutada)|A|V|~cashFlowItems
222.22|Xarici valyutanın satışı|A|V|counterparties,contracts
223|Bank hesablaşma hesabları|A||bankAccounts
223.01|Hesablaşma hesabları|A||bankAccounts,~cashFlowItems
223.21|Valyuta hesabları|A|V|bankAccounts,~cashFlowItems
224|Tələblərə əsasən açılan digər bank hesabları|A||bankAccounts,~cashFlowItems
224.01|Akkreditivlər|A||bankAccounts,~cashFlowItems
224.02|Çek kitabçaları|A||bankAccounts,~cashFlowItems
224.03|Depozit hesabları|A||bankAccounts,~cashFlowItems
224.04|ƏDV-nin depozit hesabı|A||bankAccounts
224.04.1|ƏDV-nin depozit hesabı|A||bankAccounts,~cashFlowItems
224.04.2|ƏDV-nin səhv depozit hesabı|A||bankAccounts
224.05|Sair xüsusi hesablar|A||bankAccounts,~cashFlowItems
224.21|Akkreditivlər (valyutada)|A|V|bankAccounts,~cashFlowItems
224.23|Depzit hesabları (valyutada)|A|V|bankAccounts,~cashFlowItems
224.24|Sair xüsusi hesablar (valyutada)|A|V|bankAccounts,~cashFlowItems
225|Pul vəsaitlərinin ekvivalentləri|A||cashDocuments
225.01|Pul sənədləri|A|Q|cashDocuments
225.21|Pul sənədləri (valyutada)|A|VQ|cashDocuments
231|Satış məqsədi ilə saxlanılan qısamüddətli investisiyalar|A
232|Ödənişə qədər saxlanılan qısamüddətli investisiyalar|A||securities
233|Verilmiş qısamüddətli borclar|A||counterparties,contracts
234|Digər qısamüddətli investisiyalar|A||counterparties,contracts
235|Sair qısamüddətli maliyyə aktivlərinin dəyərinin azalmasına görə düzəlişlər|A||counterparties,contracts
241|Əvəzləşdirilən vergilər|A||counterparties,receivedInvoices
241.01|Əvəzləşdirilən əlavə dəyər vergisi|A||counterparties,receivedInvoices
241.02|Əldə edilmiş qeyri-maddi aktivlər üzrə ƏDV|A||counterparties,receivedInvoices
241.03|Əldə edilmiş maddi-istehsal ehtiyatları üzrə ƏDV|A||counterparties,receivedInvoices
241.04|Əldə edilmiş xidmətlər üzrə ƏDV|A||counterparties,receivedInvoices
241.05|Gömrük orqanlarına idxal malları üzrə ödənilən ƏDV|A||counterparties,receivedInvoices
241.06|Ödənilmiş maddi qiymətlilər üzrə aksizlər|A
241.07|0% dərəcəsi ilə satılan mallar üzrə ƏDV (ixrac)|A||counterparties,receivedInvoices,salesDocuments
241.08|Əsas vəsaitlərin inşası üzrə ƏDV|A||counterparties,receivedInvoices
241.09|Satış dəyərinin azaldılması üzrə ƏDV|A||counterparties,receivedInvoices
241.10|Gömrük İttifaqından idxal edildikdə ödənilən ƏDV|A||counterparties,receivedInvoices
242|Gələcək hesabat dövrünün xərcləri|A||deferredExpenses
242.01|Satışın maya dəyəri xərcləri üzrə gələcək hesabat dövrlərinin xərcləri|A||deferredExpenses,employees
242.02|Kommersiya xərcləri üzrə gələcək hesabat dövrlərinin xərcləri|A||deferredExpenses,employees
242.03|İnzibati xərclər üzrə gələcək hesabat dövrlərinin xərcləri|A||deferredExpenses
242.04|Maliyyə xərcləri üzrə gələcək hesabat dövrlərinin xərcləri|A||deferredExpenses
242.05|İnzibati xərclər üzrə gələcək hesabat dövrlərinin xərcləri|A||deferredExpenses
242.06|Maliyyə xərcləri üzrə gələcək hesabat dövrlərinin xərcləri|A||deferredExpenses
242.21|Gələcək dövrlərin sair xərcləri|A||deferredExpenses
243|Verilmiş qısamüddətli avanslar|A||counterparties,contracts
243.01|Verilmiş qısamüddətli avanslar (manatla)|A||counterparties,contracts,settlementDocuments
243.21|Verilmiş qısamüddətli avanslar (valyutada)|A|V|counterparties,contracts,settlementDocuments
243.31|Verilmiş qısamüddətli avanslar (şərti vahidlərdə)|A|V|counterparties,contracts,settlementDocuments
244|Təhtəlhesab məbləğlər|AP||employees
244.01|Təhtəlhesab şəxslərlə hesablaşmalar|AP||employees
244.21|Təhtəlhesab şəxslərlə hesablaşmalar (valyutada)|AP|V|employees
245|Digər qısamüddətli aktivlər|A
245.01|Qaytarılmalı olmayan təhtəlhesab məbləğlər|A||employees
245.02|Təşkilatın sair qısamüddətli aktivləri|A
301|Nizamnamə (nominal) kapitalı|P|Q|founders,securities
301.01|Adi səhmlər|P|Q|founders,securities
301.02|İmtiyazlı səhmlər|P|Q|founders,securities
301.09|Sair kapital|P||founders
302|Nizamnamə (nominal) kapitalının ödənilməmiş hissəsi|AP||founders
302.01|Nizamnamə (yığım) kapitalına qoyuluşlar üzrə hesablaşmalar|A||founders
311|Emissiya gəliri|P||securities
311.01|Emissiya gəliri - adi səhmlər|P||securities
311.02|Emissiya gəliri – imtiyazlı səhmlər|P||securities
321|Geri alınmış kapital (səhmlər)|A|Q|founders,securities
321.01|Geri alınmış kapital - adi səhmlər|A|Q|founders,securities
321.02|Geri alınmış kapital - imtiyazlı səhmlər|A|Q|founders,securities
321.09|Sair kapital|A||founders
331|Yenidən qiymətləndirilmə üzrə ehtiyat|P
331.01|Əsas vəsaitlərin yenidən qiymətləndirilməsi üzrə ehtiyatlar|P||fixedAssets
331.02|Qeyri-maddi aktivlərin yenidən qiymətləndirilməsi üzrə ehtiyatlar|P||intangibles
331.03|Yenidən qiymətləndirmə nəticəsində dövriyyədənkənar aktivlərin dəyərinin artması|P
332|Məzənnə fərqləri üzrə ehtiyat|AP||otherIncomeExpenses
333|Qanunvericilik üzrə ehtiyat|P
334|Nizamnamə üzrə ehtiyat|P
335|Digər ehtiyatlar|P
341|Hesabat dövründə xalis mənfəət (zərər)|P
342|Mühasibat uçotu siyasətində dəyişikliklərlə bağlı mənfəət (zərər) üzrə düzəlişlər|A
343|Keçmiş illər üzrə bölüşdürülməmiş mənfəət (ödənilməmiş zərər)|AP
344|Elan edilmiş dividendlər|P||founders
345|Elan edilmiş dividendlər|AP
401|Uzunmüddətli bank kreditləri|AP
401.01|Uzunmüddətli kreditlər|P||counterparties,contracts
401.02|Uzunmüddətli kreditlər üzrə faizlər|P||counterparties,contracts
401.21|Uzunmüddətli kreditlər (valyutada)|P|V|counterparties,contracts
401.22|Uzunmüddətli kreditlər üzrə faizlər (valyutada)|P|V|counterparties,contracts
402|İşçilər üçün uzunmüddətli bank kreditləri|P||employees
403|Uzunmüddətli konvertasiya olunan istiqrazlar|P
404|Uzunmüddətli borclar|P||counterparties,contracts
404.01|Uzunmüddətli borclar|P||counterparties,contracts
404.02|Uzunmüddətli borclar üzrə faizlər|P||counterparties,contracts
404.21|Uzunmüddətli borclar (valyutada)|P|V|counterparties,contracts
404.22|Uzunmüddətli borclar üzrə faizlər (valyutada)|P|V|counterparties,contracts
405|Geri alınan məhdud tədavül müddətli imtiyazlı səhmlər (uzunmüddətli)|P
406|Maliyyə icarəsi üzrə uzunmüddətli öhdəliklər|P||counterparties,contracts
407|Törəmə (asılı) müəssisələrə uzunmüddətli faiz xərcləri yaradan öhdəliklər|P
408|Digər uzunmüddətli faiz xərcləri yaradan öhdəliklər|P
411|İşdən azad olma ilə bağlı uzunmüddətli müavinətlər və öhdəliklər|P||employees
412|Uzunmüddətli zəmanət öhdəlikləri|P||counterparties,contracts
413|Uzunmüddətli hüquqi öhdəliklər|P||counterparties,contracts
414|Digər uzunmüddətli qiymətləndirilmiş öhdəliklər|P
414.01|Sığorta müqavilələri üzrə uzunmüddətli öhdəliklər|P
421|Mənfəət vergisi üzrə təxirə salınmış vergi öhdəlikləri|P||assetKinds
422|Digər təxirə salınmış vergi öhdəliklər|P||assetKinds
431|Malsatan və podratçılara uzunmüddətli kreditor borcları|P||counterparties,contracts
431.01|Tədarükçülərə uzunmüddətli kreditor borcları (manatla)|P||counterparties,contracts
431.21|Tədarükçülərə uzunmüddətli kreditor borcları (valyutada)|P|V|counterparties,contracts
431.31|Tədarükçülərə uzunmüddətli kreditor borcları (şərti vahidlərdə)|P|V|counterparties,contracts
431.41|Verilmiş veksellər|P||counterparties,contracts,securities
432|Törəmə (asılı) cəmiyyətlərə uzunmüddətli kreditor borcları|P
432.01|Törəmə cəmiyyətlərlə hesablaşmalar|P||counterparties,contracts
432.02|Təsərrüfatdaxili hesablaşmalar|P||divisions
432.02.1|Ayrılmış əmlak üzrə hesablaşmalar|P||divisions
432.02.2|Cari əməliyyatlar üzrə hesablaşmalar|P||divisions
432.02.3|Əmlakı etibarnamə ilə idarəetmə müqaviləsi üzrə hesablaşmalar|P||counterparties,contracts
433|Tikinti müqavilələri üzrə uzunmüddətli kreditor borcları|P||counterparties,contracts
433.01|Tikinti müqavilələri üzrə uzunmüddətli kreditor borcları (manatla)|P||counterparties,contracts
433.21|Tikinti müqavilələri üzrə uzunmüddətli kreditor borcları (valyutada)|P|V|counterparties,contracts
433.31|Tikinti müqavilələri üzrə uzunmüddətli kreditor borcları (şərti vahidlərdə)|P|V|counterparties,contracts
434|Faizlər üzrə uzunmüddətli kreditor borcları|P||counterparties,contracts
435|Digər uzunmüddətli kreditor borcları|P||counterparties,contracts
435.01|Sair uzunmüddətli kreditor borcları (manatla)|AP||counterparties,contracts,settlementDocuments
435.21|Sair uzunmüddətli kreditor borcları (valyutada)|AP|V|counterparties,contracts,settlementDocuments
435.31|Sair uzunmüddətli kreditor borcları (şərti vahidlərdə)|AP|V|counterparties,contracts,settlementDocuments
441|Uzunmüddətli pensiya öhdəlikləri|P
442|Gələcək hesabat dövrlərinin gəlirləri|P
442.01|Əsas əməliyyat gəlirləri üzrə gələcək hesabat dövrlərinin gəlirləri|P||deferredIncome,counterparties,contracts
442.02|Maliyyə gəlirləri üzrə gələcək hesabat dövrlərinin gəlirləri|P
442.03|Keçmiş illərə aid müəyyən edilmiş əksikgəlmələr üzrə daxil olacaq vəsaitlər|P||employees
442.04|Əksikgələn qiymətlilərin balans dəyəri ilə günahkar şəxslərdən tutulası məbləğ arasındakı fərq|P||employees
442.05|Məzənnə fərqi|AP||otherIncomeExpenses
443|Alınmış uzunmüddətli avanslar|P||counterparties,contracts
443.01|Alınmış uzunmüddətli avanslar (manatla)|P||counterparties,contracts
443.21|Alınmış uzunmüddətli avanslar (valyutada)|P|V|counterparties,contracts
443.31|Alınmış uzunmüddətli avanslar (şərti vahidlərdə)|P|V|counterparties,contracts
444|Uzunmüddətli məqsədli maliyyələşmələr və daxilolmalar|P||targetFunds,contracts,~targetFundMoves
444.01|Büdcədən məqsədli maliyyələşmə|P||targetFunds,contracts,~targetFundMoves
444.02|Sair məqsədli maliyyələşmə və daxilolmalar|P||targetFunds,contracts,~targetFundMoves
445|Digər uzunmüddətli öhdəliklər|P
501|Qısamüddətli bank kreditləri|P
501.01|Bank overdraftı|P||counterparties,contracts
501.02|Qısamüddətli kreditlər üzrə faizlər|P||counterparties,contracts
501.21|Qısamüddətli kreditlər (valyutada)|P|V|counterparties,contracts
501.22|Qısamüddətli kreditlər üzrə faizlər (valyutada)|P|V|counterparties,contracts
502|İşçilər üçün qısamüddətli bank kreditləri|P||employees
503|Qısamüddətli konvertasiya olunan istiqrazlar|P
504|Qısamüddətli borclar|P||counterparties,contracts
504.01|Краткосрочные займы|P||counterparties,contracts
504.02|Проценты по краткосрочным займам|P||counterparties,contracts
504.23|Qısamüddətli borclar (valyutada)|P|V|counterparties,contracts
504.24|Qısamüddətli borclar üzrə faizlər (valyutada)|P|V|counterparties,contracts
505|Geri alınan məhdud tədavül müddətli imtiyazlı səhmlər (qısamüddətli)|P
506|Törəmə (asılı) müəssisələrə qısamüddətli faiz xərcləri yaradan öhdəliklər|P
507|Digər qısamüddətli faiz xərcləri yaradan öhdəliklər|P
511|İşdən azad olma ilə bağlı qısamüddətli müavinətlər və öhdəliklər|P||employees
512|Qısamüddətli zəmanət öhdəlikləri|P||counterparties,contracts
513|Qısamüddətli hüquqi öhdəliklər|P||counterparties,contracts
514|Mənfəətdə iştirak planı və müavinət planları|P
515|Digər qısamüddətli qiymətləndirilmiş öhdəliklər|P
515.01|Sığorta müqavilələri üzrə qısamüddətli öhdəliklər|P
521|Vergi öhdəlikləri|AP||budgetPaymentKinds
521.01|Fiziki şəxslərin gəlir vergisi|AP||budgetPaymentKinds
521.02|Əlavə dəyər vergisi|AP||budgetPaymentKinds
521.03|Aksizlər|AP||budgetPaymentKinds
521.04|Mənfəət vergisi|AP||budgetPaymentKinds
521.04.1|Büdcə ilə hesablaşmalar|AP||budgetPaymentKinds,budgetLevels
521.04.2|Mənfəət vergisinin hesablanması|AP
521.06|Torpaq vergisi|AP||budgetPaymentKinds
521.07|Nəqliyyat vergisi|AP||budgetPaymentKinds
521.08|Əmlak vergisi|AP||budgetPaymentKinds
521.09|Reklam vergisi|AP||budgetPaymentKinds
521.10|Sair vergi və yığımlar|AP||budgetPaymentKinds,budgetLevels
521.11|Öhdəlikli gəlir üzrə vahid vergi|AP||budgetPaymentKinds
521.12|Sadələşdirilmiş vergitutma sisteminin tətbiqində vahid vergi|AP||budgetPaymentKinds
521.22|İxrac üzrə ödənilməli olan ƏDV|A||counterparties,issuedInvoices
521.32|Vergi agenti tərəfindən öhdəliklərin icrası zamanı ƏDV|P||counterparties,contracts,settlementDocuments
522|Sosial sığorta və təminat üzrə öhdəliklər|AP||budgetPaymentKinds
522.01|Sosial sığorta üzrə hesablaşmalar|AP||budgetPaymentKinds
522.02|Əmək pensiyasının sığorta hissəsi|AP||budgetPaymentKinds
522.03|İşçidən işsizlik sığortası|AP||budgetPaymentKinds
522.04|İşəgötürəndən işsizlik sığortası|AP||budgetPaymentKinds
522.05|İşçidən icbari tibbi sığortası|AP||budgetPaymentKinds
522.06|İşəgötürəndən icbari tibbi sığortası|AP||budgetPaymentKinds
522.07|İşçilərdən digər tutulmalar|AP||budgetPaymentKinds
522.08|Qeyri-Dövlət Pensiya Fonduna könüllü töhfələr|AP||budgetPaymentKinds
522.09|Fiziki şəxslərin digər tutulmaları|AP||budgetPaymentKinds
523|Digər məcburi ödənişlər üzrə öhdəliklər|P
531|Malsatan və podratçılara qısamüddətli kreditor borcları|P||counterparties,contracts,settlementDocuments
531.01|Tədarükçülərin qısamüddətli kreditor borcları (manatla)|P||counterparties,contracts,settlementDocuments
531.21|Tədarükçülərin qısamüddətli kreditor borcları (valyutada)|P|V|counterparties,contracts,settlementDocuments
531.31|Tədarükçülərin qısamüddətli kreditor borcları (şərti vahidlərdə)|P|V|counterparties,contracts,settlementDocuments
531.41|Verilmiş veksellər|P||counterparties,contracts,securities
532|Törəmə (asılı) müəssisələrə qısamüddətli kreditor borcları|P
532.01|Törəmə cəmiyyətlərlə hesablaşmalar|P||counterparties,contracts
532.02|Təsərrüfatdaxili hesablaşmalar|P||divisions
532.02.1|Ayrılmış əmlak üzrə hesablaşmalar|P||divisions
532.02.2|Cari əməliyyatlar üzrə hesablaşmalar|P||divisions
532.02.3|Əmlakı etibarnamə ilə idarəetmə müqaviləsi üzrə hesablaşmalar|P||counterparties,contracts
533|Əməyin ödənişi üzrə işçi heyətinə olan borclar|AP||employees
533.01|İşçi heyəti ilə əməyin ödənilməsi üzrə hesablaşmalar|AP
533.02|Sair əməliyyatlar üzrə işçi heyəti ilə hesablaşmalar|AP||employees
533.02.1|Verilmiş borclar üzrə hesablaşmalar|A||employees
533.02.2|Maddi zərərin ödənilməsi üzrə hesablaşmalar|A||employees
533.02.3|Sair əməliyyatlar üzrə hesablaşmalar|AP||employees
534|Dividendlərin ödənilməsi üzrə təsisçilərə kreditor borcları|P||founders
535|İcarə üzrə qısamüddətli kreditor borcları|P||counterparties,contracts
535.01|Maliyyə icarəsi üzrə qısamüddətli kreditor borcları|P||counterparties,contracts
535.02|Əməliyyat icarəsi üzrə qısamüddətli kreditor borcları|P||counterparties,contracts
536|Tikinti müqavilələri üzrə qısamüddətli kreditor borcları|P||counterparties,contracts
536.01|Tədarükçülərlə hesablaşmalar (manatla)|P||counterparties,contracts
536.21|Tədarükçülərlə hesablaşmalar (valyuta)|P|V|counterparties,contracts
536.31|Tədarükçülərlə hesablaşmalar (şərti vahidlər)|P|V|counterparties,contracts
537|Faizlər üzrə qısamüddətli kreditor borcları|P||counterparties,contracts
538|Digər qısamüddətli kreditor borcları|AP||counterparties,contracts
538.01|Sair qısamüddətli kreditor borcları (manatla)|AP||counterparties,contracts,settlementDocuments
538.21|Sair qısamüddətli kreditor borcları (valyutada)|AP|V|counterparties,contracts,settlementDocuments
538.31|Sair qısamüddətli kreditor borcları (şərti vahidlərdə)|AP|V|counterparties,contracts,settlementDocuments
538.41|İşçilərin icra sənədləri üzrə hesablaşmalar|AP||counterparties
538.ВА|Verilmiş avanslar və qabaqcadan edilmiş ödənişlər üzrə ƏDV|P||counterparties,receivedInvoices
541|Qısamüddətli pensiya öhdəlikləri|P
542|Gələcək hesabat dövrünün gəlirləri|P
542.01|Əsas əməliyyat gəlirləri üzrə gələcək hesabat dövrlərinin gəlirləri|P||deferredIncome,counterparties,contracts
542.02|Maliyyə gəlirləri üzrə gələcək hesabat dövrünün gəlirləri|P
542.03|Keçmiş illərə aid müəyyən edilmiş əksikgəlmələr üzrə daxil olacaq vəsaitlər|P||employees
542.04|Əksikgələn qiymətlilərin balans dəyəri ilə günahkar şəxslərdən tutulası məbləğ arasındakı fərq|P||employees
543|Alınmış qısamüddətli avanslar|P||counterparties,contracts
543.01|Alınmış avanslar üzrə hesablaşmalar|P||counterparties,contracts,settlementDocuments
543.21|Alınmış avanslar üzrə hesablaşmalar (valyutada)|P|V|counterparties,contracts,settlementDocuments
543.31|Alınmış avanslar üzrə hesablaşmalar (ş.v.-də)|P|V|counterparties,contracts,settlementDocuments
544|Qısamüddətli məqsədli maliyyələşmələr və daxilolmalar|P
544.01|Büdcədən məqsədli maliyyələşmə|P||targetFunds,contracts,~targetFundMoves
544.02|Sair məqsədli maliyyələşmə və daxilolmalar|P||targetFunds,contracts,~targetFundMoves
545|Digər qısamüddətli öhdəliklər|P
601|Satış|P||~itemGroups
601.01|Malların satışı|P||~itemGroups,~vatRates
601.01.1|Təşkilatın gəlirləri|P|Q|~itemGroups,~vatRates,~items
601.02|Xidmətlərin göstərilməsi və işlərin görülməsi üzrə gəlir|P||~itemGroups,~otherIncomeExpenses
601.03|Tikinti müqavilələri üzrə gəlir|P||~itemGroups,~otherIncomeExpenses
601.04|Royalti gəliri|P||~itemGroups,~otherIncomeExpenses
601.05|Əməliyyat icarəsi üzrə gəlir|P||~itemGroups,~otherIncomeExpenses
601.06|Digər əsas əməliyyat gəliri|P||~itemGroups,~otherIncomeExpenses
602|Satılmış malların qaytarılması və ucuzlaşdırılması|P||~itemGroups,~otherIncomeExpenses
603|Verilmiş güzəştlər|P||~itemGroups,~otherIncomeExpenses
611|Sair əməliyyat gəlirləri|P||~otherIncomeExpenses
611.01|Torpaq, tikili, avadanlıqların və digər uzunmüddətli aktivlərin satışından gəlirlər|P||~otherIncomeExpenses
611.01.1|Əsas vəsaitlərin satışı və xaricolmaları|AP||~otherIncomeExpenses,~soldAssets
611.01.2|Sair aktivlərin satışı və xaricolmaları|AP||~otherIncomeExpenses,~soldAssets
611.02|Yenidən qiymətləndirilmədən gəlirlər|P||~otherIncomeExpenses
611.02.1|Əsas vəsaitlərin yenidən qiymətləndirilməsi ilə bağlı gəlirlər|P||~otherIncomeExpenses,~fixedAssets
611.02.2|Qeyri-maddi aktivlərin yenidən qiymətləndirilməsi ilə bağlı gəlirlər|P||~otherIncomeExpenses,~intangibles
611.03|Əvəzsiz olaraq alınmış aktivlər|P||~otherIncomeExpenses
611.04|Cərimələr və digər oxşar ödənişlər|P||~otherIncomeExpenses
611.05|Keçmiş illər üzrə gəlirlər|P||~otherIncomeExpenses
611.06|Ümidsiz borcların bərpası|P||~otherIncomeExpenses
611.07|Silinmiş ehtiyatların bərpası|P||~otherIncomeExpenses
611.08|Məzənnə fərqləri üzrə gəlirlər|P||~otherIncomeExpenses
611.09|Aktivlərin qiymətdən düşməsi, itirilməsi və ya qaytarılmasından imtina olunması hallarında üçüncü tərəfdən gözlənilən kompensasiya|P||~otherIncomeExpenses
611.10|Digər əməliyyat gəlirləri|P|Q|~otherIncomeExpenses,~soldAssets
621|Fəaliyyətin dayandırılmasından yaranan gəlirlər|P
631|Maliyyə gəlirləri|P||~otherIncomeExpenses
631.01|Faiz gəliri|P||~otherIncomeExpenses
631.02|Qiymətdən düşmüş borclar üzrə faiz gəlirləri|P||~otherIncomeExpenses
631.03|Maliyyə iсarəsi üzrə gəlir|P||~otherIncomeExpenses
631.04|Faiz xərcləri yaradan öhdəliklər üzrə məzənnə gəliri|P||~otherIncomeExpenses
631.05|Digər maliyyə gəlirləri|P||~otherIncomeExpenses
631.06|Sair maliyyə gəlirləri|P||~otherIncomeExpenses
641|Fövqəladə gəlirlər|P||~otherIncomeExpenses
701|Satışın maya dəyəri üzrə xərclər|A
701.01|İşlərin (xidmətlərin) maya dəyəri üzrə xərclər|A||~itemGroups
701.02|Tikinti müqavilələri üzrə maya dəyəri xərcləri|A
701.03|Satılmış malların (hazır məhsulun) balans dəyəri|A
701.04|Sair satışın maya dəyəri xərcləri|A||itemGroups,~costItems
701.04.1|Qeyri-maddi aktivlərin amortizasiya xərcləri|A||~otherIncomeExpenses,~fixedAssets
701.04.2|Sair xərclər|A||~otherIncomeExpenses,~intangibles
701.05|Sair xərclər|A
701.05.1|Əlavə dəyər vergisi|A||~itemGroups,~vatRates
701.05.2|İxrac rüsumları|A||~itemGroups
701.05.3|Satış xərcləri|A||~itemGroups
701.05.4|İdarə məsrəfləri|A
701.05.5|Satış xərcləri|A
711|Kommersiya xərcləri|A||costItems
711.01|Kommersiya xərcləri kimi tanınan xammal və material xərcləri|A||~costItems
711.02|Kommersiya xərcləri kimi tanınan işçi heyəti üzrə xərclər|A||~costItems
711.02.1|Əsas vəsaitlərin amortizasiyası üzrə kommersiya xərcləri|A||~costItems,~fixedAssets
711.02.2|Qeyri-maddi aktivlərin amortizasiyası üzrə kommersiya xərcləri|A||~costItems,~intangibles
711.03|Kommersiya xərcləri kimi tanınan işçi heyəti üzrə xərclərə görə hesabalanılan sosial sığorta ayırmaları|A||~costItems
711.04|Kommersiya xərcləri kimi tanınan aktivlər üzrə amortizasiya xərcləri|A||~costItems
711.05|Kommersiya xərcləri kimi tanınan digər xərclər|A||~costItems
712|Ticarət fəaliyyəti həyata keçirən təşkilatlarda tədavül xərcləri|A||costItems
721|İnzibati xərclər|A||~costItems
721.01|İnzibati məqsədlər üçün istifadə olunmuş xammal və material xərcləri|A||~costItems
721.02|İnzibati məqsədlər üçün istifadə olunan aktivlərin amortizasiya xərcləri|A||~costItems
721.02.1|Əsas vəsaitlərin amortizasiyası üzrə inzibati xərclər|A||~costItems,~fixedAssets
721.02.2|Qeyri-maddi aktivlərin amortizasiyası üzrə inzibati xərclər|A||~costItems,~intangibles
721.03|İnzibati işçi heyəti üzrə xərclərə görə hesabalanılan sosial sığorta ayırmaları|A||~costItems
721.04|İnzibati işçi heyəti üzrə xərclər|A||~costItems
721.05|İnzibati məqsədlərlə bağlı digər xərclər|A||~costItems
731|Sair əməliyyat xərcləri|A||~otherIncomeExpenses
731.01|Torpaq, tikili, avadanlıqların və digər uzunmüddətli aktivlərin xaricolması üzrə xərclər|A||~otherIncomeExpenses
731.01.1|Əsas vəsaitlərin satışı və xaricolmaları|A||~otherIncomeExpenses,~fixedAssets
731.01.2|Sair aktivlərin satışı və xaricolmaları|A||~otherIncomeExpenses,~intangibles
731.02|Yenidən qiymətləndirilmədən xərclər|A||~otherIncomeExpenses
731.02.1|Əsas vəsaitlərin yenidən qiymətləndirilməsi ilə bağlı xərclər|A||~otherIncomeExpenses,~fixedAssets
731.02.2|Qeyri-maddi aktivlərin yenidən qiymətləndirilməsi üzrə xərclər|A||~otherIncomeExpenses,~intangibles
731.03|Qiymətdən düşmə üzrə xərclər|A||~otherIncomeExpenses
731.04|Cərimələr və digər oxşar ödənişlər|A||~otherIncomeExpenses
731.05|Keçmiş illər üzrə xərclər|A||~otherIncomeExpenses
731.06|Şübhəli və ümidsiz borclar üzrə xərclər|A||~otherIncomeExpenses
731.07|Aktivlərin dəyərinin azalması üzrə düzəlişlər|A||~otherIncomeExpenses
731.08|Məzənnə xərcləri|A||~otherIncomeExpenses
731.09|Əvəzsiz olaraq verilmiş aktivlər|A
731.10|Digər əməliyyat xərcləri|A||~otherIncomeExpenses,~soldAssets
741|Fəaliyyətin dayandırılmasından yaranan xərclər|A
751|Maliyyə xərcləri|A||~otherIncomeExpenses
751.01|Faiz xərcləri|A||~otherIncomeExpenses
751.02|Konvertasiya olunan istiqrazlar üzrə faiz xərcləri|A||~otherIncomeExpenses
751.03|Maliyyə iсarəsi üzrə faiz xərcləri|A||~otherIncomeExpenses
751.04|Faiz xərcləri yaradan öhdəliklər üzrə məzənnə xərcləri|A||~otherIncomeExpenses
751.05|Digər maliyyə xərcləri|A||~otherIncomeExpenses
751.06|Sair maliyyə xərcləri|A||~otherIncomeExpenses
761|Fövqəladə xərclər|AP||~otherIncomeExpenses
801|Ümumi mənfəət (zərər)|AP||~profitLoss
811|Asılı və birgə müəssisələrin mənfəətlərində (zərərlərində) pay|AP
901|Cari mənfəət vergisi üzrə xərclər|AP
902|Təxirə salınmış mənfəət vergisi üzrə xərclər|AP
ГТД|Учет импортных товаров по номерам ГТД|A|QO|items,customsDeclarations,countries
КВ|Amortizasiya mükafatı|A|O|fixedAssets,depreciationDocuments
МЦ|İstismarda olan maddi qiymətlilər|A|O
МЦ.02|İstismarda olan xüsusi geyimlər|A|QO|items,inUseBatches,employees
МЦ.03|İstismarda olan xüsusi avadanlıqlar|A|QO|items,inUseBatches
МЦ.04|İstismarda olan inventar və təsərrüfat ləvazimatları|A|QO|items,inUseBatches,employees
НСБУ|НСБУ|AP
РВ|Pərakəndə gəlir|A|O|warehouses
РВ.1|Bölüşdürülməmiş pərakəndə gəlir (ƏDV-siz)|A|O|warehouses,vatRates
РВ.2|Bölüşdürülməmiş pərakəndə gəlirdə ƏDV|A|O|warehouses,vatRates`
