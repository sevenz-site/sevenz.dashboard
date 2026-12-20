"use server";

import { tidyMoney } from "@/lib/money/decimals";
import { trackServer } from "@/lib/mixpanel-server";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { SIGNED_IN_COOKIE } from "@/lib/auth/session-closed-notice";
import { refreshStockAlerts } from "@/lib/stock-alerts";
import { countUnreadNotifications } from "@/lib/notifications/unread-count";
import type { LedgerCurrency, MovementCurrencyCode } from "@/lib/types";
import { roundBs } from "@/lib/exchange-rate/format";
import { WELCOME_TOTAL } from "@/lib/onboarding/welcome-screens";

// ── WHERE THE SESSION ENDS: THIS DEVICE OR ALL OF THEM ──────────────────
//
// Owner's decision on 2026-11-02 (phase 3 of the console hardening): the
// sidebar's «Cerrar sesión» opens a dialog that asks «solo en este
// dispositivo» or «en todos mis dispositivos».
//
// UNTIL THAT DAY THIS WAS ALWAYS "ALL": `signOut()` with no argument is
// scope `global` in supabase-js, so every logout already signed out every
// device -- nobody knew, and the owner was never told. The default is now
// `local`, the everyday case; `global` is the one for a lost phone or an
// account somebody else got into.
//
// THE ARGUMENT COMES FROM THE BROWSER, so only the exact string "global"
// widens it. Anything else -- including supabase-js's third scope, "others",
// which would leave THIS device signed in after a button that says it closes
// the session -- is read as "local". `qa:sesiones` row 3 holds this.
//
// A FAILED SIGN-OUT IS REPORTED, NOT SWALLOWED. supabase-js keeps the session
// cookie when the call fails for a network reason, and the old code redirected
// anyway. For «en todos» that is the worst kind of failure: the owner believes
// the intruder is out and nothing happened. So the dialog gets the error and
// stays open.
//
// What «en todos» cannot do: an access token already issued keeps working
// against the database until it expires (up to 60 minutes, measured
// 2026-11-02; 15 minutes once Supabase Auth carries the owner's decision of
// 2026-12-08). Screens are closed at once -- the proxy asks Auth on every
// request -- and the token cannot be renewed; the console window that remains
// is bounded by RLS and by migration 180's rules.
//
// A SESSION CLOSED HERE IS NOT «closed for security»: the marker behind that
// notice goes with it (lib/auth/session-closed-notice.ts), or the next visit
// to /login would tell him the app closed a session he closed himself.
export async function logout(scope?: string): Promise<{ error: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { error } = await supabase.auth.signOut({ scope: scope === "global" ? "global" : "local" });
  if (error) {
    console.error("logout: signOut failed", error);
    return {
      error:
        scope === "global"
          ? "No pudimos cerrar la sesión en tus otros dispositivos. Revisa tu conexión e intenta de nuevo."
          : "No pudimos cerrar la sesión. Revisa tu conexión e intenta de nuevo.",
    };
  }
  // HOW MANY CLOSE THE SESSION, AND EVERYWHERE. A rise in `global` can mean a shared
  // account or a lost phone. Filed under the owner.
  if (user) trackServer("Logout Completed", user.id, { scope: scope === "global" ? "global" : "local" }, user.email);
  (await cookies()).delete(SIGNED_IN_COOKIE);
  redirect("/login");
}

export async function completeOnboarding() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;

  await supabase
    .from("owners")
    .update({ onboarding_completed_at: new Date().toISOString() })
    .eq("id", user.id);
}

// The welcome carousel is over (2026-12-20, migration 290). Saved on the server because the phone
// forgets: without it the carousel would come back. Only the first time writes the date and the
// event, so a second tab finishing it too counts once.
//
// The owner's own row by `user.id`: an employee has no `owners` row, so theirs matches nothing.
export async function completeWelcome(params: {
  screensTotal: number;
  notices: "granted" | "denied" | "not_answered" | "unavailable";
}): Promise<{ ok: boolean }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false };

  const { data, error } = await supabase
    .from("owners")
    .update({ welcome_completed_at: new Date().toISOString() })
    .eq("id", user.id)
    .is("welcome_completed_at", null)
    .select("id");
  if (error) {
    console.error("[completeWelcome]", error.message);
    return { ok: false };
  }
  if (data?.length) {
    const NOTICES = ["granted", "denied", "not_answered", "unavailable"] as const;
    trackServer(
      "Welcome Finished",
      user.id,
      {
        screens_total: params?.screensTotal === WELCOME_TOTAL ? WELCOME_TOTAL : 0,
        notices: NOTICES.find((n) => n === params?.notices) ?? "unavailable",
      },
      user.email,
    );
  }
  return { ok: true };
}

