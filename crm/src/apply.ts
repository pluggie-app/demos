import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { assertSafePlan, overlay, parseConfigFile, parsePlan } from "./config.js";
import { parseEnv, type Config } from "./env.js";
import { callTool, send } from "./http.js";
import {
  BOOKING_FORM_SLUG,
  DIGEST_JOB,
  FEATURES,
  LEAD_FORM_SLUG,
  PLUGINS,
  bookingFormDefinition,
  formSettings,
  leadFormDefinition,
} from "./model.js";
import { envRequests, manageRequests } from "./requests.js";

const mintedSchema = z.object({ token: z.string().min(1), info: z.object({ id: z.string() }) });
const environmentSchema = z.object({ id: z.string().min(1) });
const exportSchema = z.object({ document: z.unknown() });
const formsSchema = z.array(z.object({ id: z.string(), slug: z.string() }));
const idSchema = z.object({ id: z.string().min(1) });
const keysSchema = z.object({ items: z.array(z.object({ key: z.string() })) });
const jobsSchema = z.object({ items: z.array(z.object({ name: z.string() })) });

const out = (line: string): void => void process.stdout.write(`${line}\n`);

export interface ApplyResult {
  environmentId: string;
  leadFormUrl: string;
  bookingFormUrl: string;
}

/**
 * Sets up the whole backend. pluggie.yaml goes through config plan and apply; what config cannot
 * hold yet (features, plugins, forms, booking, notify, jobs) is applied with the same management
 * and MCP operations an agent would use. Safe to re-run.
 */
export async function apply(
  env: Readonly<Record<string, string | undefined>>,
  yamlText: string,
): Promise<ApplyResult> {
  const cfg = parseEnv(env);
  const file = parseConfigFile(yamlText);
  const manage = manageRequests(cfg);

  out("1. features");
  for (const feature of FEATURES) {
    await send(`features.on ${feature}`, manage.featureOn(feature), z.unknown());
    out(`  ${feature}`);
  }
  const environment = await send("environment", manage.environment(), environmentSchema);

  // Tool calls take an environment token; it lives in memory for this run and is revoked at the end.
  const minted = await send("tokens.create", manage.mintToken(), mintedSchema);
  const r = envRequests(cfg, minted.token);
  try {
    out("2. plugins");
    for (const id of PLUGINS) {
      await callTool(`enable_plugin ${id}`, r.enablePlugin(id), z.unknown());
      out(`  ${id}`);
    }

    out("3. content model (pluggie.yaml, config plan and apply)");
    await applyConfig(cfg, file);

    out("4. CAPTCHA (Cloudflare Turnstile)");
    await callTool(
      "set_variable",
      r.setVariable("FORMS_TURNSTILE_SITE_KEY", cfg.turnstileSiteKey),
      z.unknown(),
    );
    await callTool(
      "set_secret",
      r.setSecret("FORMS_TURNSTILE_SECRET", cfg.turnstileSecret),
      z.unknown(),
    );
    out(
      cfg.turnstileSiteKey.startsWith("1x")
        ? "  Cloudflare test keys (always pass)"
        : "  your keys",
    );

    out("5. forms");
    const forms = await callTool("list_forms", r.listForms(), formsSchema);
    const upsert = async (slug: string, name: string, definition: unknown, message: string) => {
      const existing = forms.find((f) => f.slug === slug)?.id ?? null;
      const saved = await callTool(
        `save_form ${slug}`,
        r.saveForm(existing, name, slug, definition, formSettings(message)),
        idSchema,
      );
      await callTool(`set_form_status ${slug}`, r.setFormLive(saved.id), z.unknown());
      out(`  ${slug} live`);
      return saved.id;
    };
    const leadId = await upsert(
      LEAD_FORM_SLUG,
      "Contact sales",
      leadFormDefinition,
      "Thanks, a teammate will reply within one business day.",
    );
    await callTool("save_crm_form", r.linkLeadForm(leadId), z.unknown());
    out("  contact-sales creates a lead and a deal");
    const bookingId = await upsert(
      BOOKING_FORM_SLUG,
      "Book a meeting",
      bookingFormDefinition,
      "Booked. A reminder is on its way.",
    );

    out("6. meeting booking");
    await callTool("save_booking_resource", r.saveBookingResource(), z.unknown());
    await callTool("save_booking_form", r.linkBookingForm(bookingId), z.unknown());

    out("7. notify templates and reminders");
    const templates = await callTool("notify_templates_list", r.listTemplates(), keysSchema);
    for (const which of ["reminder", "digest"] as const) {
      const key = which === "reminder" ? "meeting-reminder" : "followup-due";
      const exists = templates.items.some((t) => t.key === key);
      await callTool(
        `notify_templates ${key}`,
        exists ? r.updateTemplate(which) : r.createTemplate(which),
        z.unknown(),
      );
      out(`  ${key}`);
    }
    await send("scheduling.resources.patch", r.setReminders(), z.unknown());
    out("  reminder 60 minutes before each call");

    out("8. follow-up job");
    if (cfg.workerUrl === null || cfg.cronSecret === null) {
      out("  skipped: set WORKER_URL and CRON_SECRET to schedule it");
    } else {
      const jobs = await callTool("jobs_list", r.listJobs(), jobsSchema);
      const exists = jobs.items.some((j) => j.name === DIGEST_JOB);
      await callTool(
        "jobs",
        exists
          ? r.updateJob(cfg.workerUrl, cfg.cronSecret)
          : r.createJob(cfg.workerUrl, cfg.cronSecret),
        z.unknown(),
      );
      out(`  ${DIGEST_JOB}: weekdays 08:00 Europe/London`);
    }

    const form = (slug: string) =>
      `${cfg.baseUrl}/api/v1/_project/${environment.id}/_forms/${slug}`;
    return {
      environmentId: environment.id,
      leadFormUrl: form(LEAD_FORM_SLUG),
      bookingFormUrl: form(BOOKING_FORM_SLUG),
    };
  } finally {
    await send("tokens.revoke", manage.revokeToken(minted.info.id), z.unknown());
    out("apply token revoked");
  }
}

async function applyConfig(cfg: Config, file: ReturnType<typeof parseConfigFile>): Promise<void> {
  const manage = manageRequests(cfg);
  const exported = await send("config.export", manage.exportConfig(), exportSchema);
  const document = overlay(exported.document, file);
  const plan = parsePlan(await send("config.plan", manage.planConfig(document), z.unknown()));
  if (plan.identical) {
    out("  already up to date");
    return;
  }
  assertSafePlan(plan);
  await send("config.apply", manage.applyConfig(document, plan.hash), z.unknown());
  for (const c of plan.changes) out(`  ${c.op} ${c.kind} ${c.key}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const yamlText = readFileSync(new URL("../pluggie.yaml", import.meta.url), "utf8");
  apply(process.env, yamlText)
    .then((r) => {
      out("done");
      out(`  environment ${r.environmentId}`);
      out(`  lead form    ${r.leadFormUrl}`);
      out(`  booking form ${r.bookingFormUrl}`);
    })
    .catch((err: unknown) => {
      process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
      process.exit(1);
    });
}
