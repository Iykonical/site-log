// Web build (used only for testing in a browser during development): browsers have no
// keychain, so this uses localStorage, which page scripts can read. Fine for a dev
// build; don't ship the web build to real users with this.
const REFRESH = "siteLog.refreshToken";
const USER = "siteLog.user";

export const tokenStore = {
  getRefreshToken: async () => localStorage.getItem(REFRESH),
  setRefreshToken: async (token: string) => localStorage.setItem(REFRESH, token),
  getUser: async () => localStorage.getItem(USER),
  setUser: async (json: string) => localStorage.setItem(USER, json),
  clear: async () => {
    localStorage.removeItem(REFRESH);
    localStorage.removeItem(USER);
  },
};
