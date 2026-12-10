import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, Linking, ScrollView, Share, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import type { RootStackParamList } from "../navigation/AppNavigator";
import PostVideo from "../components/PostVideo";
import {
  API_BASE_URL, completeCourseLesson, dropTraining, getCourseOutline, submitCourseQuiz,
  type CourseOutline, type CourseOutlineLesson, type QuizResult,
} from "../lib/api";
import { useI18n } from "../i18n";

type Props = NativeStackScreenProps<RootStackParamList, "Course">;

const SITE = "https://oaziland.com";

/**
 * The course player: progress, the syllabus, readings, videos, PDFs and quizzes, and the certificate once the course
 * is finished. Hand-in assignments (a PDF upload, peer review) stay on the website and link there.
 */
export default function CourseScreen({ route, navigation }: Props) {
  const { enrollmentId } = route.params;
  const { t, language } = useI18n();
  const [outline, setOutline] = useState<CourseOutline | null>(null);
  const [error, setError] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await getCourseOutline(enrollmentId);
      setOutline(data);
      setError("");
      setOpenId((current) => current ?? data.modules.flatMap((m) => m.lessons).find((l) => !l.completed)?.id ?? null);
    } catch (e) {
      setError((e as Error).message || t("learn.error"));
    }
  }, [enrollmentId, t]);

  useEffect(() => { void load(); }, [load]);

  if (error) {
    return (
      <View style={styles.centered}>
        <Text style={styles.errorText}>{error}</Text>
        <TouchableOpacity style={styles.primary} onPress={() => void load()}><Text style={styles.primaryText}>{t("learn.retry")}</Text></TouchableOpacity>
      </View>
    );
  }
  if (!outline) return <ActivityIndicator style={{ marginTop: 60 }} color="#1B2A4A" size="large" />;

  const web = `${SITE}/${language}`;
  const code = outline.certificate_code;

  function confirmDrop() {
    Alert.alert(t("learn.drop"), t("learn.dropConfirm"), [
      { text: t("learn.cancel"), style: "cancel" },
      { text: t("learn.drop"), style: "destructive", onPress: () => void dropTraining(enrollmentId).then(() => navigation.goBack()).catch((e: Error) => setError(e.message || t("learn.error"))) },
    ]);
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>{outline.program.title}</Text>
      <View style={styles.bar}><View style={[styles.barFill, { width: `${outline.progress.percent}%` }]} /></View>
      <Text style={styles.meta}>{t("learn.progress", { done: outline.progress.done, total: outline.progress.total })}</Text>
      {outline.overdue_modules > 0 && <Text style={styles.overdue}>{t("learn.overdue")}</Text>}

      {!!code && (
        <View style={styles.certBox}>
          <Text style={styles.certTitle}>🎓 {t("learn.cert.title")}</Text>
          <View style={styles.row}>
            <TouchableOpacity style={styles.secondary} onPress={() => void Share.share({ message: t("learn.cert.shareMessage", { title: outline.program.title, link: `${web}/certificates/${code}` }) })}>
              <Text style={styles.secondaryText}>{t("learn.cert.share")}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.secondary} onPress={() => void Linking.openURL(`${API_BASE_URL}/api/certificates/${code}/pdf/?lang=${language}`)}>
              <Text style={styles.secondaryText}>{t("learn.cert.pdf")}</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {outline.modules.map((module) => (
        <View key={module.id} style={styles.module}>
          <Text style={styles.moduleTitle}>{module.title}</Text>
          {module.lessons.map((lesson) => (
            <View key={lesson.id} style={styles.lesson}>
              <TouchableOpacity style={styles.lessonHead} onPress={() => setOpenId(openId === lesson.id ? null : lesson.id)} accessibilityState={{ expanded: openId === lesson.id }}>
                <Text style={styles.check}>{lesson.completed ? "✓" : "○"}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={styles.lessonTitle}>{lesson.title}</Text>
                  <Text style={styles.meta}>{t(`learn.kind.${lesson.kind}`)}</Text>
                </View>
              </TouchableOpacity>
              {openId === lesson.id && (
                <LessonBody
                  lesson={lesson} enrollmentId={enrollmentId} programId={outline.program.id} webBase={web}
                  onChanged={load} onError={setError}
                />
              )}
            </View>
          ))}
        </View>
      ))}

      {outline.status !== "COMPLETED" && (
        <TouchableOpacity style={styles.drop} onPress={confirmDrop}><Text style={styles.dropText}>{t("learn.drop")}</Text></TouchableOpacity>
      )}
    </ScrollView>
  );
}

