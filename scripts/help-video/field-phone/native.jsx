/**
 * What the agent's phone answers in the films of «Marşrut & Sahə»: everything of time-phone/native.jsx, and a camera that
 * really takes a picture — `film.photo`, a drawn one — which the application then keeps, shows and sends as its own file.
 */
import { forwardRef, useImperativeHandle } from "react"
import * as time from "../time-phone/native.jsx"

export * from "../time-phone/native.jsx"
const film = window.film, person = new URLSearchParams(location.search).get("person") || "phone"
/** The phone's files, by path: what the camera took and the copies the application made of it. */
const files = new Map(), plain = (path) => String(path).replace(/^file:\/\//, "")
export const fileOf = (path) => files.get(plain(path)) ?? null
let shots = 0
film.place = { latitude: 40.3777, longitude: 49.8412, accuracy: 9 } // «Aptek Günəş» of merch-film-seed.mjs

export const NativeModules = { ...time.NativeModules, AttendanceIdentity: undefined, FieldPush: { ...time.NativeModules.FieldPush, getToken: async () => `field-phone-of-the-film-${person}` } }
export const DocumentDirectoryPath = "/files", CachesDirectoryPath = "/cache", TemporaryDirectoryPath = "/tmp"
export const exists = async (path) => files.has(plain(path)) || !/\.\w+$/.test(path)
export const mkdir = async () => {}, unlink = async (path) => { files.delete(plain(path)) }, readDir = async () => []
export const copyFile = async (from, to) => { files.set(plain(to), fileOf(from)) }, moveFile = async (from, to) => { files.set(plain(to), fileOf(from)); files.delete(plain(from)) }
export const stat = async (path) => ({ size: Math.round((fileOf(path)?.length ?? 0) * 0.75), isFile: () => true }), readFile = async (path) => fileOf(path)?.split(",")[1] ?? "", writeFile = async (path, base64) => { files.set(plain(path), `data:image/jpeg;base64,${base64}`) }
export default { ...time.default, getBundleId: () => "com.mtmobileapp", getVersion: () => "3.17.0", getBuildNumber: () => "2200", DocumentDirectoryPath, CachesDirectoryPath, TemporaryDirectoryPath, exists, mkdir, unlink, readDir, copyFile, moveFile, stat, readFile, writeFile, isRunning: () => false, start: async () => {}, stop: async () => {}, updateNotification: async () => {}, on() {}, markText: async ({ backgroundImage }) => plain(backgroundImage?.src?.uri ?? "") }

export const Camera = forwardRef(function Camera({ testID }, ref) {
  useImperativeHandle(ref, () => ({ takePhoto: async () => { const path = `/cache/shot-${++shots}.jpg`; files.set(path, film.photo); return { path, width: 900, height: 1200 } } }))
  return <div data-testid={testID} className="film-camera whole">{film.photo && <img alt="" src={film.photo} />}</div>
})
