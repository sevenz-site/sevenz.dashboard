import { notFound, redirect } from "next/navigation";
import { OrderClientStep } from "@/components/dashboard/order-client-step";
import { getRequestClient } from "@/lib/supabase/current-user";
import { readOwnerCountry } from "@/lib/owner-country";
import { getOwnerRateContext } from "@/lib/exchange-rate/owner-rate";
import {
  findOrderClient,
  partirDocumento,
} from "@/lib/orders/order-client-match";
import {
  estaDescartado,
  ORDER_COLUMNS,
  ORDER_ITEM_COLUMNS,
  type CatalogOrderItemRow,
  type CatalogOrderRow,
} from "@/lib/orders/catalog-orders";
import { bloquesDeMoneda } from "@/lib/orders/bloques-de-moneda";
import {
  quitadasPorMoneda,
  unicaMonedaDelPedido,
} from "@/lib/orders/pasos-del-registro";
import type { PriceCurrency } from "@/lib/products/price";
import { requirePageContext } from "@/lib/auth/session-context";

// WHO THE SALE GOES TO — step `4/4`, where «Pagar $00.00» lands.
//
// LA ÚNICA PUERTA DESDE EL 2026-10-25. Hasta ese día había una segunda, el
// «Continuar» del pie del 1/4, y daba vueltas: con una moneda pendiente esta
// pantalla guarda la ficha en el borrador y devuelve al pedido, así que el
// par de botones se llamaba el uno al otro. El sitemap no dibuja ese pie en
// ninguno de los dos frames del 1/4; ahora tampoco la app.
//
// Three frames behind one route, and which one is drawn depends on two
// things the page resolves here: whether a ficha matched, and whether the
// shopkeeper asked for a separate account (`?nuevo=1`). See
// `OrderClientStep` for what each one is.
export default async function ClienteDelPedidoPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ nuevo?: string; moneda?: string; ficha?: string }>;
}) {
  const { id } = await params;
  const { nuevo, moneda, ficha: fichaElegida } = await searchParams;
  const supabase = await getRequestClient();
  const ctx = await requirePageContext();

  const { data: order, error } = await supabase
    .from("catalog_orders")
    .select(ORDER_COLUMNS)
    .eq("id", id)
    .eq("owner_id", ctx.ownerId)
    .maybeSingle();

  if (error) console.error("[orders] cliente del pedido:", error.message);
  if (!order) notFound();
  const pedido = order as CatalogOrderRow;

  // La tasa vigente, solo para la hoja de la cuenta del cliente: enseña
  // bolívares bajo cada cifra. `null` en un negocio colombiano.
  const rateContext = await getOwnerRateContext(supabase, ctx.ownerId);

  // LAS LÍNEAS, solo para saber qué monedas tiene el pedido. Agrupadas por la
  // moneda sellada, como en el paso 1/4: el servidor no ve el borrador.
  const { data: filas } = await supabase
    .from("catalog_order_items")
    .select(ORDER_ITEM_COLUMNS)
    // SOLO LAS VIVAS -- migración `161`: esta pantalla cuenta las monedas
    // para saber si quedan pendientes, y una quitada no está pendiente.
    .is("deleted_at", null)
    .eq("order_id", pedido.id);
  const items = (filas ?? []) as CatalogOrderItemRow[];

  // THE HARD STOP, repeated here like on every other step: this URL can be
  // typed or reached with the back button long after the sale was written.
  // `estaDescartado` desde el 2026-10-26, por lo mismo.
  if (
    pedido.registered_at != null ||
    pedido.sale_id != null ||
    estaDescartado(pedido)
  ) {
    redirect(`/productos/ordenes/${pedido.id}`);
  }

  const [country, coincidencia] = await Promise.all([
    readOwnerCountry(supabase, ctx.ownerId),
    findOrderClient(
      supabase,
      ctx.ownerId,
      pedido.customer_document,
      pedido.customer_document_type,
    ),
  ]);

  // ── CUÁL DE LAS FICHAS SE VA A USAR ───────────────────────────────
  //
  // Con UNA emparejada es esa. Con VARIAS, la que el tendero haya elegido en
  // la pantalla --que viaja en `?ficha=`-- y `null` mientras no elija: la
  // pantalla honesta es la que pregunta, no una que elige por él.
  //
  // EL PARÁMETRO SE COMPRUEBA CONTRA LA LISTA EMPAREJADA, NUNCA SE USA EN
  // CRUDO. Es un id que llega del navegador, así que vale la regla de
  // `CLAUDE.md`: buscarlo dentro de `coincidencia.clientes` --que
  // `findOrderClient` ya filtró por `owner_id` y por los dígitos del
  // documento-- es a la vez la comprobación de propiedad y la de que esa
  // ficha tenga algo que ver con este pedido. Un id de otro dueño, o de un
  // cliente cualquiera de la cuenta, no está en esa lista y se ignora: la
  // pantalla vuelve a preguntar en vez de apuntarle el fiado a un desconocido.
  const varias = coincidencia.kind === "varios" ? coincidencia.clientes : [];
  const elegida = fichaElegida
    ? (varias.find((c) => c.id === fichaElegida) ?? null)
    : null;
  const ficha = coincidencia.kind === "uno" ? coincidencia.cliente : elegida;

  // SPLIT, NOT PASSED RAW. See `partirDocumento`: this column holds «V-2424…»
  // on some rows and bare digits on others, and the form needs the two halves
  // apart or it warns the shopkeeper about a format they just typed.
  const bloques = bloquesDeMoneda(items, undefined);
  // Mismo criterio que las otras cuatro pantallas: con algo quitado, el paso
  // «1/x» sigue existiendo y este es el cuarto de cuatro, no el tercero.
  const quitadas = await quitadasPorMoneda(supabase, pedido.id);

  const documento = partirDocumento(
    pedido.customer_document,
    pedido.customer_document_type,
  );

  return (
    <OrderClientStep
      pedidoId={pedido.id}
      // La tasa vigente, para la hoja de la cuenta del cliente.
      ledger={rateContext ? { rate: rateContext.effectiveRate } : null}
      // LAS MONEDAS DEL PEDIDO, en el mismo orden que el paso 1/4 las dibuja.
      // Es lo que deja a esta pantalla contestar el rombo del sitemap --
      // «¿Hay más de una moneda?» -- sin volver a consultar nada.
      monedas={bloques.map((b) => b.moneda)}
      // SI EL `1/4` NO EXISTE EN ESTE FLUJO, este paso es el tercero de tres
      // y no el cuarto de cuatro. Misma función que las otras cuatro
      // pantallas, para que los contadores no se contradigan.
      sinPasoDePedido={unicaMonedaDelPedido(bloques, quitadas.size > 0) != null}
      // DE QUÉ MONEDA VIENE, para que la flecha de atrás vuelva a SU pago.
      // `undefined` solo en un enlace viejo que no la llevaba.
      monedaDeOrigen={moneda ?? null}
      ficha={ficha}
      // Vacío salvo cuando hay varias Y ninguna elegida: es lo que pone la
      // pantalla en modo «elige». Ver `PR-E3`.
      varias={ficha == null ? varias : []}
      // SOBREVIVE A LA ELECCION, al reves que `varias`: es lo que le dice a
      // la flecha de volver que hay un selector detras al que regresar.
      veniaDeVarias={varias.length > 0}
      delPedido={{
        name: pedido.customer_name,
        documentId: documento.digits,
        documentType: documento.letter,
        whatsapp: pedido.customer_whatsapp,
        address: pedido.customer_address ?? "",
        email: pedido.customer_email ?? "",
      }}
      country={country}
      // A SEPARATE ACCOUNT ONLY MEANS ANYTHING WHEN ONE MATCHED. With no
      // ficha the form is already the «new client» form, and honouring
      // `?nuevo=1` there would silently drop the «no encontramos» alert that
      // explains why the shopkeeper is filling it in.
      //
      // Y DESDE EL 2026-10-26, TAMBIÉN CON VARIAS SIN ELEGIR: ahí `?nuevo=1`
      // es la salida de «ninguna de estas es», y significa lo mismo --abrir
      // una ficha nueva a sabiendas de que hay otras con ese documento--. Sin
      // esta mitad, ese botón devolvería a la misma lista para siempre.
      cuentaSeparada={(ficha != null || varias.length > 0) && nuevo === "1"}
      // TODAS las líneas del pedido con su precio: es lo que decide si este
      // registro deja algo debiendo y, con eso, si sale el aviso de «mala
      // paga». Ver `quedaFiado`.
      //
      // SIN LAS DESCATALOGADAS. Una línea sin producto no se cobra --la
      // excluye `registrarPedidoComoVenta` y lo avisa el paso `2/x`-- así que
      // contarla inventaría una deuda, y el aviso saldría sobre una venta que
      // en realidad se paga entera.
      lineas={items
        .filter((i) => i.product_id != null)
        .map((i) => ({
          id: i.id,
          productId: i.product_id,
          cantidad: Number(i.quantity),
          precioUnitario: Number(i.unit_price),
            promo: i.promo_percent != null,
          moneda: i.currency as PriceCurrency,
        }))}
    />
  );
}
