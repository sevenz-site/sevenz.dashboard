import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { countSummaryRows, readAllPagesWithRetry } from "@/lib/supabase/read-all";
import { DEFAULT_LOW_STOCK_THRESHOLD } from "@/lib/products/availability";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { SetupNotice } from "@/components/setup-notice";
import { NuevaVenta } from "@/components/dashboard/nueva-venta";
import { getOwnerRateContext } from "@/lib/exchange-rate/owner-rate";
import { loadOwnerPromotion } from "@/lib/promotions/owner";
import type { PriceCurrency } from "@/lib/products/price";
import type { ClientSummary, OwnerCountry } from "@/lib/types";
import { requirePageContext } from "@/lib/auth/session-context";

export const metadata = { title: "Nueva venta — Sevenz" };

// Whether a product was created in the last half hour (CT-182: see `creado` below). Read
// per request, which is what a page that checks a session already is.
function creadoHacePoco(createdAt: string): boolean {
  return Date.now() - new Date(createdAt).getTime() < 30 * 60 * 1000;
}

export default async function NuevaVentaPage({
  searchParams,
}: {
  // `?cliente=<id>` LO PONEN DOS SITIOS: el botón de la ficha de un cliente, y
  // «Continuar con venta» de la pantalla de cliente nuevo.
  //
  // SIN ÉL TAMBIÉN SE ENTRA, y esa es la novedad del 2026-10-18: se empieza
  // directamente por el producto y no se pregunta a quién hasta el paso 3, y
  // solo si algo queda fiado. Una venta de contado no necesita cliente.
  searchParams: Promise<{ cliente?: string; desde?: string; producto?: string; cantidad?: string; creado?: string }>;
}) {
  if (!isSupabaseConfigured()) return <SetupNotice />;

  const { cliente: clienteId, desde, producto: productoId, cantidad, creado } = await searchParams;
  // WHERE THE SALE STARTED. `?cliente=` alone does not say: the profile, a new client
  // and a payment with no fiados all set it. Only for the funnels.
  const entryPoint =
    desde === "perfil"
      ? "client_profile"
      : desde === "nuevo_cliente"
        ? "new_client"
        : desde === "abono"
          ? "payment_no_fiados"
          : desde === "menu"
            ? "client_list_menu"
            : productoId
              ? "scanner"
              : "register";
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const ctx = await requirePageContext();

  // LA LISTA PARA EL BUSCADOR DEL PASO 3, el de pago, que es donde se pregunta
  // a quién le queda debiendo. Mismos filtros que la del «agregar movimiento»
  // de Inicio, Clientes y Malas pagas: los ocultos quedan fuera (decisión O2),
  // para que «oculto» signifique lo mismo en todas.
  //
  // EL MOSTRADOR TAMBIÉN QUEDA FUERA, y aquí sí importa: aparecería como un
  // cliente llamado «Mostrador» al que se le puede fiar, que es justo lo que
  // la pantalla de pago prohíbe. Se elige con su propio botón, no buscándolo.
  // (Es la única exclusión que existe hoy: `CT-99` sigue abierto para el resto
  // de las listas.)
  // EL PAÍS DEL NEGOCIO decide las letras del documento (V/E/J o CC/CE/NIT) y
  // el prefijo del WhatsApp en el paso 4, que es donde se puede registrar a un
  // cliente nuevo sin salir de la venta.
  const { data: owner } = await supabase
    .from("owners")
    .select("country, low_stock_threshold")
    .eq("id", ctx.ownerId)
    .maybeSingle();
  const ownerCountry = (owner?.country as OwnerCountry | null) ?? null;
  // EL UMBRAL VIAJA CON EL PAÍS, en la misma fila que ya se pide. Lo usa el
  // chip de existencias de la hoja de producto del paso 2, que desde el
  // 2026-10-29 se pone ámbar cuando quedan pocas unidades.
  const umbralDeStock = Number(owner?.low_stock_threshold ?? DEFAULT_LOW_STOCK_THRESHOLD);

  // DE `client_summary` Y NO DE `clients`, desde el 2026-10-18: la tarjeta del
  // paso 4 es la MISMA que la de Clientes (frame `1411:12272`), y esa enseña
  // documento, estado y saldo. Con `id, name` a secas no se puede pintar.
  //
  // `is_walk_in` NO ESTÁ EN LA VISTA, así que el mostrador se quita con la
  // lista de ids de abajo en vez de con un filtro. Aparecería como un cliente
  // llamado «Mostrador» al que se le puede fiar, que es justo lo que el paso 3
  // prohíbe; se llega a él sin elegirlo, con el botón de finalizar.
  const [{ data: comodin }, rateContext, promocion] = await Promise.all([
    // bounded: the walk-in client, one per business.
    supabase.from("clients").select("id").eq("owner_id", ctx.ownerId).eq("is_walk_in", true),
    getOwnerRateContext(supabase, ctx.ownerId),
    // CT-184: the active promotion, shown in the cart; `registrarVenta` charges it again.
    loadOwnerPromotion(supabase),
  ]);
  const idsComodin = new Set((comodin ?? []).map((c) => c.id as string));

  // CT-182: THE SCANNED PRODUCT (`?producto=`, from the scanner's «Vender» or «Guardar y
  // vender»). The id comes from the URL, so it is checked against the session's owner
  // explicitly (CLAUDE.md), and a trashed product does not count. A foreign or unknown id
  // is dropped without a word: the sale opens empty, as if it had come with none.
  //
  // `&creado=1` (owner's report of 2026-11-23): the product was created a moment ago by the
  // scanner's quick sheet, so its cart line gets «Editar», like a line created inside the
  // sale. What the sheet needs to reopen as it was left is read from the product row. Only
  // for a product created in the last half hour: the flag comes from the URL, and «Editar»
  // saves the quick sheet's few fields, which on an older product would blank the ones it
  // does not show (stock, wholesale price, supplier).
  let productoInicial: {
    id: string;
    cantidad: number;
    creadoEnVenta?: {
      publicar: boolean;
      descripcion: string | null;
      costo: string | null;
      costoMoneda?: PriceCurrency;
    };
  } | null = null;
  if (productoId) {
    const { data } = await supabase
      .from("products")
      .select("id, published_retail, description, cost, cost_currency, created_at")
      .eq("id", productoId)
      .eq("owner_id", ctx.ownerId)
      .is("trashed_at", null)
      .maybeSingle();
    const unidades = Number(cantidad);
    if (data) {
      const reciente = creadoHacePoco(data.created_at as string);
      productoInicial = {
        id: data.id as string,
        cantidad: Number.isFinite(unidades) && unidades > 0 ? unidades : 1,
        // A cost in a currency this sheet cannot show («Otro», typed in the catalogue's form
        // in the meantime) is not reopened here: saving would file it as dollars.
        ...(creado === "1" && reciente && data.cost_currency !== "OTHER"
          ? {
              creadoEnVenta: {
                publicar: data.published_retail === true,
                descripcion: (data.description as string | null) ?? null,
                costo: data.cost == null ? null : String(data.cost).replace(".", ","),
                costoMoneda: (data.cost_currency as PriceCurrency | null) ?? undefined,
              },
            }
          : {}),
      };
    }
  }

  // PL-34: every row, not the first 1,000 (lib/supabase/read-all.ts).
  // A FAILED READ THROWS, since 2026-12-28 (v0.23.1): it drew an empty list, so «Mj» read
  // «Por cobrar $0,00» and no clients in production while the database was timing out. One more
  // try, then the error screen with «Reintentar» (lib/supabase/read-all.ts).
  // No `count: "exact"`: it computed every balance twice (countSummaryRows, read-all.ts).
  const filas = await readAllPagesWithRetry<ClientSummary>(
    (from, to) =>
      supabase
        .from("client_summary")
        .select("*")
        .eq("owner_id", ctx.ownerId)
        .order("name")
        .order("client_id")
        .range(from, to),
    { total: countSummaryRows(supabase, ctx.ownerId) },
  ).catch((e: unknown) => {
    console.error("[nueva venta] client_summary:", e instanceof Error ? e.message : e);
    throw e;
  });
  const clientes = filas.filter((c) => !idsComodin.has(c.client_id));

  // EL CLIENTE SE COMPRUEBA CONTRA EL DUEÑO DE LA SESIÓN, explícitamente y no
  // solo por RLS. Es la regla de `CLAUDE.md` para toda lectura por un id que
  // llega del navegador, y aquí decide a nombre de quién va a quedar una
  // deuda: un id ajeno que colara pondría la venta en la cuenta de otro.
  if (clienteId) {
    const { data } = await supabase
      .from("clients")
      // `is_flagged` DESDE EL 2026-10-27: es lo que decide si al fiarle se
      // pregunta antes. Entrando por aquí --desde la ficha del cliente-- no
      // hay paso de elegir cliente, así que esta consulta es la ÚNICA que
      // puede traer la marca.
      .select("id, name, is_walk_in, is_flagged")
      .eq("id", clienteId)
      .eq("owner_id", ctx.ownerId)
      .is("trashed_at", null)
      .maybeSingle();
    // Un id que no es suyo no da error ni explicación: entra como si no
    // hubiera traído ninguno, y si la venta acaba teniendo fiado se le
    // preguntará en el pago. Quien pruebe ids al azar no aprende nada de la
    // diferencia.
    if (data) {
      return (
        <NuevaVenta
          entryPoint={entryPoint}
          umbralDeStock={umbralDeStock}
          clientes={clientes}
          inicial={{
            id: data.id,
            name: data.name,
            esMostrador: data.is_walk_in,
            marcada: data.is_flagged === true,
          }}
          ownerId={ctx.ownerId}
          ownerCountry={ownerCountry}
          rateContext={rateContext}
          productoInicial={productoInicial}
          promocion={promocion}
        />
      );
    }
  }

  return (
    <NuevaVenta
      entryPoint={entryPoint}
      umbralDeStock={umbralDeStock}
      clientes={clientes}
      inicial={null}
      ownerId={ctx.ownerId}
      ownerCountry={ownerCountry}
      rateContext={rateContext}
      productoInicial={productoInicial}
      promocion={promocion}
    />
  );
}
