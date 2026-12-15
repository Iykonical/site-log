import { Image } from "expo-image";
import { usePhotoSource } from "./lib/photo-source";
import type { PhotoRow } from "./sync/types";
import { colors } from "./ui";

// A photo taken on this phone shows from its local file (works offline); others load
// from the server.
export function Thumb({ photo, size = 96 }: { photo: PhotoRow; size?: number }) {
  const style = { width: size, height: size, borderRadius: 8, backgroundColor: colors.border };
  if (photo.localUri) {
    return <Image source={{ uri: photo.localUri }} style={style} contentFit="cover" accessibilityLabel="Site photo" />;
  }
  return <ServerThumb photoId={photo.id} style={style} />;
}

function ServerThumb({ photoId, style }: { photoId: string; style: object }) {
  const source = usePhotoSource(photoId);
  return <Image source={source} style={style} contentFit="cover" transition={150} accessibilityLabel="Site photo" />;
}
