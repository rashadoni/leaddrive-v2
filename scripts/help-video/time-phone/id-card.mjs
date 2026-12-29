/**
 * The invented identity card of the lesson «Şəxsi işlər»: a drawing with «NÜMUNƏ» across it, no state arms, nobody's face.
 * It takes two thirds of the picture: a phone's camera shows the middle of what it keeps.
 *
 *   node scripts/help-video/time-phone/id-card.mjs scripts/help-video/time-phone
 */
import { createRequire } from "node:module"
const { chromium } = createRequire("/")("playwright")
const face = `<svg viewBox="0 0 120 150" width="150" height="188"><rect width="120" height="150" rx="8" fill="#dbe6ef"/><circle cx="60" cy="58" r="27" fill="#8fa5b8"/><path d="M12 150c2-34 22-50 48-50s46 16 48 50Z" fill="#8fa5b8"/></svg>`
const mark = `<b class="mark">NÜMUNƏ</b>`
const card = (inner) => `<div class="card">${mark}${inner}</div>`
const field = (label, value, big) => `<p${big ? ' class="big"' : ""}><small>${label}</small>${value}</p>`
const front = card(`<header>ŞƏXSİYYƏT VƏSİQƏSİ · NÜMUNƏ</header><main>${face}<section>${field("Soyadı", "NƏBİYEV")}${field("Adı", "ZAUR")}${field("Atasının adı", "AKİF OĞLU")}${field("Doğum tarixi", "12.08.1991")}</section><aside>${field("FİN", "7NMN2ZA", 1)}${field("Nömrə", "AA 0000010", 1)}</aside></main>`)
const back = card(`<header>ARXA ÜZÜ · NÜMUNƏ</header><main class="back"><section>${field("Qeydiyyat ünvanı", "Bakı şəh., Nümunə küç. 7, m. 21")}${field("Verən orqan", "Nümunə rayon şöbəsi")}${field("Verilmə tarixi", "20.01.2025")}${field("Etibarlıdır", "19.01.2035")}</section><i></i></main><footer>NUMUNE&lt;&lt;NUMUNE&lt;NUMUNE&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;<br>0000000NMN0000000&lt;&lt;&lt;&lt;&lt;&lt;0</footer>`)
const css = (blur) => `*{box-sizing:border-box;margin:0}body{width:900px;height:1200px;display:grid;place-items:center;background:#7a5a3e repeating-linear-gradient(92deg,#8a6849 0 34px,#7d5d40 34px 37px,#86654a 37px 90px,#775839 90px 92px);font-family:Inter,Arial,sans-serif}
.card{position:relative;width:800px;height:505px;border-radius:26px;overflow:hidden;background:linear-gradient(125deg,#eaf4f6,#f7f3e6 55%,#e3eef0);transform:rotate(-2.4deg) scale(.73);box-shadow:0 26px 60px rgba(20,10,0,.55),0 0 0 1px #c6d0d2;color:#1d3244;padding:26px 30px;${blur ? "filter:blur(7px) brightness(.8);" : ""}}
header{font-size:22px;font-weight:700;letter-spacing:1px;color:#2d6478;margin-bottom:22px}main{display:grid;grid-template-columns:150px 1fr 220px;gap:26px}main.back{grid-template-columns:1fr 110px}
p{font-size:25px;font-weight:600;line-height:1.2;margin-bottom:13px}small{display:block;font-size:15px;font-weight:500;color:#5d7482}.big{font-size:32px;font-weight:800;letter-spacing:1px;margin-bottom:24px}
.mark{position:absolute;left:60px;top:200px;font-size:128px;font-weight:900;letter-spacing:12px;color:rgba(200,60,50,.13);transform:rotate(-14deg)}
i{width:110px;height:84px;border-radius:14px;background:linear-gradient(135deg,#d8b86a,#b8933d)}footer{position:absolute;left:30px;bottom:20px;font:600 25px/1.35 monospace;letter-spacing:1px;color:#30475a}`
const b = await chromium.launch({ args: ["--no-sandbox"] }), page = await b.newPage({ viewport: { width: 900, height: 1200 } })
for (const [name, html, blur] of [["id-front", front, 0], ["id-back", back, 0], ["id-back-blurred", back, 1]]) {
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>${css(blur)}</style>${html}`)
  await page.screenshot({ path: `${process.argv[2]}/${name}.jpg`, type: "jpeg", quality: 62 })
}
await b.close()
