import { useEffect, useState } from "react";
import { ActivityIndicator, Image, Modal, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { getMyEmployerProfileMobile, saveMyEmployerProfileMobile } from "../lib/api";
import { pickPhoto } from "../lib/pickImage";
import { useI18n } from "../i18n";

/** The poster's company page details: name, logo, about, website. Shown on every job they post and on their company page. */
export default function CompanyProfileModal({ visible, onClose, onSaved }: { visible: boolean; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [about, setAbout] = useState("");
  const [website, setWebsite] = useState("");
  const [industry, setIndustry] = useState("");
  const [size, setSize] = useState("");
  const [currentLogo, setCurrentLogo] = useState("");
  const [newLogo, setNewLogo] = useState<{ uri: string; mimeType: string | null } | null>(null);
  const [removeLogo, setRemoveLogo] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!visible) return;
    setError("");
    setNewLogo(null);
    setRemoveLogo(false);
    setLoading(true);
    getMyEmployerProfileMobile()
      .then((p) => {
        setName(p?.name ?? "");
        setAbout(p?.about ?? "");
        setWebsite(p?.website ?? "");
        setIndustry(p?.industry ?? "");
        setSize(p?.size ?? "");
        setCurrentLogo(p?.logo_url ?? "");
      })
      .catch(() => undefined)
      .finally(() => setLoading(false));
  }, [visible]);

  const shownLogo = newLogo?.uri ?? (removeLogo ? "" : currentLogo);

  async function chooseLogo() {
    setError("");
    try {
      const picked = await pickPhoto("library");
      if (picked) {
        setNewLogo(picked);
        setRemoveLogo(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("careers.postFailed"));
    }
  }

  async function save() {
    if (!name.trim()) {
      setError(t("careers.company.nameRequired"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      await saveMyEmployerProfileMobile(
        { name: name.trim(), about: about.trim(), website: website.trim(), industry: industry.trim(), size: size.trim() },
        newLogo,
        removeLogo && !newLogo,
      );
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("careers.postFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.heading}>{t("careers.company.title")}</Text>
        <Text style={styles.note}>{t("careers.company.hint")}</Text>
        {loading ? <ActivityIndicator color="#0F172A" /> : null}

        <View style={styles.logoRow}>
          <View style={styles.logoBox}>{shownLogo ? <Image source={{ uri: shownLogo }} style={styles.logo} /> : <Text style={styles.logoPlaceholder}>🏢</Text>}</View>
          <View style={{ gap: 6 }}>
            <TouchableOpacity style={styles.secondaryBtn} onPress={() => void chooseLogo()}>
              <Text style={styles.secondaryText}>{shownLogo ? t("careers.company.changeLogo") : t("careers.company.addLogo")}</Text>
            </TouchableOpacity>
            {shownLogo ? (
              <TouchableOpacity
                style={styles.secondaryBtn}
                onPress={() => {
                  setNewLogo(null);
                  setRemoveLogo(true);
                }}
              >
                <Text style={[styles.secondaryText, { color: "#B91C1C" }]}>{t("careers.company.removeLogo")}</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        </View>

        <Text style={styles.label}>{t("careers.company.name")}</Text>
        <TextInput style={styles.input} value={name} onChangeText={setName} maxLength={150} />
        <Text style={styles.label}>{t("careers.company.about")}</Text>
        <TextInput style={[styles.input, styles.multiline]} value={about} onChangeText={setAbout} multiline maxLength={2000} />
        <Text style={styles.label}>{t("careers.company.website")}</Text>
        <TextInput style={styles.input} value={website} onChangeText={setWebsite} autoCapitalize="none" keyboardType="url" />
        <Text style={styles.label}>{t("careers.company.industry")}</Text>
        <TextInput style={styles.input} value={industry} onChangeText={setIndustry} maxLength={100} />
        <Text style={styles.label}>{t("careers.company.size")}</Text>
        <TextInput style={styles.input} value={size} onChangeText={setSize} maxLength={30} />

        {error !== "" && <Text style={styles.error}>{error}</Text>}

        <View style={styles.row}>
          <TouchableOpacity style={[styles.primaryBtn, busy && { opacity: 0.5 }]} disabled={busy} onPress={() => void save()}>
            {busy ? <ActivityIndicator color="#FCD34D" /> : <Text style={styles.primaryText}>{t("careers.company.save")}</Text>}
          </TouchableOpacity>
          <TouchableOpacity style={styles.secondaryBtn} onPress={onClose}>
            <Text style={styles.secondaryText}>{t("common.cancel")}</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#FFFFFF" },
  content: { padding: 18, paddingTop: 48, paddingBottom: 48 },
  heading: { fontSize: 20, fontWeight: "900", color: "#0F172A" },
  note: { fontSize: 12, color: "#64748B", marginTop: 2, marginBottom: 12 },
  logoRow: { flexDirection: "row", alignItems: "center", gap: 14, marginBottom: 4 },
  logoBox: { width: 76, height: 76, borderRadius: 16, backgroundColor: "#F1F5F9", borderWidth: 1, borderColor: "#E2E8F0", alignItems: "center", justifyContent: "center", overflow: "hidden" },
  logo: { width: 76, height: 76 },
  logoPlaceholder: { fontSize: 28 },
  label: { fontSize: 11, fontWeight: "800", color: "#475569", textTransform: "uppercase", marginTop: 12, marginBottom: 4 },
  input: { borderWidth: 1, borderColor: "#CBD5E1", borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14, color: "#0F172A" },
  multiline: { minHeight: 80, textAlignVertical: "top" },
  error: { color: "#B91C1C", fontSize: 13, fontWeight: "600", marginTop: 12 },
  row: { flexDirection: "row", gap: 8, marginTop: 16, flexWrap: "wrap" },
  primaryBtn: { backgroundColor: "#0F172A", borderRadius: 999, paddingHorizontal: 22, paddingVertical: 11, minWidth: 110, alignItems: "center" },
  primaryText: { color: "#FCD34D", fontWeight: "800", fontSize: 14 },
  secondaryBtn: { borderWidth: 1, borderColor: "#CBD5E1", borderRadius: 999, paddingHorizontal: 16, paddingVertical: 9 },
  secondaryText: { color: "#334155", fontWeight: "700", fontSize: 13 },
});
