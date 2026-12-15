import type { ImageSource } from "expo-image";
import { currentAccessToken } from "./api";
import { API_URL } from "./config";

// Photos need the access token. expo-image sends headers on phones; the cache key is
// the photo id, so a new token doesn't download the same photo again.
export function usePhotoSource(photoId: string): ImageSource | null {
  return {
    uri: `${API_URL}/api/photos/${photoId}`,
    headers: { Authorization: `Bearer ${currentAccessToken() ?? ""}` },
    cacheKey: photoId,
  };
}
