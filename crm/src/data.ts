import type { Role, Stage } from "./model.js";

export interface CompanySeed {
  name: string;
  domain: string;
}
export interface ContactSeed {
  name: string;
  email: string;
  phone: string | null;
  company: string;
  lifecycle: "lead" | "customer";
}
export interface DealSeed {
  title: string;
  stage: Stage;
  value: number;
  contact: string;
  note: string;
}
export interface FollowupSeed {
  deal: string;
  title: string;
  /** Days from today; negative is overdue. */
  inDays: number;
  owner: string;
}
export interface TeamSeed {
  email: string;
  name: string;
  role: Role;
}

export const TEAM: readonly TeamSeed[] = [
  { email: "maya@hearth.example", name: "Maya Brooks", role: "admin" },
  { email: "jonas@hearth.example", name: "Jonas Weber", role: "manager" },
  { email: "priya@hearth.example", name: "Priya Nair", role: "rep" },
  { email: "sam@hearth.example", name: "Sam Ortega", role: "viewer" },
];

export const COMPANIES: readonly CompanySeed[] = [
  { name: "Northwind Bakery", domain: "northwind-bakery.example" },
  { name: "Lumen Physio", domain: "lumenphysio.example" },
  { name: "Pinecone Print Co", domain: "pineconeprint.example" },
  { name: "Harbor Street Dental", domain: "harborstreetdental.example" },
  { name: "Fieldstone Landscaping", domain: "fieldstone.example" },
  { name: "Copperleaf Studio", domain: "copperleaf.example" },
];

export const CONTACTS: readonly ContactSeed[] = [
  {
    name: "Elena Marsh",
    email: "elena@northwind-bakery.example",
    phone: "+44 20 7946 0101",
    company: "Northwind Bakery",
    lifecycle: "customer",
  },
  {
    name: "Tom Okafor",
    email: "tom@northwind-bakery.example",
    phone: null,
    company: "Northwind Bakery",
    lifecycle: "lead",
  },
  {
    name: "Dr. Hana Lindqvist",
    email: "hana@lumenphysio.example",
    phone: "+44 20 7946 0102",
    company: "Lumen Physio",
    lifecycle: "lead",
  },
  {
    name: "Ravi Patel",
    email: "ravi@pineconeprint.example",
    phone: "+44 161 496 0103",
    company: "Pinecone Print Co",
    lifecycle: "customer",
  },
  {
    name: "Claire Dubois",
    email: "claire@harborstreetdental.example",
    phone: "+44 117 496 0104",
    company: "Harbor Street Dental",
    lifecycle: "lead",
  },
  {
    name: "Marcus Hale",
    email: "marcus@fieldstone.example",
    phone: null,
    company: "Fieldstone Landscaping",
    lifecycle: "lead",
  },
  {
    name: "Ines Carvalho",
    email: "ines@copperleaf.example",
    phone: "+44 113 496 0105",
    company: "Copperleaf Studio",
    lifecycle: "customer",
  },
];

export const DEALS: readonly DealSeed[] = [
  {
    title: "Northwind: online ordering",
    stage: "won",
    value: 18000,
    contact: "elena@northwind-bakery.example",
    note: "Signed after the second demo. Onboarding starts next month.",
  },
  {
    title: "Northwind: wholesale portal",
    stage: "proposal",
    value: 24000,
    contact: "tom@northwind-bakery.example",
    note: "Tom wants invoicing for cafe accounts. Proposal sent.",
  },
  {
    title: "Lumen Physio: booking and reminders",
    stage: "qualified",
    value: 9500,
    contact: "hana@lumenphysio.example",
    note: "Five clinics, no show-up reminders today. Budget confirmed.",
  },
  {
    title: "Pinecone Print: quote tracker",
    stage: "won",
    value: 12000,
    contact: "ravi@pineconeprint.example",
    note: "Live since last quarter. Upsell candidate.",
  },
  {
    title: "Pinecone Print: second site",
    stage: "new",
    value: 6000,
    contact: "ravi@pineconeprint.example",
    note: "Ravi asked about a second warehouse.",
  },
  {
    title: "Harbor Street Dental: patient intake",
    stage: "proposal",
    value: 15500,
    contact: "claire@harborstreetdental.example",
    note: "Needs consent forms and file uploads.",
  },
  {
    title: "Fieldstone: job scheduling",
    stage: "new",
    value: 7200,
    contact: "marcus@fieldstone.example",
    note: "Inbound from the website form.",
  },
  {
    title: "Copperleaf: client portal",
    stage: "lost",
    value: 11000,
    contact: "ines@copperleaf.example",
    note: "Went with an in-house build.",
  },
  {
    title: "Copperleaf: retainer",
    stage: "qualified",
    value: 4800,
    contact: "ines@copperleaf.example",
    note: "Asked for a smaller scope instead.",
  },
];

export const FOLLOWUPS: readonly FollowupSeed[] = [
  {
    deal: "Northwind: wholesale portal",
    title: "Chase the proposal",
    inDays: -2,
    owner: "priya@hearth.example",
  },
  {
    deal: "Lumen Physio: booking and reminders",
    title: "Send the clinic rollout plan",
    inDays: 0,
    owner: "priya@hearth.example",
  },
  {
    deal: "Harbor Street Dental: patient intake",
    title: "Walk through the consent form demo",
    inDays: 2,
    owner: "jonas@hearth.example",
  },
  {
    deal: "Fieldstone: job scheduling",
    title: "Qualify the lead on a call",
    inDays: 1,
    owner: "priya@hearth.example",
  },
  {
    deal: "Pinecone Print: second site",
    title: "Draft the expansion quote",
    inDays: 5,
    owner: "jonas@hearth.example",
  },
];

/** A one-line text file: small enough for the one-call upload, and it needs no image profile. */
export const ATTACHMENT = {
  deal: "Northwind: wholesale portal",
  filename: "northwind-proposal-v1.txt",
  contentType: "text/plain",
  text: "Hearth proposal for Northwind Bakery: wholesale portal with invoicing, 24,000 GBP.\n",
};

export const isoDay = (from: Date, inDays: number): string => {
  const d = new Date(from.getTime() + inDays * 86_400_000);
  return d.toISOString().slice(0, 10);
};
