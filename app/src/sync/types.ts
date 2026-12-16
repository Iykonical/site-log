// Server shapes (see server/README.md) and local rows.
export type Role = "MANAGER" | "SUPERVISOR" | "CLIENT"; // clients only read
export type Site = { latitude: number; longitude: number; radiusM: number };
export type ServerProject = { id: string; name: string; address: string; site: Site | null; role: Role };

export type ServerEntry = {
  id: string;
  projectId: string;
  date: string;
  note: string;
  latitude: number | null;
  longitude: number | null;
  accuracyM: number | null;
  mockedLocation: boolean;
  recordedAt: string;
  // When the server first received the entry.
  createdAt: string;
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
  mockedLocation: number; // 1: the phone said the GPS fix was faked
  recordedAt: string;
  receivedAt: string | null; // when the server first got it; NULL until it has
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

export type ProjectRow = Omit<ServerProject, "site"> & {
  siteLatitude: number | null;
  siteLongitude: number | null;
  siteRadiusM: number | null;
  position: number;
  cursor: number;
};

export const siteOf = (p: ProjectRow): Site | null =>
  p.siteLatitude === null || p.siteLongitude === null || p.siteRadiusM === null
    ? null
    : { latitude: p.siteLatitude, longitude: p.siteLongitude, radiusM: p.siteRadiusM };
