// THE CLOSE NOTICES: WHICH ONE, WHEN, AND WHAT IT SAYS (MS-5, lib/push/closes.ts).
//
// DEV ONLY (vzqppwrwnmlbrxizskdh). Needs migrations 213 and 269 in dev.
//
// Part 1 is pure: `slotOf` and `closeDecision` fed every edge of the owner's rules -- the day,
// Friday and month-end windows in Venezuela and Colombia, a month that ends on a Friday, the
// zero texts (Monday to Wednesday «Hoy no registraste ventas», the rest the close in zero), the
// 15-day cap, paused, being deleted, already sent, and the profit left out with costs missing.
//
// Part 2 builds a throw-away business in dev with today's sales and a fake device, runs the real
// batch restricted to it, and checks the push_sends row against the sales it wrote. The fake
// device's endpoint is unreachable, so nothing is delivered anywhere. Everything is removed.
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const env = Object.fromEntries(
  readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }),
);
if (!env.NEXT_PUBLIC_SUPABASE_URL?.includes("vzqppwrwnmlbrxizskdh")) {
  console.error("ME NIEGO A CORRER: .env.local no apunta a la rama dev.");
  process.exit(1);
}
// No Mixpanel from a test run: `Push Sent` would be filed under a throw-away owner.
process.env.NEXT_PUBLIC_MIXPANEL_TOKEN = "";
for (const [k, v] of Object.entries(env)) process.env[k] ??= v;

const filas = [];
const check = (nombre, pasa, detalle = "") => {
  filas.push(pasa);
  console.log(`${pasa ? "PASS" : "FAIL"}  ${nombre}${detalle ? `  — ${detalle}` : ""}`);
};
const plain = (t) => t?.replace(/ /g, " ");

const { slotOf, closeDecision, closeBody, sendCloses } = await import("../lib/push/closes.ts");

// ── 1. PURE ───────────────────────────────────────────────────────────────
// December 2026: Mon 14, Wed 16, Thu 17, Fri 18, Sat 19, Sun 20, Thu 31 (last day). Venezuela
// is UTC-4: 17:00 there is 21:00 UTC. Colombia UTC-5: 17:00 is 22:00 UTC.
const at = (iso) => new Date(iso);
const kind = (now, country = "VE") => slotOf(at(now), country)?.kind ?? null;
check("1a. jueves 16:59 en Venezuela: nada", kind("2026-12-17T20:59:00Z") === null);
check("1b. jueves 17:00: cierre del día", kind("2026-12-17T21:00:00Z") === "day_close");
check("1c. jueves 18:59: todavía (reintento)", kind("2026-12-17T22:59:00Z") === "day_close");
check("1d. jueves 19:00: ya no", kind("2026-12-17T23:00:00Z") === null);
check("1e. viernes 17:00: nada (la semana es a las 5:30)", kind("2026-12-18T21:00:00Z") === null);
check("1f. viernes 17:30: cierre de semana", kind("2026-12-18T21:30:00Z") === "week_close");
check("1g. sábado y domingo 17:00: cierre del día", kind("2026-12-19T21:00:00Z") === "day_close" && kind("2026-12-20T21:00:00Z") === "day_close");
check("1h. último día del mes 17:00: nada (el mes es a las 7)", kind("2026-12-31T21:00:00Z") === null);
check("1i. último día del mes 19:00: cierre del mes", kind("2026-12-31T23:00:00Z") === "month_close");
check("1j. último día 20:59 sí, 21:00 no (nada después de las 9)", kind("2027-01-01T00:59:00Z") === "month_close" && kind("2027-01-01T01:00:00Z") === null);
check("1k. un mes que termina en viernes: solo el del mes (31-jul-2026)", kind("2026-07-31T21:30:00Z") === null && kind("2026-07-31T23:00:00Z") === "month_close");
check("1l. Colombia, jueves 17:00 = 22:00 UTC", kind("2026-12-17T21:30:00Z", "CO") === null && kind("2026-12-17T22:00:00Z", "CO") === "day_close");
check("1m. Colombia, fin de mes 19:00 = 00:00 UTC del día siguiente", kind("2027-01-01T00:20:00Z", "CO") === "month_close");

const libros = (o) => o;
const cierre = (lib, completo = true) => ({ libros: lib, lineas: 10, lineasSinCosto: completo ? 0 : 9, completo });
const conVentas = cierre(libros({ USD: { ventas: 5, vendido: 340, ganancia: 120, conCosto: 8 }, EUR: { ventas: 3, vendido: 50, ganancia: 15, conCosto: 3 } }));
const vacio = cierre({}, false);
const base = (o = {}) => ({
  owner_id: "x", business_name: "Mini abasto El Chino", country: "VE", paused: false, whatsapp_active: true,
  days_since_record: 0, ledgers: {}, open_orders: 0, last_summary_at: null, ...o,
});
const ctx = (c, o = {}) => ({ sentToday: false, leaving: false, cierre: c, ...o });
const THU = at("2026-12-17T21:20:00Z");
const MON = at("2026-12-14T21:20:00Z");
const SAT = at("2026-12-19T21:20:00Z");
const FRI = at("2026-12-18T21:40:00Z");
const EOM = at("2026-12-31T23:20:00Z");

