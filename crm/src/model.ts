import { z } from "zod";

/** The pieces of the backend the apply script creates; the web app refers to the same names. */
export const LEAD_FORM_SLUG = "contact-sales";
export const BOOKING_FORM_SLUG = "book-meeting";
export const BOOKING_RESOURCE = "sales-call";
export const REMINDER_TEMPLATE = "meeting-reminder";
export const DIGEST_TEMPLATE = "followup-due";
export const DIGEST_JOB = "followup-digest";
export const FEATURES = ["content", "notify", "jobs", "media", "scheduling"] as const;
export const PLUGINS = ["contact_forms", "bookings", "crm"] as const;

export const STAGES = ["new", "qualified", "proposal", "won", "lost"] as const;
export const stageSchema = z.enum(STAGES);
export type Stage = z.infer<typeof stageSchema>;

export const ROLES = ["admin", "manager", "rep", "viewer"] as const;
export const roleSchema = z.enum(ROLES);
export type Role = z.infer<typeof roleSchema>;

export const leadFormDefinition = {
  steps: [
    {
      id: "s1",
      fields: [
        { type: "text", id: "name", label: "Your name", required: true },
        { type: "email", id: "email", label: "Work email", required: true },
        { type: "phone", id: "phone", label: "Phone" },
        { type: "text", id: "company", label: "Company" },
        { type: "textarea", id: "message", label: "What do you need?", maxLength: 2000 },
      ],
    },
  ],
} as const;

export const bookingFormDefinition = {
  steps: [
    {
      id: "s1",
      fields: [
        { type: "text", id: "name", label: "Your name", required: true },
        { type: "email", id: "email", label: "Work email", required: true },
        { type: "phone", id: "phone", label: "Phone" },
        { type: "datetime", id: "start", label: "Slot", required: true },
      ],
    },
  ],
} as const;

/** Form settings replace the whole object on save, so the full set is sent every time. */
export function formSettings(message: string) {
  return {
    captcha: { mode: "own", provider: "turnstile" },
    rateLimitPerMinute: 10,
    onSuccess: { kind: "message", message },
  } as const;
}

export const openingHours = [1, 2, 3, 4, 5].map((day) => ({ day, start: "09:00", end: "17:00" }));

export const reminderTemplate = {
  key: REMINDER_TEMPLATE,
  category: "reminders",
  transactional: true,
  variables: {
    name: { type: "string", required: true },
    start: { type: "string", required: true },
  },
  content: {
    email: {
      subject: "Your call with Hearth is coming up",
      text: "Hi {{name}}, a reminder of your call on {{start}}.",
    },
    in_app: { title: "Call coming up", body: "{{name}}: call on {{start}}" },
  },
} as const;

export const digestTemplate = {
  key: DIGEST_TEMPLATE,
  category: "followups",
  transactional: true,
  variables: {
    title: { type: "string", required: true },
    deal: { type: "string", required: true },
  },
  content: {
    in_app: { title: "Follow-up due", body: "{{title}} ({{deal}})" },
  },
} as const;