function LessonBody({ lesson, enrollmentId, programId, webBase, onChanged, onError }: {
  lesson: CourseOutlineLesson; enrollmentId: string; programId: string; webBase: string;
  onChanged: () => Promise<void>; onError: (message: string) => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);

  async function markDone() {
    setBusy(true);
    try {
      await completeCourseLesson(enrollmentId, lesson.id);
      await onChanged();
    } catch (e) {
      onError((e as Error).message || t("learn.error"));
    } finally {
      setBusy(false);
    }
  }

  const doneButton = lesson.completed
    ? <Text style={styles.done}>{t("learn.lesson.done")}</Text>
    : (
      <TouchableOpacity style={[styles.primary, busy && styles.disabled]} disabled={busy} onPress={markDone}>
        {busy ? <ActivityIndicator color="#1B2A4A" /> : <Text style={styles.primaryText}>{t("learn.lesson.complete")}</Text>}
      </TouchableOpacity>
    );

  if (lesson.kind === "QUIZ") return <QuizBody lesson={lesson} enrollmentId={enrollmentId} onChanged={onChanged} />;

  if (lesson.kind === "ASSIGNMENT") {
    return (
      <View style={styles.body}>
        {lesson.submission && <Text style={styles.meta}>{t(`learn.assignment.${lesson.submission.status}`)}</Text>}
        {!!lesson.submission?.feedback && <Text style={styles.text}>{lesson.submission.feedback}</Text>}
        <Text style={styles.text}>{t("learn.assignment.web")}</Text>
        <TouchableOpacity style={styles.secondary} onPress={() => void Linking.openURL(`${webBase}/trainings/${programId}/learn`)}>
          <Text style={styles.secondaryText}>{t("learn.openWeb")}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.body}>
      {lesson.kind === "TEXT" && <Text style={styles.text}>{lesson.content_text}</Text>}
      {lesson.kind === "VIDEO" && (
        lesson.video_file_url
          ? <PostVideo uri={lesson.video_file_url} />
          : !!lesson.video_url && (
            <TouchableOpacity style={styles.secondary} onPress={() => void Linking.openURL(lesson.video_url)}>
              <Text style={styles.secondaryText}>{t("learn.lesson.watch")}</Text>
            </TouchableOpacity>
          )
      )}
      {lesson.kind === "PDF" && !!lesson.pdf_url && (
        <TouchableOpacity style={styles.secondary} onPress={() => void Linking.openURL(lesson.pdf_url)}>
          <Text style={styles.secondaryText}>{t("learn.lesson.openPdf")}</Text>
        </TouchableOpacity>
      )}
      {lesson.kind !== "TEXT" && !!lesson.content_text && <Text style={styles.text}>{lesson.content_text}</Text>}
      {doneButton}
    </View>
  );
}

