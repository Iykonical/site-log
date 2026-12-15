// Shapes the auth endpoints return. Project and entry shapes live in src/sync/types.ts.
export type User = { id: string; email: string; name: string };
export type Tokens = { accessToken: string; refreshToken: string; accessTokenExpiresIn: number };
