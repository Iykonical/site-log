// Web build (development only): localStorage instead of the keychain.
const ONBOARDED = "siteLog.onboarded";

export const prefs = {
  getOnboarded: async () => localStorage.getItem(ONBOARDED) === "1",
  setOnboarded: async () => localStorage.setItem(ONBOARDED, "1"),
};
