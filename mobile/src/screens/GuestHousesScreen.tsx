import { useState, useEffect } from "react";
import { View, Text, FlatList, StyleSheet, ActivityIndicator, TouchableOpacity, Image } from "react-native";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { searchGuestHouses, GuestHouse } from "../lib/api";
import type { RootStackParamList } from "../navigation/AppNavigator";
import { useI18n } from "../i18n";
import { cheapestRate } from "../lib/roomBooking";

export default function GuestHousesScreen() {
  const { t } = useI18n();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [guestHouses, setGuestHouses] = useState<GuestHouse[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    searchGuestHouses()
      .then((data) => setGuestHouses(data.results))
      .catch(() => setGuestHouses([]))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color="#1B2A4A" size="large" />
      </View>
    );
  }

  return (
    <FlatList
      data={guestHouses}
      keyExtractor={(item) => item.id}
      contentContainerStyle={styles.list}
      ListHeaderComponent={
        <View>
          <TouchableOpacity style={styles.listButton} onPress={() => navigation.navigate("ListStay", { kind: "guestHouse" })}>
            <Text style={styles.listButtonText}>{t("stay.listButton.guestHouse")}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.manageButton} onPress={() => navigation.navigate("ManageStay", { kind: "guestHouse" })}>
            <Text style={styles.manageButtonText}>{t("manage.button")}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.staysButton} onPress={() => navigation.navigate("Stays")}>
            <Text style={styles.staysButtonText}>My stays</Text>
          </TouchableOpacity>
        </View>
      }
      ListEmptyComponent={<Text style={styles.empty}>No guest houses are listed yet.</Text>}
      renderItem={({ item }) => {
        const rooms = item.room_types ?? [];
        const from = cheapestRate(rooms);
        const photo = item.photos?.find((p) => p.media_type === "PHOTO");
        return (
          <TouchableOpacity
            style={styles.card}
            disabled={rooms.length === 0}
            onPress={() => navigation.navigate("PlaceRooms", { endpoint: "guest-houses", placeId: item.id })}
          >
            {photo ? (
              <Image source={{ uri: photo.url }} style={styles.cardImage} />
            ) : (
              <View style={styles.imagePlaceholder}>
                <Text style={styles.imagePlaceholderText}>No photo yet</Text>
              </View>
            )}
            <View style={styles.cardBody}>
              {item.name ? <Text style={styles.name}>{item.name}</Text> : null}
              <Text style={styles.location}>{item.quarter_name}</Text>
              {item.is_coastal_leisure ? <Text style={styles.badge}>COASTAL LEISURE</Text> : null}
              {from !== null ? <Text style={styles.price}>{t("room.from", { price: from.toLocaleString() })}</Text> : null}
              {rooms.length > 0 ? <Text style={styles.seeRooms}>{t("room.seeRooms")}</Text> : null}
            </View>
          </TouchableOpacity>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  centered: { flex: 1, justifyContent: "center", alignItems: "center" },
  list: { padding: 16 },
  staysButton: { backgroundColor: "#1B2A4A", borderRadius: 8, paddingVertical: 12, alignItems: "center", marginBottom: 16 },
  listButton: { backgroundColor: "#C9A227", borderRadius: 8, paddingVertical: 12, alignItems: "center", marginBottom: 12 },
  listButtonText: { color: "#1B2A4A", fontWeight: "700" },
  manageButton: { borderWidth: 1, borderColor: "#1B2A4A", borderRadius: 8, paddingVertical: 10, alignItems: "center", marginBottom: 12 },
  manageButtonText: { color: "#1B2A4A", fontWeight: "700" },
  staysButtonText: { color: "#fff", fontWeight: "700" },
  empty: { textAlign: "center", color: "#6B7280", marginTop: 40 },
  card: { backgroundColor: "#fff", borderRadius: 10, marginBottom: 16, overflow: "hidden", borderWidth: 1, borderColor: "#E5E7EB" },
  imagePlaceholder: { height: 140, backgroundColor: "#E5E7EB", justifyContent: "center", alignItems: "center" },
  cardImage: { height: 140, width: "100%" },
  name: { fontSize: 16, fontWeight: "700", color: "#1B2A4A", marginBottom: 2 },
  price: { fontSize: 16, fontWeight: "bold", color: "#1B2A4A", marginTop: 6 },
  seeRooms: { marginTop: 8, fontSize: 12, fontWeight: "700", color: "#B45309" },
  imagePlaceholderText: { color: "#4B5563" },
  cardBody: { padding: 12 },
  location: { fontSize: 14, color: "#6B7280", marginBottom: 6 },
  badge: { fontSize: 11, fontWeight: "700", color: "#fff", backgroundColor: "#1B2A4A", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 4, alignSelf: "flex-start" },
});
