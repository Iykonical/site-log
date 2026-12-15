// Where the API is. Set EXPO_PUBLIC_API_URL in app/.env (see .env.example).
// A phone can't reach "localhost" on your Mac: use the Mac's Wi-Fi address instead.
export const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:4010").replace(/\/$/, "");
