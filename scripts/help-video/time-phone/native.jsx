/**
 * What a phone answers and a page cannot, for the people of the film. `?person=` keeps every phone's own storage apart:
 * Rauf's and Aynur's stand side by side in one browser. The place is the office door, the camera sees the code on it —
 * or takes a picture, `film.photo`, a drawn one, which the application then keeps, shows and sends as its own file.
 */
import { forwardRef, useEffect, useImperativeHandle } from "react"
import jsQR from "jsqr"

const query = new URLSearchParams(location.search), person = query.get("person") || "phone", prefix = `time-phone:${person}:`
const all = () => Object.keys(localStorage).filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length))
const storage = {
  getItem: async (key) => localStorage.getItem(prefix + key),
  setItem: async (key, value) => { localStorage.setItem(prefix + key, String(value)) },
  removeItem: async (key) => { localStorage.removeItem(prefix + key) },
  getAllKeys: async () => all(),
  multiGet: async (keys) => keys.map((key) => [key, localStorage.getItem(prefix + key)]),
  multiSet: async (pairs) => { for (const [key, value] of pairs) localStorage.setItem(prefix + key, String(value)) },
  multiRemove: async (keys) => { for (const key of keys) localStorage.removeItem(prefix + key) },
  mergeItem: async (key, value) => { localStorage.setItem(prefix + key, JSON.stringify({ ...JSON.parse(localStorage.getItem(prefix + key) || "{}"), ...JSON.parse(value) })) },
  clear: async () => { for (const key of all()) localStorage.removeItem(prefix + key) },
}

// The film's own page tells the phone what was tapped on it (a notification) and what the camera sees.
const film = (window.film = {
  opened: null, qr: null, photo: null, online: true, place: { latitude: 40.4093, longitude: 49.8671, accuracy: 12 },
  /** The network goes and comes back. */
  connect(on) { film.online = on; for (const listen of listeners) listen(network()) },
  /** A notification was tapped: the application comes back to the front and opens what it names. */
  tap(target) { film.opened = target; document.dispatchEvent(new Event("visibilitychange")) },
})
const VERSION = { name: "1.0.0", code: Number(query.get("version")) || 1072 }
export const NativeModules = {
  AttendanceIdentity: { applicationId: "com.leaddrive.attendance", apkVersion: `${VERSION.name}+${VERSION.code}` },
  FieldPush: { getToken: async () => `time-phone-of-the-film-${person}`, consumePendingToken: async () => null, deleteToken: async () => true, consumeOpenedTarget: async () => { const target = film.opened; film.opened = null; return target } },
  FieldNotifications: { ensureChannel: async () => true, areNotificationsEnabled: async () => true, notifyNow: async () => true, scheduleAt: async () => true, cancel: async () => true, isIgnoringBatteryOptimizations: async () => true, openBatteryOptimizationSettings: async () => true },
  FieldNetwork: { dropConnections() {} },
}
export const PermissionsAndroid = {
  PERMISSIONS: new Proxy({}, { get: (_, name) => `android.permission.${String(name)}` }), RESULTS: { GRANTED: "granted", DENIED: "denied", NEVER_ASK_AGAIN: "never_ask_again" },
  check: async () => true, request: async () => "granted", requestMultiple: async (names) => Object.fromEntries(names.map((name) => [name, "granted"])),
}

