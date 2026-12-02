"use client"

import { useState, useEffect } from "react"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select } from "@/components/ui/select"
import { Save, Settings, Building2, FileSpreadsheet, Loader2, CheckCircle, AlertCircle, Upload, X, Mail, Stamp, ChevronDown } from "lucide-react"
import { checkPermission, type Role } from "@/lib/permissions"
import { cn } from "@/lib/utils"
import { DEFAULT_EMAIL_TEMPLATES } from "@/lib/invoice-html"
import { DEFAULT_CURRENCY, CURRENCY_SYMBOLS } from "@/lib/constants"
import { useAutoTour } from "@/components/tour/tour-provider"
import { TourReplayButton } from "@/components/tour/tour-replay-button"
import { HelpButton } from "@/components/help/help-button"
import { OnlinePaymentSettingsCard } from "@/components/invoices/online-payment-settings-card"

type Loc = "en" | "ru" | "az"
const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error)

const COPY: Record<Loc, Record<string, string>> = {
  en: {
    companyInfo: "Company information",
    companyInfoDesc: "Legal details shown on invoices. These may differ from the CRM organization name.",
    companyName: "Company name",
    companyAddress: "Company address",
    companyEmail: "Email",
    companyPhone: "Phone",
    logoUrl: "Logo URL",
    logoHint: "Optional. Displayed in the invoice header.",
    defaults: "Default settings",
    defaultsDesc: "Default values for new invoices. You can override them on each invoice.",
    numberPrefix: "Number prefix",
    numberPrefixHint: "Prefix for invoice numbers, for example INV-001 or KP-001.",
    paymentTerms: "Default payment terms",
    dueOnReceipt: "Due on receipt",
    taxRate: "Default tax rate",
    taxHint: "Standard VAT rate in Azerbaijan is 18%.",
    currency: "Default currency",
    bankDetails: "Bank details",
    bankDetailsDesc: "Bank information printed on invoices.",
    bankName: "Bank name",
    bankCode: "Code (MFO)",
    bankAccount: "Account number",
    bankCorrAccount: "Correspondent account",
    signer: "Signature and stamp",
    signerDesc: "Used on letters to clients, invoices and contract documents. Only an administrator can change it.",
    signerName: "Who signs",
    signerTitle: "Title",
    companyStamp: "Stamp",
    replace: "Replace",
    remove: "Remove",
    uploadStamp: "Upload the stamp",
    fileHint: "PNG or JPG",
    actSigner: "An invoice act is signed by another person",
    actSignerDesc: "Optional. Name, title and signature for acts.",
    signature: "Signature",
    uploadSignature: "Upload the signature",
    marksHint: "A photo or scan on white paper, PNG or JPG. The white background is removed by itself — the checkerboard shows what is left.",
    whereUsed: "Where it goes",
    useLetterEmail: "Letter to a client — by e-mail",
    useLetterEmailWhat: "name, signature, stamp",
    useLetterPaper: "Letter to a client — on paper",
    useLetterPaperWhat: "name and the place for the stamp (L.S.)",
    useInvoice: "Invoice — «Download PDF with stamp»",
    useInvoiceWhat: "name, stamp",
    useContractDocs: "Protocol, act, amendment of a contract",
    useContractDocsWhat: "name and title",
    adminOnly: "Only an administrator can change the signature and the stamp.",
    markNotShown: "Uploaded",
    markTooLarge: "The picture is too large — choose a smaller file.",
    markInvalid: "This file is not a PNG or JPG picture.",
    markUnreadable: "This picture could not be read — try another file.",
    markFileTooLarge: "The file is larger than 15 MB — choose a smaller one.",
    defaultText: "Default text",
    defaultTextDesc: "Default terms and footer text included on every invoice.",
    terms: "Default terms and conditions",
    footer: "Default footer note",
    emailTemplates: "Email templates",
    emailTemplatesDesc: "Email text used when sending invoices. Configure a separate template for each language.",
  },
  ru: {
    companyInfo: "Данные компании",
    companyInfoDesc: "Юридические данные, которые печатаются в счетах. Они могут отличаться от названия организации в CRM.",
    companyName: "Название компании",
    companyAddress: "Адрес компании",
    companyEmail: "Email",
    companyPhone: "Телефон",
    logoUrl: "URL логотипа",
    logoHint: "Необязательно. Показывается в шапке счета.",
    defaults: "Настройки по умолчанию",
    defaultsDesc: "Значения для новых счетов. В каждом счете их можно изменить отдельно.",
    numberPrefix: "Префикс номера",
    numberPrefixHint: "Префикс номеров счетов, например INV-001 или KP-001.",
    paymentTerms: "Условия оплаты по умолчанию",
    dueOnReceipt: "Оплата при получении",
    taxRate: "Налоговая ставка по умолчанию",
    taxHint: "Стандартная ставка НДС в Азербайджане — 18%.",
    currency: "Валюта по умолчанию",
    bankDetails: "Банковские реквизиты",
    bankDetailsDesc: "Банковские данные, которые будут напечатаны в счетах.",
    bankName: "Название банка",
    bankCode: "Код (MFO)",
    bankAccount: "Номер счета",
    bankCorrAccount: "Корреспондентский счет",
    signer: "Подпись и печать",
    signerDesc: "Для писем клиенту, счетов и документов договора. Менять может только администратор.",
    signerName: "Кто подписывает",
    signerTitle: "Должность",
    companyStamp: "Печать",
    replace: "Заменить",
    remove: "Убрать",
    uploadStamp: "Загрузить печать",
    fileHint: "PNG или JPG",
    actSigner: "Акт по счёту подписывает другой человек",
    actSignerDesc: "Необязательно. ФИО, должность и подпись для актов.",
    signature: "Подпись",
    uploadSignature: "Загрузить подпись",
    marksHint: "Фото или скан на белой бумаге, PNG или JPG. Белый фон убирается сам — на шахматке видно, что осталось.",
    whereUsed: "Где это будет стоять",
    useLetterEmail: "Письмо клиенту — почтой",
    useLetterEmailWhat: "имя, подпись, печать",
    useLetterPaper: "Письмо клиенту — на бумаге",
    useLetterPaperWhat: "имя и место для печати (М.П.)",
    useInvoice: "Счёт — «Скачать PDF с печатью»",
    useInvoiceWhat: "имя, печать",
    useContractDocs: "Протокол, акт, доп. соглашение договора",
    useContractDocsWhat: "имя и должность",
    adminOnly: "Подпись и печать меняет только администратор.",
    markNotShown: "Загружено",
    markTooLarge: "Картинка слишком большая — выберите файл поменьше.",
    markInvalid: "Этот файл не картинка PNG или JPG.",
    markUnreadable: "Картинку не удалось прочитать — попробуйте другой файл.",
    markFileTooLarge: "Файл больше 15 МБ — выберите поменьше.",
    defaultText: "Текст по умолчанию",
    defaultTextDesc: "Условия и нижний текст, которые добавляются в каждый счет.",
    terms: "Условия оплаты по умолчанию",
    footer: "Нижняя заметка по умолчанию",
    emailTemplates: "Email-шаблоны",
    emailTemplatesDesc: "Текст письма при отправке счета. Для каждого языка настраивается отдельный шаблон.",
  },
  az: {
    companyInfo: "Şirkət məlumatları",
    companyInfoDesc: "Hesab-fakturalarda görünən hüquqi məlumatlar. CRM təşkilat adından fərqli ola bilər.",
    companyName: "Şirkət adı",
    companyAddress: "Şirkət ünvanı",
    companyEmail: "E-poçt",
    companyPhone: "Telefon",
    logoUrl: "Logo URL",
    logoHint: "İstəyə bağlıdır. Hesab-faktura başlığında göstərilir.",
    defaults: "Defolt parametrlər",
    defaultsDesc: "Yeni hesab-fakturalara tətbiq olunan dəyərlər. Hər fakturada ayrıca dəyişmək olar.",
    numberPrefix: "Nömrə prefiksi",
    numberPrefixHint: "Hesab-faktura nömrələri üçün prefiks, məsələn INV-001 və ya KP-001.",
    paymentTerms: "Defolt ödəniş şərtləri",
    dueOnReceipt: "Alındıqda ödəniş",
    taxRate: "Defolt vergi dərəcəsi",
    taxHint: "Azərbaycanda standart ƏDV dərəcəsi 18%-dir.",
    currency: "Defolt valyuta",
    bankDetails: "Bank rekvizitləri",
    bankDetailsDesc: "Hesab-fakturada göstəriləcək bank məlumatları.",
    bankName: "Bank adı",
    bankCode: "Kod (MFO)",
    bankAccount: "Hesab nömrəsi",
    bankCorrAccount: "Müxbir hesab",
    signer: "İmza və möhür",
    signerDesc: "Müştəriyə məktublarda, hesab-fakturalarda və müqavilə sənədlərində istifadə olunur. Yalnız administrator dəyişə bilər.",
    signerName: "Kim imzalayır",
    signerTitle: "Vəzifə",
    companyStamp: "Möhür",
    replace: "Dəyişdir",
    remove: "Sil",
    uploadStamp: "Möhürü yükləyin",
    fileHint: "PNG və ya JPG",
    actSigner: "Hesab üzrə aktı başqa şəxs imzalayır",
    actSignerDesc: "İstəyə bağlıdır. Aktlar üçün ad soyad, vəzifə və imza.",
    signature: "İmza",
    uploadSignature: "İmzanı yükləyin",
    marksHint: "Ağ kağız üzərində foto və ya skan, PNG və ya JPG. Ağ fon özü silinir — şahmat fonunda nə qaldığı görünür.",
    whereUsed: "Harada olacaq",
    useLetterEmail: "Müştəriyə məktub — e-poçtla",
    useLetterEmailWhat: "ad, imza, möhür",
    useLetterPaper: "Müştəriyə məktub — kağızda",
    useLetterPaperWhat: "ad və möhür yeri (M.Y.)",
    useInvoice: "Hesab-faktura — «Möhürlü PDF yüklə»",
    useInvoiceWhat: "ad, möhür",
    useContractDocs: "Müqavilənin protokolu, aktı, əlavə razılaşması",
    useContractDocsWhat: "ad və vəzifə",
    adminOnly: "İmza və möhürü yalnız administrator dəyişir.",
    markNotShown: "Yüklənib",
    markTooLarge: "Şəkil çox böyükdür — daha kiçik fayl seçin.",
    markInvalid: "Bu fayl PNG və ya JPG şəkli deyil.",
    markUnreadable: "Şəkli oxumaq olmadı — başqa fayl seçin.",
    markFileTooLarge: "Fayl 15 MB-dan böyükdür — daha kiçiyini seçin.",
    defaultText: "Defolt mətn",
    defaultTextDesc: "Hər hesab-fakturaya əlavə olunan defolt şərtlər və alt mətn.",
    terms: "Defolt şərtlər",
    footer: "Defolt alt qeyd",
    emailTemplates: "E-poçt şablonları",
    emailTemplatesDesc: "Hesab-faktura göndərilərkən istifadə olunan e-poçt mətni. Hər dil üçün ayrı şablon.",
  },
}

