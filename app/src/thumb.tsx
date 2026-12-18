import { Image, type ImageStyle } from "expo-image";
import type { StyleProp } from "react-native";
import { usePhotoSource } from "./lib/photo-source";
import { colors } from "./ui";

type PhotoRef = { id: string; localUri: string | null };

// A photo taken on this phone shows from its local file (works offline); others load
// from the server. A square of `size`, unless `style` sets the shape (e.g. a cover).
export function Thumb({ photo, size = 96, style }: { photo: PhotoRef; size?: number; style?: StyleProp<ImageStyle> }) {
  const shape = [{ width: size, height: size, borderRadius: 10, backgroundColor: colors.sunken }, style];
  if (photo.localUri) {
    return <Image source={{ uri: photo.localUri }} style={shape} contentFit="cover" accessibilityLabel="Site photo" />;
  }
  return <ServerThumb photoId={photo.id} style={shape} />;
}

function ServerThumb({ photoId, style }: { photoId: string; style: StyleProp<ImageStyle> }) {
  const source = usePhotoSource(photoId);
  return <Image source={source} style={style} contentFit="cover" transition={150} accessibilityLabel="Site photo" />;
}