{
  const d = closeDecision(base(), THU, ctx(conVentas), 3);
  check("2a. con ventas: el texto elegido el 2026-12-17", plain(d.body) === "Hasta ahora: 5 ventas por $340,000 y 3 ventas por €50,000. Ganancia: $120,000 y €15,000.", d.body);
  check("2b. título y destino del día", d.title === "Mini abasto El Chino · Cierre del día" && d.url.includes("seccion=cierre-del-dia") && d.kind === "day_close");
}
check("2c. costos incompletos: sin ganancia, para no inventarla",
  plain(closeBody("VE", cierre(conVentas.libros, false), 3)) === "Hasta ahora: 5 ventas por $340,000 y 3 ventas por €50,000.");
check("2d. un solo libro", plain(closeBody("VE", cierre({ USD: { ventas: 1, vendido: 12.5, ganancia: 4, conCosto: 1 } }), 3)) === "Hasta ahora: 1 venta por $12,500. Ganancia: $4,000.");
check("2e. pesos colombianos", plain(closeBody("CO", cierre({ COP: { ventas: 2, vendido: 50000, ganancia: 10000, conCosto: 2 } }), 3)) === "Hasta ahora: 2 ventas por $ 50.000,00. Ganancia: $ 10.000,00.",
  closeBody("CO", cierre({ COP: { ventas: 2, vendido: 50000, ganancia: 10000, conCosto: 2 } }), 3));
{
  const w = closeDecision(base(), FRI, ctx(conVentas), 3);
  const m = closeDecision(base(), EOM, ctx(conVentas), 3);
  check("2f. viernes: cierre de la semana, abre su tarjeta", w.kind === "week_close" && w.title.endsWith("Cierre de la semana") && w.url.includes("cierre-de-la-semana"));
  check("2g. fin de mes: cierre del mes, abre su tarjeta", m.kind === "month_close" && m.title.endsWith("Cierre del mes") && m.url.includes("cierre-del-mes"));
}
{
  const mon = closeDecision(base(), MON, ctx(vacio), 3);
  const thu = closeDecision(base(), THU, ctx(vacio), 3);
  const sat = closeDecision(base(), SAT, ctx(vacio), 3);
  const fri = closeDecision(base(), FRI, ctx(vacio), 3);
  const eom = closeDecision(base(), EOM, ctx(vacio), 3);
  check("3a. lunes sin ventas: «Hoy no registraste ventas», abre una venta nueva",
    mon.kind === "no_sales" && mon.title === "Mini abasto El Chino · Hoy no registraste ventas" && mon.body === "Anótalas para llevar las cuentas claras." && mon.url === "/ventas/nueva");
  check("3b. jueves sin ventas: el cierre del día en cero", thu.kind === "day_close" && thu.body === "Hoy no registraste ventas todavía.");
  check("3c. sábado sin ventas: igual que el jueves", sat.kind === "day_close" && sat.body === "Hoy no registraste ventas todavía.");
  check("3d. semana en cero", fri.kind === "week_close" && fri.body === "Esta semana no registraste ventas todavía.");
  check("3e. mes en cero", eom.kind === "month_close" && eom.body === "Este mes no registraste ventas todavía.");
}
const why = (d) => ("skip" in d ? d.skip : d.kind);
check("4a. 14 días sin registrar y en cero: sale", why(closeDecision(base({ days_since_record: 14 }), THU, ctx(vacio), 3)) === "day_close");
check("4b. 15 días sin registrar y en cero: no sale", why(closeDecision(base({ days_since_record: 15 }), MON, ctx(vacio), 3)) === "poco_uso");
check("4c. nunca registró nada y en cero: no sale", why(closeDecision(base({ days_since_record: null }), FRI, ctx(vacio), 3)) === "poco_uso");
check("4d. el tope no toca un periodo con ventas", why(closeDecision(base({ days_since_record: 15 }), FRI, ctx(conVentas), 3)) === "week_close");
check("5a. ya salió uno hoy: no repite", why(closeDecision(base(), THU, ctx(conVentas, { sentToday: true }), 3)) === "ya_enviado");
check("5b. cuenta pausada", why(closeDecision(base({ paused: true }), THU, ctx(conVentas), 3)) === "cuenta_pausada");
check("5c. cuenta pedida a borrar", why(closeDecision(base(), THU, ctx(conVentas, { leaving: true }), 3)) === "cuenta_por_borrar");
check("5d. no se pudo leer el cierre: no inventa nada", why(closeDecision(base(), THU, ctx(null), 3)) === "error_al_leer");
check("5e. sin nombre de negocio: «Tu negocio»", closeDecision(base({ business_name: "" }), THU, ctx(conVentas), 3).title === "Tu negocio · Cierre del día");

// ── 2. AGAINST DEV ────────────────────────────────────────────────────────
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const tag = Date.now().toString(36);
const usuarios = [];
const clientes = [];
const ventas = [];