/** The pictures of «Подпись и печать» (src/lib/company-marks.ts): the page sends a `data:` URL for a new one, its address back to keep it, "" to take it away. */
type MarkField = "signerSignatureUrl" | "companyStampUrl" | "actSignerSignatureUrl"
/** A phone photo of a stamp is a few MB; past this it is not a stamp. */
const MARK_SOURCE_MAX_BYTES = 15 * 1024 * 1024
/** A stamp 36 mm wide on a PDF needs no more than this many pixels on its long side. */
const MARK_MAX_SIDE = 900
/** The server's 2 MB of picture as a `data:` URL. */
const MARK_MAX_DATA_URL_CHARS = Math.ceil((2 * 1024 * 1024 * 4) / 3) + 32
/** What a transparent picture sits on, so a person sees what is left of it. */
const CHECKERBOARD = { background: "repeating-conic-gradient(#e5e7eb 0% 25%, #ffffff 0% 50%) 50% / 16px 16px" }

/**
 * A photo or a scan of a stamp or a signature as the PNG that goes on the papers: no larger than it needs to be,
 * and with the white paper taken off — near-white turns transparent, grey fades out.
 */
function markPicture(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const source = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(source)
      const scale = Math.min(1, MARK_MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight, 1))
      const canvas = document.createElement("canvas")
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
      const ctx = canvas.getContext("2d")
      if (!ctx) return reject(new Error("no canvas"))
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height)
      const data = imageData.data
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i], g = data[i + 1], b = data[i + 2]
        if (r > 200 && g > 200 && b > 200) {
          const brightness = (r + g + b) / 3
          data[i + 3] = Math.min(data[i + 3], Math.round(255 - ((brightness - 200) / 55) * 255))
        }
      }
      ctx.putImageData(imageData, 0, 0)
      resolve(canvas.toDataURL("image/png"))
    }
    img.onerror = () => {
      URL.revokeObjectURL(source)
      reject(new Error("unreadable"))
    }
    img.src = source
  })
}

