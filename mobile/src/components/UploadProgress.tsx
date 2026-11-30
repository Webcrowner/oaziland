import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import type { UploadProgressState } from "../lib/useMediaUpload";
import { useI18n } from "../i18n";

/** The bar shown while a photo or video goes up: its name, the percentage, and a way to cancel. */
export default function UploadProgress({ progress, onCancel }: { progress: UploadProgressState; onCancel: () => void }) {
  const { t } = useI18n();
  return (
    <View style={styles.box} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: progress.percent }}>
      <View style={styles.row}>
        <Text style={styles.name} numberOfLines={1}>{progress.name}</Text>
        <Text style={styles.percent}>{progress.percent < 100 ? t("upload.uploading", { percent: progress.percent }) : t("upload.finishing")}</Text>
      </View>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${progress.percent}%` }]} />
      </View>
      <TouchableOpacity onPress={onCancel} accessibilityLabel={t("upload.cancel")}>
        <Text style={styles.cancel}>{t("upload.cancel")}</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderWidth: 1, borderColor: "#E5E7EB", borderRadius: 10, padding: 12, marginBottom: 8, backgroundColor: "#fff" },
  row: { flexDirection: "row", justifyContent: "space-between", gap: 12 },
  name: { flex: 1, fontSize: 12, fontWeight: "600", color: "#374151" },
  percent: { fontSize: 12, fontWeight: "700", color: "#1B2A4A" },
  track: { height: 8, borderRadius: 4, backgroundColor: "#E5E7EB", overflow: "hidden", marginVertical: 8 },
  fill: { height: "100%", backgroundColor: "#C9A227", borderRadius: 4 },
  cancel: { alignSelf: "flex-end", fontSize: 12, fontWeight: "700", color: "#DC2626" },
});
