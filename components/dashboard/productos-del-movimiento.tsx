import type { SaleLineRow } from "@/lib/sale-lines";
import { ProductoMasMenu, type ReturnMenuContext } from "@/components/dashboard/producto-mas-menu";
import { PromoChip, PromoPrice } from "@/components/public/promo-price";
import { FotoDeLaLinea, type ProductoDeLaLinea } from "@/components/dashboard/foto-de-la-linea";
import { productHref, type ProductOrigin } from "@/lib/product-origin";
import { formatBs } from "@/lib/exchange-rate/format";

// LO QUE LE COSTÓ AL NEGOCIO UNA LÍNEA, Y LO QUE LE DEJÓ.
//
// Encargo del dueño el 2026-12-10: *«los detalles de transacción del lado del
// dueño deben mostrar: costo del producto y ganancia por producto y ganancia
// total»*.
//
// LLEGAN YA FORMATEADAS Y CALCULADAS DESDE EL SERVIDOR, no como números. Dos
// razones, y la segunda es la que manda: el formato por moneda vive en un solo
// sitio, y la aritmética tiene que salir de `cuentasPorProducto`
// (`lib/reports/ganancia.ts`), que es la única puerta de lectura de la
// ganancia en esta app. Calcularla aquí sería la segunda implementación que
// acaba contradiciendo a Reportes sobre el mismo producto.
export type NumerosDeLinea = {
  /** El costo de UNA unidad, formateado. `null` si no se pudo valorar. */
  costo: string | null;
  /** Lo que dejó esta línea, formateado. `null` si no se pudo valorar. */
  ganancia: string | null;
  /**
   * The line was sold BELOW its cost, so `ganancia` is the size of the loss,
   * already in absolute value. The word carries the sign, never a minus --
   * the same shape `CLAUDE.md` fixed for a credit balance («Un saldo A FAVOR
   * no se escribe con un menos»): «−$0,20» under a label that says
   * «Ganancia» reads as a bug in the app, not as money lost.
   */
  esPerdida: boolean;
  /**
   * El costo salió de la ficha de HOY, no del día de la venta.
   *
   * Pasa en todo lo vendido antes de las migraciones `194`/`195`, que son las
   * que empezaron a congelarlo. `cuentasPorProducto` cae a la ficha actual en
   * ese caso, y está bien -- pero una ficha habla del pasado, así que la fila
   * lo dice en vez de presentar el costo de hoy como el de aquel día.
   */
  costoDeHoy: boolean;
};

