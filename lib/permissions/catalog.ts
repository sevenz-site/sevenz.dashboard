// THE PERMISSIONS OF AN EMPLOYEE (PL-52; plan in ../docs/EMPLEADOS-PLAN.md,
// sections 3.5 and 4, decisions D3–D34).
//
// One catalogue for every side: the «Agregar persona» form draws its cards
// from it, the server validates what it receives against it, and what is
// stored in business_members.permissions is its closure. If the screen and
// the server computed inheritance separately they could disagree, and the
// disagreement would show up as a cashier who can do something the owner
// never saw ticked.
//
// Keys are stored values: English, never renamed once they reach production
// (CLAUDE.md, "Values stored in the database outlive the code"). Labels are
// what the owner reads, copied from the approved frames of 2026-12-13.
//
// A permission added later is born OFF for the employees who already exist,
// because their stored array simply does not contain the new key.

export type PermissionKey =
  | "clients.view"
  | "clients.balance"
  | "clients.transactions"
  | "clients.credit_score"
  | "clients.create"
  | "clients.edit"
  | "clients.whatsapp_on"
  | "clients.whatsapp_off"
  | "clients.bad_payer"
  | "clients.trash"
  | "sales.cash"
  | "sales.no_product"
  | "sales.credit"
  | "sales.payment"
  | "sales.import_notebook"
  | "metrics.own"
  | "metrics.all"
  | "metrics.receivable"
  | "transactions.delete"
  | "transactions.returns"
  | "orders.view"
  | "orders.register"
  | "orders.discard"
  | "layaways.view"
  | "layaways.create"
  | "layaways.manage"
  | "catalog.view"
  | "catalog.costs"
  | "catalog.supplier_debts"
  | "catalog.create"
  | "catalog.edit"
  | "catalog.stock"
  | "catalog.delete"
  | "catalog.restore"
  | "catalog.promotions"
  | "reports.view"
  | "reports.billing"
  | "reports.closings"
  | "reports.inventory"
  | "reports.suppliers"
  | "reports.ai"
  | "reports.download"
  | "business.view"
  | "business.edit"
  | "business.layaway_notices"
  | "business.catalog_style"
  | "team.view"
  | "team.invite"
  | "team.edit"
  | "team.remove";

export type Permission = {
  key: PermissionKey;
  label: string;
  // What ticking this one ticks too, locked (plan section 4, «Necesita»).
  requires: readonly PermissionKey[];
};

export type PermissionGroup = {
  id: string;
  title: string;
  permissions: readonly Permission[];
  // A line under the group, when the group has a limit worth saying.
  footnote?: string;
};

const p = (key: PermissionKey, label: string, requires: PermissionKey[] = []): Permission => ({
  key,
  label,
  requires,
});

