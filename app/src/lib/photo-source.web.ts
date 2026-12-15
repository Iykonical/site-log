import type { ImageSource } from "expo-image";
import { useEffect, useState } from "react";
import { freshAccessToken } from "./api";
import { API_URL } from "./config";

// Web build: expo-image can't send headers in a browser, so fetch the photo with the
// token and show it from a temporary object URL.
export function usePhotoSource(photoId: string): ImageSource | null {
  const [uri, setUri] = useState<string | null>(null);

  useEffect(() => {
    let objectUrl: string | null = null;
    let cancelled = false;
    (async () => {
      const token = await freshAccessToken();
      const res = await fetch(`${API_URL}/api/photos/${photoId}`, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok || cancelled) return;
      objectUrl = URL.createObjectURL(await res.blob());
      setUri(objectUrl);
    })().catch(() => {});
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [photoId]);

  return uri ? { uri } : null;
}
