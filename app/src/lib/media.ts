import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import * as Location from "expo-location";

export type PickedPhoto = { uri: string; width: number; height: number };

// Phone cameras produce 12+ megapixel images (several MB). Shrinking the long edge to
// 1600 px keeps site detail readable and uploads ~300 KB instead, which matters on
// mobile data.
const MAX_EDGE = 1600;

// Camera only: a photo from the gallery could be old, or from another site, so entries
// accept only photos taken now. (The server also rejects any exact image used before.)
export async function takePhoto(): Promise<PickedPhoto | "denied" | null> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) return "denied";

  const result = await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 1 });
  if (result.canceled || !result.assets[0]) return null;

  const asset = result.assets[0];
  const landscape = asset.width >= asset.height;
  const tooBig = Math.max(asset.width, asset.height) > MAX_EDGE;
  const context = ImageManipulator.manipulate(asset.uri);
  if (tooBig) context.resize(landscape ? { width: MAX_EDGE } : { height: MAX_EDGE });
  const image = await context.renderAsync();
  // Always re-encode as JPEG: the API checks the bytes match the declared type, and
  // some phones produce HEIC, which the API doesn't accept.
  const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.7 });
  return { uri: saved.uri, width: saved.width, height: saved.height };
}

// mocked: the phone says the position came from a fake-GPS app or a simulator
// (expo-location's LocationObject.mocked; Android and iOS).
export type Fix = { latitude: number; longitude: number; accuracyM: number | null; mocked: boolean };
export type FixResult = { status: "ok"; fix: Fix } | { status: "denied" } | { status: "unavailable" };

// The phone's position for an entry. Indoors or with GPS off this can be slow or fail,
// so it gives up after 15 seconds; an entry without location is still valid.
export async function getLocation(): Promise<FixResult> {
  const permission = await Location.requestForegroundPermissionsAsync();
  if (!permission.granted) return { status: "denied" };
  try {
    const position = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 15_000)),
    ]);
    const { latitude, longitude, accuracy } = position.coords;
    return { status: "ok", fix: { latitude, longitude, accuracyM: accuracy, mocked: position.mocked === true } };
  } catch {
    return { status: "unavailable" };
  }
}

// "YYYY-MM-DD" for a day in the phone's own time zone (not UTC, which can be a
// different date late in the evening).
export function localDate(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
