/**
 * The phone of the «Kadr uçotu» films: LeadDrive Time itself — the application's own code, at the commit of the version
 * people download — put together for a browser. Its screens, words and requests are the ones of the phone; only what a
 * phone has and a page has not (storage, the camera, the place, notifications) is answered by native.jsx.
 *
 *   node scripts/help-video/time-phone/build.mjs <leaddrive-mtm/MTMobileApp> <packages> <out> [field]
 *
 * `field`: the other application of that repository, Route Field, for the films of «Marşrut & Sahə» (field-phone/).
 *
 * <packages>: a folder with react-native-web, react, react-dom and esbuild (package.json here names the versions).
 * What comes out — phone.html, phone.js, the icon fonts — is served to the film by phone.mjs. Nothing of it is published.
 */
import { cpSync, existsSync, mkdirSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const [app, packages, out] = process.argv.slice(2, 5).map((path) => path && resolve(path))
const field = process.argv[5] === "field", own = field ? resolve(here, "../field-phone") : here
if (!out) throw new Error("build.mjs <MTMobileApp> <packages> <out>")
const { build } = createRequire(resolve(packages, "x.js"))("esbuild")
const native = resolve(own, "native.jsx")
const inApp = (path) => path.startsWith(app) && !path.includes("node_modules")
// What only a phone has: one module answers for all of them.
const ONLY_PHONE = /^(@react-native-async-storage\/async-storage|@react-native-community\/(geolocation|netinfo)|@sentry\/react-native|react-native-(device-info|fs|localize|background-actions|image-marker|image-resizer|webview|vision-camera))$/

mkdirSync(out, { recursive: true })
await build({
  entryPoints: [resolve(here, "phone.jsx")], bundle: true, outfile: resolve(out, "phone.js"), format: "iife", jsx: "automatic", logLevel: "error",
  define: { "process.env.NODE_ENV": '"production"', "process.env.EXPO_OS": '"web"', global: "window", __DEV__: "false" },
  resolveExtensions: [".web.tsx", ".web.ts", ".web.js", ".tsx", ".ts", ".jsx", ".js", ".mjs", ".json"], mainFields: ["browser", "module", "main"],
  loader: { ".js": "jsx", ".png": "dataurl", ".jpg": "dataurl", ".ttf": "dataurl", ".mp4": "empty" }, assetNames: "[name]",
  nodePaths: [resolve(packages, "node_modules"), resolve(app, "node_modules")], alias: { "time-app": resolve(app, field ? "App.android.ts" : "src/attendance/AttendanceApp.tsx") },
  plugins: [{ name: "phone", setup(on) {
    const packaged = (path) => createRequire(resolve(packages, "x.js")).resolve(path)
    on.onResolve({ filter: /^react-native$/ }, ({ importer }) => ({ path: inApp(importer) ? resolve(own, "react-native.jsx") : resolve(packages, "node_modules/react-native-web/dist/index.js") }))
    on.onResolve({ filter: /^(react|react-dom|react\/jsx-runtime|react-dom\/client)$/ }, ({ path }) => ({ path: packaged(path) }))
    on.onResolve({ filter: ONLY_PHONE }, () => ({ path: native }))
    on.onResolve({ filter: /react-native-vector-icons\/[A-Z]\w+$/ }, ({ path }) => ({ path: resolve(here, "icon.jsx"), suffix: `?${path.split("/").at(-1)}` }))
    // The application writes `x` and means x.android.tsx where there is one.
    on.onResolve({ filter: /^\.\.?\// }, ({ path, resolveDir }) => {
      if (!inApp(`${resolveDir}/`)) return undefined
      for (const end of [".android.tsx", ".android.ts"]) if (existsSync(resolve(resolveDir, path + end))) return { path: resolve(resolveDir, path + end) }
      return undefined
    })
    on.onLoad({ filter: /icon\.jsx$/ }, ({ suffix }) => ({ loader: "jsx", resolveDir: here, contents: `import { drawn } from "./icons.jsx"; import map from "react-native-vector-icons/glyphmaps/${suffix.slice(1)}.json"; export default drawn("${suffix.slice(1)}", map)` }))
  } }],
})
for (const font of ["Ionicons", "MaterialCommunityIcons"]) cpSync([app, packages].map((from) => resolve(from, `node_modules/react-native-vector-icons/Fonts/${font}.ttf`)).find(existsSync), resolve(out, `${font}.ttf`))
cpSync(resolve(here, "phone.html"), resolve(out, "phone.html"))
console.log(`${field ? "Route Field" : "Time"} for the films: ${out}`)
