import { ApiError, fetchWithTimeout, freshAccessToken } from "./api";
import { API_URL } from "./config";

export const reportUrl = (projectId: string, from: string, to: string) => {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return `${API_URL}/api/projects/${projectId}/report?from=${from}&to=${to}&tz=${encodeURIComponent(tz)}`;
};

// Web build: download the PDF with the token and save it via a temporary link.
export async function shareReport(projectId: string, from: string, to: string, fileName: string): Promise<void> {
  for (const force of [false, true]) {
    const token = await freshAccessToken({ force });
    const res = await fetchWithTimeout(reportUrl(projectId, from, to), { headers: { Authorization: `Bearer ${token}` } }, 60_000);
    if (res.status === 401 && !force) continue;
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      throw new ApiError(res.status, typeof body.error === "string" ? body.error : `Couldn't create the report (${res.status})`, body);
    }
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return;
  }
}
