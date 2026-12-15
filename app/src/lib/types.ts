// Shapes returned by the Site Log API (see server/README.md).
export type User = { id: string; email: string; name: string };
export type Role = "MANAGER" | "SUPERVISOR";

export type ProjectSummary = { id: string; name: string; address: string; role: Role; entryCount: number };
export type Member = User & { role: Role };
export type ProjectDetail = { id: string; name: string; address: string; role: Role; members: Member[] };

export type Photo = { id: string; contentType: string; sizeBytes: number };
export type Entry = {
  id: string;
  projectId: string;
  date: string; // YYYY-MM-DD
  note: string;
  latitude: number | null;
  longitude: number | null;
  accuracyM: number | null;
  recordedAt: string;
  version: number;
  seq: number;
  deletedAt: string | null;
  author: { id: string; name: string };
  photos: Photo[];
};

export type Tokens = { accessToken: string; refreshToken: string; accessTokenExpiresIn: number };
