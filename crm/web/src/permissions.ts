export const ROLES = ["admin", "manager", "rep", "viewer"] as const;
export type Role = (typeof ROLES)[number];

export const ACTIONS = ["read", "write", "move_deal", "delete", "manage_team"] as const;
export type Action = (typeof ACTIONS)[number];

const GRANTS: Readonly<Record<Role, readonly Action[]>> = {
  viewer: ["read"],
  rep: ["read", "write", "move_deal"],
  manager: ["read", "write", "move_deal", "delete"],
  admin: ["read", "write", "move_deal", "delete", "manage_team"],
};

export function can(role: Role, action: Action): boolean {
  return GRANTS[role].includes(action);
}

export class ForbiddenError extends Error {
  override name = "ForbiddenError";
  constructor(role: Role, action: Action) {
    super(`a ${role} cannot ${action.replace("_", " ")}`);
  }
}

export function assertCan(role: Role, action: Action): void {
  if (!can(role, action)) throw new ForbiddenError(role, action);
}
