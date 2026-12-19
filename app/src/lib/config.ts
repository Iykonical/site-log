// Where the API is. Set EXPO_PUBLIC_API_URL in app/.env (see .env.example).
// A phone can't reach "localhost" on your Mac: use the Mac's Wi-Fi address instead.
// The office web app is served by the API itself (at /app), so a production web build
// calls its own origin.
import { Platform } from "react-native";

export const API_URL =
  Platform.OS === "web" && !__DEV__ ? "" : (process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:4010").replace(/\/$/, "");

// In a browser the refresh token lives in an httpOnly cookie the server sets, which
// page scripts can't read; the app uses the server's /web sign-in endpoints for that.
export const IS_WEB = Platform.OS === "web";
