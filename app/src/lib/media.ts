import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import * as Location from "expo-location";
import { betterFix } from "../sync/site-check";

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

// Watching stops once a reading is this precise: about the best a phone's GPS manages
// outdoors.
export const GOOD_FIX_M = 10;
// Without a first reading by then, say so (indoors or GPS off); keep watching anyway.
const NO_FIX_MS = 15_000;

// The phone's position, from its GPS rather than cell towers (Accuracy.High: "within ten
// meters"; Balanced is "within one hundred meters"). The first reading is often rough and
// the next few improve, so this keeps the most precise one and reports each improvement,
// with watching = false once it has stopped: at GOOD_FIX_M, after limitMs, or on stop().
// An entry without location is still valid.
export function watchLocation(
  onChange: (result: FixResult, watching: boolean) => void,
  limitMs = 60_000,
): () => void {
  let stopped = false;
  let subscription: Location.LocationSubscription | null = null;
  let best: Fix | null = null;

  const finish = (result: FixResult | null) => {
    if (stopped) return;
    stopped = true;
    subscription?.remove();
    clearTimeout(noFix);
    clearTimeout(limit);
    if (result) onChange(result, false);
  };
  const noFix = setTimeout(() => {
    if (!best && !stopped) onChange({ status: "unavailable" }, true);
  }, NO_FIX_MS);
  const limit = setTimeout(() => finish(best ? { status: "ok", fix: best } : { status: "unavailable" }), limitMs);

  void (async () => {
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (stopped) return;
      if (!permission.granted) return finish({ status: "denied" });
      const sub = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.High, timeInterval: 1000, distanceInterval: 0 },
        (position) => {
          if (stopped) return;
          const { latitude, longitude, accuracy } = position.coords;
          best = betterFix(best, { latitude, longitude, accuracyM: accuracy, mocked: position.mocked === true });
          if (best.accuracyM !== null && best.accuracyM <= GOOD_FIX_M) finish({ status: "ok", fix: best });
          else onChange({ status: "ok", fix: best }, true);
        },
      );
      if (stopped) sub.remove();
      else subscription = sub;
    } catch {
      finish(best ? { status: "ok", fix: best } : { status: "unavailable" });
    }
  })();

  return () => finish(null);
}

// The best reading within limitMs, for one-off uses such as setting the site.
export function getPreciseLocation(limitMs = 20_000): Promise<FixResult> {
  return new Promise((resolve) => {
    watchLocation((result, watching) => {
      if (!watching) resolve(result);
    }, limitMs);
  });
}

// "YYYY-MM-DD" for a day in the phone's own time zone (not UTC, which can be a
// different date late in the evening).
export function localDate(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
