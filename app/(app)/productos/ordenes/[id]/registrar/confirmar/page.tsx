import Link from "next/link";
import { Button } from "@/components/ui/button";
import { ScreenBackRow } from "@/components/dashboard/screen-back-row";
import { ScreenTitle } from "@/components/dashboard/screen-chrome";
import { StickyActions } from "@/components/dashboard/sticky-actions";
import { OrderStepCounter } from "@/components/dashboard/order-step-counter";
import { cargarBloque } from "@/lib/orders/cargar-bloque";
import { requirePageContext } from "@/lib/auth/session-context";
import { createClient } from "@/lib/supabase/server";
import { unicaMonedaDelPedido } from "@/lib/orders/pasos-del-registro";
import { OrderTotalCard } from "@/components/dashboard/order-total-card";
import {
  CantidadDeLinea,
  ImporteDeLinea,
} from "@/components/dashboard/order-line-figures";
import { quitadasPorMoneda } from "@/lib/orders/pasos-del-registro";
import { OrderCurrencyRestoreCard } from "@/components/dashboard/order-currency-restore-card";
import { OrderLineEditSheet } from "@/components/dashboard/order-line-edit-sheet";
import { StockBadge } from "@/components/stock-badge";
import { loadLowStockThreshold } from "@/lib/products/low-stock-threshold";
import { OrderLineStepper } from "@/components/dashboard/order-line-stepper";
import { productoParaVentaPorId } from "@/app/(app)/ventas/actions";
import { OrderLineCard } from "@/components/dashboard/order-line-card";
import {
  OrderAddedLines,
  OrderAddProductButton,
  OrderAddProductProvider,
} from "@/components/dashboard/order-add-product";
import { OrderScanner } from "@/components/barcode/order-scanner";

