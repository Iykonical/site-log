import * as FileSystem from "expo-file-system/legacy";
import { ApiError, freshAccessToken } from "./api";
import { API_URL } from "./config";

// Photos are bigger than other requests, so they get longer before counting as failed.
const UPLOAD_TIMEOUT_MS = 60_000;

// Uploads a photo file from the phone as raw JPEG bytes, as the API expects.
// The photo id comes from the phone, so retrying after a failure is safe.
export async function uploadPhoto(entryId: string, photoId: string, fileUri: string): Promise<void> {
  const url = `${API_URL}/api/entries/${entryId}/photos/${photoId}`;
  for (const force of [false, true]) {
    const token = await freshAccessToken({ force });
    let result: FileSystem.FileSystemUploadResult;
    // uploadAsync has no timeout option, so race it against a timer. If the timer wins
    // the upload may still finish in the background; resending later is safe because
    // the photo keeps its id.
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      result = await Promise.race([
        FileSystem.uploadAsync(url, fileUri, {
          httpMethod: "PUT",
          uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "image/jpeg" },
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("timeout")), UPLOAD_TIMEOUT_MS);
        }),
      ]);
    } catch {
      throw new ApiError(0, "Can't reach the server");
    } finally {
      clearTimeout(timer);
    }
    if (result.status === 401 && !force) continue; // token refused: refresh and retry once
    if (result.status >= 200 && result.status < 300) return;
    let message = `Photo upload failed (${result.status})`;
    try {
      const body = JSON.parse(result.body) as { error?: string };
      if (body.error) message = body.error;
    } catch {}
    throw new ApiError(result.status, message);
  }
}
