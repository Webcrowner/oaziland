import { StyleSheet, Text, TextInput, View, type StyleProp, type TextInputProps, type ViewStyle } from "react-native";
import { CM_PREFIX, nationalDigits, toE164 } from "../lib/phone";

type Props = Omit<TextInputProps, "value" | "onChangeText" | "keyboardType" | "maxLength" | "style"> & {
  /** The full number ("+237677112233") or "" — the same shape the forms already send to the server. */
  value: string;
  onChangeText: (value: string) => void;
  /** Styles the whole field (border, padding, background), so it can replace a plain TextInput without changing its look. */
  style?: StyleProp<ViewStyle>;
};

/**
 * A Cameroon phone field with the +237 country code fixed in front, like most mobile-money apps: people type only the
 * 9 digits (pasting "+237 677 11 22 33" works too) and the form gets the canonical "+237677112233" back.
 */
export default function PhoneInput({ value, onChangeText, style, placeholder = "6XX XX XX XX", ...rest }: Props) {
  return (
    <View style={[styles.field, style]}>
      <Text style={styles.prefix}>🇨🇲 {CM_PREFIX}</Text>
      <TextInput
        {...rest}
        keyboardType="phone-pad"
        autoComplete={rest.autoComplete ?? "tel-national"}
        maxLength={16}
        placeholder={placeholder}
        value={nationalDigits(value)}
        onChangeText={(text) => onChangeText(toE164(text))}
        style={styles.input}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  field: { flexDirection: "row", alignItems: "center", gap: 8 },
  prefix: { fontSize: 14, fontWeight: "700", color: "#475569", borderRightWidth: 1, borderRightColor: "#CBD5E1", paddingRight: 8 },
  input: { flex: 1, padding: 0, fontSize: 14, color: "#0F172A" },
});
