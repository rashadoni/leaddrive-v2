// «react-native» as the application sees it: the browser's twin of every component, Android's own services, and pictures
// from the phone's own files.
import { forwardRef } from "react"
import * as web from "react-native-web"
import { NativeModules, PermissionsAndroid, fileOf } from "./native.jsx"

export * from "react-native-web"
export { NativeModules, PermissionsAndroid }
export const AppRegistry = web.AppRegistry
export const Platform = { OS: "android", Version: 34, isTV: false, isTesting: false, constants: { Brand: "phone", Model: "phone" }, select: (of) => ("android" in of ? of.android : "native" in of ? of.native : of.default) }
export const TurboModuleRegistry = { get: () => null, getEnforcing: () => { throw new Error("not in a film") } }
export const requireNativeComponent = () => () => null
export const ToastAndroid = { show() {}, SHORT: 0, LONG: 1 }
// Only what is called on it: copied whole, the browser's own way to draw would come along and replace this one.
export const Image = Object.assign(forwardRef(function Image({ source, ...rest }, ref) {
  const own = source?.uri?.startsWith?.("file://") ? fileOf(source.uri) : null
  return <web.Image ref={ref} source={own ? { uri: own } : source} {...rest} />
}), { getSize: web.Image.getSize, prefetch: web.Image.prefetch, queryCache: web.Image.queryCache })

// A phone sends a file by its path; a browser needs its bytes.
const append = FormData.prototype.append
FormData.prototype.append = function (name, value, ...rest) {
  if (!value?.uri) return append.call(this, name, value, ...rest)
  const [head, body] = (fileOf(value.uri) ?? "data:image/jpeg;base64,").split(","), bytes = Uint8Array.from(atob(body), (one) => one.charCodeAt(0))
  return append.call(this, name, new Blob([bytes], { type: value.type || head.slice(5, head.indexOf(";")) }), value.name || "photo.jpg")
}
