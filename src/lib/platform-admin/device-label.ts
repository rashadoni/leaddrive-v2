/** «Mac · Chrome», «Android · Chrome»: what the administrator recognizes a device by in the list. */
export function deviceLabel(userAgent: string | null | undefined): string {
  const ua = userAgent ?? ""
  const system = /iPhone/.test(ua) ? "iPhone"
    : /iPad/.test(ua) ? "iPad"
    : /Android/.test(ua) ? "Android"
    : /Macintosh|Mac OS X/.test(ua) ? "Mac"
    : /Windows/.test(ua) ? "Windows"
    : /Linux|CrOS/.test(ua) ? "Linux"
    : "Неизвестное устройство"
  const browser = /Edg\//.test(ua) ? "Edge"
    : /OPR\//.test(ua) ? "Opera"
    : /SamsungBrowser/.test(ua) ? "Samsung Internet"
    : /Firefox\//.test(ua) ? "Firefox"
    : /Chrome\//.test(ua) || /CriOS\//.test(ua) ? "Chrome"
    : /Safari\//.test(ua) ? "Safari"
    : null
  return browser ? `${system} · ${browser}` : system
}
