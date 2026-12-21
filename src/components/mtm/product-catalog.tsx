"use client"

import { useCallback, useEffect, useMemo, useState, type DragEvent, type ReactNode } from "react"
import { useLocale, useTranslations } from "next-intl"
import Link from "next/link"
import {
  AlertTriangle, Check, CheckCircle2, Download, FileText, FolderOpen, FolderPlus, Loader2, Pencil,
  Presentation, Search, Stethoscope, Trash2, UploadCloud, Users, X,
} from "lucide-react"
import { ConfirmDialog } from "@/components/delete-confirm-dialog"
import { Hint, HintValue } from "@/components/hint"
import { HOME_ICON, HomePill, type HomeTone } from "@/components/mtm/home-parts"
import { MtmPageHeader } from "@/components/mtm/page-header"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { formatFileSize } from "@/lib/format-file-size"
import { MAX_MOBILE_DOCUMENT_BYTES } from "@/lib/mtm/mobile-document-limits"
import {
  PRESENTATION_ACCEPT,
  presentationKind,
  productGroupAncestry,
  productGroupReadiness,
  productGroupShowings,
  productGroupTree,
  productGroupViewers,
  productNameFromFileName,
  productPresentationReady,
  productsNobodySees,
  viewerChanges,
  viewerState,
  type ProductGroupReadiness,
  type ViewerState,
} from "@/lib/mtm/product-catalog-view"
import { cn } from "@/lib/utils"

/**
 * «Products and presentations» (/mtm/products): the decks agents open on a
 * visit and show the doctor, sorted into groups, and who sees which one in
 * the app.
 *
 * Owner, 2026-10-15: «этот раздел не очень понятен… нужно подтянуть
 * интуитивность и интерактивность» — so the chosen group reads as three steps.
 * Owner, 2026-10-21, on that screen: «тут нет удаления презентации и ещё нет
 * выбора презентации… я хочу выбрать несколько презентаций и указать, для
 * какого агента будут видны… и нет сохранения». The mockup he approved
 * («давай»): tick presentations → tick in «Who sees it» → «Save»; nothing
 * changes before «Save»; «Delete» on each presentation asks by its name and
 * keeps its showings in the visit history.
 */

type Agent = { id: string; name: string; role: string; status: string }
type GroupMember = { id?: string; agentId: string; role: "MANAGER" | "AGENT"; agent: Agent }
type ProductGroup = {
  id: string
  parentId: string | null
  name: string
  description: string | null
  sortOrder: number
  isActive: boolean
  canManage: boolean
  members: GroupMember[]
  products: Array<{ id: string; name: string; isActive: boolean; documentId: string | null }>
}
type Product = {
  id: string
  groupId: string
  name: string
  description: string | null
  presentationVersion: string | null
  isActive: boolean
  document: { id: string; fileName: string; mimeType?: string; sizeBytes: number; deletedAt: string | null } | null
  viewerAgentIds: string[]
  _count: { presentationSessions: number }
}
type Draft = { file: File; name: string; version: string }
type SaveState = "idle" | "saving" | "saved" | "failed"

const CARD = "rounded-2xl border border-border bg-card text-card-foreground shadow-[0_1px_3px_rgba(0,0,0,0.05)]"

const READINESS_TONE: Record<ProductGroupReadiness, HomeTone> = {
  READY: "green",
  PARTLY: "amber",
  NO_PRESENTATIONS: "amber",
  NO_AGENTS: "amber",
}

async function errorText(response: Response, fallback: string): Promise<string> {
  const body = await response.json().catch(() => null)
  return typeof body?.error === "string" && body.error ? body.error : fallback
}

