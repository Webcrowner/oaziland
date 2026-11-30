import { useEffect, useState } from "react";
import { ActivityIndicator, Image, Modal, Share, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { getShareLinkMobile, type ShareLinkPayload } from "../lib/api";
import { useI18n } from "../i18n";

/**
 * Link + QR code for one of the website's pages, so an owner can show it on their phone, share it, or copy it.
 * `webPath` is the page path without the language prefix (e.g. `/marketplace/shop/<id>`).
 */
export default function ShareLinkModal({
  webPath,
  title,
  visible,
  onClose,
}: {
  webPath: string;
  title: string;
  visible: boolean;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const [payload, setPayload] = useState<ShareLinkPayload | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!visible) return;
    let live = true;
    setPayload(null);
    setError("");
    setCopied(false);
    const lang = locale.toLowerCase().startsWith("fr") ? "fr" : "en";
    getShareLinkMobile(`/${lang}${webPath}`)
      .then((p) => live && setPayload(p))
      .catch((err) => live && setError(err instanceof Error ? err.message : t("share.failed")));
    return () => {
      live = false;
    };
  }, [visible, webPath, locale, t]);

  async function copy() {
    if (!payload) return;
    await Clipboard.setStringAsync(payload.url);
    setCopied(true);
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.hint}>{t("share.hint")}</Text>
          {!payload && !error ? <ActivityIndicator color="#0F172A" style={{ marginVertical: 30 }} /> : null}
          {error ? <Text style={styles.error}>{error}</Text> : null}
          {payload ? (
            <>
              <Image source={{ uri: payload.qr }} style={styles.qr} accessibilityLabel={t("share.qrLabel")} />
              <Text style={styles.url} selectable numberOfLines={2}>{payload.url}</Text>
              <View style={styles.row}>
                <TouchableOpacity style={styles.primary} onPress={() => void Share.share({ message: `${title}\n${payload.url}`, url: payload.url })}>
                  <Text style={styles.primaryText}>{t("share.share")}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.secondary} onPress={() => void copy()}>
                  <Text style={styles.secondaryText}>{copied ? t("share.copied") : t("share.copy")}</Text>
                </TouchableOpacity>
              </View>
            </>
          ) : null}
          <TouchableOpacity onPress={onClose}>
            <Text style={styles.close}>{t("share.close")}</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.4)", justifyContent: "flex-end" },
  sheet: { backgroundColor: "#fff", borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 20, alignItems: "center" },
  title: { fontSize: 17, fontWeight: "800", color: "#0F172A", textAlign: "center" },
  hint: { fontSize: 12, color: "#64748B", textAlign: "center", marginTop: 4 },
  qr: { width: 230, height: 230, marginVertical: 14 },
  url: { fontSize: 11, color: "#475569", textAlign: "center", marginBottom: 12 },
  row: { flexDirection: "row", gap: 10 },
  primary: { backgroundColor: "#0F172A", borderRadius: 999, paddingHorizontal: 22, paddingVertical: 11 },
  primaryText: { color: "#FCD34D", fontWeight: "800", fontSize: 14 },
  secondary: { borderWidth: 1, borderColor: "#CBD5E1", borderRadius: 999, paddingHorizontal: 20, paddingVertical: 10 },
  secondaryText: { color: "#334155", fontWeight: "700", fontSize: 14 },
  error: { color: "#B91C1C", fontSize: 13, marginVertical: 14, textAlign: "center" },
  close: { color: "#6B7280", fontSize: 14, marginTop: 16 },
});