const listeners = new Set(), network = () => ({ type: film.online ? "cellular" : "none", isConnected: film.online, isInternetReachable: film.online, details: {} })
const answers = {
  // storage, the network and the place
  ...storage,
  addEventListener: (listen) => { listeners.add(listen); setTimeout(() => listeners.has(listen) && listen(network()), 0); return () => listeners.delete(listen) },
  fetch: async () => network(), configure() {}, useNetInfo: network,
  setRNConfiguration() {}, requestAuthorization: (done) => done?.(), getCurrentPosition: (done) => setTimeout(() => done({ coords: { ...film.place, altitude: 0, heading: 0, speed: 0 }, timestamp: Date.now(), mocked: false }), 300), watchPosition: () => 0, clearWatch() {}, stopObserving() {},
  // the phone itself
  getBundleId: () => "com.leaddrive.attendance", getVersion: () => VERSION.name, getBuildNumber: () => String(VERSION.code), getInstallerPackageName: async () => "com.android.vending", getModel: () => "phone", getBrand: () => "phone", getSystemVersion: () => "14", getUniqueIdSync: () => person,
  // crash reports of a film go nowhere
  init() {}, wrap: (component) => component, captureException() {}, captureMessage() {}, addBreadcrumb() {}, setUser() {}, setTag() {}, setContext() {}, withScope() {},
}
export default answers
export const getLocales = () => [{ languageTag: query.get("lang") || "az", languageCode: (query.get("lang") || "az").slice(0, 2), countryCode: "AZ", isRTL: false }]
export const getTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone
export const findBestLanguageTag = () => ({ languageTag: query.get("lang") || "az", isRTL: false })
export const { init, wrap, captureException, captureMessage, addBreadcrumb, setUser, setTag, setContext, withScope, addEventListener, useNetInfo } = answers
export const reactNavigationIntegration = () => ({}), Severity = {}, WebView = () => null
/** The phone's files, by path: what the camera took and the copies the application made of it. */
const files = new Map(), plain = (path) => String(path).replace(/^file:\/\//, "")
export const fileOf = (path) => files.get(plain(path)) ?? null
export const DocumentDirectoryPath = "/files", CachesDirectoryPath = "/cache", TemporaryDirectoryPath = "/tmp"
export const exists = async (path) => files.has(plain(path)) || !/\.\w+$/.test(path)
export const mkdir = async () => {}, unlink = async (path) => { files.delete(plain(path)) }, readDir = async () => []
export const copyFile = async (from, to) => { files.set(plain(to), fileOf(from)) }, moveFile = async (from, to) => { files.set(plain(to), fileOf(from)); files.delete(plain(from)) }
export const stat = async (path) => ({ size: Math.round((fileOf(path)?.length ?? 0) * 0.75), isFile: () => true }), readFile = async (path) => fileOf(path)?.split(",")[1] ?? "", writeFile = async (path, base64) => { files.set(plain(path), `data:image/jpeg;base64,${base64}`) }
Object.assign(answers, { DocumentDirectoryPath, CachesDirectoryPath, TemporaryDirectoryPath, exists, mkdir, unlink, readDir, copyFile, moveFile, stat, readFile, writeFile })

/** The camera: it is given a picture of what stands before it and reads the code in it, as the telephone's own does. */
async function read(picture) {
  const image = new Image(); image.src = picture; await image.decode()
  const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }), paper = canvas.getContext("2d")
  paper.drawImage(image, 0, 0)
  return jsQR(paper.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)?.data ?? null
}
export const useCameraDevice = () => ({ id: "back" }), useCameraPermission = () => ({ hasPermission: true, requestPermission: async () => true }), useCodeScanner = (scanner) => scanner
let shots = 0
/** With `codeScanner` it reads the code before it; otherwise it fills the screen and waits for the button. */
export const Camera = forwardRef(function Camera({ codeScanner, isActive, testID }, ref) {
  useImperativeHandle(ref, () => ({ takePhoto: async () => { const path = `/cache/shot-${++shots}.jpg`; files.set(path, film.photo); return { path, width: 900, height: 1200 } } }))
  useEffect(() => {
    if (!codeScanner || !isActive || !film.qr) return undefined
    const seen = setTimeout(async () => { const value = await read(film.qr).catch(() => null); if (value) codeScanner.onCodeScanned?.([{ type: "qr", value }]) }, 2400)
    return () => clearTimeout(seen)
  }, [isActive])
  const picture = codeScanner ? film.qr : film.photo
  return <div data-testid={testID} className={codeScanner ? "film-camera" : "film-camera whole"}>{picture && <img alt="" src={picture} />}</div>
})
