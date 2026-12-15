import * as FileSystem from "expo-file-system/legacy";
import { ApiError, freshAccessToken } from "./api";
import { API_URL } from "./config";

// Uploads a photo file from the phone as raw JPEG bytes, as the API expects.
// The photo id comes from the phone, so retrying after a failure is safe.
export async function uploadPhoto(entryId: string, photoId: string, fileUri: string): Promise<void> {
  const url = `${API_URL}/api/entries/${entryId}/photos/${photoId}`;
  for (const force of [false, true]) {
    const token = await freshAccessToken({ force });
    let result: FileSystem.FileSystemUploadResult;
    try {
      result = await FileSystem.uploadAsync(url, fileUri, {
        httpMethod: "PUT",
        uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "image/jpeg" },
      });
    } catch {
      throw new ApiError(0, "Can't reach the server");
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
