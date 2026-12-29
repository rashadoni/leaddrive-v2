// «react-native» for the agent's application: all of time-phone/react-native.jsx, and windows that go with their screen.
import { useContext, useEffect, useState } from "react"
import { NavigationContext } from "@react-navigation/native"
import * as web from "react-native-web"
import { NativeModules, PermissionsAndroid } from "./native.jsx"

export * from "../time-phone/react-native.jsx"
export { NativeModules, PermissionsAndroid }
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
