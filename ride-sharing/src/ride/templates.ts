/** Notify templates the ride flow sends (in-app channel). */
export interface TemplateDef {
  key: string;
  title: string;
  body: string;
  variables: readonly string[];
}

export const TEMPLATES: readonly TemplateDef[] = [
  {
    key: "ride-accepted",
    title: "Your driver is on the way",
    body: "{{driver}} ({{vehicle}}, {{plate}}) accepted your ride.",
    variables: ["driver", "vehicle", "plate"],
  },
  {
    key: "ride-arrived",
    title: "Your driver has arrived",
    body: "{{driver}} is waiting at {{pickup}}.",
    variables: ["driver", "pickup"],
  },
  {
    key: "ride-receipt",
    title: "Trip complete",
    body: "{{drop}} reached. Total {{fare}}. Rate {{driver}}!",
    variables: ["drop", "fare", "driver"],
  },
  {
    key: "ride-payout",
    title: "Earnings added",
    body: "{{amount}} for the trip to {{drop}} is in your balance.",
    variables: ["amount", "drop"],
  },
];
