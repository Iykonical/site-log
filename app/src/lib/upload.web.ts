import { ApiError, fetchWithTimeout, freshAccessToken } from "./api";
import { API_URL } from "./config";

const UPLOAD_TIMEOUT_MS = 60_000;

// Web build: the picked image is a blob: or data: URL, so read it into a Blob and PUT that.
export async function uploadPhoto(entryId: string, photoId: string, fileUri: string): Promise<void> {
  const blob = await (await fetch(fileUri)).blob();
  const url = `${API_URL}/api/entries/${entryId}/photos/${photoId}`;
  for (const force of [false, true]) {
    const token = await freshAccessToken({ force });
    const res = await fetchWithTimeout(
      url,
      { method: "PUT", headers: { Authorization: `Bearer ${token}`, "Content-Type": "image/jpeg" }, body: blob },
      UPLOAD_TIMEOUT_MS,
    );
    if (res.status === 401 && !force) continue;
    if (res.ok) return;
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(res.status, body.error ?? `Photo upload failed (${res.status})`);
  }
}
