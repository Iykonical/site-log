// The browser (the office web app): the refresh token is never kept here. The server
// sets it in an httpOnly cookie that page scripts can't read (see lib/api.ts). Only the
// signed-in user's name and id are cached, so a reload shows who's signed in at once.
const USER = "siteLog.user";
// Builds before the cookie kept the token in localStorage; clear any left behind.
localStorage.removeItem("siteLog.refreshToken");

export const tokenStore = {
  getRefreshToken: async (): Promise<string | null> => null,
  setRefreshToken: async (_token: string) => {},
  getUser: async () => localStorage.getItem(USER),
  setUser: async (json: string) => localStorage.setItem(USER, json),
  clear: async () => {
    localStorage.removeItem(USER);
  },
};
