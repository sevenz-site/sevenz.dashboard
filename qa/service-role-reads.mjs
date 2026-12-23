// Fails if any application code reads a table directly with the service-role
// client. Runs in seconds, needs no database, and works the same in every
// environment.
//
// WHY THIS EXISTS. Production revokes SELECT from `service_role` on the
// customer tables; the dev branch does not. So a direct table read through
// createServiceClient() works perfectly in dev and can never work in
// production. That is not hypothetical — on 2026-09-05 /admin returned 500 in
// production with `permission denied for table owners` for exactly this, and it
// had passed every check in dev.
//
// The obvious fix was to align dev's grants so dev would fail too. That turned
// out to be the wrong tool: the qa/ scripts legitimately read and write tables
// with that key, and they only ever run against dev, so tightening dev would
// have broken the test harness to catch a mistake in application code.
//
// This catches the same mistake at the source instead — in the diff, before it
// ships, in both environments, without breaking anything.
//
// THE ONE ALLOWED TABLE. `bcv_exchange_rate_fetches` is the exception, and it
// is a deliberate one: the exchange-rate cron writes there with no owner
// session, and production grants service_role INSERT and SELECT on it and
// nothing else. That grant is the specification; this list mirrors it.
//
// Everything else goes through a SECURITY DEFINER function, which needs no
// table grant at all. supabase/039_admin_reads_without_table_grants.sql is the
// worked example.
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Application code only. qa/ and analytics/ are deliberately excluded: qa/ is
// dev-only tooling that provisions and mutates fixtures, and analytics/ now
// goes through lib/admin/metrics.ts like everything else.
const ROOTS = ["app", "lib", "components", "hooks"];
// The storage cleanup's two tables (migration 182, `DM-12`, 2026-11-02) are
// the same case: system tables no owner session reaches, read and written by
// the nightly cron alone, with their service_role grant written explicitly in
// the migration that creates them -- so it exists in production too, and the
// migration's verification query checks it there.
//
// The push tables (migration 264, MS-5, 2026-12-12) are the same case again: only the
// server writes and reads them, never an owner session, and 264 grants them to service_role
// explicitly, so the grant exists in production too. What the pushes need from customer
// tables (owners, catalog orders) goes through the functions of migration 266.
const ALLOWED_TABLES = new Set([
  "bcv_exchange_rate_fetches",
  "storage_cleanup_settings",
  "storage_cleanup_log",
  "push_subscriptions",
  "push_sends",
  // The team's own tables (PL-52): only the server writes them, and 262 and 275 grant them to
  // service_role explicitly, so the grant travels to production with the table. What the team
  // screens need from `owners` and `subscriptions` goes through `team_business_facts` (280).
  "business_members",
  "business_job_titles",
  "business_member_invite_links",
  // Supplier invoices (CT-197, 2026-12-20). Unlike the tables above, owner sessions do read this
  // one; the exception is only the save of an invoice read from a photo (lib/suppliers/save-invoice.ts),
  // which runs for whoever read it, an employee included, and has to find the business's row to
  // merge a second photo into it. 272 and 285 both grant it to service_role explicitly, and 285
  // runs in production before this code ships, so the grant does not depend on production's
  // history. Every read in that file filters by the owner id the server resolved, never one from
  // the browser.
  "supplier_records",
]);

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === "node_modules" || entry === ".next") continue;
      yield* walk(full);
    } else if (/\.(ts|tsx)$/.test(entry)) {
      yield full;
    }
  }
}

const offenders = [];
let filesChecked = 0;
let serviceRoleFiles = 0;

