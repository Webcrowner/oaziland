import { useState } from "react";
import { ActivityIndicator, Alert, Text, TextInput, TouchableOpacity, View } from "react-native";
import {
  emptyHostelRoomForm, hostelRoomPayload, UNIT_TYPES, validateHostelRoomForm, type HostelRoomForm,
} from "../../lib/hostelOwner";
import { Chip, Field, styles, type TabProps } from "./shared";

/** The physical rooms (and their beds) students are placed in. A room under a room type takes that type's layout. */
export default function HostelRoomsTab({ board, busy, act, fail, t }: TabProps) {
  const [form, setForm] = useState<HostelRoomForm>(emptyHostelRoomForm());
  const set = (patch: Partial<HostelRoomForm>) => setForm((f) => ({ ...f, ...patch }));
  const typeName = (id: string | null) => board.room_types.find((rt) => rt.id === id)?.name;

  function save() {
    const problem = validateHostelRoomForm(form, t);
    if (problem) return fail(problem);
    void act("rooms", hostelRoomPayload(form), t("hostelOwn.added"), () => set({ code: "" }));
  }

  return (
    <View>
      <Text style={styles.hint}>{t("hostelOwn.rooms.intro")}</Text>

      <Field label={`${t("hostelOwn.rooms.code")} *`}>
        <TextInput style={styles.input} value={form.code} onChangeText={(v) => set({ code: v })} maxLength={50} autoCapitalize="characters" placeholder={t("hostelOwn.rooms.codePlaceholder")} />
      </Field>
      {board.room_types.length > 0 && (
        <Field label={t("hostelOwn.rooms.type")}>
          <View style={styles.chips}>
            <Chip label={t("hostelOwn.rooms.noType")} on={form.roomTypeId === ""} onPress={() => set({ roomTypeId: "" })} />
            {board.room_types.map((rt) => <Chip key={rt.id} label={rt.name} on={form.roomTypeId === rt.id} onPress={() => set({ roomTypeId: rt.id })} />)}
          </View>
        </Field>
      )}
      {!form.roomTypeId && (
        <>
          <Field label={t("hostelOwn.types.kind")}>
            <View style={styles.chips}>{UNIT_TYPES.map((u) => <Chip key={u} label={t(`hostelOwn.unit.${u}`)} on={form.unitType === u} onPress={() => set({ unitType: u })} />)}</View>
          </Field>
          <Field label={t("hostelOwn.types.letAs")}>
            <View style={styles.chips}>
              <Chip label={t("hostelOwn.types.perBed")} on={form.occupancy === "PER_BED"} onPress={() => set({ occupancy: "PER_BED" })} />
              <Chip label={t("hostelOwn.types.perUnit")} on={form.occupancy === "PER_UNIT"} onPress={() => set({ occupancy: "PER_UNIT" })} />
            </View>
          </Field>
          {form.occupancy === "PER_BED" && (
            <Field label={t("hostelOwn.types.beds")}><TextInput style={styles.input} value={form.beds} onChangeText={(v) => set({ beds: v })} keyboardType="number-pad" /></Field>
          )}
        </>
      )}
      <TouchableOpacity style={[styles.primary, busy && styles.disabled]} disabled={busy} onPress={save}>
        {busy ? <ActivityIndicator color="#1B2A4A" /> : <Text style={styles.primaryText}>{t("hostelOwn.rooms.add")}</Text>}
      </TouchableOpacity>

      {board.rooms.length === 0 ? <Text style={styles.hint}>{t("hostelOwn.rooms.none")}</Text> : null}
      {board.rooms.map((room) => (
        <View key={room.id} style={styles.card}>
          <Text style={styles.cardTitle}>
            {room.room_code} <Text style={styles.meta}>· {typeName(room.room_type) ?? t(`hostelOwn.unit.${room.unit_type}` as "hostelOwn.unit.STUDIO")}</Text>
          </Text>
          {room.places.map((place, i) => (
            <View key={i} style={styles.placeRow}>
              <Text style={styles.placeText}>{place.bed !== null ? t("hostelOwn.rooms.bed", { n: place.bed }) : t("hostelOwn.rooms.whole")}</Text>
              {place.allocation ? <Text style={styles.placeName}>{place.allocation.student?.name}</Text> : <Text style={styles.placeFree}>{t("hostelOwn.rooms.free")}</Text>}
            </View>
          ))}
          {!room.has_history && (
            <View style={styles.actions}>
              <TouchableOpacity
                disabled={busy}
                onPress={() => Alert.alert(t("hostelOwn.confirmDelete", { name: room.room_code }), undefined, [
                  { text: t("hostelOwn.cancel"), style: "cancel" },
                  { text: t("hostelOwn.confirmYes"), style: "destructive", onPress: () => void act("delete-room", { unit: room.id }, t("hostelOwn.removed")) },
                ])}
              >
                <Text style={styles.linkDanger}>{t("hostelOwn.rooms.deleteRoom")}</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      ))}
    </View>
  );
}