export async function recordImportNotification(params: {
  fileName: string;
  status: "done" | "error";
  movementsCount?: number;
  errorMessage?: string;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;

  await supabase.from("import_notifications").insert({
    owner_id: user.id,
    file_name: params.fileName,
    status: params.status,
    movements_count: params.movementsCount ?? null,
    error_message: params.errorMessage ?? null,
  });
}

export type NotificationItem =
  | {
      id: string;
      kind: "link_open";
      occurredAt: string;
      clientName: string;
      documentId: string | null;
      documentType: string | null;
    }
  | {
      id: string;
      kind: "import_result";
      occurredAt: string;
      fileName: string;
      status: "done" | "error";
      movementsCount: number | null;
      errorMessage: string | null;
    }
  | {
      id: string;
      kind: "movement_deleted";
      occurredAt: string;
      movementId: string;
      clientName: string;
      type: "charge" | "payment" | "return";
      amount: number;
      // En que libro vive este movimiento. Null en un negocio colombiano.
      // Sin este dato la ficha no puede formatear el monto y lo daba por
      // pesos: un cargo de 45 euros aparecia como "$ 45,00".
      currency: LedgerCurrency | null;
      // Lo que el dueño tecleo y a que tasa, para que un movimiento escrito
      // como Bs. 900 siga diciendo Bs. 900 aqui y no solo su equivalente.
      entryCurrency: MovementCurrencyCode | null;
      entryAmount: number | null;
      exchangeRateUsed: number | null;
      description: string | null;
      plazoDias: number | null;
      // Migration `118`. null = single payment, which is every row stored
      // before 2026-10-16.
      cuotas: number | null;
      cuotaDays?: number[] | null;
      photoUrl: string | null;
      // The deleted movement's own running_balance, frozen at the moment it
      // was deleted — recalc_client_running_balance only ever rewrites
      // non-deleted rows, so this still reflects "Por cobrar" at that time.
      runningBalance: number;
      movementCreatedAt: string;
      restored: boolean;
      // Cuántas líneas tenía el abono si era un reparto; 1 en todo lo demás.
      // El aviso es uno solo y vuelve entero (2026-10-30).
      lineasDelReparto: number;
    }
  | {
      id: string;
      kind: "client_hidden";
      occurredAt: string;
      clientId: string;
      clientName: string;
      action: "trashed" | "restored" | "hidden";
      // Whether the Restaurar button belongs on this row. False once the
      // client has been restored by some other route, and false for a
      // permanent hide, which has nothing to undo.
      canRestore: boolean;
    }
  | {
      id: string;
      kind: "product_hidden";
      occurredAt: string;
      productId: string;
      productName: string;
      action: "trashed" | "restored";
      // Si el botón «Restaurar» va en esta fila. False cuando el producto ya
      // volvió por otra vía — si no, el botón prometería deshacer algo que ya
      // está deshecho.
      canRestore: boolean;
    }
  | {
      id: string;
      kind: "catalog_order";
      occurredAt: string;
      orderId: string;
      customerName: string;
      // How many lines it carries. The notice says "3 productos" rather than
      // listing them: the order's own page is one tap away and is where they
      // belong.
      itemCount: number;
      // ── QUÉ LE PASÓ AL PEDIDO ────────────────────────────────────
      //
      // Encargo del dueño el 2026-10-26: *«lo único que cambia es el color
      // según el estado del pedido»* -- verde al recibirlo, rojo al
      // eliminarlo, azul al restaurarlo.
      //
      // UN SOLO `kind` CON TRES ESTADOS Y NO TRES `kind`: es el mismo hecho
      // --un pedido-- en tres momentos, con el mismo icono, el mismo enlace
      // y la misma fila. Tres tipos obligarían a escribir esa fila tres
      // veces, y la tercera se quedaría atrás el día que cambie.
      estado: "recibido" | "descartado" | "restaurado";
    }
  | {
      id: string;
      kind: "sale_deleted";
      occurredAt: string;
      // CT-105, migration 252: a deleted sale that left no movement, so a cash sale.
      saleId: string;
      clientName: string;
      // What was charged, one entry per ledger. A two-currency sale is two figures, never a sum.
      // `currency` null is a Colombian business (`COP` in `sale_payments`).
      totals: { currency: LedgerCurrency | null; amount: number }[];
      restored: boolean;
      // False once restored, and for a client deleted for good, which can never come back. A client
      // in the trash keeps the button: the action answers «Restáuralo primero».
      canRestore: boolean;
    }
  | {
      id: string;
      kind: "stock_alert";
      occurredAt: string;
      productId: string;
      productName: string;
      // Migration 183 (CT-162): 'low' is «se está agotando», 'out' is «se
      // agotó». `quantity` is what was on the shelf WHEN the notice was
      // written, so the row stays true after the count moves on.
      level: "low" | "out";
      quantity: number;
    }
  | {
      id: string;
      kind: "client_notice";
      // When the row last changed: the client's open if there is one, else the send. So a
      // notice the client opens later climbs back to the top, which is the owner's «una sola
      // fila que pasa a "✓ abrió su saldo"» (2026-12-11).
      occurredAt: string;
      sentAt: string;
      clientId: string | null;
      clientName: string;
      template: string;
      // false: Meta refused it (the red row, owner's decision of 2026-12-11).
      ok: boolean;
      // What the client read, stored at send time (migration 258). See
      // lib/notifications/client-notice-text.ts.
      params: Record<string, string> | null;
      openedAt: string | null;
    };

const NOTIFICATION_PHOTO_SIGNED_URL_TTL_SECONDS = 300;

// Fetches recent notifications from every source and marks them read in the
// same call — notifications aren't real-time, they're computed each time the
// owner opens the panel.
export async function getNotifications(): Promise<NotificationItem[]> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  // Today's inventory notices first, so opening the bell shows them even if
  // the app has been open since yesterday. See lib/stock-alerts.ts.
  await refreshStockAlerts(supabase);

  const [
    { data: opens, error: opensError },
    { data: imports, error: importsError },
    { data: deletions, error: deletionsError },
    { data: hides, error: hidesError },
    { data: productHides, error: productHidesError },
    { data: orders, error: ordersError },
    { data: stockAlerts, error: stockAlertsError },
    { data: saleDeletions, error: saleDeletionsError },
    { data: clientNotices, error: clientNoticesError },
  ] = await Promise.all([
    supabase
      .from("link_opens")
      .select("id, client_id, opened_at, read_at")
      .order("opened_at", { ascending: false })
      .limit(20),
    supabase
      .from("import_notifications")
      .select("id, file_name, status, movements_count, error_message, created_at, read_at")
      .eq("owner_id", user.id)
      .order("created_at", { ascending: false })
      .limit(20),
    supabase
      .from("movement_deletions")
      .select(
        // currency y el rastro de bolivares no estaban aqui, y esa ausencia era el
        // fallo: sin currency, la ficha formateaba TODO como pesos colombianos y
        // un movimiento de 45 euros se leia "$ 45,00".
        "id, client_id, deleted_at, restored_at, read_at, movements(id, type, payment_group_id, amount, currency, description, plazo_dias, cuotas, cuota_days, photo_path, running_balance, created_at, entry_currency, entry_amount, exchange_rate_used, transaction_code, deleted_at)",
      )
      .eq("owner_id", user.id)
      .order("deleted_at", { ascending: false })
      .limit(20),
    supabase
      .from("client_hides")
      .select("id, client_id, action, occurred_at, read_at")
      .eq("owner_id", user.id)
      .order("occurred_at", { ascending: false })
      .limit(20),
    // Productos a la papelera y de vuelta (migración 090). Se lee el nombre y
    // el `trashed_at` del producto en el mismo viaje: el nombre porque una
    // notificación sin él no se puede accionar, y `trashed_at` para saber si
    // el botón «Restaurar» todavía tiene sentido.
    supabase
      .from("product_hides")
      .select("id, product_id, action, occurred_at, read_at, products(name, trashed_at)")
      .eq("owner_id", user.id)
      .order("occurred_at", { ascending: false })
      .limit(20),
    // CATALOGUE ORDERS, AND NOTE WHAT IS NOT SELECTED: there is no `read_at`
    // here, because this table has none and deliberately so.
    //
    // The owner decided on 2026-10-16 (CT-71) that an order's notice counts
    // while the order is UNATTENDED, not until somebody opens the bell. So
    // the filter is `status = 'new'` and nothing below marks these rows read:
    // they leave this list when the shopkeeper attends the order, which is
    // the only event that means anything here.
    supabase
      .from("catalog_orders")
      // `!inner` NO, y el filtro va en el embebido: un pedido cuyas líneas
      // estén TODAS quitadas sigue existiendo y debe salir en la lista con
      // cero productos, no desaparecer. Migración `161`.
      .select(
        "id, customer_name, created_at, status, discarded_at, restored_at, catalog_order_items(id)",
      )
      .is("catalog_order_items.deleted_at", null)
      .eq("owner_id", user.id)
      // ── YA NO SOLO LOS `new` ─────────────────────────────────────
      //
      // Hasta el 2026-10-26 el filtro era `status = 'new'`, y eso bastaba
      // porque solo había un aviso que dar: «te hizo un pedido». Desde que el
      // tendero puede DESCARTAR uno --y devolverlo-- hay dos avisos más, y el
      // descartado tiene por definición otro estado.
      //
      // ASÍ QUE LO QUE ENTRA ES: los pendientes, y los que alguien tocó
      // alguna vez. Un pedido ya REGISTRADO no entra por `status`, pero sí
      // por `discarded_at` si se descartó antes de registrarse -- y debe,
      // porque ese aviso cuenta algo que pasó.
      .or(`status.eq.new,discarded_at.not.is.null,restored_at.not.is.null`)
      .order("created_at", { ascending: false })
      .limit(20),
    // CT-162, migration 183. The product's name rides along: a notice that
    // does not say WHICH product is running out cannot be acted on.
    supabase
      .from("stock_alerts")
      .select("id, product_id, kind, quantity, created_at, read_at, products(name)")
      .eq("owner_id", user.id)
      .order("created_at", { ascending: false })
      .limit(20),
    // CT-105, migration 252. The payments ride along because the notice says how much was charged;
    // `deleted_at` of the sale says whether «Restaurar» still means anything.
    supabase
      .from("sale_deletions")
      .select("id, sale_id, client_id, deleted_at, restored_at, read_at, sales(deleted_at, sale_payments(currency, amount))")
      .eq("owner_id", user.id)
      .order("deleted_at", { ascending: false })
      .limit(20),
    // MS-56, migration 258: the automatic WhatsApp notices to clients. Through a function,
    // never the table: `whatsapp_sends` holds every business's sends and has no grant. The
    // function filters by `auth.uid()` itself.
    supabase.rpc("owner_client_notices", { p_limit: 20 }),
  ]);

  if (opensError) console.error("getNotifications: link_opens query failed", opensError);
  if (importsError) console.error("getNotifications: import_notifications query failed", importsError);
  if (deletionsError) console.error("getNotifications: movement_deletions query failed", deletionsError);
  if (hidesError) console.error("getNotifications: client_hides query failed", hidesError);
  if (productHidesError)
    console.error("getNotifications: product_hides query failed", productHidesError);
  if (ordersError) console.error("getNotifications: catalog_orders query failed", ordersError);
  if (stockAlertsError) console.error("getNotifications: stock_alerts query failed", stockAlertsError);
  if (saleDeletionsError) console.error("getNotifications: sale_deletions query failed", saleDeletionsError);
  // Before migration 258 the function does not exist: logged, and the bell shows the rest.
  if (clientNoticesError) console.error("getNotifications: owner_client_notices failed", clientNoticesError);
  const clientNoticeRows = (clientNotices ?? []) as {
    id: string;
    client_id: string | null;
    client_name: string | null;
    template: string;
    sent_at: string;
    ok: boolean;
    body_params: Record<string, string> | null;
    opened_at: string | null;
    unread: boolean;
  }[];

  const openRows = opens ?? [];
  const importRows = imports ?? [];
  const hideRows = (hides ?? []) as {
    id: string;
    client_id: string;
    action: "trashed" | "restored" | "hidden";
    occurred_at: string;
    read_at: string | null;
  }[];
  // Without generated DB types, supabase-js infers every embed as an array
  // regardless of actual cardinality — but movement_deletions.movement_id is
  // a plain FK to movements.id, so this comes back as a single object (or
  // null). Cast through unknown since the inferred and real shapes disagree.
  const deletionRows = (deletions ?? []) as unknown as {
    id: string;
    client_id: string;
    deleted_at: string;
    restored_at: string | null;
    read_at: string | null;
    movements: {
      id: string;
      type: "charge" | "payment" | "return";
      payment_group_id: string | null;
      amount: number;
      currency: LedgerCurrency | null;
      description: string | null;
      plazo_dias: number | null;
      cuotas: number | null;
      cuota_days?: number[] | null;
      photo_path: string | null;
      running_balance: number;
      created_at: string;
      entry_currency: MovementCurrencyCode | null;
      entry_amount: number | null;
      exchange_rate_used: number | null;
      transaction_code: string | null;
      deleted_at: string | null;
    } | null;
  }[];

  // ── UN REPARTO BORRADO ES UN AVISO, CON SU TOTAL ─────────────────────
  //
  // Desde el 2026-10-30 `deleteMovement` borra un abono repartido entero y
  // deja UNA fila en `movement_deletions`, la de la línea por la que se borró
  // (decisión del dueño). Esa fila sola diría «Abono $5» de un pago de $20, así
  // que aquí se juntan sus líneas hermanas: mismo código, mismo cliente y el
  // MISMO `deleted_at`, que es como se reconoce lo que se borró en un acto.
  //
  // EL TOTAL ES EL DEL LIBRO DE ESA LÍNEA. Si el reparto cruzó dólares y euros,
  // sumarlos no daría ninguna cifra; los bolívares tecleados sí describen el
  // pago entero, y la tasa y el equivalente se callan porque ninguno solo lo
  // describe.
  type Hermana = {
    client_id: string;
    transaction_code: string;
    deleted_at: string;
    currency: string | null;
    amount: number;
    entry_currency: string | null;
    entry_amount: number | null;
  };
  const repartosBorrados = new Map<string, Hermana[]>();
  const conCodigo = deletionRows.filter(
    (r) => r.movements?.type === "payment" && r.movements.transaction_code && r.movements.deleted_at,
  );
  if (conCodigo.length > 0) {
    // bounded: the sibling lines of the deleted payments on ONE page of notifications.
    const { data: hermanas, error: hermanasError } = await supabase
      .from("movements")
      .select("client_id, transaction_code, deleted_at, currency, amount, entry_currency, entry_amount")
      .eq("type", "payment")
      .in("client_id", [...new Set(conCodigo.map((r) => r.client_id))])
      .in("transaction_code", [...new Set(conCodigo.map((r) => r.movements!.transaction_code!))])
      .not("deleted_at", "is", null);
    if (hermanasError) console.error("getNotifications: split payment lines query failed", hermanasError);
    for (const h of (hermanas ?? []) as Hermana[]) {
      const clave = `${h.client_id}|${h.transaction_code}|${new Date(h.deleted_at).getTime()}`;
      const lista = repartosBorrados.get(clave);
      if (lista) lista.push(h);
      else repartosBorrados.set(clave, [h]);
    }
  }
  const repartoDe = (r: (typeof deletionRows)[number]) => {
    const mv = r.movements;
    if (!mv || mv.type !== "payment" || !mv.transaction_code || !mv.deleted_at) return null;
    const lineas =
      repartosBorrados.get(`${r.client_id}|${mv.transaction_code}|${new Date(mv.deleted_at).getTime()}`) ?? [];
    if (lineas.length < 2) return null;
    const delLibro = lineas.filter((l) => (l.currency ?? null) === (mv.currency ?? null));
    const todasEnBs = lineas.every((l) => l.entry_currency === "VES" && l.entry_amount != null);
    const cruzaLibros = delLibro.length !== lineas.length;
    return {
      lineas: lineas.length,
      amount: tidyMoney(
        delLibro.reduce((s, l) => s + Number(l.amount), 0),
        mv.currency ?? null,
      ),
      entryCurrency: todasEnBs ? ("VES" as const) : null,
      entryAmount: todasEnBs
        ? roundBs(lineas.reduce((s, l) => s + Number(l.entry_amount), 0))
        : null,
      cruzaLibros,
    };
  };

  // A RETURN'S NOTICE SAYS ITS VALUE, not its ledger line: that line leaves out
  // what was handed back in cash, and can be zero (migration 185).
  const idsDeDevolucion = deletionRows
    .filter((r) => r.movements?.type === "return" && r.movements.payment_group_id)
    .map((r) => r.movements!.payment_group_id as string);
  const valorDeDevolucion = new Map<string, number>();
  if (idsDeDevolucion.length > 0) {
    const { data: devoluciones } = await supabase
      .from("sale_returns")
      .select("id, amount")
      .in("id", idsDeDevolucion);
    for (const d of devoluciones ?? []) valorDeDevolucion.set(d.id as string, Number(d.amount));
  }

  // Mismo casteo que `deletionRows` y por el mismo motivo: sin tipos generados
  // supabase-js infiere todo embed como array, y `product_id` es una FK simple
  // que vuelve como objeto.
  const productHideRows = (productHides ?? []) as unknown as {
    id: string;
    product_id: string;
    action: "trashed" | "restored";
    occurred_at: string;
    read_at: string | null;
    products: { name: string; trashed_at: string | null } | null;
  }[];

  // `catalog_order_items` IS embedded only to be counted. Selecting `id`
  // alone keeps the payload to one column per line: the notice says how many
  // products there are and nothing about them, because the order's own page
  // is one tap away and is where they belong.
  const orderRows = (orders ?? []) as unknown as {
    id: string;
    customer_name: string;
    created_at: string;
    status: string;
    discarded_at: string | null;
    restored_at: string | null;
    catalog_order_items: { id: string }[] | null;
  }[];

  // Same cast as `productHideRows`: `product_id` is a plain FK, so the embed
  // is one object even though supabase-js types it as an array.
  const stockAlertRows = (stockAlerts ?? []) as unknown as {
    id: string;
    product_id: string;
    kind: "low" | "out";
    quantity: number;
    created_at: string;
    read_at: string | null;
    products: { name: string } | null;
  }[];

  // Same cast as above: `sale_id` is a plain FK, so `sales` is one object.
  const saleDeletionRows = (saleDeletions ?? []) as unknown as {
    id: string;
    sale_id: string;
    client_id: string;
    deleted_at: string;
    restored_at: string | null;
    read_at: string | null;
    sales: { deleted_at: string | null; sale_payments: { currency: string; amount: number }[] | null } | null;
  }[];

  const clientIds = [
    ...new Set([
      ...openRows.map((r) => r.client_id),
      ...deletionRows.map((r) => r.client_id),
      ...hideRows.map((r) => r.client_id),
      ...saleDeletionRows.map((r) => r.client_id),
    ]),
  ];
  // Read from `clients`, not client_summary — a Papelera notification is about
  // a client the filtered view no longer returns, and joining through it would
  // leave every one of these rows saying "Cliente".
  const clientById = new Map<
    string,
    {
      name: string;
      document_id: string | null;
      document_type: string | null;
      trashed_at: string | null;
      deleted_at: string | null;
    }
  >();
  if (clientIds.length > 0) {
    // bounded: the clients named on ONE page of notifications.
    const { data: clients, error: clientsError } = await supabase
      .from("clients")
      .select("id, name, document_id, document_type, trashed_at, deleted_at")
      .in("id", clientIds);
    if (clientsError) console.error("getNotifications: clients query failed", clientsError);
    for (const c of clients ?? []) clientById.set(c.id, c);
  }

  const deletionPhotoPaths = deletionRows
    .map((r) => r.movements?.photo_path)
    .filter((p): p is string => Boolean(p));
  const deletionPhotoUrls = new Map<string, string>();
  if (deletionPhotoPaths.length > 0) {
    const { data: signed, error: signedError } = await supabase.storage
      .from("attachments")
      .createSignedUrls(deletionPhotoPaths, NOTIFICATION_PHOTO_SIGNED_URL_TTL_SECONDS);
    if (signedError) console.error("getNotifications: signing deletion photos failed", signedError);
    for (const entry of signed ?? []) {
      if (entry.path && entry.signedUrl) deletionPhotoUrls.set(entry.path, entry.signedUrl);
    }
  }

  const unreadOpenIds = openRows.filter((r) => !r.read_at).map((r) => r.id);
  const unreadImportIds = importRows.filter((r) => !r.read_at).map((r) => r.id);
  const unreadDeletionIds = deletionRows.filter((r) => !r.read_at).map((r) => r.id);
  const unreadHideIds = hideRows.filter((r) => !r.read_at).map((r) => r.id);
  const unreadProductHideIds = productHideRows.filter((r) => !r.read_at).map((r) => r.id);
  const unreadStockAlertIds = stockAlertRows.filter((r) => !r.read_at).map((r) => r.id);
  const unreadSaleDeletionIds = saleDeletionRows.filter((r) => !r.read_at).map((r) => r.id);
  await Promise.all([
    unreadOpenIds.length > 0
      ? supabase.from("link_opens").update({ read_at: new Date().toISOString() }).in("id", unreadOpenIds)
      : null,
    unreadImportIds.length > 0
      ? supabase
          .from("import_notifications")
          .update({ read_at: new Date().toISOString() })
          .in("id", unreadImportIds)
      : null,
    unreadDeletionIds.length > 0
      ? supabase
          .from("movement_deletions")
          .update({ read_at: new Date().toISOString() })
          .in("id", unreadDeletionIds)
      : null,
    unreadHideIds.length > 0
      ? supabase.from("client_hides").update({ read_at: new Date().toISOString() }).in("id", unreadHideIds)
      : null,
    unreadProductHideIds.length > 0
      ? supabase
          .from("product_hides")
          .update({ read_at: new Date().toISOString() })
          .in("id", unreadProductHideIds)
      : null,
    unreadStockAlertIds.length > 0
      ? supabase
          .from("stock_alerts")
          .update({ read_at: new Date().toISOString() })
          .in("id", unreadStockAlertIds)
      : null,
    unreadSaleDeletionIds.length > 0
      ? supabase
          .from("sale_deletions")
          .update({ read_at: new Date().toISOString() })
          .in("id", unreadSaleDeletionIds)
      : null,
    clientNoticeRows.some((r) => r.unread) ? supabase.rpc("owner_mark_client_notices_read") : null,
  ]);

  // ONE ROW PER OPEN, NOT TWO. When a client comes in through a notice's button, the balance
  // page also writes its daily `link_opens` row, and the bell would say «Pedro abrió su saldo»
  // right under «✓ Pedro abrió su saldo desde el aviso». The owner chose the single row
  // (2026-12-11), so the plain open of that client on that day steps aside. Both dates are
  // UTC, as `link_opens.opened_date` is.
  const openedFromNotice = new Set(
    clientNoticeRows
      .filter((r) => r.opened_at && r.client_id)
      .map((r) => `${r.client_id}|${new Date(r.opened_at!).toISOString().slice(0, 10)}`),
  );

  const items: NotificationItem[] = [
    ...openRows
      .filter((r) => !openedFromNotice.has(`${r.client_id}|${new Date(r.opened_at).toISOString().slice(0, 10)}`))
      .map((r): NotificationItem => {
      const client = clientById.get(r.client_id);
      return {
        id: r.id,
        kind: "link_open",
        occurredAt: r.opened_at,
        clientName: client?.name ?? "Cliente",
        documentId: client?.document_id ?? null,
        documentType: client?.document_type ?? null,
      };
    }),
    ...importRows.map(
      (r): NotificationItem => ({
        id: r.id,
        kind: "import_result",
        occurredAt: r.created_at,
        fileName: r.file_name,
        status: r.status,
        movementsCount: r.movements_count,
        errorMessage: r.error_message,
      }),
    ),
    // A deletion whose movement was later hard-removed (e.g. its client was
    // deleted, cascading) has no movements row left — skip it rather than
    // show a broken "undefined" notification.
    ...deletionRows
      .filter((r) => r.movements !== null)
      .map((r): NotificationItem => {
        const client = clientById.get(r.client_id);
        const movement = r.movements!;
        const reparto = repartoDe(r);
        return {
          id: r.id,
          kind: "movement_deleted",
          occurredAt: r.deleted_at,
          movementId: movement.id,
          clientName: client?.name ?? "Cliente",
          type: movement.type,
          amount: reparto
            ? reparto.amount
            : (valorDeDevolucion.get(movement.payment_group_id ?? "") ?? movement.amount),
          currency: movement.currency,
          entryCurrency: reparto ? reparto.entryCurrency : movement.entry_currency,
          entryAmount: reparto ? reparto.entryAmount : movement.entry_amount,
          exchangeRateUsed: reparto?.cruzaLibros ? null : movement.exchange_rate_used,
          lineasDelReparto: reparto?.lineas ?? 1,
          description: movement.description,
          plazoDias: movement.plazo_dias,
          cuotas: movement.cuotas,
          cuotaDays: movement.cuota_days ?? null,
          photoUrl: movement.photo_path ? (deletionPhotoUrls.get(movement.photo_path) ?? null) : null,
          runningBalance: movement.running_balance,
          movementCreatedAt: movement.created_at,
          restored: r.restored_at !== null,
        };
      }),
    // A hide whose client row is gone entirely (owner deleted, cascading) has
    // nothing left to name — skipped, same as a deletion with no movement.
    ...hideRows
      .filter((r) => clientById.has(r.client_id))
      .map((r): NotificationItem => {
        const client = clientById.get(r.client_id)!;
        return {
          id: r.id,
          kind: "client_hidden",
          occurredAt: r.occurred_at,
          clientId: r.client_id,
          clientName: client.name,
          action: r.action,
          // Restaurar is offered against the client's state now, not against
          // what this row recorded: an owner who already restored them from
          // the Papelera should not see an undo button that does nothing.
          canRestore: r.action === "trashed" && client.trashed_at !== null && client.deleted_at === null,
        };
      }),
    // Un rastro cuyo producto ya no existe se descarta: la fila cuelga con
    // `on delete cascade`, asi que esto solo puede pasar en una carrera entre
    // la consulta y un borrado de verdad. Sin nombre no hay nada que contar.
    ...productHideRows
      .filter((r) => r.products != null)
      .map((r): NotificationItem => {
        const producto = r.products!;
        return {
          id: r.id,
          kind: "product_hidden",
          occurredAt: r.occurred_at,
          productId: r.product_id,
          productName: producto.name,
          action: r.action,
          // Se mira el estado de AHORA, no lo que esta fila registro: quien ya
          // restauro el producto por otra via no deberia ver un boton que no
          // hace nada.
          canRestore: r.action === "trashed" && producto.trashed_at !== null,
        };
      }),
    // ONE NOTICE PER ORDER, not one grouped per day -- the owner's decision of
    // 2026-10-16. Each order is attended separately (ring the customer,
    // prepare it), and grouping hides which is which exactly when they have
    // to be told apart.
    // ── CADA PEDIDO DA UN AVISO: EL DE LO ÚLTIMO QUE LE PASÓ ─────────
    //
    // Y no tres acumulados. El tendero que descarta un pedido no quiere ver
    // encima «te hizo un pedido» del mismo: el aviso es para enterarse de
    // algo, y lo que hay que enterarse es del estado de hoy.
    //
    // CUÁL GANA LO DICE LA FECHA MÁS RECIENTE, no el `status`. Son dos
    // columnas --`discarded_at` y `restored_at`, migración `162`-- justo
    // porque esto se puede repetir: descartar, devolver, volver a descartar.
    //
    // Y LA FECHA DEL AVISO ES LA DE ESE HECHO, no la del pedido: un pedido de
    // la semana pasada descartado hace un minuto tiene que salir ARRIBA, que
    // es donde lo busca quien acaba de tocarlo.
    ...orderRows.map((r): NotificationItem => {
      const descartado = r.discarded_at ? new Date(r.discarded_at).getTime() : 0;
      const restaurado = r.restored_at ? new Date(r.restored_at).getTime() : 0;
      const estado =
        descartado === 0 && restaurado === 0
          ? ("recibido" as const)
          : descartado > restaurado
            ? ("descartado" as const)
            : ("restaurado" as const);
      const cuando =
        estado === "descartado"
          ? (r.discarded_at as string)
          : estado === "restaurado"
            ? (r.restored_at as string)
            : r.created_at;
      return {
        id: r.id,
        kind: "catalog_order",
        occurredAt: cuando,
        orderId: r.id,
        customerName: r.customer_name,
        itemCount: r.catalog_order_items?.length ?? 0,
        estado,
      };
    }),
    ...stockAlertRows
      .filter((r) => r.products != null)
      .map(
        (r): NotificationItem => ({
          id: r.id,
          kind: "stock_alert",
          occurredAt: r.created_at,
          productId: r.product_id,
          productName: r.products!.name,
          level: r.kind,
          quantity: Number(r.quantity),
        }),
      ),
    // A notice whose sale row is gone (its client deleted, cascading) is skipped, same as a
    // movement deletion with no movement left.
    ...saleDeletionRows
      .filter((r) => r.sales != null)
      .map((r): NotificationItem => {
        const client = clientById.get(r.client_id);
        const porLibro = new Map<string, number>();
        for (const p of r.sales!.sale_payments ?? []) {
          porLibro.set(p.currency, (porLibro.get(p.currency) ?? 0) + Number(p.amount));
        }
        const restored = r.restored_at !== null || r.sales!.deleted_at === null;
        return {
          id: r.id,
          kind: "sale_deleted",
          occurredAt: r.deleted_at,
          saleId: r.sale_id,
          clientName: client?.name ?? "Cliente",
          totals: [...porLibro].map(([currency, amount]) => {
            const book = currency === "USD" || currency === "EUR" ? currency : null;
            return { currency: book, amount: tidyMoney(amount, book) };
          }),
          restored,
          canRestore: !restored && !client?.deleted_at,
        };
      }),
    ...clientNoticeRows.map(
      (r): NotificationItem => ({
        id: r.id,
        kind: "client_notice",
        occurredAt: r.opened_at ?? r.sent_at,
        sentAt: r.sent_at,
        clientId: r.client_id,
        clientName: r.client_name ?? "Cliente",
        template: r.template,
        ok: r.ok,
        params: r.body_params,
        openedAt: r.opened_at,
      }),
    ),
  ];

  return items
    .sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime())
    .slice(0, 20);
}

export async function getUnreadNotificationCount(): Promise<number> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return 0;

  // The queries live in lib/notifications/unread-count.ts, shared with the
  // layout. Same queries, same cap, same logging as before the move.
  return countUnreadNotifications(supabase, user.id);
}