// QUÉ SE LLEVÓ EL CLIENTE, en la ficha de un movimiento ya guardado.
//
// LA FILA DE LA DIFERENCIA ES EL MOTIVO DE ESTE COMPONENTE, y no la lista.
// El dueño decidió el 2026-10-17 que el monto se calcule desde los productos
// pero SE PUEDA CORREGIR, y lo que viene con esa decisión es que las dos
// cifras pueden no cuadrar: tres cafés a 4,50 son 13,50 y el fiado dice 13
// porque redondeó. El peor resultado de permitirlo era que nadie supiera cuál
// manda, así que la diferencia se enseña en vez de esconderse.
//
// Y SE ENSEÑA SIN JUZGARLA. No es un error ni un aviso: es la rebaja que él
// hizo, escrita donde se puede comprobar. Pintarla en rojo convertiría un
// descuento deliberado en algo que parece estar mal.
//
// NO LLEVA EL PRECIO UNITARIO EN UNA COLUMNA APARTE como la tabla de cuotas:
// aquí la cantidad y el precio van en la misma línea («3 × $4,50»), porque lo
// que se lee de un tirón es qué se llevó y cuánto costaba cada uno, y una
// tercera columna con el subtotal obliga a decidir cuál de las tres mirar.
export function ProductosDelMovimiento({
  productos,
  formatearMonto,
  devolucion = null,
  numeros = null,
  fichas = null,
  desde = null,
}: {
  productos: SaleLineRow[];
  formatearMonto: (monto: number) => string;
  // Only the owner's detail of a fiado or a cash sale passes it, and only then
  // is the «⋮» drawn. The client's face marks the line and offers nothing.
  devolucion?: ReturnMenuContext | null;
  // ── LAS DOS COSAS QUE SOLO PASA EL DUEÑO ────────────────────────────
  //
  // Este componente lo dibujan LAS DOS CARAS, y por eso el costo y la ficha
  // del producto entran como props opcionales en vez de leerse de la línea:
  // la cara del cliente no los pasa, así que no existen de ese lado -- ni en
  // la carga RSC, que es donde se leerían aunque no se pintaran.
  //
  // El peor caso si esto se relaja: el cliente abre su enlace y ve cuánto le
  // gana el tendero. No da error y no se ve raro.
  /** El costo y la ganancia de cada línea, por el `id` de la línea. */
  numeros?: Record<string, NumerosDeLinea> | null;
  /** Lo que la hoja del producto enseña, por `productId`. */
  fichas?: Record<string, ProductoDeLaLinea> | null;
  /**
   * CUÁL DE LAS DOS FICHAS DE TRANSACCIÓN ESTÁ DIBUJANDO ESTO, para que la flecha
   * de la ficha del producto devuelva aquí y no al catálogo (encargo del dueño el
   * 2026-12-27, `lib/product-origin.ts`). Solo la cara del dueño lo pasa; sin él,
   * los enlaces a un producto siguen yendo al catálogo, como antes.
   */
  desde?: ProductOrigin | null;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      {/* AQUÍ ESTUVO «Se llevó» CON LA SUMA DE LOS PRODUCTOS, retirada el
          2026-10-20: *«el campo "Se llevó" no existe»*. Los frames
          `1463:18100` y `1479:9456` dibujan las líneas de producto solas,
          dentro de «Resumen de compra», sin rótulo encima y sin total.

          Y EL TOTAL NO SE PIERDE DE VISTA: la fila «Total por cobrar» del
          mismo recuadro lo lleva. Lo que se quita es la suma de las líneas,
          que es otra cifra —puede no cuadrar con el monto guardado— y de eso
          se encarga la frase de abajo. */}
      <ul className="flex flex-col gap-0.5">
        {productos.map((p, i) => (
          <li key={`${p.name}-${i}`} className="flex items-center justify-between gap-3 py-1">
            {/* LA FOTO, A LA IZQUIERDA DEL NOMBRE Y CUADRADA — encargo del dueño
                del 2026-12-10. La ven las dos caras; sólo la del dueño la puede
                pulsar, porque sólo ella recibe la ficha. Ver `FotoDeLaLinea`. */}
            <FotoDeLaLinea
              photoPath={p.photoPath ?? null}
              nombre={p.name}
              producto={(p.productId && fichas?.[p.productId]) || null}
              hrefDeLaFicha={p.productId ? productHref(p.productId, desde) : null}
            />
            {/* EL NOMBRE ES EL RÓTULO Y LA CANTIDAD EL VALOR, en ese peso y no
                al revés: en el frame `<nombre de producto>` va en 12 y gris
                —como «Plazo de pago» o «Descripción»— y `00 x $00.00` en 14 y
                negro, a la derecha. Es la misma anatomía que el resto de filas
                de la ficha, y por eso la lista se lee como parte de ella. */}
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="break-words text-xs leading-4 text-muted-foreground">{p.name}</span>
              {/* THE LINE STAYS AS IT WAS SOLD (migration 180, rule 6): what came
                  back is said beside it, and «Total» below is what moved. */}
              {(p.devuelto ?? 0) > 0 ? (
                <span className="text-xs leading-4">
                  {(p.devuelto ?? 0) >= p.quantity ? "Devuelto" : `Devueltos: ${p.devuelto}`}
                </span>
              ) : null}
              {/* EL COSTO Y LA GANANCIA, DEBAJO DEL NOMBRE Y SOLO PARA EL DUEÑO.
                  Van aquí y no en la columna derecha a propósito: esa columna
                  —cantidad, precio, descuento— la lee también el cliente en su
                  enlace, y es la que no puede cambiar de forma según quién
                  mire. Lo del negocio va en su propio renglón.

                  «Ganancia» ES LA DE LAS UNIDADES QUE SE QUEDÓ, no la de las
                  que compró: opción B del dueño el 2026-12-10, con el caso de
                  3 camisetas de las que devolvió 1. Coincide además con lo que
                  Reportes ya hace (`cierre-del-mes.ts`: «minus the same for
                  returned lines»), así que las dos pantallas no se contradicen
                  sobre el mismo producto. */}
              {(() => {
                const n = p.id ? numeros?.[p.id] : null;
                if (!n) return null;
                // A SALE FROM THE ASSISTANT'S FORM (MS-58, migration 303), and only the owner's
                // face, which is the only one with `numeros`. Owner's decisions of 2026-12-28:
                // a price or a cost typed for this sale only shows beside the catalogue's (*«el
                // detalle muestra el precio del catálogo y el precio al que se vendió por este
                // canal»*, D74; the cost likewise, D75), and «Comisiones e impuestos» shows to
                // the owner and not the client (D76). The wording is the form's own («Solo en
                // esta venta. En el catálogo: $1,60.»). The profit below already subtracts the
                // commission (`cuentasPorProducto`), so the lines read top to bottom as its sum.
                // NOT IN A FRAME: built from those words, to be drawn before it launches.
                const catalogoDistinto = (v: number | null | undefined, usado: number | null | undefined) =>
                  v != null && usado != null && Math.abs(v - usado) > 1e-9;
                const precioDelCatalogo = catalogoDistinto(p.catalogPrice, p.unitPrice) ? (
                  <span className="text-xs leading-4 text-muted-foreground tabular-nums">
                    Precio en el catálogo {formatearMonto(p.catalogPrice as number)}
                  </span>
                ) : null;
                const comisiones =
                  p.commission != null && p.commission > 0 ? (
                    <span className="text-xs leading-4 text-muted-foreground tabular-nums">
                      Comisiones e impuestos {formatearMonto(p.commission)}
                    </span>
                  ) : null;
                if (!n.costo) {
                  // SIN COSTO NO SE INVENTA UN CERO. Un cero diría que el
                  // producto fue gratis y haría la ganancia igual al precio
                  // entero -- enorme y falsa. Se dice que falta el dato.
                  //
                  // ONE SENTENCE, NOT TWO. It used to say «Sin costo registrado»
                  // on the cost line and this on the profit line below; the two
                  // said the same thing and took four wrapped lines on a phone.
                  // Owner's decision of 2026-12-17, shown both: *«Solo la frase
                  // de la ganancia»*. This one wins because it also says the
                  // consequence, which is what the shopkeeper acts on.
                  //
                  // GREY, NOT GREEN AND NOT RED: it is not a figure, and the two
                  // money tokens say which way money went -- neither is true of a
                  // number nobody can work out.
                  return (
                    <>
                      {precioDelCatalogo}
                      {comisiones}
                      <span className="text-xs leading-4 text-muted-foreground">
                        Producto registrado sin costo, no se puede calcular ganancia
                      </span>
                    </>
                  );
                }
                return (
                  <>
                    {/* COST AND PROFIT ON TWO LINES, not one. Owner's decision of
                        2026-12-17: *«en el producto también debe ir abajo en una
                        tercera línea debajo de costo "Ganancia $0.40"»*. The
                        parent column is a `flex-col`, so two sibling spans stack
                        on their own -- no wrapping, and the figures line up under
                        each other whatever the product name's length.

                        «costo de hoy» STAYS ON THE COST LINE: it qualifies the
                        cost, not the profit. On the profit line it would read as
                        if the profit itself were today's. */}
                    <span className="text-xs leading-4 text-muted-foreground tabular-nums">
                      Costo {n.costo}
                      {n.costoDeHoy ? " · costo de hoy" : ""}
                      {catalogoDistinto(p.catalogCost, p.unitCost) ? ` · en el catálogo ${formatearMonto(p.catalogCost as number)}` : ""}
                    </span>
                    {precioDelCatalogo}
                    {comisiones}
                    {/* GREEN IS `--money-in`, THE SAME TOKEN A CASH SALE'S FIGURE
                        CARRIES IN THE HISTORY (`history-card.tsx`). Owner's decision
                        of 2026-12-17: *«la ganancia por producto debe estar en verde
                        (verde del design system que se usa para el monto del tipo de
                        venta de contado en el historial + el texto "Ganancia" también
                        en ese verde)»*.

                        LABEL AND FIGURE IN THE SAME SPAN, not just the number: a grey
                        «Ganancia» beside a green amount reads as two separate data
                        points instead of one.

                        «Costo» STAYS GREY ON PURPOSE. The token does not decorate, it
                        says which money is being talked about, and the cost is money
                        that went out -- painting it green too would empty the colour
                        of its meaning on the very pair that contrasts the two.

                        5,0:1 on white (`globals.css`), above the 4,5:1 AA asks of
                        12px text, so it holds at this size; the token turns with the
                        theme on its own. */}
                    {n.ganancia ? (
                      <span
                        className={`text-xs leading-4 tabular-nums ${
                          n.esPerdida ? "text-destructive" : "text-money-in"
                        }`}
                      >
                        {n.esPerdida ? "Pérdida" : "Ganancia"} {n.ganancia}
                      </span>
                    ) : null}
                  </>
                );
              })()}
            </span>
            <span className="flex shrink-0 flex-wrap items-center justify-end gap-1">
              {/* THE DISCOUNT IS SEEN (CLAUDE.md, «Todo descuento se ve», 2026-11-28): the % and
                  the unit price before it, as the sale froze them (migration 231). Both faces
                  draw this component, so the owner and the customer read the same line. */}
              {p.promoPercent ? <PromoChip percent={p.promoPercent} /> : null}
              {(() => {
                const precio = (
                  <PromoPrice before={p.listPrice != null && p.promoPercent ? formatearMonto(p.listPrice) : null}>
                    <span className="text-sm leading-5 tabular-nums">
                      {p.quantity} × {formatearMonto(p.unitPrice)}
                    </span>
                  </PromoPrice>
                );
                // TYPED IN BOLÍVARES (migration 271, 2026-12-17): the figure the shopkeeper wrote,
                // under the ledger's, as typed and without «hoy» (CLAUDE.md, «SIEMPRE MANDA EL
                // MONTO QUE TECLEÓ»). Both faces draw this component, so the client reads it too.
                if (p.entryBs == null) return precio;
                return (
                  <span className="flex flex-col items-end">
                    {precio}
                    <span className="text-xs leading-4 text-muted-foreground tabular-nums">{formatBs(p.entryBs)}</span>
                  </span>
                );
              })()}
              {/* EL «⋮» SALE SI QUEDA ALGUNA OPCIÓN, no solo si se puede devolver.
                  Antes dependía entero de la devolución, así que desaparecía con
                  la línea devuelta del todo -- y con él la única forma de abrir
                  ese producto desde aquí. «Registrar devolución» sigue saliendo
                  exactamente cuando salía: la condición no se tocó, se movió. */}
              {(() => {
                const puedeDevolver = Boolean(devolucion && p.id && (p.devuelto ?? 0) < p.quantity);
                // La ficha entera solo donde se puede abrir: un producto borrado o
                // en la papelera no está en `fichas`, y su enlace daría «no existe».
                const verProductoHref =
                  p.productId && fichas?.[p.productId] ? productHref(p.productId, desde) : null;
                if (!puedeDevolver && !verProductoHref) return null;
                return (
                  <ProductoMasMenu
                    line={p}
                    context={puedeDevolver ? devolucion : null}
                    verProductoHref={verProductoHref}
                  />
                );
              })()}
            </span>
          </li>
        ))}
      </ul>

      {/* AQUÍ ESTUVO «Se registró X menos que la suma de los productos»,
          retirada el 2026-10-20 por instrucción del dueño. No está en ninguno
          de los tres frames; la escribí yo.

          LO QUE EXPLICABA, por si alguien se la encuentra en el historial: el
          dueño decidió el 2026-10-17 que el monto se calcule desde los
          productos pero SE PUEDA CORREGIR, así que las dos cifras pueden no
          cuadrar. La frase ponía la diferencia a la vista. Quien la quiera
          de vuelta, que la pida: la aritmética sigue siendo cierta. */}
    </div>
  );
}
