// «react-native» for the agent's application: the browser's twin, Android's services, and pictures from the phone's own files.
import { forwardRef, useContext, useEffect, useState } from "react"
import { NavigationContext } from "@react-navigation/native"
import * as web from "react-native-web"
import { NativeModules, PermissionsAndroid, fileOf } from "./native.jsx"

export * from "../time-phone/react-native.jsx"
export { NativeModules, PermissionsAndroid }
// Only what is called on it: copied whole, the browser's own way to draw would come along and replace this one.
export const Image = Object.assign(forwardRef(function Image({ source, ...rest }, ref) {
  const own = source?.uri?.startsWith?.("file://") ? fileOf(source.uri) : null
  return <web.Image ref={ref} source={own ? { uri: own } : source} {...rest} />
}), { getSize: web.Image.getSize, prefetch: web.Image.prefetch, queryCache: web.Image.queryCache })

// Android takes a window away together with the screen it belongs to; a browser would leave it over the next one.
export function Modal(props) {
  const screen = useContext(NavigationContext), [here, setHere] = useState(true)
  useEffect(() => {
    if (!screen) return undefined
    const off = [screen.addListener("focus", () => setHere(true)), screen.addListener("blur", () => setHere(false))]
    return () => off.forEach((stop) => stop())
  }, [screen])
  return here ? <web.Modal {...props} /> : null
}

// A phone sends a file by its path; a browser needs its bytes.
const append = FormData.prototype.append
FormData.prototype.append = function (name, value, ...rest) {
  if (!value?.uri) return append.call(this, name, value, ...rest)
  const [head, body] = (fileOf(value.uri) ?? "data:image/jpeg;base64,").split(","), bytes = Uint8Array.from(atob(body), (one) => one.charCodeAt(0))
  return append.call(this, name, new Blob([bytes], { type: value.type || head.slice(5, head.indexOf(";")) }), value.name || "photo.jpg")
}
