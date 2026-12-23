import { pathToFileURL } from "node:url";
import { z } from "zod";
import { ATTACHMENT, COMPANIES, CONTACTS, DEALS, FOLLOWUPS, TEAM, isoDay } from "./data.js";
import { parseEnv } from "./env.js";
import { ApiError, buildToolCall, callTool, send } from "./http.js";
import { manageRequests } from "./requests.js";

const mintedSchema = z.object({ token: z.string().min(1), info: z.object({ id: z.string() }) });
const record = z.object({ id: z.string().min(1) });
const companies = z.object({ companies: z.array(record.extend({ name: z.string() })) });
const contacts = z.object({ contacts: z.array(record.extend({ email: z.string().nullable() })) });
const deals = z.object({ deals: z.array(record.extend({ title: z.string() })) });
const created = z.object({ id: z.string().min(1) });

const out = (line: string): void => void process.stdout.write(`${line}\n`);

/** Looks a record up by a unique key so a re-run adds nothing twice. */
function index<T extends { id: string }>(
  rows: readonly T[],
  key: (r: T) => string | null,
): Map<string, string> {
  const map = new Map<string, string>();
  for (const r of rows) {
    const k = key(r);
    if (k !== null) map.set(k, r.id);
  }
  return map;
}

function must<V>(map: Map<string, V>, key: string, what: string): V {
  const v = map.get(key);
  if (v === undefined) throw new Error(`seed data names ${what} "${key}" that does not exist`);
  return v;
}

export async function seed(
  env: Readonly<Record<string, string | undefined>>,
  now = new Date(),
): Promise<void> {
  const cfg = parseEnv(env);
  const manage = manageRequests(cfg);
  const minted = await send("tokens.create", manage.mintToken(), mintedSchema);
  const tool = <S extends z.ZodType>(name: string, args: unknown, schema: S) =>
    callTool(name, buildToolCall(cfg.baseUrl, minted.token, name, args), schema);
  try {
    out("1. team (roles: admin, manager, rep, viewer)");
    for (const t of TEAM) {
      try {
        await tool("create_entry", { collection: "team_members", data: t }, z.unknown());
        out(`  ${t.name}: ${t.role}`);
      } catch (err) {
        if (!(err instanceof ApiError) || !/unique|exists|duplicate|conflict/i.test(err.detail))
          throw err;
        out(`  ${t.name}: exists, skipped`);
      }
    }

    out("2. companies and contacts");
    const companyIds = index(
      (await tool("list_crm_companies", { limit: 200 }, companies)).companies,
      (c) => c.name,
    );
    for (const c of COMPANIES) {
      if (companyIds.has(c.name)) continue;
      companyIds.set(c.name, (await tool("save_crm_company", c, created)).id);
    }
    const contactIds = index(
      (await tool("list_crm_contacts", { limit: 200 }, contacts)).contacts,
      (c) => c.email,
    );
    for (const c of CONTACTS) {
      if (contactIds.has(c.email)) continue;
      const made = await tool(
        "save_crm_contact",
        {
          name: c.name,
          email: c.email,
          ...(c.phone === null ? {} : { phone: c.phone }),
          companyId: must(companyIds, c.company, "company"),
          lifecycle: c.lifecycle,
        },
        created,
      );
      contactIds.set(c.email, made.id);
    }
    out(`  ${companyIds.size} companies, ${contactIds.size} contacts`);

    out("3. deals and notes");
    const dealIds = index(
      (await tool("list_crm_deals", { limit: 200 }, deals)).deals,
      (d) => d.title,
    );
    for (const d of DEALS) {
      if (dealIds.has(d.title)) continue;
      const contact = CONTACTS.find((c) => c.email === d.contact);
      if (!contact) throw new Error(`seed data: deal "${d.title}" names an unknown contact`);
      const made = await tool(
        "save_crm_deal",
        {
          title: d.title,
          stage: d.stage,
          value: d.value,
          contactId: must(contactIds, d.contact, "contact"),
          companyId: must(companyIds, contact.company, "company"),
        },
        created,
      );
      dealIds.set(d.title, made.id);
      await tool("add_crm_note", { dealId: made.id, kind: "note", text: d.note }, z.unknown());
    }
    out(`  ${dealIds.size} deals`);

    out("4. follow-ups");
    for (const f of FOLLOWUPS) {
      const dealId = must(dealIds, f.deal, "deal");
      await tool(
        "create_entry",
        {
          collection: "followups",
          data: {
            deal_id: dealId,
            title: f.title,
            due_at: isoDay(now, f.inDays),
            status: "open",
            owner_email: f.owner,
          },
          idempotencyKey: `seed-followup:${dealId}:${f.title}`,
        },
        z.unknown(),
      );
    }
    out(`  ${FOLLOWUPS.length} follow-ups`);

    out("5. attachment (Media, one-call upload)");
    const dealId = must(dealIds, ATTACHMENT.deal, "deal");
    const have = await tool(
      "query_entries",
      {
        collection: "attachments",
        where: [{ field: "deal_id", op: "eq", value: dealId }],
        limit: 1,
      },
      z.object({ entries: z.array(z.unknown()) }),
    );
    if (have.entries.length > 0) {
      out("  exists, skipped");
      return;
    }
    const file = await tool(
      "media_upload",
      {
        filename: ATTACHMENT.filename,
        contentType: ATTACHMENT.contentType,
        dataBase64: Buffer.from(ATTACHMENT.text).toString("base64"),
        visibility: "private",
        tags: ["crm", "proposal"],
      },
      z.object({ id: z.string().min(1) }),
    );
    await tool(
      "create_entry",
      {
        collection: "attachments",
        data: {
          deal_id: dealId,
          media_id: file.id,
          name: ATTACHMENT.filename,
          content_type: ATTACHMENT.contentType,
          uploaded_by: TEAM[2]?.email,
        },
        idempotencyKey: `seed-attachment:${dealId}:${ATTACHMENT.filename}`,
      },
      z.unknown(),
    );
    out(`  ${ATTACHMENT.filename} on "${ATTACHMENT.deal}"`);
  } finally {
    await send("tokens.revoke", manage.revokeToken(minted.info.id), z.unknown());
    out("seed token revoked");
  }
  out("done");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  seed(process.env).catch((err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