/** One picture of the block: shown on a checkerboard with «Заменить» and «Убрать», or a place to upload one. */
function MarkBox({ testId, label, url, uploadText, canChange, c, onPick, onRemove }: {
  testId: string
  label: string
  url: string
  uploadText: string
  canChange: boolean
  c: Record<string, string>
  onPick: (file: File | undefined) => void
  onRemove: () => void
}) {
  // the stored picture's address opens only for those who may change it; an old save may hold the picture itself
  const visible = url && (canChange || url.startsWith("data:image/"))
  const picker = (children: React.ReactNode, className: string) => (
    <label className={cn("cursor-pointer", className)}>
      {children}
      <input
        type="file"
        accept="image/png,image/jpeg,image/jpg,image/webp"
        className="sr-only"
        data-testid={`${testId}-input`}
        onChange={(e) => {
          onPick(e.target.files?.[0])
          e.target.value = ""
        }}
      />
    </label>
  )
  return (
    <div className="rounded-lg border" data-testid={testId}>
      {url ? (
        <div className="flex h-32 items-center justify-center rounded-t-lg p-2" style={CHECKERBOARD}>
          {visible ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={url} alt={label} className="max-h-28 max-w-full object-contain" />
          ) : (
            <span className="rounded bg-white/90 px-2 py-1 text-xs font-medium text-emerald-700">✓ {c.markNotShown}</span>
          )}
        </div>
      ) : canChange ? (
        picker(
          <div className="flex h-32 flex-col items-center justify-center rounded-t-lg border-b border-dashed bg-muted/20 px-3 text-center hover:bg-muted/40">
            <Upload className="mb-1.5 h-6 w-6 text-muted-foreground" />
            <span className="text-sm font-medium">{uploadText}</span>
            <span className="mt-0.5 text-xs text-muted-foreground">{c.fileHint}</span>
          </div>,
          "block",
        )
      ) : (
        <div className="flex h-32 items-center justify-center rounded-t-lg bg-muted/20 text-sm text-muted-foreground">—</div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2">
        <span className="text-sm font-semibold">{label}</span>
        {canChange && url && (
          <span className="flex gap-1.5">
            {picker(
              <span className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-muted/50">
                <Upload className="h-3.5 w-3.5" />
                {c.replace}
              </span>,
              "",
            )}
            <button
              type="button"
              onClick={onRemove}
              className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-muted-foreground hover:bg-muted/50 hover:text-foreground"
              data-testid={`${testId}-remove`}
            >
              <X className="h-3.5 w-3.5" />
              {c.remove}
            </button>
          </span>
        )}
      </div>
    </div>
  )
}

export default function InvoiceSettingsPage() {
  const { data: session } = useSession()
  const t = useTranslations("settings")
  useAutoTour("invoiceSettings")
  const tc = useTranslations("common")
  const locale = (useLocale() as Loc) || "en"
  const c = COPY[locale] ?? COPY.en
  const orgId = (session?.user as { organizationId?: string })?.organizationId
  // the stamp and the signatures change only with settings write (admin) — the server says the same
  const canChangeMarks = checkPermission(((session?.user as { role?: string })?.role || "viewer") as Role, "settings", "write")

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<{ type: "success" | "error"; text: string } | null>(null)
  const [actOpen, setActOpen] = useState<boolean | null>(null)
  const [templateLang, setTemplateLang] = useState<"az" | "ru" | "en">("az")
  const [emailTemplates, setEmailTemplates] = useState<Record<string, { greeting: string; body: string; closing: string; note: string }>>({
    az: { ...DEFAULT_EMAIL_TEMPLATES.az },
    ru: { ...DEFAULT_EMAIL_TEMPLATES.ru },
    en: { ...DEFAULT_EMAIL_TEMPLATES.en },
  })

  const [settings, setSettings] = useState({
    companyName: "",
    companyAddress: "",
    companyVoen: "",
    companyEmail: "",
    companyPhone: "",
    companyLogoUrl: "",
    numberPrefix: "INV-",
    defaultPaymentTerms: "net30",
    defaultTaxRate: 0.18,
    defaultCurrency: DEFAULT_CURRENCY,
    bankName: "",
    bankCode: "",
    bankSwift: "",
    bankAccount: "",
    bankVoen: "",
    bankCorrAccount: "",
    signerName: "",
    signerTitle: "",
    companyStampUrl: "",
    signerSignatureUrl: "",
    actSignerName: "",
    actSignerTitle: "",
    actSignerSignatureUrl: "",
    termsAndConditions: "",
    footerNote: "",
  })

  // the act section opens by itself once someone else is named to sign acts
  const showActSigner = actOpen ?? Boolean(settings.actSignerName || settings.actSignerTitle || settings.actSignerSignatureUrl)

  useEffect(() => {
    if (!orgId) return
    fetch("/api/v1/settings/invoice", {
      headers: { "x-organization-id": String(orgId) },
    })
      .then((r) => r.json())
      .then((j) => {
        if (j.success && j.data) {
          const { emailTemplates: savedTemplates, ...rest } = j.data
          setSettings((prev) => ({ ...prev, ...rest }))
          if (savedTemplates && typeof savedTemplates === "object") {
            setEmailTemplates((prev) => {
              const merged = { ...prev }
              for (const lang of ["az", "ru", "en"]) {
                if (savedTemplates[lang]) {
                  merged[lang] = { ...prev[lang], ...savedTemplates[lang] }
                }
              }
              return merged
            })
          }
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [orgId])

  function updateField(field: string, value: string | number) {
    setSettings((prev) => ({ ...prev, [field]: value }))
  }

  async function uploadMark(field: MarkField, file: File | undefined) {
    if (!file) return
    setMsg(null)
    if (file.size > MARK_SOURCE_MAX_BYTES) {
      setMsg({ type: "error", text: c.markFileTooLarge })
      return
    }
    try {
      const picture = await markPicture(file)
      // the server takes up to 2 MB of picture; its base64 is a third longer
      if (picture.length > MARK_MAX_DATA_URL_CHARS) {
        setMsg({ type: "error", text: c.markTooLarge })
        return
      }
      updateField(field, picture)
    } catch {
      setMsg({ type: "error", text: c.markUnreadable })
    }
  }

  async function handleSave() {
    setSaving(true)
    setMsg(null)
    try {
      const res = await fetch("/api/v1/settings/invoice", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...(orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>),
        },
        body: JSON.stringify({ ...settings, emailTemplates }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const known = json.code === "MARK_TOO_LARGE" ? c.markTooLarge : json.code === "MARK_INVALID" ? c.markInvalid : null
        throw new Error(known || json.error || tc("failedToSave"))
      }
      // the pictures come back as their addresses: a second save keeps them instead of sending them again
      if (json.data) {
        const rest = { ...json.data }
        delete rest.emailTemplates
        setSettings((prev) => ({ ...prev, ...rest }))
      }
      setMsg({ type: "success", text: tc("savedSuccessfully") })
    } catch (err) {
      setMsg({ type: "error", text: errorMessage(err) })
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-bold tracking-tight">{t("invoiceSettings")}</h1>
        <div className="animate-pulse">
          <div className="h-96 bg-muted rounded-lg" />
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6 max-w-3xl">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-primary/10 rounded-lg">
            <Settings className="h-6 w-6 text-primary" />
          </div>
          <div>
            <h1 data-tour-id="inv-settings-header" className="text-2xl font-bold tracking-tight flex items-center gap-2">{t("invoiceSettings")} <TourReplayButton tourId="invoiceSettings" /><HelpButton slug="invoice-settings" variant="label" /></h1>
            <p className="text-sm text-muted-foreground">
              {t("invoiceSettingsDesc")}
            </p>
            <p className="text-sm text-muted-foreground mt-1">{t("hintInvoiceSettings")}</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          {msg && (
            <div
              className={cn(
                "flex items-center gap-1.5 text-sm",
                msg.type === "success" ? "text-green-600" : "text-red-500"
              )}
            >
              {msg.type === "success" ? (
                <CheckCircle className="h-4 w-4" />
              ) : (
                <AlertCircle className="h-4 w-4" />
              )}
              {msg.text}
            </div>
          )}
          <Button onClick={handleSave} disabled={saving} className="min-w-[120px]">
            {saving ? (
              <Loader2 className="h-4 w-4 animate-spin mr-2" />
            ) : (
              <Save className="h-4 w-4 mr-2" />
            )}
            {tc("save")}
          </Button>
        </div>
      </div>

      {/* Company Information */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Building2 className="h-5 w-5 text-muted-foreground" />
            <CardTitle>{c.companyInfo}</CardTitle>
          </div>
          <CardDescription>
            {c.companyInfoDesc}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <Label className="text-sm">{c.companyName}</Label>
            <Input
              value={settings.companyName}
              onChange={(e) => updateField("companyName", e.target.value)}
              placeholder="Your Company LLC"
              className="mt-1"
            />
          </div>
          <div>
            <Label className="text-sm">{c.companyAddress}</Label>
            <Textarea
              value={settings.companyAddress}
              onChange={(e) => updateField("companyAddress", e.target.value)}
              placeholder="123 Main St, Baku, Azerbaijan"
              rows={3}
              className="mt-1"
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label className="text-sm">VÖEN</Label>
              <Input
                value={settings.companyVoen}
                onChange={(e) => updateField("companyVoen", e.target.value)}
                placeholder="1406777811"
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-sm">{c.companyEmail}</Label>
              <Input
                type="email"
                value={settings.companyEmail}
                onChange={(e) => updateField("companyEmail", e.target.value)}
                placeholder="info@leaddrivecrm.org"
                className="mt-1"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label className="text-sm">{c.companyPhone}</Label>
              <Input
                value={settings.companyPhone}
                onChange={(e) => updateField("companyPhone", e.target.value)}
                placeholder="+994 12 000 00 00"
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-sm">{c.logoUrl}</Label>
              <Input
                value={settings.companyLogoUrl}
                onChange={(e) => updateField("companyLogoUrl", e.target.value)}
                placeholder="https://example.com/logo.png"
                className="mt-1"
              />
              <p className="text-xs text-muted-foreground mt-1">{c.logoHint}</p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Default Settings */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-5 w-5 text-muted-foreground" />
            <CardTitle>{c.defaults}</CardTitle>
          </div>
          <CardDescription>
            {c.defaultsDesc}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label className="text-sm">{c.numberPrefix}</Label>
              <Input
                value={settings.numberPrefix}
                onChange={(e) => updateField("numberPrefix", e.target.value)}
                placeholder="INV-"
                className="mt-1"
              />
              <p className="text-xs text-muted-foreground mt-1">
                {c.numberPrefixHint}
              </p>
            </div>
            <div>
              <Label className="text-sm">{c.paymentTerms}</Label>
              <Select
                value={settings.defaultPaymentTerms}
                onChange={(e) => updateField("defaultPaymentTerms", e.target.value)}
                className="mt-1"
              >
                <option value="due_on_receipt">{c.dueOnReceipt}</option>
                <option value="net15">Net 15</option>
                <option value="net30">Net 30</option>
                <option value="net45">Net 45</option>
                <option value="net60">Net 60</option>
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label className="text-sm">{c.taxRate}</Label>
              <div className="relative mt-1">
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  max="100"
                  value={Math.round(settings.defaultTaxRate * 100 * 100) / 100}
                  onChange={(e) => updateField("defaultTaxRate", Number(e.target.value) / 100)}
                  placeholder="18"
                  className="pr-8"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
                  %
                </span>
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                {c.taxHint}
              </p>
            </div>
            <div>
              <Label className="text-sm">{c.currency}</Label>
              <Select
                value={settings.defaultCurrency}
                onChange={(e) => updateField("defaultCurrency", e.target.value)}
                className="mt-1"
              >
                {Object.entries(CURRENCY_SYMBOLS).map(([code, sym]) => (
                  <option key={code} value={code}>{code} {sym}</option>
                ))}
              </Select>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Bank Details */}
      <Card>
        <CardHeader>
          <CardTitle>{c.bankDetails}</CardTitle>
          <CardDescription>
            {c.bankDetailsDesc}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label className="text-sm">{c.bankName}</Label>
              <Input
                value={settings.bankName}
                onChange={(e) => updateField("bankName", e.target.value)}
                placeholder="Example Bank ASC"
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-sm">{c.bankCode}</Label>
              <Input
                value={settings.bankCode}
                onChange={(e) => updateField("bankCode", e.target.value)}
                placeholder="200087"
                className="mt-1"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label className="text-sm">SWIFT</Label>
              <Input
                value={settings.bankSwift}
                onChange={(e) => updateField("bankSwift", e.target.value)}
                placeholder="AIIBAZ2X"
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-sm">{c.bankAccount}</Label>
              <Input
                value={settings.bankAccount}
                onChange={(e) => updateField("bankAccount", e.target.value)}
                placeholder="AZ00AIIB00000000000000000000"
                className="mt-1"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label className="text-sm">VÖEN</Label>
              <Input
                value={settings.bankVoen}
                onChange={(e) => updateField("bankVoen", e.target.value)}
                placeholder="1234567890"
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-sm">{c.bankCorrAccount}</Label>
              <Input
                value={settings.bankCorrAccount}
                onChange={(e) => updateField("bankCorrAccount", e.target.value)}
                placeholder="AZ00NABZ00000000000000000000"
                className="mt-1"
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <OnlinePaymentSettingsCard />

      {/* Signature and stamp — src/lib/company-marks.ts */}
      <Card data-testid="signature-and-stamp">
        <CardHeader>
          <div className="flex items-center gap-2">
            <Stamp className="h-5 w-5 text-muted-foreground" />
            <CardTitle>{c.signer}</CardTitle>
          </div>
          <CardDescription>
            {c.signerDesc}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label className="text-sm" htmlFor="signer-name">{c.signerName}</Label>
              <Input
                id="signer-name"
                value={settings.signerName}
                onChange={(e) => updateField("signerName", e.target.value)}
                placeholder="Aytən Quliyeva"
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-sm" htmlFor="signer-title">{c.signerTitle}</Label>
              <Input
                id="signer-title"
                value={settings.signerTitle}
                onChange={(e) => updateField("signerTitle", e.target.value)}
                placeholder="Direktor"
                className="mt-1"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <MarkBox
              testId="mark-signature"
              label={c.signature}
              url={settings.signerSignatureUrl}
              uploadText={c.uploadSignature}
              canChange={canChangeMarks}
              c={c}
              onPick={(file) => uploadMark("signerSignatureUrl", file)}
              onRemove={() => updateField("signerSignatureUrl", "")}
            />
            <MarkBox
              testId="mark-stamp"
              label={c.companyStamp}
              url={settings.companyStampUrl}
              uploadText={c.uploadStamp}
              canChange={canChangeMarks}
              c={c}
              onPick={(file) => uploadMark("companyStampUrl", file)}
              onRemove={() => updateField("companyStampUrl", "")}
            />
          </div>
          <p className="text-xs text-muted-foreground">{canChangeMarks ? c.marksHint : c.adminOnly}</p>

          <div className="rounded-lg border">
            <p className="px-3 pt-2.5 pb-1 text-xs font-semibold text-muted-foreground">{c.whereUsed}</p>
            <dl className="divide-y text-sm">
              {([
                [c.useLetterEmail, c.useLetterEmailWhat],
                [c.useLetterPaper, c.useLetterPaperWhat],
                [c.useInvoice, c.useInvoiceWhat],
                [c.useContractDocs, c.useContractDocsWhat],
              ] as const).map(([where, what]) => (
                <div key={where} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-3 py-2">
                  <dt>{where}</dt>
                  <dd className="text-muted-foreground">{what}</dd>
                </div>
              ))}
            </dl>
          </div>

          {/* An act for an invoice may be signed by someone else */}
          <div className="rounded-lg border">
            <button
              type="button"
              onClick={() => setActOpen(!showActSigner)}
              aria-expanded={showActSigner}
              className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left"
              data-testid="act-signer-toggle"
            >
              <span>
                <span className="block text-sm font-semibold">{c.actSigner}</span>
                <span className="block text-xs text-muted-foreground">{c.actSignerDesc}</span>
              </span>
              <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", showActSigner && "rotate-180")} />
            </button>
            {showActSigner && (
              <div className="space-y-4 border-t px-3 py-3">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <Label className="text-sm" htmlFor="act-signer-name">{c.signerName}</Label>
                    <Input
                      id="act-signer-name"
                      value={settings.actSignerName || ""}
                      onChange={(e) => updateField("actSignerName", e.target.value)}
                      placeholder="Elvin Məmmədov"
                      className="mt-1"
                    />
                  </div>
                  <div>
                    <Label className="text-sm" htmlFor="act-signer-title">{c.signerTitle}</Label>
                    <Input
                      id="act-signer-title"
                      value={settings.actSignerTitle || ""}
                      onChange={(e) => updateField("actSignerTitle", e.target.value)}
                      placeholder="Satış şöbəsinin rəhbəri"
                      className="mt-1"
                    />
                  </div>
                </div>
                <div className="sm:w-1/2 sm:pr-2">
                  <MarkBox
                    testId="mark-act-signature"
                    label={c.signature}
                    url={settings.actSignerSignatureUrl}
                    uploadText={c.uploadSignature}
                    canChange={canChangeMarks}
                    c={c}
                    onPick={(file) => uploadMark("actSignerSignatureUrl", file)}
                    onRemove={() => updateField("actSignerSignatureUrl", "")}
                  />
                </div>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Default Text */}
      <Card>
        <CardHeader>
          <CardTitle>{c.defaultText}</CardTitle>
          <CardDescription>
            {c.defaultTextDesc}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <Label className="text-sm">{c.terms}</Label>
            <Textarea
              value={settings.termsAndConditions}
              onChange={(e) => updateField("termsAndConditions", e.target.value)}
              placeholder="Payment is due within the specified terms. Late payments may incur additional charges."
              rows={4}
              className="mt-1"
            />
          </div>
          <div>
            <Label className="text-sm">{c.footer}</Label>
            <Textarea
              value={settings.footerNote}
              onChange={(e) => updateField("footerNote", e.target.value)}
              placeholder="Thank you for your business!"
              rows={3}
              className="mt-1"
            />
          </div>
        </CardContent>
      </Card>

      {/* Email Templates */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Mail className="h-5 w-5 text-muted-foreground" />
            <div>
              <CardTitle>{c.emailTemplates}</CardTitle>
              <CardDescription>
                {c.emailTemplatesDesc}
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Language tabs */}
          <div className="flex gap-1 border-b">
            {(["az", "ru", "en"] as const).map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => setTemplateLang(lang)}
                className={cn(
                  "px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors",
                  templateLang === lang
                    ? "border-cyan-500 text-cyan-600"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                )}
              >
                {lang === "az" ? tc("langAzerbaijani") : lang === "ru" ? tc("langRussian") : tc("langEnglish")}
              </button>
            ))}
          </div>

          {/* Template fields for selected language */}
          <div className="space-y-3">
            <div>
              <Label className="text-sm">{t("emailTemplateGreeting")}</Label>
              <Input
                value={emailTemplates[templateLang]?.greeting || ""}
                onChange={(e) => setEmailTemplates((prev) => ({
                  ...prev,
                  [templateLang]: { ...prev[templateLang], greeting: e.target.value },
                }))}
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-sm">{t("emailTemplateBody")}</Label>
              <Textarea
                value={emailTemplates[templateLang]?.body || ""}
                onChange={(e) => setEmailTemplates((prev) => ({
                  ...prev,
                  [templateLang]: { ...prev[templateLang], body: e.target.value },
                }))}
                rows={4}
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-sm">{t("emailTemplateClosing")}</Label>
              <Textarea
                value={emailTemplates[templateLang]?.closing || ""}
                onChange={(e) => setEmailTemplates((prev) => ({
                  ...prev,
                  [templateLang]: { ...prev[templateLang], closing: e.target.value },
                }))}
                rows={2}
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-sm">{t("emailTemplateNote")}</Label>
              <Textarea
                value={emailTemplates[templateLang]?.note || ""}
                onChange={(e) => setEmailTemplates((prev) => ({
                  ...prev,
                  [templateLang]: { ...prev[templateLang], note: e.target.value },
                }))}
                rows={2}
                className="mt-1"
              />
            </div>
          </div>

          <div className="bg-muted/50 rounded-md px-3 py-2 text-xs text-muted-foreground">
            <strong>Dəyişənlər:</strong> {"{orgName}"} — şirkət adı, {"{invoiceNumber}"} — faktura nömrəsi, {"{total}"} — yekun məbləğ, {"{currency}"} — valyuta, {"{dueDate}"} — ödəniş tarixi
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
