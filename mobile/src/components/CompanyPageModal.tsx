import { useEffect, useState } from "react";
import { ActivityIndicator, Image, Linking, Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { getPublicEmployerMobile, type MobilePublicEmployer } from "../lib/api";
import { useI18n } from "../i18n";
import ShareLinkModal from "./ShareLinkModal";

/** A company's public page: who they are and the jobs they have open. Tapping a job closes the page and shows it. */
export default function CompanyPageModal({
  employerId,
  onClose,
  onOpenJob,
}: {
  employerId: string | null;
  onClose: () => void;
  onOpenJob: (jobId: string) => void;
}) {
  const { t } = useI18n();
  const [company, setCompany] = useState<MobilePublicEmployer | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "missing">("loading");
  const [shareOpen, setShareOpen] = useState(false);

  useEffect(() => {
    if (!employerId) return;
    let live = true;
    setState("loading");
    setCompany(null);
    getPublicEmployerMobile(employerId)
      .then((c) => {
        if (!live) return;
        setCompany(c);
        setState(c ? "ready" : "missing");
      })
      .catch(() => live && setState("missing"));
    return () => {
      live = false;
    };
  }, [employerId]);

  return (
    <Modal visible={employerId !== null} animationType="slide" onRequestClose={onClose}>
      <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
        {state === "loading" ? <ActivityIndicator color="#0F172A" size="large" style={{ marginTop: 40 }} /> : null}
        {state === "missing" ? <Text style={styles.empty}>{t("careers.company.notFound")}</Text> : null}
        {company ? (
          <>
            <View style={styles.head}>
              <View style={styles.logoBox}>
                {company.logo_url ? <Image source={{ uri: company.logo_url }} style={styles.logo} /> : <Text style={{ fontSize: 30 }}>🏢</Text>}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.name}>{company.name}</Text>
                <Text style={styles.meta}>{[company.industry, company.size].filter(Boolean).join(" · ")}</Text>
                {company.website ? (
                  <TouchableOpacity onPress={() => void Linking.openURL(company.website)}>
                    <Text style={styles.link}>{company.website}</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            </View>
            {company.about ? <Text style={styles.about}>{company.about}</Text> : null}
            <TouchableOpacity style={styles.close} onPress={() => setShareOpen(true)}>
              <Text style={styles.closeText}>{t("share.button")}</Text>
            </TouchableOpacity>
            <ShareLinkModal visible={shareOpen} onClose={() => setShareOpen(false)} webPath={`/companies/${company.id}`} title={company.name} />

            <Text style={styles.section}>{t("careers.company.openJobs", { count: company.jobs.length })}</Text>
            {company.jobs.length === 0 ? <Text style={styles.meta}>{t("careers.company.noJobs")}</Text> : null}
            {company.jobs.map((job) => (
              <TouchableOpacity key={job.id} style={styles.job} onPress={() => onOpenJob(job.id)}>
                <Text style={styles.jobTitle}>{job.title}</Text>
                <Text style={styles.meta}>{job.quarter_name ? (job.city_name ? `${job.quarter_name}, ${job.city_name}` : job.quarter_name) : "Cameroon"}</Text>
              </TouchableOpacity>
            ))}
          </>
        ) : null}
        <TouchableOpacity style={styles.close} onPress={onClose}>
          <Text style={styles.closeText}>{t("careers.company.close")}</Text>
        </TouchableOpacity>
      </ScrollView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#F4F2EE" },
  content: { padding: 18, paddingTop: 48, paddingBottom: 48 },
  head: { flexDirection: "row", alignItems: "center", gap: 14 },
  logoBox: { width: 76, height: 76, borderRadius: 16, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#E2E8F0", alignItems: "center", justifyContent: "center", overflow: "hidden" },
  logo: { width: 76, height: 76 },
  name: { fontSize: 20, fontWeight: "900", color: "#0F172A" },
  meta: { fontSize: 12, color: "#64748B", marginTop: 2 },
  link: { fontSize: 13, fontWeight: "700", color: "#075985", marginTop: 4 },
  about: { fontSize: 14, color: "#334155", lineHeight: 20, marginTop: 14 },
  section: { fontSize: 16, fontWeight: "800", color: "#0F172A", marginTop: 22, marginBottom: 8 },
  job: { backgroundColor: "#FFFFFF", borderRadius: 12, borderWidth: 1, borderColor: "#E2E8F0", padding: 14, marginBottom: 8 },
  jobTitle: { fontSize: 15, fontWeight: "800", color: "#0C4A6E" },
  empty: { textAlign: "center", color: "#64748B", marginTop: 40, fontSize: 14 },
  close: { alignSelf: "center", marginTop: 18, paddingHorizontal: 20, paddingVertical: 10, borderRadius: 999, borderWidth: 1, borderColor: "#CBD5E1" },
  closeText: { color: "#334155", fontWeight: "700" },
});
