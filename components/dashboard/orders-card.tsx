import { CatalogEntryCard } from "@/components/dashboard/catalog-entry-card";
import { PedidosIcon, VERDE_PEDIDOS } from "@/components/icons/pedidos";

// EL ATAJO A PEDIDOS DEL CATÁLOGO — frame `1360:6518`, 2026-10-16.
//
// ── VIVIÓ EN DOS SITIOS Y AHORA EN UNO, y conviene saber por qué ──────
//
// Hasta el 2026-10-28 también lo usaba el Inicio, con una prop `place` que
// elegía entre dos maquetaciones. Ese día el dueño rediseñó el Inicio: ahí
// «Pedidos» pasó a ser una de DOS tarjetas lado a lado --con «Ventas» a su
// izquierda, frame `1500:9981`-- con el título dentro y una cifra grande, que
// no se parece en nada a esta fila.
//
// La rama de Inicio se quitó entera en vez de dejarla sin usar: una rama
// muerta con un comentario largo explicando una pantalla que ya no es así es
// peor que no tener nada, porque el siguiente que lea este fichero creerá que
// describe el Inicio de hoy. Lo nuevo vive en `inicio-resumen-cards.tsx`.
//
// EL DEGRADADO SE FUE EL 2026-10-28, por decision del dueno y a la vez en las
// tres tarjetas que lo llevaban. Lo que decia este comentario --por que era un
// atributo de estilo y no una clase-- ya no aplica, pero queda dicho que
// existio: era `--accent` a `--background`, tan tenue que en un telefono al
// sol no se distinguia de un fondo plano.
//
// THE ICON'S GREEN IS `#7EC070`, which is `--brand-whatsapp`. That token's own
// note in `globals.css` says it measures 2,17:1 on white and "works on the
// dark header and nowhere light" -- and both of these cards are light. The
// exception is deliberate and bounded: the icon is decoration next to text
// that carries the whole meaning on its own, so a reader who cannot make the
// green out loses nothing. It is not a precedent for a green that has to be
// READ on a light surface; that still needs its own darker value, the way
// `--money-due` solves it for the orange.

// HALF A ROW SINCE 2026-12-11. Owner's request: «crea la card promociones, al lado de pedidos»,
// frame `2607:22169`. The card now shares `CatalogEntryCard` with «Promociones» and follows that
// frame: the «Ver todo» text is gone (the frame draws only the red count and the chevron), and
// the empty line is «Ninguno sin registrar», short enough for half the width. The sentence it
// replaces, «Lo que tus clientes ordenan desde tu catálogo.», needed the full row.
export function OrdersCard({ unattended }: { unattended: number }) {
  return (
    <CatalogEntryCard
      href="/productos/ordenes"
      // EL MISMO DIBUJO QUE LAS NOTIFICACIONES (2026-10-26): the stroke lives in `PedidosIcon`
      // with `currentColor`, and `VERDE_PEDIDOS` beside it keeps this card and the bell's notice
      // the same green.
      icon={<PedidosIcon className="size-8 shrink-0" style={{ color: VERDE_PEDIDOS }} />}
      title="Pedidos"
      subtitle={unattended === 0 ? "Ninguno sin registrar" : `${unattended} sin registrar`}
      badge={unattended}
    />
  );
}
