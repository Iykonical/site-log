// Server shapes (see server/README.md) and local rows.
export type Role = "MANAGER" | "SUPERVISOR" | "CLIENT"; // clients only read
export type Site = { latitude: number; longitude: number; radiusM: number };
// A building stage, as the server sends it. entryCount and the first/last days count
// only entries the server has; the app recounts from its own entries (see stage-progress).
export type Stage = {
  id: string;
  name: string;
  position: number;
  plannedDays: number | null;
  completedAt: string | null;
  completedBy: { id: string; name: string } | null;
  completionNote: string;
  closingPhotoIds: string[];
  // The newest sign-off or reopening (absent from servers before it was added).
  lastEvent?: { kind: "COMPLETED" | "REOPENED"; note: string; at: string; by: { id: string; name: string } } | null;
  eventCount?: number;
  // Clients' approvals of the current sign-off (absent from servers before approvals).
  approvals?: { by: { id: string; name: string }; at: string }[];
};
// A material on the project's list, with the builder's planned total (null: not planned).
export type Material = { id: string; name: string; unit: string; planned: number | null; position: number };
// One material delivered, recorded on an entry.
export type MaterialLine = { materialId: string; quantity: number };

export type ServerProject = {
  id: string;
  name: string;
  address: string;
  site: Site | null;
  role: Role;
  stages?: Stage[]; // absent from servers older than stages
  firm?: string | null; // absent from servers older than firms
  materials?: Material[]; // absent from servers older than materials
};

export type ServerEntry = {
  id: string;
  projectId: string;
  date: string;
  note: string;
  latitude: number | null;
  longitude: number | null;
  accuracyM: number | null;
  mockedLocation: boolean;
  stageId?: string | null; // absent from servers older than stages
  recordedAt: string;
  // When the server first received the entry.
  createdAt: string;
  version: number;
  deletedAt: string | null;
  author: { id: string; name: string };
  photos: { id: string }[];
  materials?: MaterialLine[]; // absent from servers older than materials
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
  stageId: string | null;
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
  materialsJson: string | null; // MaterialLine[] as JSON; read it with linesOf()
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

export type ProjectRow = Omit<ServerProject, "site" | "stages" | "materials"> & {
  stagesJson: string; // Stage[] as JSON; read it with stagesOf()
  materialsJson: string; // Material[] as JSON; read it with materialsOf()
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

export const stagesOf = (p: ProjectRow): Stage[] => JSON.parse(p.stagesJson) as Stage[];
export const materialsOf = (p: ProjectRow): Material[] => JSON.parse(p.materialsJson ?? "[]") as Material[];
export const linesOf = (e: { materialsJson: string | null }): MaterialLine[] =>
  e.materialsJson ? (JSON.parse(e.materialsJson) as MaterialLine[]) : [];
