import * as SecureStore from "expo-secure-store";

// On phones the refresh token lives in the OS keychain (iOS) / keystore (Android),
// not in plain app storage. The access token is kept in memory only.
const REFRESH = "refreshToken";
const USER = "user";

export const tokenStore = {
  getRefreshToken: () => SecureStore.getItemAsync(REFRESH),
  setRefreshToken: (token: string) => SecureStore.setItemAsync(REFRESH, token),
  // Cached so the app can open while offline.
  getUser: () => SecureStore.getItemAsync(USER),
  setUser: (json: string) => SecureStore.setItemAsync(USER, json),
  clear: async () => {
    await SecureStore.deleteItemAsync(REFRESH);
    await SecureStore.deleteItemAsync(USER);
  },
};
