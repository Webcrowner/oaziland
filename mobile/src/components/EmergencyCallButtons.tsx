import { Linking, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { EMERGENCY_NUMBERS } from "../lib/emergencyNumbers";
import { useI18n } from "../i18n";
import type { MessageKey } from "../i18n/messages";

const LABELS = { police: "oazigo.callPolice", ambulance: "oazigo.callAmbulance", fire: "oazigo.callFire" } as const;

/** One-tap calls to the emergency services: each opens the phone's dialler. */
export default function EmergencyCallButtons() {
  const { t } = useI18n();
  return (
    <View style={styles.row}>
      {EMERGENCY_NUMBERS.map(({ key, number }) => {
        const service = t(LABELS[key] as MessageKey);
        return (
          <TouchableOpacity
            key={key} style={styles.button} onPress={() => void Linking.openURL(`tel:${number}`)}
            accessibilityRole="button" accessibilityLabel={t("oazigo.callLabel", { service, number })}
          >
            <Text style={styles.text}>📞 {service} · {number}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 },
  button: { borderWidth: 1, borderColor: "#FCA5A5", backgroundColor: "#fff", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9 },
  text: { color: "#991B1B", fontWeight: "700", fontSize: 12 },
});
