// THE ATTACK SURFACE OF SEVENZ, read from the repo -- and the reviewed list
// of what each piece is supposed to allow.
//
// Two halves, and the point of the file is that they are compared:
//
//   - `parseSurface()` reads what EXISTS today: every table and view, every
//     SECURITY DEFINER function with who can execute it (from the grants and
//     revokes in the migrations, in order), every route under app/api, every
//     public page and every storage bucket.
//   - `MANIFEST` says what was REVIEWED: the same pieces, each with the
//     exposure it is meant to have and how the attack reaches a victim's row.
//
// `qa:attack-coverage` fails when the two disagree -- a new table, function,
// route or bucket nobody classified, or a function whose exposure changed.
// That is the owner's rule of 2026-11-02 made mechanical: «con cada nueva
// liberación se debe evaluar qué nuevos casos se deben incluir en el qa
// checklist para no dejar por fuera batches de seguridad en esas nuevas
// funcionalidades». A checklist line can be skipped; a red suite cannot.
//
// `qa:attack` reads the same MANIFEST to aim its attacks, so adding a piece
// here is also what puts it under attack.
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// fileURLToPath and not `.pathname`: the repo lives under «Jesus Delgado», and
// a URL path keeps that space as %20.
const ROOT = fileURLToPath(new URL("..", import.meta.url));

// ── 1. What exists ───────────────────────────────────────────────────────

function migrationFiles() {
  const dir = join(ROOT, "supabase");
  const numbered = readdirSync(dir).filter((f) => /^\d+_.*\.sql$/.test(f)).sort();
  return [join(dir, "schema.sql"), ...numbered.map((f) => join(dir, f))].filter((f) => existsSync(f));
}

const ROLES = ["public", "anon", "authenticated", "service_role"];

// Splits a role list such as «public, anon, authenticated».
const rolesIn = (txt) => ROLES.filter((r) => new RegExp(`\\b${r}\\b`, "i").test(txt));

