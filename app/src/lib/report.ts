import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import { ApiError, freshAccessToken } from "./api";
import { API_URL } from "./config";

const TIMEOUT_MS = 60_000;

export const reportUrl = (projectId: string, from: string, to: string) => {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return `${API_URL}/api/projects/${projectId}/report?from=${from}&to=${to}&tz=${encodeURIComponent(tz)}`;
};

// Downloads the PDF from the server, then opens the share sheet (email, WhatsApp,
// save to Files…). Needs a connection: the report is built on the server.
export async function shareReport(projectId: string, from: string, to: string, fileName: string): Promise<void> {
  const target = `${FileSystem.cacheDirectory}${fileName}`;
  for (const force of [false, true]) {
    const token = await freshAccessToken({ force });
    let timer: ReturnType<typeof setTimeout> | undefined;
    let result: FileSystem.FileSystemDownloadResult;
    try {
      result = await Promise.race([
        FileSystem.downloadAsync(reportUrl(projectId, from, to), target, {
          headers: { Authorization: `Bearer ${token}` },
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("timeout")), TIMEOUT_MS);
        }),
      ]);
    } catch {
      throw new ApiError(0, "Can't reach the server");
    } finally {
      clearTimeout(timer);
    }
    if (result.status === 401 && !force) continue;
    if (result.status !== 200) {
      // On failure the file holds the server's JSON error.
      let message = `Couldn't create the report (${result.status})`;
      let body: Record<string, unknown> = {};
      try {
        body = JSON.parse(await FileSystem.readAsStringAsync(result.uri)) as Record<string, unknown>;
        if (typeof body.error === "string") message = body.error;
      } catch {}
      await FileSystem.deleteAsync(result.uri, { idempotent: true });
      throw new ApiError(result.status, message, body);
    }
    if (!(await Sharing.isAvailableAsync())) throw new ApiError(-1, "Sharing isn't available on this device.");
    await Sharing.shareAsync(result.uri, { mimeType: "application/pdf", UTI: "com.adobe.pdf", dialogTitle: fileName });
    return;
  }
}
