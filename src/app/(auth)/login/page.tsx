"use client"

import { usePageBrand } from "@/components/brand-context"
import { StaffDriveLogo } from "@/components/staffdrive-logo"
import { BRAND_NAME } from "@/lib/brand"
import { getOrgSubdomain } from "@/lib/tenant-domain"
import { useState, useEffect } from "react"
import { signIn } from "@/lib/auth-signin"
import { useRouter, useSearchParams } from "next/navigation"
import { enterSignedInApp } from "@/lib/enter-signed-in-app"
import { rememberLoginReturn } from "@/lib/login-return-path"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Checkbox } from "@/components/ui/checkbox"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { AlertTriangle, Eye, EyeOff } from "lucide-react"
import { normalizeLoginErrorCode } from "@/lib/login-error"
import { REMEMBER_ME_FIELD } from "@/lib/auth-session-lifetime"
import { readRememberedEmail, storeRememberedLogin } from "@/lib/client/remembered-login"

export default function LoginPage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const staff = usePageBrand().brand === "staffdrive"
  const t = useTranslations("auth")
  const rawOAuthError = searchParams.get("error")
  const oauthError = normalizeLoginErrorCode(rawOAuthError)

  function getInitialOAuthError(): string {
    if (!oauthError) return ""
    if (oauthError === "CredentialsSignin") return t("invalidCredentials")
    if (oauthError === "OAuthAccountNotLinked") return t("errOAuthNotLinked")
    if (oauthError === "AccessDenied") return t("errAccessDenied")
    if (oauthError === "OAuthCallbackError") return t("errOAuthCallbackError")
    if (oauthError === "cross-tenant") return t("errCrossTenant")
    return t("errDefault")
  }

  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [capsLock, setCapsLock] = useState(false)
  const [rememberMe, setRememberMe] = useState(false)
  const [error, setError] = useState(getInitialOAuthError)
  const [loading, setLoading] = useState(false)
  const [tenantBranding, setTenantBranding] = useState<{
    name?: string
    logo?: string
    branding?: Record<string, unknown>
    suspended?: boolean
  } | null>(null)

  useEffect(() => {
    // "Remember me" ticked last time: the e-mail is back and the box ticked.
    const remembered = readRememberedEmail()
    if (remembered) {
      setEmail((current) => current || remembered)
      setRememberMe(true)
    }
  }, [])

  useEffect(() => {
    // Tenant branding: detect subdomain from hostname
    try {
      const slug = getOrgSubdomain(window.location.hostname)
      if (slug) {
        fetch(`/api/v1/public/tenant-branding?slug=${slug}`)
          .then(r => r.json())
          .then(j => { if (j.data) setTenantBranding(j.data) })
          .catch(() => {})
      }
    } catch {
      // Branding detection failed — continue with default
    }
  }, [])

  useEffect(() => {
    // Older Auth.js redirects could leave a literal `error=undefined` in the
    // address bar. It is not a real error code and must never be rendered or
    // carried into the next login attempt.
    if (rawOAuthError && !oauthError) {
      router.replace("/login", { scroll: false })
    }
  }, [oauthError, rawOAuthError, router])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError("")
    setLoading(true)

    // F-36: pull tenant slug from the host subdomain so the credentials
    // provider only matches users in the org for the current URL. Use the
    // shared RESERVED_SUBDOMAINS list so middleware and login agree on
    // which hostnames are tenant subdomains.
    let organizationSlug: string | undefined = undefined
    try {
      const sub = getOrgSubdomain(window.location.hostname)
      if (sub) organizationSlug = sub
    } catch { /* host parsing failed — keep undefined */ }

    const result = await signIn("credentials", {
      email,
      password,
      ...(organizationSlug ? { organizationSlug } : {}),
      // 30 days instead of 8 idle hours (src/lib/auth-session-lifetime.ts).
      [REMEMBER_ME_FIELD]: rememberMe ? "1" : "0",
      // Where to land, said outright. Left out, Auth.js takes the address bar
      // and then reads `error` back out of it as this attempt's result — and
      // the address bar of a person sent here from another organisation's
      // session says `?error=cross-tenant` (after a mistyped attempt,
      // `?error=CredentialsSignin`). A sign-in that succeeded then showed
      // "wrong email or password". Production 2026-10-27, Zeytun: three
      // correct passwords in 22 s, none refused by the server, each shown
      // as wrong.
      callbackUrl: `${window.location.origin}/`,
      redirect: false,
    })

    if (!result?.ok || result.error) {
      setLoading(false)
      setError(t("invalidCredentials"))
    } else {
      storeRememberedLogin(rememberMe, email)
      // Back to the link that brought them here, through a 2FA step if there is one.
      rememberLoginReturn(searchParams.get("callbackUrl"))
      // The button keeps spinning: the page is about to be replaced.
      enterSignedInApp()
    }
  }

  return (
    <Card>
      <CardHeader className="text-center">
        {staff && <StaffDriveLogo size="md" className="mx-auto mb-1 text-white" />}
        {tenantBranding?.logo && (
          <img src={tenantBranding.logo} alt={tenantBranding.name} className="h-10 mx-auto mb-2 object-contain" />
        )}
        {(!staff || tenantBranding?.name) && (
          <CardTitle className="text-2xl font-bold">
            {tenantBranding?.name || BRAND_NAME.leaddrive}
          </CardTitle>
        )}
        <CardDescription>
          {tenantBranding?.suspended
            ? "This account has been suspended"
            : t("signInToAccount")}
        </CardDescription>
      </CardHeader>
      <form onSubmit={handleSubmit}>
        <CardContent className="space-y-4">
          {tenantBranding?.suspended && (
            <div className="rounded-md bg-amber-500/10 border border-amber-500/20 p-3 text-sm text-amber-200">
              This organization has been deactivated. Contact your administrator.
            </div>
          )}
          {error && (
            <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
              {error}
            </div>
          )}
          <div className="space-y-2">
            <label htmlFor="email" className="text-sm font-medium">
              {t("email")}
            </label>
            <Input
              id="email"
              type="email"
              autoComplete="username"
              placeholder="you@company.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
          <div className="space-y-2">
            <label htmlFor="password" className="text-sm font-medium">
              {t("password")}
            </label>
            <div className="relative">
              <Input
                id="password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(event) => setCapsLock(event.getModifierState("CapsLock"))}
                onKeyUp={(event) => setCapsLock(event.getModifierState("CapsLock"))}
                required
                minLength={8}
                className="pr-11"
              />
              <button
                type="button"
                onClick={() => setShowPassword((current) => !current)}
                aria-label={showPassword ? t("hidePassword") : t("showPassword")}
                className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            {capsLock && (
              <p className="flex items-center gap-2 text-sm text-amber-300" role="status">
                <AlertTriangle className="h-4 w-4" />
                {t("capsLockOn")}
              </p>
            )}
          </div>
          <label htmlFor="remember-me" className="flex cursor-pointer select-none items-center gap-2 text-sm">
            <Checkbox
              id="remember-me"
              checked={rememberMe}
              onCheckedChange={setRememberMe}
            />
            {t("rememberMe")}
          </label>
        </CardContent>
        <CardFooter className="flex flex-col gap-3">
          <Button type="submit" className="w-full" disabled={loading}>
            {loading ? t("signingIn") : t("signIn")}
          </Button>

          <div className="flex justify-center text-sm w-full">
            <Link href="/forgot-password" className="text-muted-foreground hover:text-primary">
              {t("forgotPassword")}
            </Link>
          </div>
          {/* A company registers itself for a trial on /start (lib/trial) — offered on the main
              address only: a client's own sign-in page is for that client's people. */}
          {!tenantBranding && (
            <div className="flex justify-center text-sm w-full">
              <Link href={staff ? "/start?for=hr&from=staffdrive" : "/start"} className="text-muted-foreground hover:text-primary" data-testid="login-start-trial">
                {t("startTrial")}
              </Link>
            </div>
          )}
        </CardFooter>
      </form>
    </Card>
  )
}
