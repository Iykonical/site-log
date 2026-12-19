import { isRunningInExpoGo } from "expo";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { AndroidImportance } from "expo-notifications";
import { router } from "expo-router";
import { useEffect } from "react";
import { Platform } from "react-native";
import { api } from "./lib/api";

// Push notifications: a client's question or approval, a fixed snag, the evening
// reminder to log. The server decides who gets what (server/src/lib/push.ts); this file
// registers the phone and opens the right screen when a notification is tapped.
//
// Only a real build receives them: Expo Go on Android can't since SDK 53, and the web
// app doesn't ask. On those, everything here quietly does nothing and email still works.

const supported = Platform.OS !== "web" && !(Platform.OS === "android" && isRunningInExpoGo());

// Shown even while the app is open: a manager in the app still wants to see a question arrive.
if (supported) {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

let registered: string | null = null;

// Asks permission (the phone asks only once) and tells the server where to send. Safe to
// call on every launch: the token rarely changes, and the server just updates its row.
export async function registerForPush(): Promise<void> {
  if (!supported) return;
  try {
    if (Platform.OS === "android") {
      // Android 13+ shows the permission prompt only once a channel exists.
      await Notifications.setNotificationChannelAsync("default", {
        name: "Site updates",
        importance: AndroidImportance.HIGH,
      });
    }
    let { granted } = await Notifications.getPermissionsAsync();
    if (!granted) ({ granted } = await Notifications.requestPermissionsAsync());
    if (!granted) return;
    const projectId = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    await api("/push/tokens", { method: "POST", body: { token, platform: Platform.OS } });
    registered = token;
  } catch (err) {
    // No signal, no Firebase setup in this build, and so on: email still reaches them.
    console.warn("Push registration failed", err);
  }
}

// Before signing out, so the next person to use this phone doesn't get this one's notices.
export async function unregisterForPush(): Promise<void> {
  if (!registered) return;
  const token = registered;
  registered = null;
  await api("/push/tokens", { method: "DELETE", body: { token } }).catch(() => {});
}

const SCREENS = {
  queries: "/project/[id]/queries",
  stages: "/project/[id]/stages",
  snags: "/project/[id]/snags",
  materials: "/project/[id]/materials",
  entry: "/project/[id]/entry",
} as const;

// Fixed for the app's lifetime, so every render calls the same hook.
const useLastResponse = supported ? Notifications.useLastNotificationResponse : () => null;

// Tapping a notification opens its screen, also when the tap launched the app.
export function usePushNavigation(signedIn: boolean) {
  const last = useLastResponse();
  useEffect(() => {
    if (!signedIn || !last) return;
    const data = last.notification.request.content.data as { projectId?: unknown; screen?: unknown } | undefined;
    void Notifications.clearLastNotificationResponseAsync();
    const projectId = typeof data?.projectId === "string" ? data.projectId : null;
    if (!projectId) return;
    const screen = typeof data?.screen === "string" && data.screen in SCREENS ? SCREENS[data.screen as keyof typeof SCREENS] : null;
    router.push({ pathname: "/project/[id]", params: { id: projectId } });
    if (screen) router.push({ pathname: screen, params: { id: projectId } });
  }, [signedIn, last]);
}
