// The user fields that are safe to send to clients (never the password hash).
export const publicUserSelect = { id: true, email: true, name: true } as const;

export type PublicUser = { id: string; email: string; name: string };
