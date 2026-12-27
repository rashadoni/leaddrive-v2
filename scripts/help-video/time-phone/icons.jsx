import { Text } from "react-native-web"

export const drawn = (family, map) => function Icon({ name, size = 12, color, style, ...rest }) {
  return <Text {...rest} selectable={false} style={[{ fontFamily: family, fontSize: size, lineHeight: size * 1.05, color, fontWeight: "normal", fontStyle: "normal" }, style]}>{String.fromCodePoint(map[name] ?? 63)}</Text>
}
