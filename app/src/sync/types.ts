// Server shapes (see server/README.md) and local rows.
export type Role = "MANAGER" | "SUPERVISOR";
export type ServerProject = { id: string; name: string; address: string; role: Role };

export type ServerEntry = {
  id: string;
  projectId: string;
  date: string;
  note: string;
  latitude: number | null;
  longitude: number | null;
  accuracyM: number | null;
  recordedAt: string;
  version: number;
  deletedAt: string | null;
  author: { id: string; name: string };
  photos: { id: string }[];
};

export type EntryStatus = "synced" | "pending" | "conflict" | "failed";

export type EntryRow = {
  id: string;
  projectId: string;
  date: string;
  note: string;
  latitude: number | null;
  longitude: number | null;
  accuracyM: number | null;
  recordedAt: string;
  authorId: string;
  authorName: string;
  serverVersion: number | null;
  localRev: number;
  deleted: number;
  status: EntryStatus;
  error: string | null;
  conflictJson: string | null;
};

export type PhotoRow = { id: string; entryId: string; localUri: string | null; uploaded: number; position: number };

export type OutboxItem = {
  seq: number;
  kind: "saveEntry" | "uploadPhoto" | "deleteEntry";
  entryId: string;
  photoId: string | null;
  projectId: string;
  attempts: number;
  lastError: string | null;
};

export type ProjectRow = ServerProject & { position: number; cursor: number };