try {
  const { data: u, error: ue } = await admin.auth.admin.createUser({
    email: `zz-push-cierres-${tag}@example.com`, email_confirm: true,
    user_metadata: { business_name: `ZZ QA cierres ${tag}`, first_name: "Rosa", last_name: "QA", country: "VE" },
  });
  if (ue) throw new Error(`createUser: ${ue.message}`);
  const A = u.user.id;
  usuarios.push(A);
  await admin.from("owners").update({ country: "VE" }).eq("id", A);
  const { data: c, error: ce } = await admin.from("clients").insert({ owner_id: A, name: `ZZ QA cierres ${tag}` }).select("id").single();
  if (ce) throw new Error(`clients: ${ce.message}`);
  clientes.push(c.id);

  // Today's sales: two in dollars (one with two lines) and one in euros, all with a cost.
  for (const lineas of [[[2, 10, 6, "USD"], [1, 5, 3, "USD"]], [[3, 4, 1, "USD"]], [[1, 20, 12, "EUR"]]]) {
    const { data: s, error } = await admin.from("sales").insert({ owner_id: A, client_id: c.id }).select("id").single();
    if (error) throw new Error(`sales: ${error.message}`);
    ventas.push(s.id);
    for (const [q, p, cost, cur] of lineas) {
      const { error: e } = await admin.from("sale_lines").insert({ sale_id: s.id, name: "ZZ QA", quantity: q, unit_price: p, unit_cost: cost, currency: cur });
      if (e) throw new Error(`sale_lines: ${e.message}`);
    }
  }
  const { error: de } = await admin.from("push_subscriptions").insert({
    owner_id: A, endpoint: `https://127.0.0.1:9/zz-qa-cierres-${tag}`, p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg",
  });
  if (de) throw new Error(`push_subscriptions: ${de.message}`);

  // Today at the business, inside its slot: 17:20 normally, 17:40 on a Friday, 19:20 on the
  // month's last day.
  const hoy = new Date().toLocaleDateString("en-CA", { timeZone: "America/Caracas" });
  const enFranja = ["21:20", "21:40", "23:20"].map((h) => new Date(`${hoy}T${h}:00Z`)).find((d) => slotOf(d, "VE"));
  const esperado = slotOf(enFranja, "VE").kind;
  const r1 = await sendCloses(enFranja, [A]);
  const { data: s1 } = await admin.from("push_sends").select("kind, push_group, title, body, url, status").eq("owner_id", A);
  // $: 2×10 + 1×5 + 3×4 = 37 in 2 sales, profit 2×4 + 1×2 + 3×3 = 19. €: 20 in 1 sale, profit 8.
  check("10. el lote lo intenta: una fila en push_sends", s1?.length === 1, JSON.stringify(r1));
  check("11. las cifras cuadran con las ventas escritas (calcularCierre, el cálculo de Reportes)", plain(s1?.[0]?.body) === "Hasta ahora: 2 ventas por $37,00 y 1 venta por €20,00. Ganancia: $19,00 y €8,00.", s1?.[0]?.body);
  check("12. tipo, título y grupo", s1?.[0]?.kind === esperado && s1?.[0]?.title?.startsWith(`ZZ QA cierres ${tag} · Cierre`) && s1?.[0]?.push_group === "summaries",
    `${s1?.[0]?.kind} · ${s1?.[0]?.title}`);
  check("13. el aparato falso no recibe nada (failed), y se reintenta", s1?.[0]?.status === "failed");
  await admin.from("push_sends").update({ status: "sent" }).eq("owner_id", A);
  const r2 = await sendCloses(new Date(enFranja.getTime() + 20 * 60000), [A]);
  check("14. con uno entregado hoy, no repite", r2.saltados.ya_enviado === 1 && r2.enviados === 0, JSON.stringify(r2));
  const r3 = await sendCloses(new Date(`${hoy}T15:00:00Z`), [A]);
  check("15. fuera de la franja no hace nada", r3.saltados.fuera_de_hora === 1, JSON.stringify(r3));
} catch (e) {
  check("sin excepción", false, e instanceof Error ? e.message : String(e));
} finally {
  for (const id of usuarios) {
    await admin.from("push_sends").delete().eq("owner_id", id);
    await admin.from("push_subscriptions").delete().eq("owner_id", id);
  }
  if (ventas.length) {
    await admin.from("sale_lines").delete().in("sale_id", ventas);
    await admin.from("sales").delete().in("id", ventas);
  }
  for (const id of clientes) {
    await admin.from("movements").delete().eq("client_id", id);
    await admin.from("clients").delete().eq("id", id);
  }
  for (const id of usuarios) await admin.auth.admin.deleteUser(id);
  const { count } = usuarios.length ? await admin.from("owners").select("id", { count: "exact", head: true }).in("id", usuarios) : { count: 0 };
  check("20. limpieza: no queda nada de la prueba en dev", count === 0, `dueños ${count}`);
}

const fallos = filas.filter((p) => !p).length;
console.log(`\n${filas.length - fallos}/${filas.length} pasan`);
process.exit(fallos ? 1 : 0);