export function parseSurface() {
  const tables = new Set();
  const views = new Set();
  const buckets = new Set();
  // name -> { securityDefiner, trigger, params: [{name, type}], acl: Set<role> }
  const functions = new Map();

  for (const file of migrationFiles()) {
    // Comments out first: they quote SQL all the time.
    const sql = readFileSync(file, "utf8").replace(/--[^\n]*/g, "");

    for (const m of sql.matchAll(/create table (?:if not exists )?public\.(\w+)/gi)) tables.add(m[1]);
    for (const m of sql.matchAll(/drop table (?:if exists )?public\.(\w+)/gi)) tables.delete(m[1]);
    for (const m of sql.matchAll(/create (?:or replace )?view public\.(\w+)/gi)) views.add(m[1]);
    for (const m of sql.matchAll(/insert into storage\.buckets[\s\S]*?values\s*\(\s*'([^']+)'/gi)) buckets.add(m[1]);

    // Statements in file order, so a revoke after a create wins, and a grant
    // after a revoke wins again.
    const stmt = /(create (or replace )?function public\.(\w+)\s*\(([\s\S]*?)\)\s*returns\s+([\s\S]*?)\bas\s+\$)|(drop function (?:if exists )?public\.(\w+))|(grant execute on function public\.(\w+)\s*\([^)]*\)\s*to\s+([^;]+);)|(revoke (?:execute|all)(?: privileges)? on function public\.(\w+)\s*\([^)]*\)\s*from\s+([^;]+);)|(alter function public\.(\w+)\s*\([^)]*\)\s*rename to (\w+))/gi;
    for (const m of sql.matchAll(stmt)) {
      if (m[1]) {
        const name = m[3];
        const prev = functions.get(name);
        const params = m[4]
          .split(",")
          .map((p) => p.trim())
          .filter(Boolean)
          .map((p) => {
            const [pname, ...rest] = p.replace(/\s+default\s+[\s\S]*$/i, "").split(/\s+/);
            return { name: pname, type: rest.join(" ").toLowerCase(), optional: /\bdefault\b/i.test(p) };
          });
        functions.set(name, {
          securityDefiner: /security definer/i.test(m[5]),
          trigger: /^\s*trigger\b/i.test(m[5]),
          params,
          // A NEW function is executable by PUBLIC *and*, on Supabase, by
          // anon, authenticated and service_role EXPLICITLY -- the project's
          // default privileges grant all three. So `revoke … from public,
          // anon` still leaves every logged-in owner in. That is not theory:
          // the first version of this reader modelled plain Postgres (PUBLIC
          // only), classified share_link_owner and get_shared_catalog_preview
          // as server-only, and `qa:attack` showed an owner calling both.
          // `create or replace` of an existing one keeps its grants.
          acl: m[2] && prev ? prev.acl : new Set(["public", "anon", "authenticated", "service_role"]),
        });
      } else if (m[6]) {
        functions.delete(m[7]);
      } else if (m[8]) {
        const f = functions.get(m[9]);
        if (f) for (const r of rolesIn(m[10])) f.acl.add(r);
      } else if (m[11]) {
        const f = functions.get(m[12]);
        if (f) for (const r of rolesIn(m[13])) f.acl.delete(r);
      } else if (m[14]) {
        const f = functions.get(m[15]);
        if (f) { functions.delete(m[15]); functions.set(m[16], f); }
      }
    }

    // THE LOOP FORM, used by 058, 061 and 062: a DO block walks an array of
    // 'public.fn(args)' strings and runs `execute format('revoke … %s from …')`
    // on each. A reader that only knows the plain statement classifies all of
    // those as public -- which is how this file first reported eight /admin
    // functions open to anyone while the database refused every call.
    for (const block of sql.matchAll(/do \$\$[\s\S]*?end \$\$;/gi)) {
      const body = block[0];
      const names = [...body.matchAll(/'public\.(\w+)\s*\(/g)].map((x) => x[1]);
      if (!names.length) continue;
      for (const r of body.matchAll(/format\('revoke (?:execute|all) on function %s from ([^']+)'/gi))
        for (const n of names) { const f = functions.get(n); if (f) for (const role of rolesIn(r[1])) f.acl.delete(role); }
      for (const g of body.matchAll(/format\('grant execute on function %s to ([^']+)'/gi))
        for (const n of names) { const f = functions.get(n); if (f) for (const role of rolesIn(g[1])) f.acl.add(role); }
    }
  }

  const exposure = (acl) =>
    acl.has("public") || acl.has("anon") ? "public" : acl.has("authenticated") ? "owner" : "service";

  const definers = new Map(
    [...functions]
      .filter(([, f]) => f.securityDefiner && !f.trigger)
      .map(([name, f]) => [name, { exposure: exposure(f.acl), params: f.params }]),
  );

  const apiDir = join(ROOT, "app", "api");
  const routes = [];
  const walk = (dir, rel) => {
    for (const e of readdirSync(dir)) {
      const full = join(dir, e);
      if (statSync(full).isDirectory()) walk(full, `${rel}/${e}`);
      else if (e === "route.ts") routes.push(`/api${rel}`);
    }
  };
  walk(apiDir, "");
  // Route handlers OUTSIDE app/api too. Until 2026-12-12 only app/api was walked, so MS-56's
  // public `app/s/[token]/w/[code]/route.ts` reached dev unclassified and nothing said so.
  // Route groups «(app)» are not part of the URL.
  const walkApp = (dir, rel) => {
    for (const e of readdirSync(dir)) {
      const full = join(dir, e);
      if (statSync(full).isDirectory()) {
        if (rel === "" && e === "api") continue;
        walkApp(full, /^\(.*\)$/.test(e) ? rel : `${rel}/${e}`);
      } else if (e === "route.ts") routes.push(rel || "/");
    }
  };
  walkApp(join(ROOT, "app"), "");

  // Server actions: every exported async function of a file that starts
  // with "use server". Keyed like the dev manifest keys them.
  const actions = [];
  const walkActions = (dir) => {
    for (const e of readdirSync(dir)) {
      const full = join(dir, e);
      if (statSync(full).isDirectory()) { if (e !== "node_modules") walkActions(full); continue; }
      if (!/\.tsx?$/.test(e)) continue;
      const src = readFileSync(full, "utf8");
      if (!/^\s*["']use server["']/m.test(src.slice(0, 400))) continue;
      const rel = full.slice(ROOT.length).replace(/\\/g, "/").replace(/^\//, "");
      for (const m of src.matchAll(/^export async function (\w+)/gm)) actions.push(`${rel}#${m[1]}`);
    }
  };
  walkActions(join(ROOT, "app"));
  walkActions(join(ROOT, "lib"));

  return { tables: [...tables].sort(), views: [...views].sort(), definers, routes: routes.sort(), buckets: [...buckets].sort(), actions: actions.sort() };
}

// ── 2. What was reviewed ─────────────────────────────────────────────────
//
// For every table and view: how to find the VICTIM's rows (`via`), so the
// attack can try to read and write them as another owner. `none` means the
// table holds no owner data an owner should reach at all.

export const MANIFEST = {
  tables: {
    applied_data_migrations: { via: "none" },
    bcv_exchange_rate_fetches: { via: "none", note: "public BCV rate; owners read it" },
    // Migration 294: «this business changed» marks and each business's secret channel name. No
    // grant to anon or authenticated at all; only the definer functions below touch them.
    change_log: { via: "none", note: "ids and timestamps only; read through change_marker(token)" },
    change_channels: { via: "none", note: "the secret channel tokens; handed out by my_change_channel()" },
    // 262 (PL-52): an owner's team and job titles. Read-only for sessions (the
    // owner reads the team, a member reads their own row); only the server writes.
    business_job_titles: { via: "owner" },
    business_members: { via: "owner" },
    // 275 (PL-52 phase 1): the invitation tokens. No session may read or write
    // them, not even the owner's: only the server, which checks who asks.
    business_member_invite_links: { via: "none" },
    catalog_order_items: { via: "order" },
    catalog_orders: { via: "owner" },
    catalog_share_links: { via: "owner" },
    client_feedback: { via: "none" },
    client_flags: { via: "owner" },
    client_hides: { via: "owner" },
    client_identities: { via: "none" },
    client_whatsapp_consents: { via: "none" },
    clients: { via: "owner" },
    import_notifications: { via: "owner" },
    // 180: the switch and the log of the ledger rules. No session may touch
    // either; the triggers reach them through definer helpers.
    ledger_rule_hits: { via: "none" },
    ledger_rules: { via: "none" },
    // Migration 182 (DM-12): the cleanup's switch and its log. Service role only.
    storage_cleanup_log: { via: "none" },
    storage_cleanup_settings: { via: "none" },
    link_opens: { via: "client" },
    movement_deletions: { via: "client" },
    movement_rejections: { via: "none" },
    movements: { via: "client" },
    owner_exchange_settings: { via: "owner" },
    // 179: payment handles. Nothing anonymous may read them (decision of `043`).
    owner_payment_methods: { via: "owner" },
    owners: { via: "id" },
    // 192 (C2 of PL-22): devices, the «No fui yo» token and the reset mark. Only the
    // server writes or reads them; a session may ask one boolean through my_security_state.
    owner_devices: { via: "none" },
    // 199: the places a device signed in from. Server only, same as the devices.
    owner_device_places: { via: "none" },
    owner_security_state: { via: "none" },
    owner_security_tokens: { via: "none" },
    // 227 (PL-48 step 1.3): every privilege revoked; reached only through its functions.
    account_deletion_requests: { via: "none" },
    // 193 (C1 of PL-22): the second-factor codes and the access audit. Server only.
    owner_login_codes: { via: "none" },
    owner_security_audit: { via: "none" },
    // 198: KAMs, their commission and what the business told them. Internal, no policy
    // and no grant: /admin reads them through definers and `qa:kam` checks the 42501s.
    kams: { via: "none" },
    account_kam_assignments: { via: "none" },
    kam_commissions: { via: "none" },
    kam_commission_payments: { via: "none" },
    account_feedback: { via: "none" },
    account_commercial_events: { via: "none" },
    plans: { via: "none" },
    // 236-238 (CT-186): the layaway. Read-only to the owner (select grant, no write grant); every
    // write goes through its definer functions. `layaways` carries `owner_id`; the six children
    // reach the owner through it, so qa:attack plants one layaway of B's with a row in each and
    // reads them by `layaway_id`.
    layaways: { via: "owner" },
    layaway_lines: { via: "layaway" },
    layaway_installments: { via: "layaway" },
    layaway_payments: { via: "layaway" },
    layaway_deadline_changes: { via: "layaway" },
    layaway_cancellations: { via: "layaway" },
    layaway_retentions: { via: "layaway" },
    product_currencies: { via: "product" },
    product_hides: { via: "owner" },
    // 184: one per product; the composite key keeps a product off another owner's
    product_categories: { via: "owner" },
    // Migration 228 (CT-184). All three carry `owner_id`; anon has nothing on them.
    promotions: { via: "owner" },
    promotion_groups: { via: "owner" },
    promotion_group_items: { via: "owner" },
    // 219 (CT-182): a product's barcodes; the owner reads and writes his own, and the policy
    // also checks that the product is his
    product_barcodes: { via: "owner" },
    // 268 and 272 (CT-195, «Crear con AI»): the stock added from a photographed receipt, the
    // receipt itself and what it says about the supplier. `qa:attack` plants a row of B's in each.
    stock_receipts: { via: "owner" },
    stock_entries: { via: "owner" },
    supplier_records: { via: "owner" },
    // 311 (MS-58, V9): what the owner owes a colleague; `qa:attack` plants one of B's and tries to
    // mark it paid, plant one in B's name and hang one of A's from B's sale.
    supplier_payables: { via: "owner" },
    sale_returns: { via: "owner" },
    // 183 (CT-162): inventory notices; the owner reads and marks read, only a definer writes
    stock_alerts: { via: "owner" },
    product_price_overrides: { via: "product" },
    // 204 (CT-171): photos 2 to 5; the owner reads and writes through the product
    product_photos: { via: "product" },
    products: { via: "owner" },
    rate_limit_counters: { via: "none" },
    rate_limiters: { via: "none" },
    report_assistant_notes: { via: "owner" },
    sale_lines: { via: "sale" },
    sale_payments: { via: "sale" },
    sales: { via: "owner" },
    // 252 (CT-105): the bell notice of a deleted sale that left no movement.
    sale_deletions: { via: "owner" },
    schema_migrations: { via: "none" },
    share_links: { via: "client" },
    subscription_events: { via: "owner" },
    subscriptions: { via: "owner" },
    transaction_codes: { via: "none" },
    usdt_p2p_rate: { via: "none" },
    whatsapp_cron_runs: { via: "none" },
    // 305: one row per run of the 8:00 sales greeting. Server only, no policy.
    sales_greeting_runs: { via: "none" },
    // 205: who was overdue in the last Thursday message. Server only, no policy.
    whatsapp_attention_memory: { via: "none" },
    // 206: which products and orders were on the last Thursday message. Server only.
    whatsapp_attention_item_memory: { via: "none" },
    whatsapp_sends: { via: "owner" },
    // 217: one row per inactivity nudge. Server only, no policy: the owner never reads it.
    inactivity_nudges: { via: "none" },
    // 300 (MS-58): the sales chat's messages, drafts and shared-number choices. Server only: RLS
    // on, no policy, no grant to anon or authenticated. The webhook reaches them through the
    // functions of 301, after checking Kapso's signature and who wrote.
    sales_chat_messages: { via: "none" },
    sales_chat_drafts: { via: "none" },
    sales_chat_senders: { via: "none" },
    // The day's conversation of the assistant (migration 302). Server only, through the functions below.
    sales_chat_turns: { via: "none" },
    // 264 (MS-5): each device's push address, and one row per push sent. Server only: RLS on,
    // no policy and no grant. The actions read them with the service key AFTER checking the
    // session, filtered by `owner_id = user.id`.
    push_subscriptions: { via: "none" },
    push_sends: { via: "none" },
    // 291 (MS-5): the queue of stock pushes, filled by triggers on products and owners and drained
    // by /api/cron/push-stock. Server only: RLS on, no policy, all revoked from anon and
    // authenticated. The owner never reads it; he reads the push on his phone.
    push_stock_events: { via: "none" },
    client_summary: { via: "owner" },
    client_summary_all: { via: "owner" },
  },

  // Every SECURITY DEFINER function, with the exposure it is MEANT to have:
  //   service -- only the server's key; anon and any owner must get 42501.
  //   owner   -- any logged-in owner; it must check ownership itself and never
  //              hand back another business's data.
  //   public  -- reachable without an account ON PURPOSE (the client's link,
  //              the catalogue); it must answer nothing for a wrong token and
  //              nothing for another business's ids.
  // A function whose exposure in SQL differs from this list fails
  // `qa:attack-coverage`: either the migration is wrong, or this review is.
  definers: {
    // 262 (PL-52): who this session is for the business. Public on purpose:
    // 91 policies of role public call them, so anon must be able to run them
    // (and gets null/false). They only ever answer about the caller.
    current_owner_id: "public",
    is_business_owner: "public",
    member_can: "public",
    // 262: the same, in one call, for the server's getSessionContext().
    my_session_context: "owner",
    // 275 (PL-52 phase 1). The cap, the plan-change sync, the pick and the
    // session ending are the server's (it checks the owner first). The two
    // «my_» ones answer only about the caller and take no id.
    team_cap: "service",
    // 300 and 301 (MS-58): the sales chat's webhook, service role only. Each checks the owner
    // against the number that wrote (choose_business) or takes the owner the webhook resolved.
    record_sales_chat_message: "service",
    sales_chat_owners_by_phone: "service",
    sales_chat_choose_business: "service",
    sales_chat_set_greeting: "service",
    // 305: the 8:00 greeting, read and logged by its cron; the /admin card.
    sales_greeting_targets: "service",
    sales_greeting_run_record: "service",
    admin_sales_greeting_health: "service",
    sales_chat_claim_offer: "service",
    sales_chat_create_draft: "service",
    sales_chat_answer_price: "service",
    sales_chat_mark_message: "service",
    sales_chat_add_turn: "service",
    sales_chat_turns_since: "service",
    sales_chat_purge_turns: "service",
    sales_chat_create_app_draft: "service",
    // 306: the business's client_summary rows for the WhatsApp chat (D78, D80), one owner.
    sales_chat_business_rows: "service",
    // The app's side: the signed-in owner's own draft, checked against auth.uid() inside.
    my_sales_chat_draft: "owner",
    use_my_sales_chat_draft: "owner",
    // Migration 309 (D85, D88): the card saved once, the chat's search and its photo cleanup.
    claim_my_sales_chat_draft: "owner",
    unclaim_my_sales_chat_draft: "owner",
    sales_chat_search_turns: "service",
    sales_chat_stale_chat_photos: "service",
    my_team_cap: "owner",
    sync_team_to_plan: "service",
    choose_team_after_plan_change: "service",
    my_membership: "owner",
    end_member_sessions: "service",
    auth_user_id_by_email: "service",
    // 260 (PL-52): read-only listing of policies, functions and triggers for
    // the qa suites. Server only.
    security_inventory: "service",
    admin_asegura_suscripcion: "service",
    admin_bloquear: "service",
    admin_cambiar_plan: "service",
    admin_credit_inputs: "service",
    admin_credit_movements: "service",
    // 191 (B of PL-22): the credit balances born from a return that /admin lists. Read-only.
    admin_credit_watch: "service",
    // 192 (C2 of PL-22): sign-in devices and «No fui yo». Server only, except the boolean.
    register_login_device: "service",
    // 258 (MS-56): automatic client notices in the owner's bell. The sender stores the figures
    // and the per-send marker; the button's route (/s/[token]/w/[code]) records the opening with
    // the service key. The three reads and the «mark read» answer only `auth.uid()`'s rows.
    whatsapp_send_note: "service",
    whatsapp_send_mark_opened: "service",
    owner_client_notices: "owner",
    owner_unread_client_notices: "owner",
    owner_mark_client_notices_read: "owner",
    // 266 (MS-5): what the push notices say about a catalogue order and a business. Called by
    // server code with no owner session (the public catalogue's order, the WhatsApp senders),
    // so there is no auth.uid() to filter by and nobody but the server may run them. They
    // replaced direct service-role reads of owners and catalog_orders, which production refuses.
    push_order_notice: "service",
    push_owner_business: "service",
    // 269 (MS-5): every business with a live push device and its morning figures. Only the
    // morning-summary cron calls it, with no owner session; a session gets 42501.
    push_morning_targets: "service",
    // 291 (MS-5): the stock queue's claim and close, and who gets the 3 p.m. open-orders reminder.
    // Only the two crons call them, with no owner session; anon and an owner get 42501.
    push_stock_claim: "service",
    push_stock_done: "service",
    push_open_orders_targets: "service",
    // 200: who gets `account_ready`. Only the sign-in and the cron call them.
    account_ready_target: "service",
    account_ready_pending: "service",
    // 201: whose trial ends in exactly 7 days. Only the cron calls it.
    trial_ending_targets: "service",
    // 217: the inactivity nudges. Cron only, and the unsubscribe route, which verifies an HMAC
    // before calling `product_tips_unsubscribe`.
    inactivity_nudge_targets: "service",
    inactivity_nudge_reserve: "service",
    inactivity_nudge_finish: "service",
    inactivity_nudged_owners: "service",
    product_tips_unsubscribe: "service",
    // 205: the Monday and Thursday figures, the book judge and the Thursday memory. Cron only.
    whatsapp_business_weekly_targets: "service",
    whatsapp_ledger_states: "service",
    whatsapp_attention_remember: "service",
    // 206: today's products and orders that need attention, read by the two above.
    whatsapp_attention_items: "service",
    // Migration 278: which businesses write three decimals, for the daily batches.
    usd_eur_decimals_by_owner: "service",
    // 213: the month's sale lines and returns of one business, and who already got
    // `cierre_mensual`. Cron only: an owner calling the first could read any business by id.
    whatsapp_monthly_close_rows: "service",
    whatsapp_monthly_closes_sent: "service",
    create_not_me_token: "service",
    peek_not_me_token: "service",
    consume_not_me_token: "service",
    clear_must_reset_password: "service",
    my_security_state: "owner",
    // 193 (C1 of PL-22): the codes, the switch, the gate before a session, the admin's two
    // actions. Only `my_second_factor` answers a session, and only about itself.
    create_login_code: "service",
    mark_login_code_delivered: "service",
    verify_login_code: "service",
    login_code_recently_verified: "service",
    set_second_factor: "service",
    my_second_factor: "owner",
    // 227 (PL-48 step 1.3): recording a deletion request is service-only, after the code; the
    // owner reads and cancels only his own (auth.uid()); the senders' list is service-only.
    // qa:eliminar-cuenta proves the owner and anon get 42501 on the two service ones.
    request_account_deletion: "service",
    my_account_deletion: "owner",
    cancel_my_account_deletion: "owner",
    owners_pending_deletion: "service",
    // 229: running a deletion from /admin. All service-only; qa:eliminar-cuenta-borrado drives
    // them end to end (refused before due, refused twice, nothing left outside the keep list).
    admin_account_deletions: "service",
    admin_account_deletion_check: "service",
    admin_purge_account: "service",
    admin_account_leftovers: "service",
    security_account: "service",
    second_factor_gate: "service",
    owner_security_facts: "service",
    log_security_audit: "service",
    admin_cuenta_seguridad: "service",
    admin_set_owner_email: "service",
    admin_cuenta_historial: "service",
    // 198, the KAM. All of them `requireSuperadmin()` first, in `kam-actions.ts`.
    admin_log_commercial: "service",
    admin_kam_list: "service",
    admin_kam_create: "service",
    admin_kam_update: "service",
    admin_kam_assign: "service",
    admin_commission_save: "service",
    admin_commission_pay: "service",
    admin_feedback_add: "service",
    admin_commercial_attach: "service",
    admin_account_commercial: "service",
    admin_account_security_log: "service",
    admin_cuentas_lista: "service",
    admin_dar_demo: "service",
    admin_desbloquear: "service",
    admin_guarda_comprobante: "service",
    admin_ingresos_por_mes: "service",
    admin_marcar_prueba: "service",
    admin_metrics_by_owner: "service",
    admin_metrics_by_owner_money: "service",
    admin_metrics_health: "service",
    admin_metrics_orders: "service",
    admin_metrics_summary: "service",
    admin_metrics_timeseries: "service",
    admin_metrics_totals: "service",
    admin_metrics_transactions: "service",
    admin_metrics_transactions_trend: "service",
    admin_owner_options: "service",
    admin_registrar_pago: "service",
    admin_report_assistant_health: "service",
    admin_tx_rows: "service",
    // 233: the pitch deck figures of /admin. `requireSuperadmin()` first (lib/admin/metrics.ts).
    // Revoked from public, anon and authenticated.
    admin_metrics_adoption: "service",
    admin_metrics_cohorts: "service",
    admin_whatsapp_cron_salud: "service",
    bloquear_vencidas: "service",
    // Finding 7, closed by 178: a stranger froze the libreta queue for 24.9 days.
    claim_rate_limit_slot: "service",
    // Finding 8, closed by 178: only SECURITY DEFINER triggers call it.
    generar_codigo_transaccion: "service",
    // 180, the ledger rules. The log is written only by this one, which no
    // session may execute.
    ledger_rule_hit: "service",
    // Migration 182: which files nobody uses. Only the cron route behind
    // CRON_SECRET calls them; a session gets 42501.
    storage_orphan_candidates: "service",
    storage_orphan_recheck: "service",
    // Migration 209: which product photos in use have no stored thumbnail. Same
    // caller and same closing as the two above; `qa:storage-cleanup` T3b checks
    // that an anonymous caller gets 42501.
    product_photos_missing_thumbnail: "service",
    // 180: the insert guard runs as the caller and asks whether the rules are
    // on, so any owner may execute it. It returns a boolean and nothing else.
    // Revoking it from `authenticated` refused every direct fiado and abono
    // with 42501 in dev (caught by qa:ledger-console on 2026-11-02).
    ledger_rules_enforced: "owner",
    // 180: granted to `authenticated` because the trigger functions run as the
    // caller and need it to log and refuse. Called over RPC instead of from a
    // trigger it does nothing (`pg_trigger_depth() = 0`), so an owner cannot
    // fill the log or raise anything with it.
    ledger_refuse: "owner",
    catalog_link_owner: "service",
    claim_rate_limit_quota: "service",
    client_whatsapp_consent_state: "service",
    create_catalog_order_core: "service",
    get_current_usdt_rate: "service",
    // Finding 9, closed by 178: its migration never named authenticated.
    get_shared_catalog_preview: "service",
    get_shared_client_profile: "service",
    motivo_de_bloqueo_de: "service",
    movement_notice_target: "service",
    payment_group_of: "service",
    payment_group_summary: "service",
    product_catalog_currencies: "service",
    record_client_whatsapp_consent: "service",
    revoke_client_whatsapp_consent: "service",
    set_usdt_p2p_rate: "service",
    // Finding 9, closed by 178: its migration never named authenticated.
    share_link_owner: "service",
    upsert_report_assistant_note: "service",
    whatsapp_cron_run_registrar: "service",
    // 218: the candidates of the per-cuota notices, called only by the cron.
    whatsapp_cuotas_candidatas: "service",
    whatsapp_destinatarios_atencion: "service",
    whatsapp_destinatarios_plazo: "service",
    whatsapp_destinatarios_resumen: "service",
    whatsapp_send_begin: "service",
    whatsapp_send_finish: "service",
    whatsapp_share_token_for_client: "service",
    // 183: the single writer of stock_alerts, reached only from triggers and refresh_stock_alerts
    sync_stock_alert: "service",
    client_accepts_whatsapp: "owner",
    import_libreta: "owner",
    // 175/177: only the owner's own trial end
    mi_fin_de_prueba: "owner",
    mi_motivo_de_bloqueo: "owner",
    // 177: no longer callable by a stranger
    owner_puede_escribir: "owner",
    record_movement_rejection: "owner",
    // 183: takes no argument, acts on auth.uid()'s products only
    refresh_stock_alerts: "owner",
    record_owner_declared_whatsapp_consent: "owner",
    registrar_abono_repartido: "owner",
    registrar_devolucion: "owner",
    registrar_devolucion_contado: "owner",
    eliminar_devolucion: "owner",
    restaurar_devolucion: "owner",
    revoke_owner_declared_whatsapp_consent: "owner",
    whatsapp_consent_for_phone: "owner",
    // the public catalogue; the price comes from the product (qa:orden)
    create_catalog_order: "public",
    // the client's link, by token
    get_shared_balance: "public",
    // Migration 294: the newest change id of the business behind a secret channel token. A number,
    // and null for a token that names nobody; qa:datos-en-sesion tries a made-up one.
    change_marker: "public",
    // 294: the caller's own business's channel token and newest change. No argument.
    my_change_channel: "owner",
    // 294: which tables carry the change trigger, for qa:datos-en-sesion.
    change_log_coverage: "service",
    // Migration 278: 2 or 3, the decimals of the business behind a link. A number and nothing else.
    link_usd_eur_decimals: "public",
    // public catalogue, by token
    get_shared_catalog: "public",
    // 228-232 (CT-184): the promotion a catalogue shows, by the catalogue's token. Returns the
    // banner, the dates and the percent per product of THAT business, and nothing when the
    // catalogue channels are off.
    get_shared_promotion: "public",
    // 231/232: the caller's own percents for the direct sale. No argument: it reads auth.uid().
    owner_promotion_percents: "owner",
    // 280 (PL-52): opens or brings back the caller's own «Mostrador». No argument: the business
    // comes from the session, and it answers nothing without a selling permission.
    ensure_walk_in_client: "owner",
    // 280: the server's own ways in, for what production refuses to its key on the tables. With
    // the first one in a session, a cashier would erase his sale without a notice.
    undo_half_saved_sale: "service",
    seal_catalog_order: "service",
    // 282: undoes a client an employee created a moment ago for something that failed.
    undo_new_client: "service",
    team_business_facts: "service",
    // 228/230: helpers called only from inside the functions above and create_catalog_order_core.
    // Revoked from public, anon and authenticated, with no grant.
    business_today: "service",
    promotion_last_day: "service",
    active_promotion: "service",
    promotion_percent: "service",
    // the client's link, by token
    get_shared_days_since_payment: "public",
    // the client's link, by token
    get_shared_open_charges: "public",
    // 241 (CT-186, stage 6): the client's layaways, by token. Resolves the client through
    // share_links and returns only his layaways; an unknown token returns null. The detail page
    // looks the layaway up inside this answer, never by the id in the URL alone.
    get_shared_layaways: "public",
    // 236-239 (CT-186): the owner's layaway writes. Each one finds the layaway by id AND
    // `owner_id = auth.uid()` and refuses another owner's with `apartado_no_encontrado`; qa:attack
    // runs all six against B's layaway with real arguments and reads B's rows afterwards.
    // `layaway_book` is internal: revoked from every session (237).
    create_layaway: "owner",
    add_layaway_payment: "owner",
    deliver_layaway: "owner",
    cancel_layaway: "owner",
    change_layaway_deadline: "owner",
    trash_layaway: "owner",
    restore_layaway: "owner",
    layaway_book: "service",
    // 235 (the Max plan): the photo cap. `product_photo_cap` takes any owner's id and is for the
    // server; `my_product_photo_cap` answers only about auth.uid(). qa:fotos covers both.
    product_photo_cap: "service",
    my_product_photo_cap: "owner",
    // 308 (MS-58, D84): the payment reference read from a capture. Both act only on auth.uid()'s
    // own sales (owner_id = auth.uid()); qa:attack-actions asks another owner's reference through
    // referenciaDelPagoUsada and expects nothing back.
    set_my_sale_payment_reference: "owner",
    my_sale_payment_reference_use: "owner",
    // 310 (MS-58, owner's decision of 2026-12-29, «Sumar los dos»): each capture's reference on the
    // payment of those bolívares. Acts only on auth.uid()'s own sales and never overwrites a
    // reference; called by guardarVentaDelChat right after the sale it just created.
    set_my_sale_payment_reference_by_amount: "owner",
    // 243 (CT-186, stage 7): the layaway's WhatsApp notices. Called only by the server with the
    // service key (lib/whatsapp/layaway-notices.ts) or from inside other definer functions.
    // Revoked from public, anon and authenticated.
    layaway_as_json: "service",
    layaway_notices_blocked_reason: "service",
    layaway_notices_plan: "service",
    layaway_notice_target: "service",
    // 246: the success screen's «Le enviamos el resumen por WhatsApp» reads the send log through
    // it, with the service key and the session's owner id. Revoked from the other three.
    whatsapp_send_status: "service",
    whatsapp_layaway_cuotas_candidatas: "service",
    // public catalogue, by token
    get_shared_product: "public",
    // 226: the logo for the balance link's preview card, by token. Read-only: it returns
    // what get_shared_balance already gives the same caller, without recording a visit
    share_link_logo: "public",
    // public catalogue, by token
    get_shared_products: "public",
    // 204: extra photos of a product the public page would show, by token
    get_shared_product_photos: "public",
    // token → client; nothing without a valid token
    resolve_shared_client: "public",
    // the client leaves their ID number, by token
    submit_shared_document_id: "public",
  },

  // Every server action, and how it is attacked:
  //   atacada   -- by qa:attack-actions, over HTTP, with a positive control
  //   cubierta: -- by another suite that already attacks it, check named
  //   excluida: -- left out on purpose, reason written
  // A new action with no line here fails qa:attack-coverage.
  actions: {
    // PL-52 phase 1: the team. Attacked with B's invitee, and by an employee.
    "app/(app)/profile/equipo/actions.ts#inviteMember": "atacada",
    "app/(app)/profile/equipo/actions.ts#updateMember": "atacada",
    "app/(app)/profile/equipo/actions.ts#removeMember": "atacada",
    "app/(app)/profile/equipo/actions.ts#resendInvite": "atacada",
    "app/(app)/profile/equipo/actions.ts#copyInviteLink": "atacada",
    "app/(app)/profile/equipo/actions.ts#chooseWhoStays": "atacada",
    "app/equipo/entrar/actions.ts#acceptInvite": "atacada",
    "app/equipo/perfil/actions.ts#saveMyName": "atacada",
    "app/(app)/asistente/actions.ts#enviarAlAsistente": "atacada",
    "app/(app)/asistente/actions.ts#contestarOpcion": "atacada",
    "app/(app)/asistente/actions.ts#guardarVentaDelChat": "atacada",
    "app/(app)/asistente/actions.ts#descartarVentaDelChat": "atacada",
    // V6 (2026-12-29): the product's form puts the product it just created in the sale's card.
    "app/(app)/asistente/actions.ts#productoCreadoEnLaVenta": "atacada",
    "app/(app)/asistente/actions.ts#productoParaLaHoja": "atacada",
    "app/(app)/asistente/actions.ts#productoCreadoEnElChat": "atacada",
    "app/(app)/asistente/actions.ts#abrirVentaDeWhatsApp": "atacada",
    "app/(app)/asistente/actions.ts#buscarEnElChat": "atacada",
    "app/(app)/asistente/actions.ts#listaDelAsistente": "atacada",
    "app/(app)/ventas/actions.ts#preciosParaElAsistente": "atacada",
    "app/(app)/abonos/actions.ts#registrarAbonoDirigido": "cubierta: qa:abono-accion, abono dirigido a un fiado de OTRO dueño",
    "app/(app)/abonos/actions.ts#registrarAbonoRepartido": "atacada",
    // CT-186: restores a layaway from the bin. It reads the row with `.eq("owner_id", user.id)`
    // before calling `restore_layaway`, and that function refuses another owner's layaway.
    // CT-186: the layaway's writes. All of them go through `abrir()`, which reads the layaway with
    // `.eq("owner_id", user.id)` before any function runs, and the function behind each one refuses
    // another owner's layaway again. Not attacked over HTTP: a successful control sends a Mixpanel
    // event, and `abonarApartado`'s can send the client a WhatsApp. Their functions are attacked
    // with B's real layaway in qa:attack, section 3b, and the rows of qa:apartados named here.
    "app/(app)/apartados/actions.ts#abonarApartado": "cubierta: qa:apartados, fila 6b («ni puede abonarle»), y qa:attack, «A → B · apartado»",
    "app/(app)/apartados/actions.ts#entregarApartado": "cubierta: qa:apartados, fila 14g («ni entregarlo»), y qa:attack, «A → B · apartado»",
    "app/(app)/apartados/actions.ts#cancelarApartado": "cubierta: qa:apartados, fila 14h («ni cancelarlo»), y qa:attack, «A → B · apartado»",
    "app/(app)/apartados/actions.ts#cambiarFechaLimite": "cubierta: qa:attack, «A → B · apartado» (cambiarle la fecha límite al apartado de B)",
    "app/(app)/apartados/actions.ts#eliminarApartado": "cubierta: qa:apartados, fila 14f («otro dueño no puede mandarlo a la papelera»), y qa:attack, «A → B · apartado»",
    // The owner's own switch: no id from the browser, it writes `owners` with `.eq("id", user.id)`.
    "app/(app)/apartados/actions.ts#cambiarAvisosDeApartado": "atacada",
    "app/(app)/apartados/actions.ts#leerAvisosDeApartado": "atacada",
    "app/(app)/apartados/actions.ts#restaurarApartado": "cubierta: qa:apartados, fila 19h («otro dueño no puede restaurarlo»)",
    // C2 of PL-22: unauthenticated by design, one-use token in, three fixed sentences out.
    // qa:new-device drives the function it calls with an invented, a used and an expired
    // token, and proves anon cannot call it; the action adds no decision of its own.
    "app/cuenta/no-fui-yo/[token]/actions.ts#confirmNotMe": "cubierta: qa:new-device, token inventado, usado y caducado; anon sin permiso",
    // 2026-11-17, the nudge email's unsubscribe: unauthenticated by design, a signed token in,
    // one fixed sentence out, and all it can do is turn the tips OFF.
    "app/consejos/baja/[token]/actions.ts#confirmUnsubscribe": "cubierta: qa:avisos-inactividad, token inventado, firma de otro dueño y vacío; anon sin permiso sobre product_tips_unsubscribe",
    // C1 of PL-22. The code screen's actions read a ten-minute ticket cookie and nothing
    // else; qa:segundo-factor drives the functions they call (wrong code, five misses, an
    // expired one, a forged ticket, a resend without the chain) and proves anon cannot.
    // ATTACKED since 2026-11-06, when the checklist found the ticket cookie unsigned and
    // the session opened for the e-mail it carried: qa:attack-actions sends an edited
    // cookie and a signed one carrying B's e-mail. The function-level cases stay in
    // qa:segundo-factor (código malo, cinco fallos, caducado, ticket ajeno).
    "app/login/codigo/actions.ts#verifyLoginCode": "atacada",
    "app/login/codigo/actions.ts#resendLoginCode": "cubierta: qa:segundo-factor, reenvío sin la cadena del ticket → bad_ticket",
    "app/login/codigo/actions.ts#abandonLoginCode": "excluida: borra una cookie propia y vuelve a /login; no lee ni escribe nada",
    // The owner's security actions: each re-reads the session and writes only its own rows;
    // the password ones go through verifyPassword (5 per 15 min) and the code ones through
    // verify_login_code. qa:segundo-factor covers the functions; the session half is the
    // same `getUser()` every action of the app starts with.
    // PL-48 step 1.3, «Eliminar mi cuenta». Mi negocio's three re-read the session; the web
    // door's two run without one by design (an email in, a code to that inbox, the same answer
    // with or without an account), with a signed ticket cookie built like the sign-in one.
    "app/(app)/profile/delete-account-actions.ts#startAccountDeletion": "cubierta: qa:eliminar-cuenta, el propósito delete_account y el tope de create_login_code",
    "app/(app)/profile/delete-account-actions.ts#confirmAccountDeletion": "cubierta: qa:eliminar-cuenta, el dueño y anon no pueden llamar request_account_deletion sin el código (42501)",
    "app/(app)/profile/delete-account-actions.ts#cancelAccountDeletion": "cubierta: qa:eliminar-cuenta, cancela solo el pedido propio; anon sin permiso (42501)",
    "app/eliminar-cuenta/actions.ts#requestWebDeletionCode": "cubierta: qa:eliminar-cuenta y el navegador el 2026-11-28, misma respuesta con y sin cuenta",
    // «Borrar ahora»: requireSuperadmin() first, like every /admin action, then the typed name
    // checked again on the server, then functions granted to service_role only.
    "app/admin/eliminaciones/actions.ts#accionBorrarCuenta": "cubierta: qa:eliminar-cuenta-borrado de punta a punta; requireSuperadmin() y el nombre escrito comprobado en el servidor",
    "app/eliminar-cuenta/actions.ts#confirmWebDeletion": "cubierta: qa:eliminar-cuenta, código con ticket ajeno → bad_ticket; cookie firmada como la de qa:attack-actions",
    "app/(app)/profile/security-actions.ts#startSecondFactorEnable": "cubierta: qa:segundo-factor, el código de prueba y su tope por hora",
    "app/(app)/profile/security-actions.ts#confirmSecondFactorEnable": "cubierta: qa:segundo-factor, verify_login_code y set_second_factor",
    "app/(app)/profile/security-actions.ts#disableSecondFactor": "cubierta: qa:segundo-factor, contraseña mala y el tope de 5 intentos",
    "app/(app)/profile/security-actions.ts#startNumberChange": "cubierta: qa:segundo-factor, contraseña mala, mismo número, tope",
    "app/(app)/profile/security-actions.ts#confirmNumberChange": "cubierta: qa:segundo-factor, el número guardado es el del código, no el del formulario",
    "app/(app)/profile/security-actions.ts#startPasswordChangeCode": "cubierta: qa:segundo-factor, sin factor no manda nada",
    // The admin's: requireSuperadmin() first, then the same functions.
    "app/admin/cuentas/security-actions.ts#accionReenviarRecuperacion": "cubierta: qa:attack-actions (un dueño recibe 404 en /admin), y el correo lo manda Supabase",
    "app/admin/cuentas/security-actions.ts#accionEnviarCodigoAdmin": "cubierta: qa:segundo-factor, purpose admin_email",
    "app/admin/cuentas/security-actions.ts#accionVerificarCodigoAdmin": "cubierta: qa:segundo-factor, verify_login_code",
    "app/admin/cuentas/security-actions.ts#accionCambiarCorreo": "cubierta: qa:segundo-factor, admin_set_owner_email rechaza un correo ya usado y exige la verificación reciente",
    "app/(app)/live/actions.ts#forgetKeptScreens": "atacada",
    "app/(app)/actions.ts#completeOnboarding": "atacada",
    "app/(app)/actions.ts#completeWelcome": "atacada",
    "app/(app)/actions.ts#getNotifications": "atacada",
    "app/(app)/actions.ts#getUnreadNotificationCount": "atacada",
    "app/(app)/actions.ts#logout": "atacada",
    "app/(app)/actions.ts#recordImportNotification": "atacada",
    "app/(app)/clients/[id]/actions.ts#flagClient": "atacada",
    "app/(app)/clients/[id]/actions.ts#hideClientPermanently": "atacada",
    "app/(app)/clients/[id]/actions.ts#restoreClient": "atacada",
    "app/(app)/clients/[id]/actions.ts#setClientProfilePicture": "atacada",
    "app/(app)/clients/[id]/actions.ts#setClientWhatsappNotices": "atacada",
    "app/(app)/clients/[id]/actions.ts#trashClient": "atacada",
    "app/(app)/clients/[id]/actions.ts#unflagClient": "atacada",
    "app/(app)/clients/[id]/actions.ts#updateClient": "atacada",
    // 6ca66e3 (2026-12-11): the long-press menu of the client lists reads the client by an id
    // from the browser; `.eq("owner_id")` in the action, attacked with B's client.
    "app/(app)/clients/[id]/actions.ts#clientMenuData": "atacada",
    "app/(app)/clients/nuevo/actions.ts#permisoDelNumero": "atacada",
    "app/(app)/clients/nuevo/actions.ts#registrarCliente": "atacada",
    "app/(app)/clients/nuevo/actions.ts#validarCliente": "atacada",
    "app/(app)/dashboard/actions.ts#deleteMovement": "atacada",
    "app/(app)/dashboard/actions.ts#getOrCreateShareLink": "atacada",
    "app/(app)/dashboard/actions.ts#guardarWhatsappDeCliente": "atacada",
    "app/(app)/dashboard/actions.ts#restoreMovement": "atacada",
    "app/(app)/dashboard/search-transactions.ts#searchTransactionsByCode": "atacada",
    "app/(app)/import/actions.ts#confirmImport": "atacada",
    "app/(app)/productos/actions.ts#buscarProductos": "atacada",
    // 2026-11-15: answers yes / no about the caller's own catalogue; asked for B's name.
    "app/(app)/productos/actions.ts#productNameTaken": "atacada",
    // v0.13.0 (CT-182): a scan answers only about the caller's own products, and a product's
    // codes are read through its owner. Asked with B's code and with B's product id.
    "app/(app)/productos/actions.ts#productoPorCodigo": "atacada",
    "app/(app)/productos/actions.ts#codigosDelProducto": "atacada",
    "app/(app)/productos/actions.ts#createProduct": "atacada",
    // «Importar excel» (2026-12-18). Both take ids from the browser: the new product's own id, sent
    // with B's, and the product to update.
    "app/(app)/productos/actions.ts#createProductsFromSheet": "atacada",
    "app/(app)/productos/actions.ts#updateProductFromSheet": "atacada",
    // «Crear con AI» (CT-195): adds to the stock of a product id from the browser. Needs 268.
    "app/(app)/productos/crear-con-ai/actions.ts#addStockFromReading": "atacada",
    // CT-197: both take an invoice's id from the browser. Need 285.
    "app/(app)/proveedores/actions.ts#correctInvoice": "atacada",
    "app/(app)/proveedores/actions.ts#deleteInvoice": "atacada",
    "app/(app)/proveedores/actions.ts#marcarDeudaPagada": "atacada",
    // CT-194 (b): both take product ids from the browser. Need 299.
    "app/(app)/productos/crear-con-ai/actions.ts#recordFirstPurchase": "atacada",
    "app/(app)/productos/crear-con-ai/actions.ts#pricingForReadings": "atacada",
    // 2026-12-19: takes nothing from the browser, answers only the caller's own catalogue.
    "app/(app)/productos/crear-con-ai/actions.ts#catalogueForReadings": "atacada",
    // 184: takes only a name and writes it for auth.uid(); no id of anyone's travels
    "app/(app)/devoluciones/actions.ts#registrarDevolucionDeContado": "cubierta: qa:devoluciones-contado, la función comprueba al dueño con sus propios derechos",
    "app/(app)/devoluciones/actions.ts#registrarDevolucion": "cubierta: qa:devoluciones, la función comprueba el dueño y rechaza fiados, líneas y clientes ajenos",
    "app/(app)/productos/actions.ts#crearCategoria": "cubierta: qa:categorias, el dueño solo crea en su negocio y el nombre repetido se rechaza",
    "app/(app)/productos/actions.ts#eliminarCategoria": "atacada",
    "app/(app)/productos/actions.ts#renombrarCategoria": "atacada",
    "app/(app)/productos/actions.ts#getOrCreateCatalogLink": "atacada",
    // CT-170 (210): the cover of B, a path out of A's folder, a link in the welcome, CSS in the colour.
    "app/(app)/productos/personalizar/actions.ts#saveCatalogBranding": "atacada",
    "app/(app)/productos/actions.ts#restoreProduct": "atacada",
    "app/(app)/productos/actions.ts#setProductPublished": "atacada",
    "app/(app)/productos/actions.ts#cambiarProveedorDesdeVenta": "atacada",
    "app/(app)/productos/actions.ts#trashProduct": "atacada",
    "app/(app)/productos/actions.ts#updateProduct": "atacada",
    "app/(app)/productos/actions.ts#productoParaEdicionRapida": "atacada",
    "app/(app)/productos/actions.ts#editarProductoDesdeVenta": "atacada",
    // CT-184 (v0.15.0): the campaigns, and the checkbox of a product inside them.
    "app/(app)/productos/actions.ts#promocionesParaProductoNuevo": "atacada",
    "app/(app)/productos/promociones/actions.ts#savePromotion": "atacada",
    "app/(app)/productos/promociones/actions.ts#endPromotion": "atacada",
    // 6ca66e3 (2026-12-11): «Eliminar» from the promotion's ⋮ menu, by an id from the browser.
    "app/(app)/productos/promociones/actions.ts#deletePromotion": "atacada",
    "app/(app)/productos/ordenes/actions.ts#descartarPedido": "atacada",
    "app/(app)/productos/ordenes/actions.ts#quitarLineaDelPedido": "atacada",
    "app/(app)/productos/ordenes/actions.ts#quitarMonedaDelPedido": "atacada",
    "app/(app)/productos/ordenes/actions.ts#registrarPedidoComoVenta": "cubierta: qa:pedido-registro, filas 8 y 15a (pedido de OTRO dueño)",
    "app/(app)/productos/ordenes/actions.ts#restaurarMonedaDelPedido": "atacada",
    "app/(app)/productos/ordenes/actions.ts#restaurarPedido": "atacada",
    "app/(app)/profile/actions.ts#addPaymentMethod": "atacada",
    // MS-5, the push switch. readPushSettings is asked about B's device; unsubscribePush tries to
    // switch B's device off. subscribePush only without a session: with one, an endpoint that
    // belongs to B MOVES to the caller ON PURPOSE (one browser, one owner: the shop that used the
    // phone first must not keep getting the new owner's orders). Pulling that off needs B's
    // endpoint, which only B's browser knows, and the worst case is B silently losing his
    // pushes, with nothing of B's business shown to anyone. Decision written 2026-12-12.
    "app/(app)/profile/push-actions.ts#readPushSettings": "atacada",
    "app/(app)/profile/push-actions.ts#subscribePush": "atacada",
    "app/(app)/profile/push-actions.ts#unsubscribePush": "atacada",
    // 291: the «Avisos de inventario» switch of one device, by an endpoint from the browser.
    // Attacked by turning off the stock notices of B's phone, with a session and without one.
    "app/(app)/profile/push-actions.ts#setStockAlerts": "atacada",
    "app/(app)/profile/actions.ts#changePassword": "atacada",
    "app/(app)/profile/actions.ts#deletePaymentMethod": "atacada",
    "app/(app)/profile/actions.ts#updatePaymentMethod": "atacada",
    "app/(app)/profile/actions.ts#guardarAvisosWhatsapp": "atacada",
    "app/(app)/profile/actions.ts#guardarConsejosSevenz": "atacada",
    // v0.13.0 (219): the «Códigos de barras» switch. Writes only the caller's own row.
    "app/(app)/profile/actions.ts#guardarCodigosDeBarras": "atacada",
    "app/(app)/profile/actions.ts#registrarPreguntaAvisos": "atacada",
    // v0.6.0 (202): marks the «tu resumen cambia» notice as seen. Writes only the caller's own row.
    "app/(app)/profile/actions.ts#registrarAvisoDelResumen": "atacada",
    "app/(app)/profile/actions.ts#updateBusinessSettings": "atacada",
    "app/(app)/profile/actions.ts#updateUsdEurDecimals": "atacada",
    "app/(app)/reportes/actions.ts#calificarAsistente": "atacada",
    // v0.13.0: the red dot on «Reportes». No argument: it resolves the session itself.
    "app/(app)/reportes/actions.ts#getAssistantNoteUnread": "atacada",
    "app/(app)/reportes/actions.ts#guardarUmbralDeStock": "atacada",
    // v0.16.0: the close drill-down (a month, its weeks, a week's days, one day). They take
    // only dates; the owner comes from the session and every read filters by it.
    "app/(app)/reportes/actions.ts#cargarCierreDeMes": "atacada",
    "app/(app)/reportes/actions.ts#cargarSemanasDelMes": "atacada",
    "app/(app)/reportes/actions.ts#cargarDiasDeLaSemana": "atacada",
    "app/(app)/reportes/actions.ts#cargarDiaDelCierre": "atacada",
    // CT-186: sets a layaway aside from the sale's payment step. The client is read with
    // `.eq("owner_id", user.id)` before `create_layaway`, which refuses a client that is not
    // the caller's.
    "app/(app)/ventas/actions.ts#crearApartado": "cubierta: qa:apartados, fila 6c («ni crear uno con un cliente que no es suyo»)",
    "app/(app)/ventas/actions.ts#catalogoParaVenta": "atacada",
    // v0.13.0: the currencies and rates of the caller's own business. No argument.
    "app/(app)/ventas/actions.ts#contextoParaMonto": "atacada",
    "app/(app)/ventas/actions.ts#monedasDelNegocio": "atacada",
    "app/(app)/ventas/actions.ts#cuentaDelCliente": "atacada",
    "app/(app)/ventas/actions.ts#datosDelCliente": "atacada",
    "app/(app)/ventas/actions.ts#eliminarVenta": "atacada",
    "app/(app)/ventas/actions.ts#guardarPermisoDeVenta": "atacada",
    "app/(app)/ventas/actions.ts#productoParaVentaPorId": "atacada",
    "app/(app)/ventas/actions.ts#registrarVenta": "cubierta: qa:venta-accion, fila 8a («cliente de OTRO dueño: rechazado»)",
    "app/(app)/ventas/actions.ts#resolverMostrador": "atacada",
    "app/(app)/ventas/actions.ts#resumenDeVenta": "atacada",
    // CT-105: restores a deleted sale from its bell notice. The notice is read with
    // `.eq("owner_id", user.id)` before anything moves.
    "app/(app)/ventas/actions.ts#restaurarVenta": "cubierta: qa:venta-restaurar, fila 6 («el aviso de OTRO dueño: rechazado»)",
    "app/admin/actions.ts#runServiceChecks": "atacada",
    "app/admin/cuentas/actions.ts#accionBloquear": "atacada",
    "app/admin/cuentas/actions.ts#accionCambiarPlan": "atacada",
    "app/admin/cuentas/actions.ts#accionDarDemo": "atacada",
    "app/admin/cuentas/actions.ts#accionDesbloquear": "atacada",
    "app/admin/cuentas/actions.ts#accionMarcarPrueba": "atacada",
    "app/admin/cuentas/actions.ts#accionRegistrarPago": "atacada",
    "app/admin/cuentas/kam-actions.ts#accionAsignarKam": "atacada",
    "app/admin/cuentas/kam-actions.ts#accionCrearKam": "atacada",
    "app/admin/cuentas/kam-actions.ts#accionEditarKam": "atacada",
    "app/admin/cuentas/kam-actions.ts#accionGuardarComision": "atacada",
    "app/admin/cuentas/kam-actions.ts#accionPagarKam": "atacada",
    "app/admin/cuentas/kam-actions.ts#accionRegistrarFeedback": "atacada",
    "app/c/[token]/actions.ts#crearOrden": "atacada",
    "app/c/[token]/actions.ts#productosDelCarrito": "atacada",
    "app/forgot-password/actions.ts#requestPasswordReset": "excluida: manda correos reales a través de Supabase Auth, y su abuso lo frena el límite de Supabase",
    "app/login/actions.ts#login": "atacada",
    "app/reset-password/actions.ts#resetPassword": "atacada",
    // 2026-12-08, HttpOnly cookie: the recovery link's tokens become the session on the server.
    "app/reset-password/actions.ts#beginRecoverySession": "cubierta: qa:subidas-firmadas, filas 3a-3d (fichas o código inventados: sin sesión)",
    "app/s/[token]/actions.ts#acceptWhatsappConsent": "atacada",
    "app/s/[token]/actions.ts#revokeWhatsappConsent": "atacada",
    "app/s/[token]/actions.ts#submitDocumentId": "atacada",
    "app/s/[token]/actions.ts#uploadProfilePicture": "atacada",
    "app/signup/actions.ts#signup": "excluida: crea cuentas y manda correos reales a través de Supabase Auth",
    // 2026-12-08, HttpOnly cookie: the browser has no session, so the server signs each upload
    // and removes the leftovers. Two layers: the own-folder check in code and Storage's policy.
    "lib/storage/signed-upload-actions.ts#signUpload": "cubierta: qa:subidas-firmadas, filas 1b-1h (carpeta de otro dueño, «..», bucket ajeno, sin sesión)",
    "lib/storage/signed-upload-actions.ts#removeUploads": "cubierta: qa:subidas-firmadas, filas 2a-2b (el archivo de otro dueño sigue ahí)",
  },

  // Routes under app/api and what stops a stranger.
  routes: {
    "/api/cron/exchange-rate": "cron",
    // The morning summary push (MS-5). Its own secret, PUSH_CRON_SECRET, not CRON_SECRET: the
    // Supabase clock's pg_net queue keeps the header readable for a while.
    "/api/cron/push-morning": "cron",
    // The close notices (MS-5), same secret as the morning summary.
    "/api/cron/push-closes": "cron",
    // The stock pushes and the 3 p.m. open-orders reminder (MS-5, migration 291), same secret.
    "/api/cron/push-orders": "cron",
    "/api/cron/push-stock": "cron",
    // The 8:00 sales greeting (MS-58, migration 305), same secret as the push crons.
    "/api/cron/sales-greeting": "cron",
    "/api/cron/rate-health": "cron",
    "/api/cron/storage-cleanup": "cron",
    "/api/cron/whatsapp": "cron",
    "/api/cron/whatsapp-cartera-attention": "cron",
    "/api/cron/whatsapp-cartera-summary": "cron",
    "/api/extract": "session",
    // «Crear con AI» and «Importar excel»: a photo and a file, read and answered. Neither takes an
    // id; both compare with, or answer about, the session's own business only.
    "/api/extract-productos": "session",
    "/api/read-spreadsheet": "session",
    "/api/reportes/asistente": "session",
    "/api/reportes/catalogo": "session",
    // The day's and the month's close as a file (2026-11-17). Takes no id: it reads the session's
    // own business only, so there is no other owner to ask for.
    "/api/reportes/cierre": "session",
    "/api/reportes/movimientos": "session",
    "/api/usdt": "session",
    // «Is this browser signed in?», asked by the sign-in screen (v0.18.1, 2026-12-11). Not in
    // the proxy's public list on purpose: with no session the proxy answers 307 to /login and
    // the handler never runs. With one, it returns a yes and a path from safeReturnPath's
    // whitelist, never who the user is.
    "/api/session-status": "session",
    // MS-5: the service worker reports a tapped push. Not in the proxy's public list: with no
    // session it answers 307 and the tap is not counted. With one, it marks only the caller's
    // own sends (`.eq("owner_id", user.id)`).
    "/api/push/opened": "session",
    // MS-56: the button of an automatic WhatsApp to a client. Public: the client has no account.
    // Whatever comes in, the answer is the same 307 to /s/<token>; it marks an opening only for
    // a marker that belongs to a send to THAT token's client. qa:attack forges one across clients.
    "/s/[token]/w/[code]": "public",
    "/api/track": "public",
    "/api/share-contact": "public",
    // MS-58: Kapso posts every WhatsApp message to the sales chat here. Public by definition:
    // nothing is done without a valid HMAC of the body (KAPSO_CHAT_WEBHOOK_SECRET), the body out is
    // a fixed `{ ok }`, and the answer goes to the owner's own WhatsApp. Unsigned and badly signed posts answered 401
    // when tried by hand on 2026-12-28; qa:chat-ventas checks the signature function itself.
    "/api/whatsapp/chat": "public",
    // RFC 8058 one-click unsubscribe of the nudge emails (2026-11-17): a signed token in, an empty
    // 200 out whatever happens. qa:avisos-inactividad attacks it with forged tokens.
    "/api/consejos/baja": "public",
    "/api/share-catalog": "public",
    "/api/public-event": "public",
    // The USDT price for the client's calculator on /s/[token] (2026-11-19). A balance-link
    // token in, `{ usdt }` out; an unknown token gets the same null as «no price». Reads the
    // 60-second cache shared with /api/usdt, behind 120 calls per link per hour.
    "/api/share-usdt": "public",
    // The login screen's calculator (2026-12-09), used by people with no account at all.
    // public-usdt: nothing in, the same public price out, cached at the edge for 60 s.
    // login-calculator-event: an action from a closed list in, 204 out whatever happens,
    // same-origin only, capped per address; it can inflate a Mixpanel count, nothing else.
    "/api/public-usdt": "public",
    "/api/login-calculator-event": "public",
    // signup-step-event (2026-12-20): 1, 2 or 3 in, 204 out whatever happens. Same guards.
    "/api/signup-step-event": "public",
  },

  buckets: {
    attachments: "private",
    "client-profile-pictures": "private",
    comprobantes: "private",
    logos: "public-read",
    "product-photos": "public-read",
  },
};
