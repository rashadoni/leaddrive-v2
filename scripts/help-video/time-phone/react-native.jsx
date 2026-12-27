// «react-native» as the application sees it: the browser's twin of every component, and Android's own services.
export * from "react-native-web"
import { AppRegistry } from "react-native-web"
import { NativeModules, PermissionsAndroid } from "./native.jsx"

export { NativeModules, PermissionsAndroid, AppRegistry }
export const Platform = { OS: "android", Version: 34, isTV: false, isTesting: false, constants: { Brand: "phone", Model: "phone" }, select: (of) => ("android" in of ? of.android : "native" in of ? of.native : of.default) }
export const TurboModuleRegistry = { get: () => null, getEnforcing: () => { throw new Error("not in a film") } }
export const requireNativeComponent = () => () => null
export const ToastAndroid = { show() {}, SHORT: 0, LONG: 1 }