export const PERMISSION_GROUPS: readonly PermissionGroup[] = [
  {
    id: "clients",
    title: "Clientes",
    permissions: [
      p("clients.view", "Ver clientes"),
      p("clients.balance", "Ver saldo de clientes y compartir su enlace", ["clients.view"]),
      // The «Por cobrar» footer of every row shows the balance, so seeing the
      // transactions without the balance would break the footer rule.
      p("clients.transactions", "Ver transacciones de un cliente", ["clients.balance"]),
      p("clients.credit_score", "Ver puntaje de crédito", ["clients.view"]),
      p("clients.create", "Registrar clientes", ["clients.view"]),
      p("clients.edit", "Editar clientes", ["clients.view"]),
      p("clients.whatsapp_on", "Activar avisos por WhatsApp a un cliente", ["clients.view"]),
      p("clients.whatsapp_off", "Desactivar avisos por WhatsApp a un cliente", ["clients.view"]),
      p("clients.bad_payer", "Marcar o quitar «mala paga»", ["clients.view"]),
      p("clients.trash", "Mandar clientes a la papelera y restaurarlos", ["clients.view"]),
    ],
  },
  {
    id: "register",
    title: "Registrar",
    permissions: [
      p("sales.cash", "Ventas de contado", ["catalog.view"]),
      p("sales.no_product", "Ventas sin producto", ["sales.cash"]),
      p("sales.credit", "Fiados", ["clients.balance", "catalog.view"]),
      // D4: a payment needs the balance it pays down, and nothing more.
      p("sales.payment", "Abonos", ["clients.balance"]),
      p("sales.import_notebook", "Subir libreta", ["clients.create", "sales.credit", "sales.payment"]),
    ],
  },
  {
    id: "sales",
    title: "Ventas y transacciones",
    permissions: [
      // D22: one pair rules Inicio, Reportes and the closings together.
      p("metrics.own", "Ver mis métricas"),
      p("metrics.all", "Ver las métricas de todos", ["metrics.own"]),
      p("metrics.receivable", "Ver el capital por cobrar"),
      p("transactions.delete", "Eliminar y restaurar transacciones", ["clients.transactions"]),
      p("transactions.returns", "Devoluciones", ["clients.transactions"]),
    ],
  },
  {
    id: "orders",
    title: "Pedidos",
    permissions: [
      p("orders.view", "Ver pedidos"),
      p("orders.register", "Registrar pedidos", ["orders.view", "sales.cash"]),
      p("orders.discard", "Descartar pedidos", ["orders.view"]),
    ],
  },
  {
    id: "layaways",
    title: "Apartados",
    permissions: [
      p("layaways.view", "Ver apartados", ["clients.view"]),
      p("layaways.create", "Crear apartados y recibir sus abonos", ["layaways.view", "catalog.view"]),
      p("layaways.manage", "Entregar, cancelar, cambiar fecha, eliminar y restaurar", ["layaways.create"]),
    ],
  },
  {
    id: "catalog",
    title: "Catálogo",
    permissions: [
      p("catalog.view", "Ver catálogo"),
      p("catalog.costs", "Ver costos y ganancia", ["catalog.view"]),
      // Owner's decision of 2026-12-30 (MS-58, V16): an employee can mark paid what the business
      // owes a supplier. It needs the costs box because reading the debts already does (311).
      p("catalog.supplier_debts", "Marcar pagado lo que le debes a un proveedor", ["catalog.costs"]),
      p("catalog.create", "Crear productos", ["catalog.view"]),
      p("catalog.edit", "Editar productos", ["catalog.view"]),
      p("catalog.stock", "Editar cantidad disponible", ["catalog.view"]),
      p("catalog.delete", "Eliminar productos", ["catalog.view"]),
      p("catalog.restore", "Restaurar productos", ["catalog.view"]),
      p("catalog.promotions", "Promociones", ["catalog.view"]),
    ],
  },
  {
    id: "reports",
    title: "Reportes",
    permissions: [
      p("reports.view", "Ver reportes"),
      p("reports.billing", "Facturación", ["reports.view"]),
      p("reports.closings", "Cierres", ["reports.view", "metrics.own"]),
      p("reports.inventory", "Inventario", ["reports.view"]),
      p("reports.suppliers", "Proveedores", ["reports.view", "catalog.costs"]),
      // D15: the summary tells everything, so it asks for every «ver».
      p("reports.ai", "Análisis con IA", [
        "reports.billing",
        "reports.closings",
        "reports.inventory",
        "reports.suppliers",
        "metrics.all",
        "metrics.receivable",
        "clients.balance",
        "catalog.costs",
      ]),
      p("reports.download", "Descargar reportes", ["reports.view"]),
    ],
  },
  {
    id: "business",
    title: "Mi negocio",
    permissions: [
      p("business.view", "Ver Mi negocio"),
      p("business.edit", "Editar la información del negocio", ["business.view"]),
      // D19: only the notices to clients; the owner's own summaries stay his.
      p("business.layaway_notices", "Avisos de apartado a clientes", ["business.view"]),
      p("business.catalog_style", "Personalizar catálogo", ["business.view"]),
    ],
  },
  {
    // D33, owner's decision of 2026-12-13 («Sí, con límites»). Enforced in
    // phase 2: in phase 1 only the owner manages the team.
    id: "team",
    title: "Equipo",
    permissions: [
      p("team.view", "Ver el equipo"),
      p("team.invite", "Agregar personas e invitarlas", ["team.view"]),
      p("team.edit", "Editar personas y sus permisos", ["team.view"]),
      p("team.remove", "Quitar personas del equipo", ["team.view"]),
    ],
    footnote:
      "Aunque los tenga, no puede cambiar sus propios permisos, dar uno que no tiene ni tocar los tuyos. Te avisamos de cada cambio.",
  },
];

const BY_KEY = new Map<PermissionKey, Permission>(
  PERMISSION_GROUPS.flatMap((g) => g.permissions.map((perm) => [perm.key, perm] as const)),
);

export const ALL_PERMISSION_KEYS: readonly PermissionKey[] = [...BY_KEY.keys()];

