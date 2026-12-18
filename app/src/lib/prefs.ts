import * as SecureStore from "expo-secure-store";

// Small settings for this phone that outlive signing out.
const ONBOARDED = "onboarded";

export const prefs = {
  // Whether the feature carousel was finished or skipped on this phone.
  getOnboarded: async () => (await SecureStore.getItemAsync(ONBOARDED)) === "1",
  setOnboarded: () => SecureStore.setItemAsync(ONBOARDED, "1"),
};