function QuizBody({ lesson, enrollmentId, onChanged }: { lesson: CourseOutlineLesson; enrollmentId: string; onChanged: () => Promise<void> }) {
  const { t, language } = useI18n();
  const questions = lesson.questions ?? [];
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [result, setResult] = useState<QuizResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const ready = questions.length > 0 && questions.every((q) => (answers[q.id] ?? []).some((a) => a.trim() !== ""));
  const attemptsLeft = result ? result.attempts_left : lesson.attempts_left ?? 0;
  const retryAt = result ? result.retry_at : lesson.retry_at;
  const wrong = new Set(result && !result.passed ? result.results.filter((r) => !r.correct).map((r) => r.question) : []);

  function toggle(questionId: string, choiceId: string, multiple: boolean) {
    setAnswers((prev) => {
      const current = prev[questionId] ?? [];
      const next = multiple ? (current.includes(choiceId) ? current.filter((c) => c !== choiceId) : [...current, choiceId]) : [choiceId];
      return { ...prev, [questionId]: next };
    });
  }

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const graded = await submitCourseQuiz(enrollmentId, lesson.id, answers);
      setResult(graded);
      if (graded.passed) await onChanged();
    } catch (e) {
      setError((e as Error).message || t("learn.error"));
    } finally {
      setBusy(false);
    }
  }

  if (lesson.completed || result?.passed) {
    return <View style={styles.body}><Text style={styles.done}>{t("learn.quiz.passed", { score: result?.score_percent ?? lesson.best_score_percent ?? 100 })}</Text></View>;
  }

  return (
    <View style={styles.body}>
      {lesson.best_score_percent != null && <Text style={styles.meta}>{t("learn.quiz.best", { score: lesson.best_score_percent })}</Text>}
      {result && !result.passed && <Text style={styles.error}>{t("learn.quiz.failed", { score: result.score_percent, pass: result.pass_mark_percent })}</Text>}
      {attemptsLeft <= 0 ? (
        <Text style={styles.meta}>{t("learn.quiz.locked", { when: retryAt ? new Date(retryAt).toLocaleString(language) : "—" })}</Text>
      ) : (
        <>
          <Text style={styles.meta}>{t("learn.quiz.attemptsLeft", { count: attemptsLeft })}</Text>
          {questions.map((q) => (
            <View key={q.id} style={styles.question}>
              <Text style={[styles.text, wrong.has(q.id) && styles.error]}>{q.text}</Text>
              {q.kind === "CHOICE" ? (
                <>
                  <Text style={styles.meta}>{t(q.multiple ? "learn.quiz.chooseAll" : "learn.quiz.chooseOne")}</Text>
                  {q.choices.map((choice) => {
                    const on = (answers[q.id] ?? []).includes(choice.id);
                    return (
                      <TouchableOpacity key={choice.id} style={[styles.choice, on && styles.choiceOn]} onPress={() => toggle(q.id, choice.id, q.multiple)} accessibilityRole={q.multiple ? "checkbox" : "radio"} accessibilityState={{ checked: on }}>
                        <Text style={styles.text}>{on ? (q.multiple ? "☑ " : "◉ ") : (q.multiple ? "☐ " : "○ ")}{choice.text}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </>
              ) : (
                <TextInput
                  style={styles.input} value={(answers[q.id] ?? [""])[0] ?? ""} maxLength={200} autoCapitalize="none"
                  keyboardType={q.kind === "NUMBER" ? "decimal-pad" : "default"} placeholder={t("learn.quiz.typeAnswer")}
                  accessibilityLabel={t("learn.quiz.typeAnswer")} onChangeText={(value) => setAnswers((prev) => ({ ...prev, [q.id]: [value] }))}
                />
              )}
            </View>
          ))}
          {!!error && <Text style={styles.error}>{error}</Text>}
          <TouchableOpacity style={[styles.primary, (!ready || busy) && styles.disabled]} disabled={!ready || busy} onPress={submit}>
            {busy ? <ActivityIndicator color="#1B2A4A" /> : <Text style={styles.primaryText}>{t(result ? "learn.quiz.retry" : "learn.quiz.submit")}</Text>}
          </TouchableOpacity>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, paddingBottom: 40 },
  centered: { flex: 1, justifyContent: "center", alignItems: "center", padding: 24 },
  errorText: { color: "#B91C1C", textAlign: "center", marginBottom: 12 },
  title: { fontSize: 18, fontWeight: "800", color: "#1B2A4A", marginBottom: 10 },
  bar: { height: 8, borderRadius: 4, backgroundColor: "#E5E7EB", overflow: "hidden", marginBottom: 4 },
  barFill: { height: 8, backgroundColor: "#16A34A" },
  meta: { fontSize: 12, color: "#6B7280" },
  overdue: { marginTop: 8, fontSize: 12, color: "#92400E", backgroundColor: "#FEF3C7", padding: 8, borderRadius: 6 },
  certBox: { marginTop: 14, backgroundColor: "#FFFBEB", borderWidth: 1, borderColor: "#FDE68A", borderRadius: 10, padding: 12 },
  certTitle: { fontSize: 14, fontWeight: "800", color: "#92400E", marginBottom: 8 },
  row: { flexDirection: "row", gap: 10 },
  module: { marginTop: 18 },
  moduleTitle: { fontSize: 14, fontWeight: "800", color: "#1B2A4A", marginBottom: 6 },
  lesson: { backgroundColor: "#fff", borderWidth: 1, borderColor: "#E5E7EB", borderRadius: 10, marginBottom: 8, overflow: "hidden" },
  lessonHead: { flexDirection: "row", alignItems: "center", gap: 10, padding: 12, minHeight: 48 },
  check: { fontSize: 16, color: "#16A34A", width: 20 },
  lessonTitle: { fontSize: 14, fontWeight: "600", color: "#111827" },
  body: { paddingHorizontal: 12, paddingBottom: 12, gap: 10 },
  text: { fontSize: 14, color: "#374151", lineHeight: 20 },
  done: { color: "#16A34A", fontWeight: "700", fontSize: 13 },
  primary: { backgroundColor: "#C9A227", borderRadius: 6, paddingVertical: 12, paddingHorizontal: 16, alignItems: "center" },
  primaryText: { color: "#1B2A4A", fontWeight: "700", fontSize: 13 },
  secondary: { borderWidth: 1, borderColor: "#1B2A4A", borderRadius: 6, paddingVertical: 11, paddingHorizontal: 14, alignItems: "center" },
  secondaryText: { color: "#1B2A4A", fontWeight: "700", fontSize: 13 },
  disabled: { opacity: 0.5 },
  question: { gap: 6 },
  choice: { borderWidth: 1, borderColor: "#D1D5DB", borderRadius: 8, padding: 12, minHeight: 44, justifyContent: "center" },
  choiceOn: { borderColor: "#1B2A4A", backgroundColor: "#EEF2FF" },
  input: { borderWidth: 1, borderColor: "#D1D5DB", borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
  error: { color: "#B91C1C", fontSize: 12 },
  drop: { marginTop: 24, alignItems: "center", padding: 12 },
  dropText: { color: "#B91C1C", fontWeight: "700", fontSize: 13 },
});
