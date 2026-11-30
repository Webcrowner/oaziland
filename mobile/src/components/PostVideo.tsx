import { useVideoPlayer, VideoView } from "expo-video";
import { StyleSheet } from "react-native";

/** A video played right in place with the player's own controls. */
export default function PostVideo({ uri, style }: { uri: string; style?: object }) {
  const player = useVideoPlayer(uri);
  return <VideoView player={player} style={[styles.video, style]} nativeControls contentFit="contain" />;
}

const styles = StyleSheet.create({
  video: { height: 260, width: "100%", borderRadius: 8, marginBottom: 10, backgroundColor: "#000" },
});
