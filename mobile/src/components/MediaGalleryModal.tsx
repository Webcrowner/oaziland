import { Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import type { StayPhoto } from "../lib/api";
import MediaGallery from "./MediaGallery";
import { useI18n } from "../i18n";

/** The gallery in a sheet, for places (student hostels, event venues) that have no detail screen of their own. */
export default function MediaGalleryModal({ visible, title, media, onClose }: { visible: boolean; title: string; media: StayPhoto[]; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={styles.header}>
        <Text style={styles.title} numberOfLines={1}>{title}</Text>
        <TouchableOpacity onPress={onClose} accessibilityLabel={t("gallery.close")}><Text style={styles.close}>✕</Text></TouchableOpacity>
      </View>
      <ScrollView contentContainerStyle={styles.body}>
        {visible ? <MediaGallery media={media} /> : null}
      </ScrollView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingTop: 48, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: "#E5E7EB", backgroundColor: "#fff" },
  title: { flex: 1, fontSize: 16, fontWeight: "800", color: "#1B2A4A", marginRight: 12 },
  close: { fontSize: 20, color: "#475569" },
  body: { padding: 16 },
});