export function MtmProductCatalog() {
  const t = useTranslations("mtmProductCatalog")
  const locale = useLocale()
  const [groups, setGroups] = useState<ProductGroup[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [deletedShowings, setDeletedShowings] = useState<Record<string, number>>({})
  const [agents, setAgents] = useState<Agent[]>([])
  const [selectedGroupId, setSelectedGroupId] = useState("")
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState("")
  const [notice, setNotice] = useState("")

  const [groupForm, setGroupForm] = useState<{ name: string; parentId: string } | null>(null)
  const [groupBusy, setGroupBusy] = useState(false)
  const [groupError, setGroupError] = useState("")

  const [draft, setDraft] = useState<Draft | null>(null)
  const [draftBusy, setDraftBusy] = useState(false)
  const [draftError, setDraftError] = useState("")
  const [dragging, setDragging] = useState(false)
  // A new key gives a fresh, empty file field after an upload or a cancel.
  const [fileFieldKey, setFileFieldKey] = useState(0)

  const [agentQuery, setAgentQuery] = useState("")
  // The presentations ticked on the left, and the ticks in «Who sees it» not saved yet.
  const [chosenIds, setChosenIds] = useState<Set<string>>(() => new Set())
  const [pending, setPending] = useState<Map<string, boolean>>(() => new Map())
  const [viewerSave, setViewerSave] = useState<SaveState>("idle")
  const [deleting, setDeleting] = useState<Product | null>(null)
  const [deletingGroup, setDeletingGroup] = useState<ProductGroup | null>(null)
  const [groupRefusal, setGroupRefusal] = useState("")
  const [leavingFor, setLeavingFor] = useState<string | null>(null)

  const load = useCallback(async (select?: string) => {
    setLoadError("")
    try {
      const [groupsResponse, productsResponse, agentsResponse] = await Promise.all([
        fetch("/api/v1/mtm/product-groups"),
        fetch("/api/v1/mtm/products"),
        fetch("/api/v1/mtm/agents?status=ACTIVE&limit=200"),
      ])
      const [groupsBody, productsBody, agentsBody] = await Promise.all([
        groupsResponse.json().catch(() => null),
        productsResponse.json().catch(() => null),
        agentsResponse.json().catch(() => null),
      ])
      if (!groupsResponse.ok || !productsResponse.ok || !agentsResponse.ok) throw new Error()
      const nextGroups = (groupsBody?.data?.groups ?? []) as ProductGroup[]
      setGroups(nextGroups)
      setProducts(((productsBody?.data?.products ?? []) as Product[]).map((product) => ({
        ...product,
        viewerAgentIds: Array.isArray(product.viewerAgentIds) ? product.viewerAgentIds : [],
      })))
      setDeletedShowings((productsBody?.data?.deletedShowings ?? {}) as Record<string, number>)
      setAgents(((agentsBody?.data?.agents ?? []) as Agent[]).filter((agent) => agent.status === "ACTIVE"))
      setSelectedGroupId((current) => {
        const wanted = select ?? current
        if (wanted && nextGroups.some((group) => group.id === wanted)) return wanted
        return productGroupTree(nextGroups).find(({ group }) => group.canManage)?.group.id ?? nextGroups[0]?.id ?? ""
      })
    } catch {
      setLoadError(t("loadFailed"))
    } finally {
      setLoading(false)
    }
  }, [t])

  useEffect(() => { void load() }, [load])

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(""), 6000)
    return () => clearTimeout(timer)
  }, [notice])

  const tree = useMemo(() => productGroupTree(groups), [groups])
  const selectedGroup = groups.find((group) => group.id === selectedGroupId) ?? null
  const fieldAgents = useMemo(() => agents.filter((agent) => agent.role === "AGENT"), [agents])
  const groupProducts = useMemo(() => products.filter((product) => product.groupId === selectedGroupId), [products, selectedGroupId])
  const chosen = useMemo(() => groupProducts.filter((product) => chosenIds.has(product.id)), [groupProducts, chosenIds])
  const changes = useMemo(() => viewerChanges(chosen, pending), [chosen, pending])
  const changeCount = changes.add.length + changes.remove.length
  const canCreateRoot = groups.length === 0 || groups.some((group) => group.canManage)

  // A new group, a file being chosen, a search, a choice — all belong to the group on screen.
  useEffect(() => {
    setDraft(null)
    setDraftError("")
    setAgentQuery("")
    setChosenIds(new Set())
    setPending(new Map())
    setViewerSave("idle")
    setGroupRefusal("")
  }, [selectedGroupId])

  /** Another group, unless ticks not saved would be lost without a word. */
  const openGroup = (groupId: string) => {
    if (groupId === selectedGroupId) return
    if (changeCount > 0) {
      setLeavingFor(groupId)
      return
    }
    setSelectedGroupId(groupId)
  }

  const openGroupForm = (parentId: string) => {
    setGroupError("")
    setGroupForm({ name: "", parentId })
  }

  const createGroup = async () => {
    if (!groupForm) return
    const name = groupForm.name.trim()
    if (!name) {
      setGroupError(t("groupNameRequired"))
      return
    }
    setGroupBusy(true)
    setGroupError("")
    try {
      const response = await fetch("/api/v1/mtm/product-groups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, parentId: groupForm.parentId || null }),
      })
      if (response.status === 409) throw new Error(t("groupNameTaken"))
      if (!response.ok) throw new Error(await errorText(response, t("saveFailed")))
      const body = await response.json().catch(() => null)
      setGroupForm(null)
      setNotice(t("groupCreated", { name }))
      await load(typeof body?.data?.id === "string" ? body.data.id : undefined)
    } catch (error) {
      setGroupError(error instanceof Error && error.message ? error.message : t("saveFailed"))
    } finally {
      setGroupBusy(false)
    }
  }

  /** Resolves to what went wrong, in words, or to nothing. */
  const renameGroup = async (group: ProductGroup, name: string): Promise<string | null> => {
    const response = await fetch(`/api/v1/mtm/product-groups/${group.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    }).catch(() => null)
    if (response?.status === 409) return t("groupNameTaken")
    if (!response?.ok) return t("saveFailed")
    setGroups((current) => current.map((candidate) => candidate.id === group.id ? { ...candidate, name } : candidate))
    setNotice(t("groupRenamed", { name }))
    return null
  }

  const notEmpty = (group: ProductGroup, products: number, subgroups: number) =>
    t("groupNotEmpty", { name: group.name, products, subgroups, both: products && subgroups ? "yes" : "no" })

  /** A group that is not empty is told so at once, not after a question. */
  const askDeleteGroup = (group: ProductGroup) => {
    const inside = products.filter((product) => product.groupId === group.id).length
    const subgroups = groups.filter((candidate) => candidate.parentId === group.id).length
    if (inside || subgroups) {
      setGroupRefusal(notEmpty(group, inside, subgroups))
      return
    }
    setGroupRefusal("")
    setDeletingGroup(group)
  }

  const deleteGroup = async (group: ProductGroup) => {
    const response = await fetch(`/api/v1/mtm/product-groups/${group.id}`, { method: "DELETE" }).catch(() => null)
    const body = await response?.json().catch(() => null)
    // Somebody added to it meanwhile: say what is inside now.
    if (body?.code === "MTM_PRODUCT_GROUP_NOT_EMPTY") throw new Error(notEmpty(group, Number(body.products) || 0, Number(body.subgroups) || 0))
    if (!response?.ok) throw new Error(t("deleteGroupFailed"))
    setNotice(t("groupDeleted", { name: group.name }))
    await load(group.parentId ?? undefined)
  }

  const toggleChosen = (productId: string, on: boolean) => {
    setChosenIds((current) => {
      const next = new Set(current)
      if (on) next.add(productId)
      else next.delete(productId)
      return next
    })
  }

  /**
   * A tick in «Who sees it» is held until «Save». Ticking an agent who sees
   * the chosen presentations only partly gives him all of them; unticking takes
   * them all away; a tick that lands back on what is saved is no change.
   */
  const setAgentPending = (agentId: string, on: boolean) => {
    setViewerSave("idle")
    setPending((current) => {
      const next = new Map(current)
      const saved = viewerState(chosen, agentId)
      if ((on && saved === "all") || (!on && saved === "none")) next.delete(agentId)
      else next.set(agentId, on)
      return next
    })
  }

  const setAllAgentsPending = (on: boolean) => {
    setViewerSave("idle")
    setPending(() => {
      const next = new Map<string, boolean>()
      for (const agent of fieldAgents) {
        const saved = viewerState(chosen, agent.id)
        if ((on && saved !== "all") || (!on && saved !== "none")) next.set(agent.id, on)
      }
      return next
    })
  }

  const saveViewers = async () => {
    if (!selectedGroup?.canManage || chosen.length === 0 || changeCount === 0) return
    setViewerSave("saving")
    const response = await fetch("/api/v1/mtm/products/viewers", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productIds: chosen.map((product) => product.id), add: changes.add, remove: changes.remove }),
    }).catch(() => null)
    const body = await response?.json().catch(() => null)
    const saved = Array.isArray(body?.data?.products) ? body.data.products as Array<{ id: string; viewerAgentIds: string[] }> : null
    if (!response?.ok || !saved) {
      // The ticks stay as they were set: pressing «Save» again sends them again.
      setViewerSave("failed")
      return
    }
    const byId = new Map(saved.map((product) => [product.id, product.viewerAgentIds]))
    setProducts((current) => current.map((product) => byId.has(product.id) ? { ...product, viewerAgentIds: byId.get(product.id)! } : product))
    setPending(new Map())
    setViewerSave("saved")
    setNotice(t("savedViewers", { names: chosen.map((product) => `«${product.name}»`).join(", ") }))
  }

  const deleteProduct = async (product: Product) => {
    const response = await fetch(`/api/v1/mtm/products/${product.id}`, { method: "DELETE" }).catch(() => null)
    if (!response?.ok) throw new Error(t("deleteFailed"))
    setProducts((current) => current.filter((candidate) => candidate.id !== product.id))
    setDeletedShowings((current) => ({
      ...current,
      [product.groupId]: (current[product.groupId] ?? 0) + product._count.presentationSessions,
    }))
    setChosenIds((current) => {
      const next = new Set(current)
      next.delete(product.id)
      return next
    })
    setNotice(t("deleted", { name: product.name }))
  }

  const chooseFile = (file: File | null | undefined) => {
    setDraftError("")
    if (!file) return
    if (!presentationKind(file)) {
      setDraft(null)
      setDraftError(t("fileWrongType"))
      return
    }
    if (file.size > MAX_MOBILE_DOCUMENT_BYTES) {
      setDraft(null)
      setDraftError(t("fileTooLarge", { size: formatFileSize(MAX_MOBILE_DOCUMENT_BYTES, locale) }))
      return
    }
    setDraft({ file, name: productNameFromFileName(file.name), version: "" })
  }

  const onDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault()
    setDragging(false)
    if (!selectedGroup?.canManage) return
    chooseFile(event.dataTransfer.files?.[0])
  }

  const uploadDraft = async () => {
    if (!selectedGroup?.canManage || !draft) return
    const name = draft.name.trim()
    if (!name) {
      setDraftError(t("productNameRequired"))
      return
    }
    setDraftBusy(true)
    setDraftError("")
    try {
      const upload = new FormData()
      upload.set("file", draft.file)
      upload.set("title", name)
      upload.set("clientDocumentId", crypto.randomUUID())
      const uploadResponse = await fetch("/api/v1/mtm/products/upload", { method: "POST", body: upload })
      const uploadJson = await uploadResponse.json().catch(() => null)
      if (!uploadResponse.ok || !uploadJson?.data?.document?.id) throw new Error(uploadJson?.error || t("saveFailed"))
      const productResponse = await fetch("/api/v1/mtm/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          groupId: selectedGroup.id,
          name,
          presentationVersion: draft.version.trim() || null,
          documentId: uploadJson.data.document.id,
        }),
      })
      if (productResponse.status === 409) throw new Error(t("productNameTaken"))
      if (!productResponse.ok) throw new Error(await errorText(productResponse, t("saveFailed")))
      const productJson = await productResponse.json().catch(() => null)
      setDraft(null)
      setFileFieldKey((key) => key + 1)
      setNotice(t("productCreated", { name }))
      await load()
      // The new presentation is the one chosen: «Who sees it» is about it at once.
      if (typeof productJson?.data?.id === "string") {
        setChosenIds(new Set([productJson.data.id]))
        setPending(new Map())
      }
    } catch (error) {
      setDraftError(error instanceof Error && error.message ? error.message : t("saveFailed"))
    } finally {
      setDraftBusy(false)
    }
  }

  if (loading) {
    return (
      <div className="grid min-h-48 place-items-center rounded-2xl border border-border bg-card">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground motion-reduce:animate-none" aria-label={t("loading")} />
      </div>
    )
  }

  return (
    <div className="space-y-4" data-testid="mtm-product-catalog">
      <MtmPageHeader title={t("title")} description={t("subtitle")} />

      {loadError ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-l-4 border-border border-l-red-500 bg-card text-foreground dark:border-l-red-500 p-3 text-sm">
          {loadError}
          <Button size="sm" variant="outline" className="ml-auto" onClick={() => void load()}>{t("retry")}</Button>
        </div>
      ) : null}
      {notice ? (
        <div role="status" className="flex items-center gap-2 rounded-xl border border-l-4 border-border border-l-emerald-500 bg-card text-foreground dark:border-l-emerald-500 p-3 text-sm">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />{notice}
        </div>
      ) : null}

      {groups.length === 0 && !loadError ? (
        <FirstGroup
          form={groupForm ?? { name: "", parentId: "" }}
          busy={groupBusy}
          error={groupError}
          onChange={(name) => setGroupForm({ name, parentId: "" })}
          onCreate={() => void createGroup()}
          canCreate={canCreateRoot}
        />
      ) : (
        <div className="grid items-stretch gap-4 xl:grid-cols-[300px_minmax(0,1fr)]">
          <section aria-labelledby="mtm-product-groups-title" className={cn(CARD, "min-w-0 self-stretch")}>
            <header className="flex items-center gap-2 border-b border-border px-4 py-3">
              <HintValue text={t("groupsHint")} className="whitespace-nowrap text-[15px] font-semibold"><span id="mtm-product-groups-title">{t("groupsShort")}</span></HintValue>
              <HomePill tone="zinc">{groups.length}</HomePill>
              {canCreateRoot ? (
                <Hint text={t("newGroupHint")}>
                  <Button size="sm" variant="outline" className="ml-auto" data-testid="mtm-product-group-new" onClick={() => openGroupForm("")}>
                    <FolderPlus aria-hidden="true" />{t("newGroupButton")}
                  </Button>
                </Hint>
              ) : null}
            </header>
            {groupForm ? (
              <GroupForm
                tree={tree}
                form={groupForm}
                busy={groupBusy}
                error={groupError}
                onChange={setGroupForm}
                onCancel={() => { setGroupForm(null); setGroupError("") }}
                onCreate={() => void createGroup()}
              />
            ) : null}
            <ul className="p-2" aria-label={t("groups")}>
              {tree.map(({ group, depth }) => {
                const readiness = productGroupReadiness(products, group.id)
                const selected = group.id === selectedGroupId
                const productCount = products.filter((product) => product.groupId === group.id).length
                return (
                  <li key={group.id}>
                    <Hint text={t("hint.group")} side="right">
                    <button
                      type="button"
                      aria-current={selected ? "true" : undefined}
                      data-testid={`mtm-product-group-${group.id}`}
                      onClick={() => openGroup(group.id)}
                      style={{ paddingLeft: `${12 + depth * 18}px` }}
                      className={cn(
                        "flex min-h-14 w-full items-center gap-3 rounded-xl py-2.5 pr-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
                        selected ? "bg-muted/60 font-semibold shadow-[inset_3px_0_0_hsl(var(--primary))]" : "hover:bg-muted/60",
                      )}
                    >
                      <FolderOpen className={cn("h-4 w-4 shrink-0", selected ? "text-primary" : "text-muted-foreground")} aria-hidden="true" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{group.name}</span>
                        <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                          {t("groupSummary", { products: productCount, agents: productGroupViewers(products, group.id).size })}
                        </span>
                        {readiness === "PARTLY" ? (
                          <HomePill tone="amber" className="mt-1 text-xs">{t("readiness.PARTLY", { count: productsNobodySees(products, group.id).length })}</HomePill>
                        ) : null}
                      </span>
                      {readiness !== "PARTLY" && readiness !== "READY" ? (
                        <HomePill tone={READINESS_TONE[readiness]} className="text-xs">{t(`readiness.${readiness}`)}</HomePill>
                      ) : null}
                    </button>
                    </Hint>
                  </li>
                )
              })}
            </ul>
          </section>

          {selectedGroup ? (
            <GroupDetail
              key={selectedGroup.id}
              group={selectedGroup}
              groups={groups}
              products={products}
              deletedShowings={deletedShowings}
              groupProducts={groupProducts}
              fieldAgents={fieldAgents}
              agentQuery={agentQuery}
              onAgentQuery={setAgentQuery}
              chosen={chosen}
              chosenIds={chosenIds}
              onChoose={toggleChosen}
              onChooseAll={(on) => setChosenIds(on ? new Set(groupProducts.map((product) => product.id)) : new Set())}
              pending={pending}
              changeCount={changeCount}
              viewerSave={viewerSave}
              onAgent={setAgentPending}
              onAllAgents={setAllAgentsPending}
              onSave={() => void saveViewers()}
              onDiscard={() => { setPending(new Map()); setViewerSave("idle") }}
              onDelete={setDeleting}
              onNewSubgroup={() => openGroupForm(selectedGroup.id)}
              onRename={(name) => renameGroup(selectedGroup, name)}
              onDeleteGroup={() => askDeleteGroup(selectedGroup)}
              groupRefusal={groupRefusal}
              draft={draft}
              draftBusy={draftBusy}
              draftError={draftError}
              dragging={dragging}
              fileFieldKey={fileFieldKey}
              onDragging={setDragging}
              onDrop={onDrop}
              onChooseFile={chooseFile}
              onDraft={setDraft}
              onCancelDraft={() => { setDraft(null); setDraftError(""); setFileFieldKey((key) => key + 1) }}
              onUpload={() => void uploadDraft()}
            />
          ) : null}
        </div>
      )}

      <ConfirmDialog
        open={deleting != null}
        onOpenChange={(open) => { if (!open) setDeleting(null) }}
        onConfirm={() => deleting ? deleteProduct(deleting) : Promise.resolve()}
        title={deleting ? t("deleteTitle", { name: deleting.name }) : undefined}
        description={deleting ? t("deleteText", { count: deleting._count.presentationSessions }) : undefined}
        confirmLabel={t("deleteConfirm")}
        loadingLabel={t("deleting")}
        icon={<Trash2 className="h-5 w-5 text-destructive" aria-hidden="true" />}
      />
      <ConfirmDialog
        open={deletingGroup != null}
        onOpenChange={(open) => { if (!open) setDeletingGroup(null) }}
        onConfirm={() => deletingGroup ? deleteGroup(deletingGroup) : Promise.resolve()}
        title={deletingGroup ? t("deleteGroupTitle", { name: deletingGroup.name }) : undefined}
        description={t("deleteGroupText")}
        confirmLabel={t("deleteConfirm")}
        loadingLabel={t("deleting")}
        icon={<Trash2 className="h-5 w-5 text-destructive" aria-hidden="true" />}
      />
      <ConfirmDialog
        open={leavingFor != null}
        onOpenChange={(open) => { if (!open) setLeavingFor(null) }}
        onConfirm={async () => { if (leavingFor) setSelectedGroupId(leavingFor) }}
        title={t("leaveTitle")}
        description={t("leaveText")}
        confirmLabel={t("leaveConfirm")}
        confirmVariant="default"
      />
    </div>
  )
}

function StepBadge({ n, done }: { n: number; done: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[13px] font-bold",
        done ? "text-emerald-600 dark:text-emerald-400" : "text-amber-700 ring-1 ring-inset ring-amber-500 dark:text-amber-300",
      )}
    >
      {done ? <Check className="h-4 w-4" /> : n}
    </span>
  )
}

function StepCard({ testId, n, done, title, titleHint, badge, children, footer, footerClassName, bodyClassName }: {
  testId: string
  n: number
  done: boolean
  title: string
  titleHint: string
  badge?: ReactNode
  children: ReactNode
  footer?: ReactNode
  footerClassName?: string
  bodyClassName?: string
}) {
  return (
    <section data-testid={testId} className={cn(CARD, "flex min-w-0 flex-col")}>
      <header className="flex min-h-14 flex-wrap items-center gap-3 border-b border-border px-4 py-2.5">
        <StepBadge n={n} done={done} />
        <HintValue text={titleHint} className="min-w-0 truncate text-[15px] font-semibold">{title}</HintValue>
        {badge ? <span className="ml-auto flex flex-wrap items-center justify-end gap-2">{badge}</span> : null}
      </header>
      <div className={cn("flex flex-1 flex-col gap-3 p-4", bodyClassName)}>{children}</div>
      {footer ? <div className={cn("rounded-b-2xl border-t border-border px-4 py-2.5 text-xs", footerClassName)}>{footer}</div> : null}
    </section>
  )
}

/** The names of these agents, in the order of the agents list; cards no longer active are left out. */
function agentNames(agentIds: string[], fieldAgents: Agent[]): string[] {
  const ids = new Set(agentIds)
  return fieldAgents.filter((agent) => ids.has(agent.id)).map((agent) => agent.name)
}

/**
 * The chosen group, top to bottom: its name and numbers, its presentations
 * one row each, then «Who sees it» across the whole width.
 *
 * Owner, 2026-11-30, on the screen with three presentations and 31 agents:
 * «исправь тут ui он уродлив». Each presentation card repeated the same nine
 * names, «Who sees it» was a half-width column of 31 cards — 22 of them
 * «sees nothing in this group» — and every group said «Ready». Now the names
 * are said once, under «Who sees it»; a row says how many see it (names under
 * the pointer); the agents who see nothing wait behind one line; and the list
 * of groups speaks only when a group needs something.
 */
/** The group's name being changed, in its own place on the screen. */
function RenameGroup({ name, onRename, onClose }: {
  name: string
  onRename: (name: string) => Promise<string | null>
  onClose: () => void
}) {
  const t = useTranslations("mtmProductCatalog")
  const [value, setValue] = useState(name)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const submit = async () => {
    const next = value.trim()
    if (!next) return setError(t("groupNameRequired"))
    if (next === name) return onClose()
    setBusy(true)
    const problem = await onRename(next)
    setBusy(false)
    if (problem) setError(problem)
    else onClose()
  }

  return (
    <form className="flex flex-wrap items-center gap-2" data-testid="mtm-product-group-rename-form" onSubmit={(event) => { event.preventDefault(); void submit() }}>
      <Input
        autoFocus
        aria-label={t("groupName")}
        aria-invalid={error ? true : undefined}
        value={value}
        maxLength={160}
        disabled={busy}
        onChange={(event) => { setValue(event.target.value); setError("") }}
        onKeyDown={(event) => { if (event.key === "Escape") onClose() }}
        className="w-full max-w-sm"
        data-testid="mtm-product-group-rename-name"
      />
      <Button type="submit" disabled={busy}>
        {busy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Check aria-hidden="true" />}{t("save")}
      </Button>
      <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>{t("cancel")}</Button>
      {error ? <p role="alert" className="w-full text-sm text-red-700 dark:text-red-300">{error}</p> : null}
    </form>
  )
}

function GroupDetail(props: {
  group: ProductGroup
  groups: ProductGroup[]
  products: Product[]
  deletedShowings: Record<string, number>
  groupProducts: Product[]
  fieldAgents: Agent[]
  agentQuery: string
  onAgentQuery: (query: string) => void
  chosen: Product[]
  chosenIds: Set<string>
  onChoose: (productId: string, on: boolean) => void
  onChooseAll: (on: boolean) => void
  pending: Map<string, boolean>
  changeCount: number
  viewerSave: SaveState
  onAgent: (agentId: string, on: boolean) => void
  onAllAgents: (on: boolean) => void
  onSave: () => void
  onDiscard: () => void
  onDelete: (product: Product) => void
  onNewSubgroup: () => void
  onRename: (name: string) => Promise<string | null>
  onDeleteGroup: () => void
  groupRefusal: string
  draft: Draft | null
  draftBusy: boolean
  draftError: string
  dragging: boolean
  fileFieldKey: number
  onDragging: (dragging: boolean) => void
  onDrop: (event: DragEvent<HTMLElement>) => void
  onChooseFile: (file: File | null | undefined) => void
  onDraft: (draft: Draft) => void
  onCancelDraft: () => void
  onUpload: () => void
}) {
  const t = useTranslations("mtmProductCatalog")
  const locale = useLocale()
  const { group, groups, products, groupProducts, fieldAgents, draft, chosen, pending } = props
  const [showIdle, setShowIdle] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const readiness = productGroupReadiness(products, group.id)
  const parents = productGroupAncestry(groups, group.id).slice(1).reverse()
  const managers = group.members.filter((member) => member.role === "MANAGER")
  const viewers = productGroupViewers(products, group.id)
  const readyProducts = groupProducts.filter(productPresentationReady)
  const showings = productGroupShowings(products, group.id, props.deletedShowings)
  const query = props.agentQuery.trim().toLocaleLowerCase(locale)
  const editing = group.canManage && chosen.length > 0
  const allChosen = groupProducts.length > 0 && chosen.length === groupProducts.length
  // Who sees something here first; the order holds while ticks change, so a row never jumps under the pointer.
  const seeing = fieldAgents.filter((agent) => viewers.has(agent.id))
  const idle = fieldAgents.filter((agent) => !viewers.has(agent.id))
  const ordered = [...seeing, ...idle]
  const matches = (agent: Agent) => !query || agent.name.toLocaleLowerCase(locale).includes(query)

  return (
    <div className="min-w-0 space-y-4" data-testid="mtm-product-group-detail">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          {parents.length ? (
            <p className="truncate text-xs text-muted-foreground">{parents.map((parent) => parent.name).join(" › ")} ›</p>
          ) : null}
          {renaming ? (
            <RenameGroup name={group.name} onRename={props.onRename} onClose={() => setRenaming(false)} />
          ) : (
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="truncate text-xl font-semibold">{group.name}</h2>
            <Hint text={t(`readinessHint.${readiness}`)}>
              <span tabIndex={0} data-testid="mtm-product-group-readiness" className="outline-none">
                <HomePill tone={READINESS_TONE[readiness]}>
                  {readiness === "READY" ? <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> : <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />}
                  {t(`readiness.${readiness}`, { count: productsNobodySees(products, group.id).length })}
                </HomePill>
              </span>
            </Hint>
          </div>
          )}
          <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
            <span>{t("groupSummary", { products: groupProducts.length, agents: viewers.size })}</span>
            <span aria-hidden="true">·</span>
            <Hint text={readiness === "READY" ? t("stepVisitHint") : t(`visitBlocked.${readiness}`)}>
              <span tabIndex={0} data-testid="mtm-product-step-visit" className="outline-none">
                <span className="font-semibold tabular-nums text-foreground">{showings}</span> {t("showingsUnit", { count: showings })}
              </span>
            </Hint>
            {managers.length ? (
              <>
                <span aria-hidden="true">·</span>
                <span><HintValue text={t("hint.managers")}>{t("managers")}</HintValue>: {managers.map((member) => member.agent.name).join(", ")}</span>
              </>
            ) : null}
          </p>
        </div>
        {group.canManage ? (
          <div className="flex flex-wrap gap-2">
            <Hint text={t("renameGroupHint")}>
              <Button variant="outline" onClick={() => setRenaming(true)} disabled={renaming} data-testid="mtm-product-group-rename">
                <Pencil aria-hidden="true" />{t("renameGroup")}
              </Button>
            </Hint>
            <Hint text={t("newSubgroupHint", { name: group.name })}>
              <Button variant="outline" onClick={props.onNewSubgroup} data-testid="mtm-product-subgroup-new">
                <FolderPlus aria-hidden="true" />{t("newSubgroup")}
              </Button>
            </Hint>
            <Hint text={t("deleteGroupHint")}>
              <Button variant="outline" onClick={props.onDeleteGroup} className="text-destructive hover:text-destructive" data-testid="mtm-product-group-delete">
                <Trash2 aria-hidden="true" />{t("deleteGroup")}
              </Button>
            </Hint>
          </div>
        ) : null}
      </div>
      {props.groupRefusal ? (
        <p role="alert" data-testid="mtm-product-group-refusal" className="rounded-xl border border-l-4 border-border border-l-amber-500 bg-card p-3 text-sm text-foreground dark:border-l-amber-500">{props.groupRefusal}</p>
      ) : null}

      <StepCard
        testId="mtm-product-step-presentations"
        n={1}
        done={readyProducts.length > 0}
        title={t("stepPresentations")}
        titleHint={t("stepPresentationsHint")}
        bodyClassName="gap-0 p-0"
        badge={(
          <>
            <HomePill tone="zinc">{groupProducts.length}</HomePill>
            {group.canManage && groupProducts.length > 1 ? (
              allChosen
                ? <Button size="sm" variant="ghost" onClick={() => props.onChooseAll(false)} data-testid="mtm-product-choose-none">{t("chooseNone")}</Button>
                : <Button size="sm" variant="outline" onClick={() => props.onChooseAll(true)} data-testid="mtm-product-choose-all">{t("chooseAll")}</Button>
            ) : null}
          </>
        )}
      >
        {groupProducts.length ? (
          <ul className="divide-y divide-border">
            {groupProducts.map((product) => {
              const kind = product.document ? presentationKind(product.document) : null
              const ready = productPresentationReady(product)
              const isChosen = props.chosenIds.has(product.id)
              const seenBy = agentNames(product.viewerAgentIds, fieldAgents)
              return (
                <li
                  key={product.id}
                  data-testid={`mtm-product-${product.id}`}
                  className={cn(
                    "flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 transition-colors",
                    isChosen ? "bg-muted/60 shadow-[inset_3px_0_0_hsl(var(--primary))]" : null,
                  )}
                >
                  {group.canManage ? (
                    <Hint text={t("chooseHint")}>
                      <input
                        type="checkbox"
                        className="h-4 w-4 shrink-0 cursor-pointer accent-[hsl(var(--primary))]"
                        checked={isChosen}
                        aria-label={product.name}
                        data-testid={`mtm-product-choose-${product.id}`}
                        onChange={(event) => props.onChoose(product.id, event.target.checked)}
                      />
                    </Hint>
                  ) : null}
                  <span className={cn(
                    "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border text-xs font-bold",
                    kind === "PPT" ? "text-orange-700 dark:text-orange-300" : "text-rose-700 dark:text-rose-300",
                  )}>{kind ?? <FileText className="h-4 w-4" aria-hidden="true" />}</span>
                  <span className="min-w-[12rem] flex-1">
                    <span className="flex items-center gap-2">
                      <span className="truncate font-medium">{product.name}</span>
                      {product.presentationVersion ? <HomePill tone="zinc">v{product.presentationVersion.replace(/^v/i, "")}</HomePill> : null}
                    </span>
                    {ready && product.document ? (
                      <span className="mt-0.5 flex min-w-0 gap-1 text-xs text-muted-foreground">
                        <span className="truncate">{product.document.fileName}</span>
                        <span className="shrink-0">· {formatFileSize(product.document.sizeBytes, locale)}</span>
                        <Hint text={t("hint.openedCount")}>
                          <span className="shrink-0">· {t("showings", { count: product._count.presentationSessions })}</span>
                        </Hint>
                      </span>
                    ) : (
                      <span className="mt-0.5 block text-xs text-amber-700 dark:text-amber-300">{t("fileMissing")}</span>
                    )}
                  </span>
                  <Hint text={seenBy.length ? t("seenBy", { names: seenBy.join(", ") }) : t("seenByNobody")}>
                    <span
                      tabIndex={0}
                      data-testid={`mtm-product-seen-${product.id}`}
                      className={cn(
                        "inline-flex shrink-0 items-center gap-1.5 text-sm outline-none sm:w-36",
                        seenBy.length ? "text-foreground" : "font-medium text-amber-700 dark:text-amber-300",
                      )}
                    >
                      {seenBy.length ? <Users className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> : <AlertTriangle className="h-4 w-4" aria-hidden="true" />}
                      {seenBy.length ? t("seenCount", { count: seenBy.length }) : t("seenByNone")}
                      {seenBy.length ? <span className="sr-only">{t("seenBy", { names: seenBy.join(", ") })}</span> : null}
                    </span>
                  </Hint>
                  <span className="ml-auto flex shrink-0 items-center gap-1">
                    {ready ? (
                      <Hint text={t("downloadHint")}>
                        <a
                          href={`/api/v1/mtm/products/${product.id}/presentation`}
                          download={product.document?.fileName}
                          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />{t("download")}
                        </a>
                      </Hint>
                    ) : null}
                    {group.canManage ? (
                      <Hint text={t("deleteHint")}>
                        <button
                          type="button"
                          data-testid={`mtm-product-delete-${product.id}`}
                          onClick={() => props.onDelete(product)}
                          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-red-700 transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 dark:text-red-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />{t("delete")}
                        </button>
                      </Hint>
                    ) : null}
                  </span>
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="px-4 pt-4 text-sm text-muted-foreground">{t("emptyProducts")}</p>
        )}

        <div className={cn("space-y-3 p-4", groupProducts.length ? "border-t border-border" : null)}>
          {group.canManage ? (
            draft ? (
              <div data-testid="mtm-product-draft" className="space-y-3 rounded-xl border border-l-4 border-border border-l-primary bg-card p-3">
                <div className="flex items-center gap-2 text-sm">
                  <Presentation className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate font-medium">{draft.file.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{formatFileSize(draft.file.size, locale)}</span>
                </div>
                <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_120px]">
                  <label className="space-y-1 text-xs font-medium">
                    <span>{t("productName")}</span>
                    <Input value={draft.name} maxLength={200} onChange={(event) => props.onDraft({ ...draft, name: event.target.value })} data-testid="mtm-product-draft-name" />
                  </label>
                  <label className="space-y-1 text-xs font-medium">
                    <HintValue text={t("versionHint")}>{t("version")}</HintValue>
                    <Input value={draft.version} maxLength={80} placeholder="2026.1" onChange={(event) => props.onDraft({ ...draft, version: event.target.value })} />
                  </label>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Hint text={props.draftBusy ? null : t("hint.uploadAndCreate")}>
                    <Button onClick={props.onUpload} disabled={props.draftBusy} data-testid="mtm-product-draft-upload">
                      {props.draftBusy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <UploadCloud aria-hidden="true" />}
                      {props.draftBusy ? t("uploading") : t("upload")}
                    </Button>
                  </Hint>
                  <Button variant="ghost" onClick={props.onCancelDraft} disabled={props.draftBusy}><X aria-hidden="true" />{t("cancel")}</Button>
                </div>
              </div>
            ) : (
              <label
                data-testid="mtm-product-dropzone"
                onDragOver={(event) => { event.preventDefault(); props.onDragging(true) }}
                onDragLeave={() => props.onDragging(false)}
                onDrop={props.onDrop}
                className={cn(
                  "flex min-h-14 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border-2 border-dashed px-4 py-3 transition-colors focus-within:ring-2 focus-within:ring-ring/40",
                  props.dragging ? "border-primary" : "border-zinc-300 hover:border-primary/60 hover:bg-muted/40 dark:border-border",
                )}
              >
                <UploadCloud className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                <span className="text-sm font-semibold">{t("dropTitle")}</span>
                <span className="text-xs text-muted-foreground">{t("dropHint", { size: formatFileSize(MAX_MOBILE_DOCUMENT_BYTES, locale) })}</span>
                <input
                  key={props.fileFieldKey}
                  type="file"
                  accept={PRESENTATION_ACCEPT}
                  className="sr-only"
                  data-testid="mtm-product-file"
                  onChange={(event) => props.onChooseFile(event.target.files?.[0])}
                />
              </label>
            )
          ) : (
            <p className="rounded-xl bg-muted/60 px-3 py-2 text-xs text-muted-foreground">{t("readOnlyHint")}</p>
          )}
          {props.draftError ? <p role="alert" className="text-sm text-red-700 dark:text-red-300">{props.draftError}</p> : null}
        </div>
      </StepCard>

      <StepCard
        testId="mtm-product-step-agents"
        n={2}
        done={readiness === "READY"}
        title={t("stepAgents")}
        titleHint={t("stepAgentsHint")}
        badge={(
          <>
            {editing && fieldAgents.length > 8 ? (
              <label className="relative block w-56">
                <span className="sr-only">{t("agentSearch")}</span>
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input value={props.agentQuery} onChange={(event) => props.onAgentQuery(event.target.value)} placeholder={t("agentSearch")} className="h-9 pl-9" />
              </label>
            ) : null}
            {editing && fieldAgents.length > 1 ? (
              <>
                <Button size="sm" variant="outline" onClick={() => props.onAllAgents(true)} data-testid="mtm-product-agents-all">{t("selectAll")}</Button>
                <Button size="sm" variant="ghost" onClick={() => props.onAllAgents(false)} data-testid="mtm-product-agents-none">{t("selectNone")}</Button>
              </>
            ) : null}
            <HomePill tone="zinc">{t("agentsOf", { count: viewers.size, total: fieldAgents.length })}</HomePill>
          </>
        )}
        footer={group.canManage && chosen.length > 0 ? (
          <SaveBar
            changeCount={props.changeCount}
            state={props.viewerSave}
            onSave={props.onSave}
            onDiscard={props.onDiscard}
          />
        ) : group.canManage ? null : <span className="text-muted-foreground">{t("readOnlyHint")}</span>}
        footerClassName={props.changeCount > 0 ? "border-t-2 border-t-orange-400 dark:border-t-orange-500" : undefined}
      >
        <p className="text-sm" data-testid="mtm-product-chosen">
          {editing
            ? t("chosen", { count: chosen.length, names: chosen.map((product) => product.name).join(", ") })
            : group.canManage && groupProducts.length > 0
              ? <span className="text-muted-foreground">{t("nothingChosen")}</span>
              : null}
        </p>
        {fieldAgents.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("noFieldAgents")}{" "}
            <Link href="/mtm/agents" prefetch={false} className="font-medium text-primary hover:underline">{t("openAgents")}</Link>
          </p>
        ) : editing ? (
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {ordered.filter(matches).map((agent) => (
              <li key={agent.id}>
                <AgentChoice agent={agent} chosen={chosen} pending={pending.get(agent.id)} onChange={(on) => props.onAgent(agent.id, on)} />
              </li>
            ))}
          </ul>
        ) : (
          <>
            {seeing.length ? (
              <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                {seeing.map((agent) => (
                  <li key={agent.id}>
                    <AgentSummary agent={agent} groupProducts={groupProducts} />
                  </li>
                ))}
              </ul>
            ) : null}
            {idle.length ? (
              <div className="space-y-2">
                <button
                  type="button"
                  data-testid="mtm-product-idle-toggle"
                  aria-expanded={showIdle}
                  onClick={() => setShowIdle((open) => !open)}
                  className="inline-flex items-center gap-2 rounded-full text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                >
                  <span>{t("idleAgents", { count: idle.length })}</span>
                  <span className="font-medium text-primary">{showIdle ? t("hideIdle") : t("showIdle")}</span>
                </button>
                {showIdle ? (
                  <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                    {idle.map((agent) => (
                      <li key={agent.id}>
                        <AgentSummary agent={agent} groupProducts={groupProducts} />
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </>
        )}
      </StepCard>
    </div>
  )
}

/**
 * One agent in «Who sees it» while presentations are chosen: what he sees of
 * them now, and — once ticked or unticked — what he will see after «Save».
 */
function AgentChoice({ agent, chosen, pending, onChange }: {
  agent: Agent
  chosen: Product[]
  pending: boolean | undefined
  onChange: (on: boolean) => void
}) {
  const t = useTranslations("mtmProductCatalog")
  const saved = viewerState(chosen, agent.id)
  const shown: ViewerState = pending === undefined ? saved : pending ? "all" : "none"
  const count = chosen.length
  const now = saved === "all"
    ? t("agentSeesAll", { count })
    : saved === "some"
      ? t("agentSeesSome", { names: chosen.filter((product) => product.viewerAgentIds.includes(agent.id)).map((product) => product.name).join(", ") })
      : t("agentSeesNone", { count })
  const after = pending === undefined ? null : pending ? t("agentWillSee", { count }) : t("agentWillNotSee", { count })
  return (
    <Hint text={t("hint.chooseAgent")}>
      <label
        data-testid={`mtm-product-agent-${agent.id}`}
        className={cn(
          "flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 text-sm transition-colors hover:border-primary/60",
          after ? "border-orange-400 dark:border-orange-500" : shown === "none" ? "border-border" : "border-foreground/40",
        )}
      >
        <input
          type="checkbox"
          className="h-4 w-4 shrink-0 accent-[hsl(var(--primary))]"
          checked={shown === "all"}
          ref={(element) => { if (element) element.indeterminate = shown === "some" }}
          onChange={() => onChange(shown !== "all")}
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{agent.name}</span>
          <span className="block truncate text-xs text-muted-foreground">{after ? `${now} → ${after}` : now}</span>
        </span>
      </label>
    </Hint>
  )
}

/** One agent in «Who sees it» while nothing is chosen: which of the group's presentations he sees. */
function AgentSummary({ agent, groupProducts }: { agent: Agent; groupProducts: Product[] }) {
  const t = useTranslations("mtmProductCatalog")
  const seen = groupProducts.filter((product) => product.viewerAgentIds.includes(agent.id)).map((product) => product.name)
  const all = seen.length > 0 && seen.length === groupProducts.length
  return (
    <div
      data-testid={`mtm-product-agent-${agent.id}`}
      className="flex min-h-11 items-center gap-3 rounded-xl border border-border px-3 py-2 text-sm"
    >
      <span
        aria-hidden="true"
        className={cn(
          "h-2 w-2 shrink-0 rounded-full",
          seen.length ? "bg-emerald-500" : "bg-zinc-300 dark:bg-zinc-600",
        )}
      />
      <span className="min-w-0 flex-1">
        <span className={cn("block truncate font-medium", seen.length ? null : "text-muted-foreground")}>{agent.name}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {all ? t("agentSeesAll", { count: seen.length }) : seen.length ? t("agentGroupSees", { names: seen.join(", ") }) : t("agentGroupSeesNothing")}
        </span>
      </span>
    </div>
  )
}

/** «Save» and what it will do — nothing changes for an agent before it is pressed. */
function SaveBar({ changeCount, state, onSave, onDiscard }: {
  changeCount: number
  state: SaveState
  onSave: () => void
  onDiscard: () => void
}) {
  const t = useTranslations("mtmProductCatalog")
  const dirty = changeCount > 0
  const saving = state === "saving"
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="mtm-product-save-bar">
      <span className="min-w-0 flex-1 text-[13px]">
        {state === "failed" ? (
          <span role="alert" className="font-medium text-red-700 dark:text-red-300">{t("saveFailedViewers")}</span>
        ) : dirty ? (
          <span className="font-medium text-orange-800 dark:text-orange-200">{t("unsaved", { count: changeCount })}</span>
        ) : (
          <span className="text-muted-foreground">{t("noChanges")}</span>
        )}
      </span>
      {dirty ? (
        <Hint text={t("discardHint")}>
          <Button size="sm" variant="ghost" onClick={onDiscard} disabled={saving} data-testid="mtm-product-viewers-discard">{t("discard")}</Button>
        </Hint>
      ) : null}
      <Hint text={dirty ? t("saveHint") : t("saveNothingHint")} wrap={!dirty || saving}>
        <Button onClick={onSave} disabled={!dirty || saving} data-testid="mtm-product-viewers-save">
          {saving ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Check aria-hidden="true" />}
          {saving ? t("savingViewers") : t("save")}
        </Button>
      </Hint>
    </div>
  )
}

function GroupForm({ tree, form, busy, error, onChange, onCancel, onCreate }: {
  tree: Array<{ group: ProductGroup; depth: number }>
  form: { name: string; parentId: string }
  busy: boolean
  error: string
  onChange: (form: { name: string; parentId: string }) => void
  onCancel: () => void
  onCreate: () => void
}) {
  const t = useTranslations("mtmProductCatalog")
  return (
    <form
      data-testid="mtm-product-group-form"
      className="space-y-2 border-b border-border bg-muted/40 p-3"
      onSubmit={(event) => { event.preventDefault(); onCreate() }}
    >
      <label className="block space-y-1 text-xs font-medium">
        <span>{t("groupName")}</span>
        <Input autoFocus value={form.name} maxLength={160} placeholder={t("groupNamePlaceholder")} onChange={(event) => onChange({ ...form, name: event.target.value })} data-testid="mtm-product-group-name" />
      </label>
      <label className="block space-y-1 text-xs font-medium">
        <HintValue text={t("parentGroupHint")}>{t("parentGroup")}</HintValue>
        <select
          value={form.parentId}
          onChange={(event) => onChange({ ...form, parentId: event.target.value })}
          className="flex h-9 w-full rounded-lg border border-input bg-background px-3 text-sm"
        >
          <option value="">{t("rootGroup")}</option>
          {tree.filter(({ group }) => group.canManage).map(({ group, depth }) => (
            <option key={group.id} value={group.id}>{`${"  ".repeat(depth)}${group.name}`}</option>
          ))}
        </select>
      </label>
      {error ? <p role="alert" className="text-xs text-red-700 dark:text-red-300">{error}</p> : null}
      <div className="flex gap-2">
        <Hint text={busy ? null : t("hint.createGroup")}>
          <Button type="submit" size="sm" disabled={busy} data-testid="mtm-product-group-create">
            {busy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <FolderPlus aria-hidden="true" />}{t("createGroup")}
          </Button>
        </Hint>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel} disabled={busy}>{t("cancel")}</Button>
      </div>
    </form>
  )
}

/** No group yet: what the screen is for, and the one thing to do first. */
function FirstGroup({ form, busy, error, onChange, onCreate, canCreate }: {
  form: { name: string; parentId: string }
  busy: boolean
  error: string
  onChange: (name: string) => void
  onCreate: () => void
  canCreate: boolean
}) {
  const t = useTranslations("mtmProductCatalog")
  const steps = [
    { icon: <FolderOpen className="h-5 w-5" aria-hidden="true" />, tone: "orange" as const, title: t("howGroupTitle"), text: t("howGroupText") },
    { icon: <Presentation className="h-5 w-5" aria-hidden="true" />, tone: "blue" as const, title: t("stepPresentations"), text: t("stepPresentationsHint") },
    { icon: <Users className="h-5 w-5" aria-hidden="true" />, tone: "green" as const, title: t("stepAgents"), text: t("stepAgentsHint") },
    { icon: <Stethoscope className="h-5 w-5" aria-hidden="true" />, tone: "zinc" as const, title: t("stepVisit"), text: t("stepVisitHint") },
  ]
  return (
    <section data-testid="mtm-product-first-group" className={cn(CARD, "space-y-5 p-5")}>
      <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {steps.map((step, index) => (
          <li key={step.title} className="flex gap-3 rounded-xl bg-muted/50 p-3">
            <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-xl", HOME_ICON[step.tone])}>{step.icon}</span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold">{index + 1}. {step.title}</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">{step.text}</span>
            </span>
          </li>
        ))}
      </ol>
      {canCreate ? (
        <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); onCreate() }}>
          <label className="min-w-[220px] flex-1 space-y-1 text-sm font-medium">
            <span>{t("firstGroupLabel")}</span>
            <Input value={form.name} maxLength={160} placeholder={t("groupNamePlaceholder")} onChange={(event) => onChange(event.target.value)} data-testid="mtm-product-group-name" />
          </label>
          <Button type="submit" disabled={busy} data-testid="mtm-product-group-create">
            {busy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <FolderPlus aria-hidden="true" />}{t("createGroup")}
          </Button>
          {error ? <p role="alert" className="w-full text-sm text-red-700 dark:text-red-300">{error}</p> : null}
        </form>
      ) : (
        <p className="text-sm text-muted-foreground">{t("emptyGroupsReadOnly")}</p>
      )}
    </section>
  )
}
