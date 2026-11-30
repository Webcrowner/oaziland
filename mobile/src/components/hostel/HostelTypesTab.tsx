import { useState } from "react";
import { ActivityIndicator, Alert, Image, ScrollView, Text, TextInput, TouchableOpacity, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { uploadMediaFile, type HostelOwnerRoomType } from "../../lib/api";
import {
  emptyHostelTypeForm, hostelTypeFormFrom, hostelTypePayload, PERIODS, UNIT_TYPES, validateHostelTypeForm, type HostelTypeForm,
} from "../../lib/hostelOwner";
import { Chip, Check, Field, styles, type TabProps } from "./shared";

const xaf = (value: string | number) => Number(value).toLocaleString();

/** Each kind of room students book: its price, photos and details. Rooms are added under a type in the Rooms tab. */
export default function HostelTypesTab({ board, busy, act, fail, t }: TabProps) {
  const [form, setForm] = useState<HostelTypeForm>(emptyHostelTypeForm());
  const [editingId, setEditingId] = useState<string | null>(null);
  const set = (patch: Partial<HostelTypeForm>) => setForm((f) => ({ ...f, ...patch }));
  const reset = () => { setEditingId(null); setForm(emptyHostelTypeForm()); };

  async function addPhoto(rt: HostelOwnerRoomType) {
    try {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== "granted") return;
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.7 });
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      const uploaded = await uploadMediaFile(asset.uri, asset.mimeType || "image/jpeg", "student-hostels");
      await act("room-type-photos", { room_type: rt.id, url: uploaded.url }, t("hostelOwn.added"));
    } catch {
      fail(t("hostelOwn.failed"));
    }
  }

  function save() {
    const problem = validateHostelTypeForm(form, t);
    if (problem) return fail(problem);
    void act("room-types", hostelTypePayload(form, editingId), editingId ? t("hostelOwn.saved") : t("hostelOwn.added"), reset);
  }

  return (
    <View>
      <Text style={styles.hint}>{t("hostelOwn.types.intro")}</Text>
      {board.room_types.length === 0 && <Text style={styles.warn}>{t("hostelOwn.types.none")}</Text>}
      {board.room_types.map((rt) => (
        <View key={rt.id} style={[styles.card, !rt.is_active && styles.cardMuted]}>
          <Text style={styles.cardTitle}>{rt.name}</Text>
          <Text style={styles.price}>
            {t(`hostelOwn.price.${rt.price_period}`, { price: xaf(rt.price_xaf) })}{rt.occupancy_model === "PER_BED" ? ` · ${t("hostelOwn.types.perBed")}` : ""}
          </Text>
          <Text style={styles.meta}>
            {t(`hostelOwn.unit.${rt.unit_type}` as "hostelOwn.unit.STUDIO")} · {t("hostelOwn.types.beds.short", { count: rt.beds_per_room })} · {t("hostelOwn.types.places", { available: rt.available_places, total: rt.total_places })}
          </Text>
          <Text style={styles.meta}>{rt.rooms.length > 0 ? t("hostelOwn.types.rooms", { rooms: rt.rooms.join(", ") }) : t("hostelOwn.types.noRooms")}</Text>
          {!rt.is_active && <Text style={styles.metaStrong}>{t("hostelOwn.types.hidden")}</Text>}
          <View style={styles.actions}>
            <TouchableOpacity disabled={busy} onPress={() => { setEditingId(rt.id); setForm(hostelTypeFormFrom(rt)); }}><Text style={styles.link}>{t("hostelOwn.edit")}</Text></TouchableOpacity>
            <TouchableOpacity disabled={busy} onPress={() => act("room-type-visibility", { room_type: rt.id, is_active: !rt.is_active }, t("hostelOwn.saved"))}>
              <Text style={styles.link}>{rt.is_active ? t("hostelOwn.hide") : t("hostelOwn.show")}</Text>
            </TouchableOpacity>
            {rt.rooms.length === 0 && (
              <TouchableOpacity
                disabled={busy}
                onPress={() => Alert.alert(t("hostelOwn.confirmDelete", { name: rt.name }), undefined, [
                  { text: t("hostelOwn.cancel"), style: "cancel" },
                  { text: t("hostelOwn.confirmYes"), style: "destructive", onPress: () => void act("delete-room-type", { room_type: rt.id }, t("hostelOwn.removed"), editingId === rt.id ? reset : undefined) },
                ])}
              >
                <Text style={styles.linkDanger}>{t("hostelOwn.delete")}</Text>
              </TouchableOpacity>
            )}
          </View>
          {rt.photos.length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 10 }}>
              {rt.photos.map((p) => (
                <View key={p.id} style={styles.thumbWrap}>
                  <Image source={{ uri: p.url }} style={styles.thumb} />
                  <TouchableOpacity style={styles.thumbX} disabled={busy} accessibilityLabel={t("hostelOwn.removePhoto")} onPress={() => act("room-type-photos", { room_type: rt.id, remove: p.id }, t("hostelOwn.removed"))}>
                    <Text style={styles.thumbXText}>×</Text>
                  </TouchableOpacity>
                </View>
              ))}
            </ScrollView>
          )}
          <TouchableOpacity style={styles.outline} disabled={busy} onPress={() => addPhoto(rt)}><Text style={styles.outlineText}>{t("hostelOwn.addPhotos")}</Text></TouchableOpacity>
        </View>
      ))}

      <Text style={styles.section}>{editingId ? t("hostelOwn.types.edit") : t("hostelOwn.types.create")}</Text>
      <Field label={`${t("hostelOwn.types.name")} *`}>
        <TextInput style={styles.input} value={form.name} onChangeText={(v) => set({ name: v })} maxLength={120} placeholder={t("hostelOwn.types.namePlaceholder")} />
      </Field>
      <Field label={t("hostelOwn.types.kind")}>
        <View style={styles.chips}>{UNIT_TYPES.map((u) => <Chip key={u} label={t(`hostelOwn.unit.${u}`)} on={form.unitType === u} onPress={() => set({ unitType: u })} />)}</View>
      </Field>
      <Field label={t("hostelOwn.types.letAs")}>
        <View style={styles.chips}>
          <Chip label={t("hostelOwn.types.perUnit")} on={form.occupancy === "PER_UNIT"} onPress={() => set({ occupancy: "PER_UNIT" })} />
          <Chip label={t("hostelOwn.types.perBed")} on={form.occupancy === "PER_BED"} onPress={() => set({ occupancy: "PER_BED" })} />
        </View>
      </Field>
      {form.occupancy === "PER_BED" && (
        <Field label={t("hostelOwn.types.beds")}><TextInput style={styles.input} value={form.beds} onChangeText={(v) => set({ beds: v })} keyboardType="number-pad" /></Field>
      )}
      <Field label={`${form.occupancy === "PER_BED" ? t("hostelOwn.types.pricePerBed") : t("hostelOwn.types.price")} *`}>
        <TextInput style={styles.input} value={form.price} onChangeText={(v) => set({ price: v })} keyboardType="number-pad" />
      </Field>
      <Field label={t("hostelOwn.types.period")}>
        <View style={styles.chips}>{PERIODS.map((p) => <Chip key={p} label={t(`hostelOwn.period.${p}`)} on={form.period === p} onPress={() => set({ period: p })} />)}</View>
      </Field>
      <Field label={t("hostelOwn.types.size")}><TextInput style={styles.input} value={form.size} onChangeText={(v) => set({ size: v })} keyboardType="decimal-pad" /></Field>
      <Check label={t("hostelOwn.types.bathroom")} on={form.privateBathroom} onPress={() => set({ privateBathroom: !form.privateBathroom })} />
      <Check label={t("hostelOwn.types.furnished")} on={form.furnished} onPress={() => set({ furnished: !form.furnished })} />
      <Field label={t("hostelOwn.types.description")}>
        <TextInput style={[styles.input, styles.multiline]} value={form.description} onChangeText={(v) => set({ description: v })} multiline maxLength={2000} />
      </Field>
      <TouchableOpacity style={[styles.primary, busy && styles.disabled]} disabled={busy} onPress={save}>
        {busy ? <ActivityIndicator color="#1B2A4A" /> : <Text style={styles.primaryText}>{editingId ? t("hostelOwn.save") : t("hostelOwn.add")}</Text>}
      </TouchableOpacity>
      {editingId ? <TouchableOpacity onPress={reset}><Text style={styles.cancel}>{t("hostelOwn.cancel")}</Text></TouchableOpacity> : null}
    </View>
  );
}