// STEP `2/4 Confirmar pedido` — frame `1652:12831`, read with the desktop
// bridge on 2026-10-25.
//
// ===========================================================================
// IT CONFIRMS A CURRENCY BLOCK, NOT A PRODUCT
//
// This screen used to be «1/2 Confirma producto» and showed ONE line. `CT-147`
// made the currency the unit of work — the owner: *«el registro/pago debería
// hacerse por moneda no por producto para así acortar el proceso de
// registro»* — so it now lists everything the customer ordered in this
// currency, with its total at the top, and one «Editar pedido» per line.
//
// ===========================================================================
// WHAT IS SEALED AND WHAT IS READ TODAY
//
// The owner's decision of 2026-10-17, unchanged by the redesign: quantity,
// unit price and tier are what the customer agreed to and never move;
// description, photo and STOCK are read to decide whether to fulfil it, so a
// frozen stock from last Tuesday would help nobody.
//
// AND THE STOCK WARNS WITHOUT BLOCKING, his instruction of 2026-10-24: *«está
// bien que avise pero no debe bloquear la venta porque el stock puede no
// estar actualizado pero sí podría tener el producto en la bodega»*.
export default async function ConfirmarBloquePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ moneda?: string }>;
}) {
  // Its own door: a layout does not stop its page from being sent (lib/security/reset-gate.ts).
  await requirePageContext();
  const { id } = await params;
  const { moneda } = await searchParams;
  const { pedido, bloque, bloques, rates, productosPorId, items, quitadas, ownerId } =
    await cargarBloque(id, moneda);

  // EL UMBRAL DEL AVISO DE EXISTENCIAS. `cargarBloque` ya comprobó que este
  // pedido es de quien lo mira, así que su `ownerId` sirve sin volver a
  // preguntar por la sesión. Desde el 2026-10-29 el chip de al lado del
  // nombre se pone ámbar cuando quedan pocas unidades, y sin este número no
  // sabría cuántas son «pocas» para este negocio.
  const umbralDeStock = await loadLowStockThreshold(await createClient(), ownerId);


  const comentarioDe = new Map(items.map((i) => [i.id, i.comment]));

  // ── LO QUE LA HOJA DE «EDITAR PEDIDO» NECESITA ──────────────────────
  //
  // `productoParaVentaPorId` es lo que la pantalla de editar cargaba cuando
  // era una ruta; al pasar a hoja (petición del dueño el 2026-10-25) el
  // trabajo del servidor se hace aquí, una vez por línea viva de este bloque.
  //
  // EN PARALELO Y NO EN SERIE: un bloque de tres productos serían tres viajes
  // encadenados justo antes de pintar, y esto es la pantalla que el tendero
  // mira con el cliente delante.
  //
  // SOLO LAS LÍNEAS CON PRODUCTO: una descatalogada no se puede editar, y su
  // tarjeta ya dice por qué no entra en la venta.
  const lineasVivas = bloque.lineas.filter((l) => l.productId != null);

  // ── LO QUITADO DE ESTA MONEDA, PARA PODER DEVOLVERLO AQUI ──────────
  //
  // La tarjeta de «Restaurar» vivia SOLO en el paso 1/x. Desde que la
  // papelera quita una linea desde ESTA pantalla (2026-10-28), eso dejaba un
  // hueco medido en dev: el producto desaparecia delante del tendero y lo
  // unico que lo devolvia estaba en una pantalla que, con una sola moneda, ni
  // siquiera se visita -- el flujo la salta.
  //
  // Un borrado sin deshacer A LA VISTA no es reversible en la practica,
  // aunque lo sea en la base.
  const quitadasDeEsteBloque = (
    await quitadasPorMoneda(await createClient(), pedido.id)
  ).get(String(bloque.moneda));
  const edicionDe = new Map(
    (
      await Promise.all(
        lineasVivas.map(async (l) => {
          const { productos, rates: r, monedasDelLibro } = await productoParaVentaPorId(
            l.productId as string,
          );
          const p = productos[0];
          return p ? ([l.id, { p, rates: r, monedasDelLibro }] as const) : null;
        }),
      )
    ).filter((x): x is NonNullable<typeof x> => x != null),
  );

  // TODAS las líneas del pedido con su moneda sellada: `fijarLineaEditada`
  // las exige para limpiar el abono de un bloque que la edición deje vacío.
  const lineasDelPedido = items.map((i) => ({
    id: i.id,
    moneda: String(i.currency ?? ""),
  }));

  // ¿ES ESTA LA PRIMERA PANTALLA DEL FLUJO? Decide la flecha de atrás y el
  // contador, y las dos tienen que contestar igual que `/registrar`, que es
  // quien redirige hasta aquí. Por eso las tres preguntan a la misma función.
  const unicaMoneda = unicaMonedaDelPedido(bloques, quitadas.size > 0);

  return (
    // `flex-1` NO SOBRA: `StickyActions` baja con `mt-auto`, y `mt-auto` solo
    // empuja si el contenedor tiene alto que repartir. Sin esto la barra se
    // quedaba pegada al contenido —con media pantalla vacía debajo— que es lo
    // que el dueño reportó el 2026-10-25 con la captura del paso 2/4.
    <div className="flex flex-1 flex-col gap-4 md:mx-auto md:w-full md:max-w-[560px]">
      {/* CENTRED 560 PX COLUMN ON THE WEB (owner's approval of 2026-11-29, web proposal frames 9
          and 10): the width of «Crear producto», so the owner's step screens share one column, and
          the bottom buttons, which fill their column, stay 560 wide. Nothing changes on a phone. */}
      {/* ATRÁS AL DETALLE CUANDO ESTA ES LA PRIMERA PANTALLA DEL FLUJO.
          Con una sola moneda el `1/4` no existe --encargo del dueño del
          2026-10-25-- y apuntar ahí mandaría al tendero a una pantalla que
          redirige de vuelta aquí: la flecha de atrás dejaría de retroceder. */}
      <ScreenBackRow
        href={
          unicaMoneda
            ? `/productos/ordenes/${pedido.id}`
            : `/productos/ordenes/${pedido.id}/registrar`
        }
        soloEnTelefono={false}
      />
      <ScreenTitle>Detalle del pedido</ScreenTitle>
      <OrderStepCounter
        pedidoId={pedido.id}
        paso="confirmar"
        sinPasoDePedido={unicaMoneda != null}
      />

      <OrderTotalCard
        pedidoId={pedido.id}
        lineas={bloque.lineas.map((l) => ({
          id: l.id,
          productId: l.productId,
          cantidad: l.cantidadPedida,
          precioUnitario: l.precioUnitario,
          cantidadPedida: l.cantidadPedida,
          monedaSellada: l.monedaSellada,
          promo: l.promo,
          nombre: l.nombre,
        }))}
        moneda={bloque.moneda}
        rates={rates}
      />

      {bloque.lineas.map((linea) => {
        const producto = linea.productId
          ? (productosPorId.get(linea.productId) ?? null)
          : null;
        const comentario = comentarioDe.get(linea.id) ?? null;
        // `stock_opening` ES LO QUE HAY: la columna se llama así y no `stock`.
        // El frame lo rotula «Disponible», que es lo que el tendero entiende.
        const stock = producto?.stock_opening ?? null;

        // THE CARD'S SHAPE IS `OrderLineCard` since 2026-11-19, shared with the
        // products added on this step. Each slot holds exactly what used to be
        // written inline here.
        return (
          <OrderLineCard
            key={linea.id}
            nombre={linea.nombre}
            // ── EL NOMBRE Y EL STOCK, EN LA MISMA FILA ──────────────────
            // El frame dibuja un «Product Header» con el nombre y, a su lado,
            // un `chip_info` que dice «Disponible: 00». Aquí el stock era una
            // línea de texto suelta debajo, y el dueño lo reportó el
            // 2026-10-26 con la captura.
            //
            // ES EL MISMO CHIP QUE LA HOJA «Editar pedido», no uno nuevo: es
            // el mismo dato del mismo producto a un toque de distancia, y dos
            // dibujos distintos de la misma cifra se leen como dos cifras.
            //
            // SIN STOCK NO HAY CHIP. `stock_opening` es nulo en un producto
            // que no lo lleva, y un chip que dijera «Disponible: —» afirma que
            // se midió y salió vacío.
            //
            // EL CHIP ES AHORA `StockBadge`, el mismo de las otras siete
            // pantallas. Lo que había aquí era una pastilla verde rellena, sin
            // borde y con su propia tonalidad --un tercer dibujo de la misma
            // cifra-- y decía verde para CUALQUIER cantidad, cero incluido.
            chip={
              producto != null ? (
                <StockBadge quantity={stock} threshold={umbralDeStock} />
              ) : null
            }
            // LA LÍNEA QUE NO VA A ENTRAR, dicha aquí y no al final. La
            // decisión del dueño del 2026-10-24 es «se excluye esa línea y se
            // avisa»; avisar tres pantallas después, cuando la venta ya está
            // escrita, no es avisar.
            aviso={
              producto == null ? (
                <p className="text-sm text-destructive">
                  Este producto ya no está en tu catálogo, así que no entrará
                  en la venta.
                </p>
              ) : null
            }
            cantidad={
              <CantidadDeLinea
                pedidoId={pedido.id}
                lineaId={linea.id}
                cantidadPedida={linea.cantidadPedida}
              />
            }
            // ── «−» Y «+» DEBAJO DEL NOMBRE — frame `1389:8388` ────────
            // Encargo del dueno el 2026-10-28.
            //
            // EN SU PROPIA FILA Y NO AL LADO DEL IMPORTE, que fue mi primer
            // intento y se vio en pantalla: las tres cajas miden 128px, y con
            // el nombre y el importe en la misma fila a 375px el nombre se
            // partia en dos lineas y la columna de la izquierda quedaba
            // estrujada. El frame ya lo resuelve asi -- su fila de arriba lleva
            // foto, nombre y stepper, y el importe baja a la fila del subtotal.
            //
            // SOLO SI EL PRODUCTO SIGUE EN EL CATALOGO: sin el no hay precio
            // con el que recalcular, y esa linea ya dice en rojo que no entra
            // en la venta.
            stepper={
              edicionDe.get(linea.id) ? (
                <OrderLineStepper
                  pedidoId={pedido.id}
                  lineaId={linea.id}
                  cantidadPedida={linea.cantidadPedida}
                  moneda={bloque.moneda}
                  producto={edicionDe.get(linea.id)!.p.producto}
                  rates={edicionDe.get(linea.id)!.rates}
                  lineasDelPedido={lineasDelPedido}
                  // LA ULTIMA LINEA VIVA DEL PEDIDO NO SE QUITA, y la cuenta es
                  // sobre el PEDIDO entero y no sobre este bloque de moneda:
                  // quitar la unica linea de euros teniendo dolares vivos es
                  // legitimo. El servidor lo vuelve a comprobar.
                  sePuedeQuitar={lineasDelPedido.length > 1}
                />
              ) : null
            }
            importe={
              <ImporteDeLinea
                pedidoId={pedido.id}
                lineaId={linea.id}
                cantidadPedida={linea.cantidadPedida}
                precioUnitario={linea.precioUnitario}
                moneda={bloque.moneda}
                rates={rates}
                hayProducto={producto != null}
                productId={linea.productId}
                monedaSellada={linea.monedaSellada}
              />
            }
          >
            {comentario ? (
              <div className="rounded-lg bg-muted/50 p-3">
                <p className="text-xs font-medium text-muted-foreground">
                  Comentarios del cliente
                </p>
                <p className="text-sm whitespace-pre-line">{comentario}</p>
              </div>
            ) : null}

            {(() => {
              const edicion = edicionDe.get(linea.id);
              if (!edicion) return null;
              return (
                <OrderLineEditSheet
                  umbralDeStock={umbralDeStock}
                  pedidoId={pedido.id}
                  lineaId={linea.id}
                  lineasDelPedido={lineasDelPedido}
                  productId={edicion.p.id}
                  producto={edicion.p.producto}
                  nombre={edicion.p.name}
                  descripcion={edicion.p.description}
                  unidad={edicion.p.unit}
                  stock={edicion.p.stock}
                  foto={edicion.p.photoPath || null}
                  cantidad={linea.cantidad}
                  moneda={bloque.moneda}
                  rates={edicion.rates}
                  monedasDelLibro={edicion.monedasDelLibro}
                />
              );
            })()}
          </OrderLineCard>
        );
      })}

      {/* THE PRODUCTS ADDED WITH «Agregar producto», after the ordered ones
          (frame `2211:22439`, owner's request of 2026-11-19). The browser
          draws them: they live in the draft, which this page cannot read. */}
      <OrderAddedLines
        pedidoId={pedido.id}
        moneda={bloque.moneda}
        rates={rates}
        umbralDeStock={umbralDeStock}
        lineasDelPedido={lineasDelPedido}
      />

      {quitadasDeEsteBloque ? (
        <OrderCurrencyRestoreCard
          pedidoId={pedido.id}
          moneda={bloque.moneda}
          cuantosProductos={quitadasDeEsteBloque}
          // AQUI EL BLOQUE SIEMPRE ESTA VIVO: es el que se esta confirmando.
          bloqueVivo
        />
      ) : null}

      {/* PEGADO ABAJO Y DENTRO DE `StickyActions`, que es la regla de
          `CLAUDE.md` que el dueño ha tenido que pedir tres veces: con el
          teclado arriba no queda nada pegado al borde de abajo. Aquí no hay
          campos, pero el componente es el mismo para todo el flujo y copiar
          sus clases a mano es justo cómo se rompió la segunda vez. */}
      {/* CT-182: the floating scan button and the gun, adding to this block (owner's
          request of 2026-11-23). Outside `StickyActions` on purpose: it is fixed on its
          own, and inside a transformed container `fixed` would stop meaning the screen. */}
      {/* The add-product sheet lives in this provider and not in its button, which
          `StickyActions` unmounts with the keyboard up (see `OrderAddProductProvider`). */}
      <OrderAddProductProvider
        pedidoId={pedido.id}
        moneda={bloque.moneda}
        ownerId={ownerId}
        umbralDeStock={umbralDeStock}
        lineasDelBloque={bloque.lineas.map((l) => ({
          id: l.id,
          productId: l.productId,
          cantidadPedida: l.cantidadPedida,
        }))}
        lineasDelPedido={lineasDelPedido}
      >
      <OrderScanner
        pedidoId={pedido.id}
        moneda={bloque.moneda}
        ownerId={ownerId}
        lineasDelBloque={bloque.lineas.map((l) => ({
          id: l.id,
          productId: l.productId,
          cantidadPedida: l.cantidadPedida,
        }))}
        lineasDelPedido={lineasDelPedido}
      />

      <StickyActions>
        {/* THE TWO BUTTONS, STACKED AND 8px APART — frame `2210:22299`, and on
            the web too: the owner chose option A on 2026-11-19 (frame
            `2211:22604`), so there is no breakpoint here. Wrapped in their own
            column because `StickyActions` spaces its children 16px apart, and
            the frame groups these two as one pair. Both live INSIDE it, so
            with the keyboard up neither stays glued to the bottom edge. */}
        <div className="flex flex-col gap-2">
          <Button className="h-10 w-full" asChild>
            <Link
              href={`/productos/ordenes/${pedido.id}/registrar/pago?moneda=${bloque.moneda}`}
            >
              Confirmar y continuar
            </Link>
          </Button>
          <OrderAddProductButton />
        </div>
      </StickyActions>
      </OrderAddProductProvider>
    </div>
  );
}
