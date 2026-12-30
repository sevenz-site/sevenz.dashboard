// Checks the employee permissions catalogue (lib/permissions/catalog.ts)
// against the approved frames of PL-52 (2026-12-13). No database: it is the
// one place the form and the server share, so it is tested on its own.
import * as C from "../lib/permissions/catalog.ts";

let fails = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
  if (!ok) fails++;
};

const total = C.ALL_PERMISSION_KEYS.length;
// 50 since 2026-12-30: «Marcar pagado lo que le debes a un proveedor» (MS-58, V16) joined Catálogo.
check("50 permisos en 9 grupos (49 de los frames + la deuda con el proveedor)", total === 50 && C.PERMISSION_GROUPS.length === 9, `${total} en ${C.PERMISSION_GROUPS.length}`);
const known = new Set(C.ALL_PERMISSION_KEYS);
const badReq = C.PERMISSION_GROUPS.flatMap((g) => g.permissions).flatMap((p) => p.requires.filter((r) => !known.has(r)).map((r) => `${p.key}→${r}`));
check("cada requisito es un permiso que existe", badReq.length === 0, badReq.join(", "));
check("sin claves repetidas", new Set(C.ALL_PERMISSION_KEYS).size === total);

// Case 4 of the frames: Ana as Cajero.
let s = new Set();
for (const k of ["clients.create", "sales.cash", "sales.payment", "metrics.own"]) s = C.toggle(k, s);
const count = (id) => { const g = C.PERMISSION_GROUPS.find((x) => x.id === id); return `${g.permissions.filter((p) => s.has(p.key)).length} de ${g.permissions.length}`; };
check("Cajero: Clientes 3 de 10, Registrar 2 de 5, Ventas 1 de 5, Catálogo 1 de 9", [count("clients"), count("register"), count("sales"), count("catalog")].join("|") === "3 de 10|2 de 5|1 de 5|1 de 9", [count("clients"), count("register"), count("sales"), count("catalog")].join("|"));
check("Cajero: 7 de 50 marcados", s.size === 7, String(s.size));
check("«Ver clientes» bloqueado, nombra Registrar clientes y Abonos", C.unlockHint("clients.view", s) === "Para quitarlo, desmarca «Registrar clientes» y «Abonos»", C.unlockHint("clients.view", s));
check("«Ver saldo» nombra Abonos", C.unlockHint("clients.balance", s) === "Para quitarlo, desmarca «Abonos»", C.unlockHint("clients.balance", s));
check("«Ver catálogo» nombra Ventas de contado", C.unlockHint("catalog.view", s) === "Para quitarlo, desmarca «Ventas de contado»", C.unlockHint("catalog.view", s));
check("un bloqueado no se desmarca", C.toggle("clients.view", s).has("clients.view"));
const s2 = C.toggle("clients.create", s);
check("al desmarcar Registrar clientes, Ver clientes sigue marcado (bloqueado por Abonos)", s2.has("clients.view") && C.isLocked("clients.view", s2));

const clientes = C.PERMISSION_GROUPS.find((g) => g.id === "clients");
check("grupo a medias → partial", C.groupState(clientes, s) === "partial");
const sAll = C.toggleGroup(clientes, s);
check("Seleccionar todo en Clientes marca los 10", C.groupState(clientes, sAll) === "on");
const sOff = C.toggleGroup(clientes, sAll);
check("y desmarcarlo deja Ver clientes y Ver saldo, que pide Abonos", sOff.has("clients.view") && sOff.has("clients.balance") && !sOff.has("clients.create") && !sOff.has("clients.trash"));
check("Seleccionar todos → 50; otra vez → 0", C.toggleAll(s).size === 50 && C.toggleAll(C.toggleAll(s)).size === 0);
check("Análisis con IA marca todos los «ver» que pide (D15)", ["reports.billing", "reports.suppliers", "catalog.costs", "metrics.all", "metrics.receivable", "clients.balance"].every((k) => C.toggle("reports.ai", new Set()).has(k)));
check("Marcar pagado al proveedor pide ver costos y el catálogo", ["catalog.costs", "catalog.view"].every((k) => C.toggle("catalog.supplier_debts", new Set()).has(k)));
check("expandPermissions tira claves desconocidas", C.expandPermissions(["clients.view", "owner.delete_account", 42]).join() === "clients.view");

console.log(`\n${fails === 0 ? "Todo pasa" : fails + " FALLO(S)"}.`);
process.exit(fails ? 1 : 0);
