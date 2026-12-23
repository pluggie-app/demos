import {
  ASSETS,
  INVENTORY,
  PROJECTS,
  SHIFTS,
  STAFF,
  TASKS,
  WORKSPACE_PLAN,
  dateOffset,
} from "./requests.js";

export interface SeedPlan {
  data: Record<string, unknown>;
  subscription: {
    idempotencyKey: string;
    subject: string;
    price: string;
    seats: number;
    trial: boolean;
  };
  shifts: {
    resource: string;
    start: string;
    end: string;
    subject: string;
    contact: { userId: string };
    idempotencyKey: string;
  }[];
}

/** Everything the seed loads, with dates relative to `now` so the demo always has something overdue and something due. */
export function buildSeedPlan(now: Date): SeedPlan {
  return {
    data: {
      staff: STAFF,
      projects: PROJECTS,
      inventory: INVENTORY,
      equipment: ASSETS,
      tasks: TASKS.map(({ dueInDays, ...t }) => ({ ...t, due_date: dateOffset(now, dueInDays) })),
    },
    subscription: {
      idempotencyKey: "team-ops-workspace",
      subject: WORKSPACE_PLAN.subject,
      price: WORKSPACE_PLAN.price,
      seats: STAFF.length,
      trial: false,
    },
    shifts: SHIFTS.map((s) => {
      const day = dateOffset(now, s.dayOffset);
      return {
        resource: s.crew,
        start: `${day}T${s.start}:00Z`,
        end: `${day}T${s.end}:00Z`,
        subject: `staff-${s.user_id}`,
        contact: { userId: s.user_id },
        idempotencyKey: `shift:${s.crew}:${day}:${s.user_id}`,
      };
    }),
  };
}