for (const root of ROOTS) {
  const dir = path.join(projectRoot, root);
  try {
    statSync(dir);
  } catch {
    continue;
  }
  for (const file of walk(dir)) {
    filesChecked += 1;
    const src = readFileSync(file, "utf8");
    // The definition of the client itself is not a caller.
    if (!src.includes("createServiceClient") || file.endsWith(path.join("supabase", "service.ts"))) continue;
    serviceRoleFiles += 1;

    // `.storage.from("bucket")` NO ES UNA LECTURA DE TABLA y por eso no cuenta.
    //
    // Storage no se gobierna con los grants de `information_schema`: sus
    // permisos son politicas sobre `storage.objects`, y produccion no le revoca
    // nada a service_role ahi. Firmar una URL con esa clave funciona igual en
    // los dos entornos, que es justo lo contrario del fallo que este guion
    // existe para cazar.
    //
    // SE ANADIO EL 2026-10-19, cuando la pantalla del detalle del CLIENTE
    // empezo a firmar la foto de un movimiento --el bucket `attachments` es
    // privado y esa pagina no tiene sesion-- y este guion la marco como si
    // fuera una tabla. Era un falso positivo, y un detector que afirma lo que
    // no mide es peor que no tenerlo: la siguiente alarma verdadera se lee como
    // esta.
    // ── SE MIRA QUÉ CLIENTE, NO QUÉ FICHERO ──────────────────────────
    //
    // Hasta el 2026-10-30 esto marcaba TODOS los `.from()` de cualquier
    // fichero que mencionara `createServiceClient`. En uno que use los DOS
    // clientes --la ruta del asistente lee la nota del tendero con SU sesión y
    // la escribe con la de servicio-- eso acusaba a la lectura correcta.
    //
    // Y UN FALSO POSITIVO AQUÍ CUESTA MÁS QUE EN OTRO SITIO, por lo mismo que
    // dice la nota de `.storage` de arriba: la siguiente alarma verdadera se
    // lee como esta. Es la razón por la que aquel caso también se excluyó.
    //
    // SE MIRA DE QUIÉN CUELGA CADA `.from(`, con trabajo de cadenas y sin
    // construir ninguna expresión: el identificador que va justo antes. Si es
    // uno de los nombres a los que se asignó el cliente de servicio --o la
    // llamada escrita en una línea-- cuenta; si no, es otro cliente.
    const nombres = [];
    // `const x = isOwner ? supabase : createServiceClient()` counts too: that form hid three
    // writes from this check on 2026-12-19. The same ternary written inline, `(isOwner ? supabase :
    // createServiceClient()).from(…)`, hid a fourth one that same day: hence the optional paren below.
    for (const a of src.matchAll(/(?:const|let|var)\s+(\w+)\s*=[^;\n]*\bcreateServiceClient\s*\(/g)) {
      nombres.push(a[1]);
    }

    for (const m of src.matchAll(/(\.storage)?\.from\(\s*["'`]([a-z_]+)["'`]/g)) {
      if (m[1]) continue;
      const table = m[2];
      if (ALLOWED_TABLES.has(table)) continue;
      const antes = src.slice(0, m.index).trimEnd();
      const raiz = /([\w$]+)$/.exec(antes)?.[1] ?? "";
      if (!nombres.includes(raiz) && !/createServiceClient\(\)\s*\)?$/.test(antes)) continue;
      const line = src.slice(0, m.index).split("\n").length;
      offenders.push({ file: path.relative(projectRoot, file), line, table });
    }
  }
}

console.log(`${filesChecked} archivos revisados · ${serviceRoleFiles} usan createServiceClient`);
console.log(`tablas permitidas: ${[...ALLOWED_TABLES].join(", ")}`);

if (offenders.length === 0) {
  console.log("\nPASS  ninguna lectura directa de tablas con service_role");
  process.exit(0);
}

console.log("\nFAIL  lectura directa de tabla con service_role:\n");
for (const o of offenders) {
  console.log(`  ${o.file}:${o.line}  ->  ${o.table}`);
}
console.log(
  "\nEsto funciona en dev y NO puede funcionar en producción, que le revoca\n" +
    "SELECT a service_role sobre las tablas de clientes. Muévelo detrás de una\n" +
    "función SECURITY DEFINER — ver supabase/039_admin_reads_without_table_grants.sql.",
);
process.exit(1);
