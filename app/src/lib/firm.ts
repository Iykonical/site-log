export const FIRM_ROLES = { OWNER: "Owner", ADMIN: "Admin", MANAGER: "Manager", SUPERVISOR: "Supervisor" } as const;

// The welcome screen's choice, carried to the signup form.
export type SignupPath = "firm" | "join" | "solo";
