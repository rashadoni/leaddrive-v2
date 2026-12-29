/**
 * What the agent's phone answers in the films of «Marşrut & Sahə»: everything of time-phone/native.jsx — its files and its
 * camera too — under the name of the other application, at the door of a pharmacy.
 */
import * as time from "../time-phone/native.jsx"

export * from "../time-phone/native.jsx"
const person = new URLSearchParams(location.search).get("person") || "phone", plain = (path) => String(path).replace(/^file:\/\//, "")
window.film.place = { latitude: 40.3777, longitude: 49.8412, accuracy: 9 } // «Aptek Günəş» of merch-film-seed.mjs

export const NativeModules = { ...time.NativeModules, AttendanceIdentity: undefined, FieldPush: { ...time.NativeModules.FieldPush, getToken: async () => `field-phone-of-the-film-${person}` } }
export default { ...time.default, getBundleId: () => "com.mtmobileapp", getVersion: () => "3.17.0", getBuildNumber: () => "2200", isRunning: () => false, start: async () => {}, stop: async () => {}, updateNotification: async () => {}, on() {}, markText: async ({ backgroundImage }) => plain(backgroundImage?.src?.uri ?? "") }
