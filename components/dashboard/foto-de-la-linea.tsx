"use client";

import Link from "next/link";
import { useState } from "react";
import { ProductThumbnail } from "@/components/product-thumbnail";
import { StockBadge } from "@/components/stock-badge";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { ProductInitials } from "@/components/product-initials";

// LA FOTO DEL PRODUCTO EN UNA LÍNEA DE LA FICHA, y la hoja que abre.
//
// Encargo del dueño el 2026-12-10: *«los productos en el detalle de transacción
// en la vista del dueño debe mostrar su foto al lado izquierdo del nombre en
// tamaño cuadrado, al seleccionarla llevan al producto en componente sheet para
// no sacar al usuario de la interfaz del detalle»*. Y, preguntado por la cara
// del cliente: *«Las fotos también la ve el cliente, pero sin abrir el detalle
// del producto»*.
//
// POR ESO EL CUADRADO SE DIBUJA SIEMPRE Y LA HOJA SOLO CON `producto`. No es un
// `if` de permisos dentro de la hoja: sin ese dato la hoja no existe, y la cara
// del cliente no lo recibe nunca -- ni en la carga RSC. Ver `SaleLineRow`.
//
// UNA ISLA DE CLIENTE POR LÍNEA, y es lo que permite que `ProductosDelMovimiento`
// siga siendo un componente de servidor: la hoja necesita estado y el resto de la
// lista no. Pasar una función desde la página no era posible por eso.
//
// `ProductThumbnail` Y NO UN `<img>`, que es obligatorio aquí: una foto subida
// antes de que existieran las miniaturas no tiene `.thumb.jpg`, y un `<img>`
// directo a esa URL enseña la imagen rota. Ese componente cae a la foto original
// cuando la miniatura falta -- lo dice `lib/supabase/storage.ts` con todas las
// letras.
export type ProductoDeLaLinea = {
  id: string;
  name: string;
  unit: string | null;
  description: string | null;
  stock: number | null;
  photoPath: string | null;
  umbralDeStock: number;
};

const LADO = "size-10 shrink-0 overflow-hidden rounded-[8px] border bg-muted/40";

function Cuadrado({ photoPath, alt }: { photoPath: string | null; alt: string }) {
  if (!photoPath) {
    // EL HUECO DIBUJADO Y NO UN ESPACIO EN BLANCO, la misma decisión que la
    // foto de un movimiento: un vacío se lee como que la pantalla se rompió, y
    // el recuadro dice «este producto no tiene foto».
    //
    // `block` IS REQUIRED: a `<span>` is inline, and an inline box ignores `size-10`. Straight
    // inside a flex row (the client's face) the span is blockified and draws 40x40, but inside
    // the owner's `<button>` it stayed inline and drew a 22x67 sliver around the letters.
    // Measured in DEV on 2026-12-27, on the owner's layaway and transaction details; it had
    // been like that in production since v0.19.0.
    return (
      <span className={`block ${LADO}`}>
        <ProductInitials name={alt} className="text-sm" />
      </span>
    );
  }
  return (
    <ProductThumbnail
      path={photoPath}
      alt={alt}
      width={40}
      height={40}
      fit="list"
      className={LADO}
    />
  );
}

export function FotoDeLaLinea({
  photoPath,
  nombre,
  producto = null,
  hrefDeLaFicha = null,
}: {
  photoPath: string | null;
  nombre: string;
  /** Solo la cara del dueño. `null` en la del cliente: el cuadrado no se pulsa. */
  producto?: ProductoDeLaLinea | null;
  /**
   * El enlace a la ficha, ya con `?volver=` puesto (`lib/product-origin.ts`), para
   * que su flecha devuelva a esta transacción. Sin él, al catálogo.
   */
  hrefDeLaFicha?: string | null;
}) {
  const [abierta, setAbierta] = useState(false);

  if (!producto) return <Cuadrado photoPath={photoPath} alt={nombre} />;

  return (
    <>
      <button
        type="button"
        onClick={() => setAbierta(true)}
        className="shrink-0 rounded-[8px] transition-opacity active:opacity-70"
        aria-label={`Ver ${nombre}`}
      >
        <Cuadrado photoPath={photoPath} alt={nombre} />
      </button>

      <Sheet open={abierta} onOpenChange={setAbierta}>
        <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto">
          <SheetHeader>
            <SheetTitle>{producto.name}</SheetTitle>
          </SheetHeader>

          <div className="flex flex-col gap-4 px-4 pb-6">
            {producto.photoPath ? (
              <ProductThumbnail
                path={producto.photoPath}
                alt={producto.name}
                width={640}
                height={360}
                className="h-44 w-full rounded-[12px] border"
              />
            ) : null}

            {/* EL CHIP VA SOLO, SIN RÓTULO, como en la ficha entera del producto
                (`product-detail.tsx`, bajo el nombre) y como en las otras seis
                pantallas que lo dibujan. NINGUNA le pone etiqueta, y esta no
                debía ser la excepción.

                Tenía una fila de `<dl>` rotulada «Disponible» con el chip al
                lado, y el dueño lo reportó el 2026-12-12 porque la palabra
                salía dos veces: «Disponible — Disponible: 19».

                Y EL DUPLICADO ERA LO MENOS GRAVE. El chip cambia de palabra con
                el estado, el rótulo no: en un producto agotado la fila decía
                «Disponible — Agotado: 0», que se contradice a sí misma, y en uno
                que nadie cuenta, «Disponible — Sin cantidad anotada». Quitar el
                rótulo arregla los tres de una vez; cambiarlo por otra palabra
                solo habría tapado el primero.

                `StockBadge` Y NO UN CHIP PROPIO: ya decide el texto y el tono de
                cada estado, y distingue «sin contar» de cero -- un producto cuyo
                inventario nunca se abrió no está agotado. Copiarlo aquí es justo
                lo que la regla de los valores visuales compartidos existe para
                evitar. */}
            <StockBadge quantity={producto.stock} threshold={producto.umbralDeStock} />

            {/* «Unidad» SE QUEDA Y SIGUE SIENDO CONDICIONAL. La lista entera se
                dibujaba aunque el producto no tuviera unidad, porque el chip la
                sostenía; ahora que el chip salió, sin esta guarda quedaría un
                `<dl>` vacío con su separación. */}
            {producto.unit ? (
              <dl className="flex flex-col gap-1.5">
                <div className="flex items-baseline justify-between gap-4 py-1">
                  <dt className="text-xs leading-4 text-muted-foreground">Unidad</dt>
                  <dd className="text-sm leading-5">{producto.unit}</dd>
                </div>
              </dl>
            ) : null}

            {producto.description ? (
              <div className="flex flex-col gap-1">
                <p className="text-xs leading-4 text-muted-foreground">Descripción</p>
                <p className="text-sm leading-5 break-words">{producto.description}</p>
              </div>
            ) : null}

            {/* LA SALIDA A LA FICHA ENTERA. La hoja enseña lo que se mira de un
                vistazo --qué es y si queda-- y no los precios por moneda ni las
                promociones, que son otra pantalla. Quien quiera eso tiene el
                botón, y entonces SÍ sale del detalle, que es lo que el dueño
                pidió evitar en el caso corriente. */}
            <Button asChild variant="outline" className="h-10 w-full">
              <Link href={hrefDeLaFicha ?? `/productos/${producto.id}`}>Ver ficha del producto</Link>
            </Button>
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