export function isPermissionKey(value: unknown): value is PermissionKey {
  return typeof value === "string" && BY_KEY.has(value as PermissionKey);
}

export function permissionLabel(key: PermissionKey): string {
  return BY_KEY.get(key)?.label ?? key;
}

// Everything `key` needs, transitively, including itself.
export function closureOf(key: PermissionKey): Set<PermissionKey> {
  const out = new Set<PermissionKey>();
  const stack: PermissionKey[] = [key];
  while (stack.length) {
    const k = stack.pop()!;
    if (out.has(k)) continue;
    out.add(k);
    for (const r of BY_KEY.get(k)?.requires ?? []) stack.push(r);
  }
  return out;
}

// What gets stored: the selection plus everything it needs. Unknown keys
// are dropped, never stored: a key the catalogue does not know cannot be
// shown on the form, so the owner could never see it or take it away.
export function expandPermissions(keys: Iterable<unknown>): PermissionKey[] {
  const out = new Set<PermissionKey>();
  for (const k of keys) if (isPermissionKey(k)) for (const c of closureOf(k)) out.add(c);
  return ALL_PERMISSION_KEYS.filter((k) => out.has(k));
}

// The ticked permissions that hold `key` ticked, other than itself. Empty
// means the owner may untick it.
export function holdersOf(key: PermissionKey, selected: ReadonlySet<PermissionKey>): PermissionKey[] {
  return ALL_PERMISSION_KEYS.filter((j) => j !== key && selected.has(j) && closureOf(j).has(key));
}

export function isLocked(key: PermissionKey, selected: ReadonlySet<PermissionKey>): boolean {
  return holdersOf(key, selected).length > 0;
}

// The note under a locked box (adjustment A2 of 2026-12-12): name what to
// untick to free it. Only the holders that are themselves free are named,
// because a locked holder cannot be unticked first: «Ver clientes» held by
// «Ver saldo» (locked by «Abonos») and by «Registrar clientes» names
// «Registrar clientes» and «Abonos».
export function unlockHint(key: PermissionKey, selected: ReadonlySet<PermissionKey>): string | null {
  const free = holdersOf(key, selected).filter((j) => !isLocked(j, selected));
  if (free.length === 0) return null;
  const names = free.map((j) => `«${permissionLabel(j)}»`);
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}`;
  return `Para quitarlo, desmarca ${list}`;
}

export function toggle(key: PermissionKey, selected: ReadonlySet<PermissionKey>): Set<PermissionKey> {
  const next = new Set(selected);
  if (next.has(key)) {
    // A locked box does not toggle; the form never calls this for one, and
    // this keeps a stale click from leaving a requirement unmet.
    if (isLocked(key, next)) return next;
    // Its own requirements stay ticked, now free: unticking «Registrar
    // clientes» does not silently take «Ver clientes» away as well.
    next.delete(key);
  } else {
    for (const c of closureOf(key)) next.add(c);
  }
  return next;
}

export type TriState = "off" | "partial" | "on";

export function groupState(group: PermissionGroup, selected: ReadonlySet<PermissionKey>): TriState {
  const n = group.permissions.filter((perm) => selected.has(perm.key)).length;
  return n === 0 ? "off" : n === group.permissions.length ? "on" : "partial";
}

// «Seleccionar todo» of one card (A3). Off or partial ticks the whole group
// and what it needs; on unticks the group except what another group still
// needs, which stays ticked and locked.
export function toggleGroup(group: PermissionGroup, selected: ReadonlySet<PermissionKey>): Set<PermissionKey> {
  const keys = group.permissions.map((perm) => perm.key);
  if (groupState(group, selected) !== "on") {
    const next = new Set(selected);
    for (const k of keys) for (const c of closureOf(k)) next.add(c);
    return next;
  }
  const rest = new Set([...selected].filter((k) => !keys.includes(k)));
  return new Set(expandPermissions(rest));
}

export function allState(selected: ReadonlySet<PermissionKey>): TriState {
  const n = ALL_PERMISSION_KEYS.filter((k) => selected.has(k)).length;
  return n === 0 ? "off" : n === ALL_PERMISSION_KEYS.length ? "on" : "partial";
}

// «Seleccionar todos los permisos» (A3).
export function toggleAll(selected: ReadonlySet<PermissionKey>): Set<PermissionKey> {
  return allState(selected) === "on" ? new Set() : new Set(ALL_PERMISSION_KEYS);
}
