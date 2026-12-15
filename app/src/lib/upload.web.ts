import { ApiError, freshAccessToken } from "./api";
import { API_URL } from "./config";

// Web build: the picked image is a blob: or data: URL, so read it into a Blob and PUT that.
export async function uploadPhoto(entryId: string, photoId: string, fileUri: string): Promise<void> {
  const blob = await (await fetch(fileUri)).blob();
  const url = `${API_URL}/api/entries/${entryId}/photos/${photoId}`;
  for (const force of [false, true]) {
    const token = await freshAccessToken({ force });
    let res: Response;
    try {
      res = await fetch(url, {
        method: "PUT",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "image/jpeg" },
        body: blob,
      });
    } catch {
      throw new ApiError(0, "Can't reach the server");
    }
    if (res.status === 401 && !force) continue;
    if (res.ok) return;
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(res.status, body.error ?? `Photo upload failed (${res.status})`);
  }
}
