import type { MtmExcelLocale } from "@/lib/mtm/excel-contract"

/**
 * What is wrong with a row of an uploaded file, in the reader's language: the
 * window and the downloadable error file both take it from here. The reader is
 * a person fixing a spreadsheet, so each line says what to change; the columns
 * keep the names they have in the file.
 *
 * A code that is not here keeps the message the check wrote.
 */

export interface MtmExcelRowProblem {
  columnName: string | null
  errorCode: string
  message: string
  rawValue?: unknown
}

type Words = Record<string, (value: string, column: string) => string>

const WORDS: Record<MtmExcelLocale, Words> = {
  az: {
    REQUIRED: (_value, column) => `«${column}» xanası boşdur, onu doldurun.`,
    TOO_LONG: (_value, column) => `«${column}» xanasındakı mətn çox uzundur, qısaldın.`,
    AGENT_NOT_FOUND: (value) => `«${value}» kodu və ya adı ilə aktiv əməkdaş yoxdur. Yazılışı yoxlayın və ya əməkdaşı əlavə edib faylı yenidən yükləyin.`,
    AGENT_AMBIGUOUS: (value) => `«${value}» adlı bir neçə əməkdaş var. Ad əvəzinə əməkdaşın kodunu yazın.`,
    CODE_AGENT_CONFLICT: (value) => `Bu həkim kodu faylda başqa agentdə də var, burada isə «${value}» yazılıb. Bir kod üçün bir agent saxlayın.`,
    TEMPLATE_EXAMPLE_ROW: () => "Bu, şablondakı nümunə sətridir. Onu silin və faylı yenidən yükləyin.",
    MISSING_HEADER: (_value, column) => `Faylda «${column}» sütunu yoxdur. Şablondakı sütun adlarını dəyişməyin.`,
    UNKNOWN_HEADER: (_value, column) => `«${column}» sütunu şablonda yoxdur. Onu silin və ya şablondakı adı qaytarın.`,
    EMPTY_HEADER: () => "Adı olmayan sütun var. Onu silin.",
    FORMULA_NOT_ALLOWED: (_value, column) => `«${column}» xanasında düstur var. Düsturun yerinə dəyərin özünü yazın.`,
    TEMPLATE_TYPE_MISMATCH: () => "Bu şablon başqa məlumat növü üçündür. Yuxarıda həmin növü seçin və ya uyğun şablonu yükləyin.",
    SHEET_NOT_FOUND: () => "Bu, seçilmiş növün şablonu deyil. «Şablonu yüklə» düyməsi ilə şablonu götürün və məlumatı ora köçürün.",
    NO_ROWS: () => "Fayl boşdur: şablonu doldurub yenidən yükləyin.",
    TOO_MANY_ROWS: () => "Faylda 50 000-dən çox sətir var. Onu bir neçə fayla bölün.",
  },
  ru: {
    REQUIRED: (_value, column) => `Ячейка «${column}» пуста, заполните её.`,
    TOO_LONG: (_value, column) => `Текст в ячейке «${column}» слишком длинный, сократите его.`,
    AGENT_NOT_FOUND: (value) => `Работающего сотрудника с кодом или именем «${value}» нет. Проверьте написание или добавьте сотрудника и загрузите файл снова.`,
    AGENT_AMBIGUOUS: (value) => `Сотрудников с именем «${value}» несколько. Укажите вместо имени код сотрудника.`,
    CODE_AGENT_CONFLICT: (value) => `Этот код врача уже стоит в файле у другого агента, а здесь указан «${value}». Оставьте для одного кода одного агента.`,
    TEMPLATE_EXAMPLE_ROW: () => "Это строка-пример из шаблона. Удалите её и загрузите файл снова.",
    MISSING_HEADER: (_value, column) => `В файле нет столбца «${column}». Не меняйте названия столбцов шаблона.`,
    UNKNOWN_HEADER: (_value, column) => `Столбца «${column}» нет в шаблоне. Удалите его или верните название из шаблона.`,
    EMPTY_HEADER: () => "Есть столбец без названия. Удалите его.",
    FORMULA_NOT_ALLOWED: (_value, column) => `В ячейке «${column}» формула. Впишите вместо неё само значение.`,
    TEMPLATE_TYPE_MISMATCH: () => "Это шаблон для другого типа данных. Выберите этот тип выше или возьмите нужный шаблон.",
    SHEET_NOT_FOUND: () => "Это не шаблон выбранного типа. Скачайте шаблон кнопкой «Скачать шаблон» и перенесите данные в него.",
    NO_ROWS: () => "Файл пуст: заполните шаблон и загрузите его снова.",
    TOO_MANY_ROWS: () => "В файле больше 50 000 строк. Разделите его на несколько файлов.",
  },
  en: {
    REQUIRED: (_value, column) => `The cell “${column}” is empty. Fill it in.`,
    TOO_LONG: (_value, column) => `The text in “${column}” is too long. Shorten it.`,
    AGENT_NOT_FOUND: (value) => `No active employee has the code or name “${value}”. Check the spelling, or add the employee and upload the file again.`,
    AGENT_AMBIGUOUS: (value) => `Several employees are called “${value}”. Use the employee's code instead of the name.`,
    CODE_AGENT_CONFLICT: (value) => `This doctor code already belongs to another agent in the file, and here the agent is “${value}”. Keep one agent for one code.`,
    TEMPLATE_EXAMPLE_ROW: () => "This is the example row from the template. Delete it and upload the file again.",
    MISSING_HEADER: (_value, column) => `The file has no column “${column}”. Keep the template's column names unchanged.`,
    UNKNOWN_HEADER: (_value, column) => `The template has no column “${column}”. Delete it or restore the template's name.`,
    EMPTY_HEADER: () => "There is a column without a name. Delete it.",
    FORMULA_NOT_ALLOWED: (_value, column) => `The cell “${column}” holds a formula. Type the value itself instead.`,
    TEMPLATE_TYPE_MISMATCH: () => "This template is for another kind of data. Choose that kind above or take the right template.",
    SHEET_NOT_FOUND: () => "This is not the template of the chosen kind. Take it with “Download template” and move your data into it.",
    NO_ROWS: () => "The file is empty: fill in the template and upload it again.",
    TOO_MANY_ROWS: () => "The file has more than 50,000 rows. Split it into several files.",
  },
}

export function mtmExcelErrorText(locale: string, problem: MtmExcelRowProblem): string {
  const words = WORDS[locale === "az" || locale === "ru" ? locale : "en"][problem.errorCode]
  if (!words) return problem.message
  const value = typeof problem.rawValue === "string" || typeof problem.rawValue === "number" ? String(problem.rawValue).slice(0, 120) : ""
  return words(value, problem.columnName ?? "")
}
