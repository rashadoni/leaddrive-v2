import { createRoot } from "react-dom/client"
import App from "time-app"

// The company's address («demo.leaddrivecrm.org») is the stand on this computer; nothing else outside is asked. The page
// belongs to the CRM's own address, whose cookies are the person at the computer: the phone sends none of them.
const send = window.fetch.bind(window), company = new URLSearchParams(location.search).get("company") || "demo"
window.fetch = async (input, init) => {
  if (!window.film.online) throw new TypeError("no network")
  const url = new URL(typeof input === "string" ? input : input.url ?? String(input), location.href)
  if (url.hostname === `${company}.leaddrivecrm.org`) url.host = location.host, url.protocol = location.protocol
  if (url.origin !== location.origin) throw new TypeError("a film has no outside")
  return send(url.href, { ...init, credentials: "omit" })
}
// A telephone knows Azerbaijani dates, this browser does not («M12 26 09:47»): the same shape is taken from Turkish and named.
const NAMES = { Ocak: "yanvar", Şubat: "fevral", Mart: "mart", Nisan: "aprel", Mayıs: "may", Haziran: "iyun", Temmuz: "iyul", Ağustos: "avqust", Eylül: "sentyabr", Ekim: "oktyabr", Kasım: "noyabr", Aralık: "dekabr", Oca: "yan", Şub: "fev", Mar: "mar", Nis: "apr", May: "may", Haz: "iyn", Tem: "iyl", Ağu: "avq", Eyl: "sen", Eki: "okt", Kas: "noy", Ara: "dek",
  Pazartesi: "bazar ertəsi", Salı: "çərşənbə axşamı", Çarşamba: "çərşənbə", Perşembe: "cümə axşamı", Cuma: "cümə", Cumartesi: "şənbə", Pazar: "bazar" }
for (const name of ["toLocaleString", "toLocaleDateString", "toLocaleTimeString"]) {
  const own = Date.prototype[name]
  // eslint-disable-next-line no-extend-native -- the film's own page only
  Date.prototype[name] = function (locale, options) { return /^az/.test(String(locale)) ? own.call(this, "tr", options).replace(/\p{L}+/gu, (word) => NAMES[word] ?? word) : own.call(this, locale, options) }
}
createRoot(document.getElementById("phone")).render(<App />)
