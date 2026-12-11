import { notFound, redirect } from "next/navigation";
import { getCurrentUser, getRequestClient } from "@/lib/supabase/current-user";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { SetupNotice } from "@/components/setup-notice";
import { ProductoFlujo } from "@/components/dashboard/producto-flujo";
import { cargarDatosDelFlujo, cargarProductoParaEditar } from "@/lib/products/datos-del-flujo";
import { requirePageContext } from "@/lib/auth/session-context";

export const metadata = { title: "Editar producto — Sevenz" };

// EDITAR UN PRODUCTO, EN LAS MISMAS CUATRO PANTALLAS.
//
// El frame se llama «Crear producto V4» y sus conectores solo hablan del
// alta, así que se preguntó: el dueño respondió el 2026-10-20 *«editar
// también pasa a pantallas»*. Por eso esta ruta existe y el diálogo no.
//
// MISMO COMPONENTE, no una copia: lo único que cambia es que llega un
// `product`, que es lo que ese formulario ya distinguía con `editing`.
export default async function EditarProductoPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  if (!isSupabaseConfigured()) return <SetupNotice />;

  const { id } = await params;
  const supabase = await getRequestClient();
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const ctx = await requirePageContext();

  const [datos, delProducto] = await Promise.all([
    cargarDatosDelFlujo(supabase, ctx.ownerId),
    cargarProductoParaEditar(supabase, ctx.ownerId, id),
  ]);
  // Un producto de otro negocio, o uno en la papelera, no existe para esta
  // pantalla. La comprobación de propiedad va en la consulta, en código.
  if (!delProducto) notFound();

  return (
    <ProductoFlujo
      product={delProducto.product}
      ownerId={ctx.ownerId}
      rates={datos.rates}
      defaultCurrency={datos.defaultCurrency}
      overrides={delProducto.overrides}
      initialCurrencies={delProducto.initialCurrencies}
      extraPhotos={delProducto.extraPhotos}
      photoCap={datos.photoCap}
      supplierSuggestions={datos.supplierSuggestions}
      categorias={datos.categorias}
      // AL EDITAR MANDA LA DEL PRODUCTO QUE SE ABRE, no la del último creado:
      // esa es para estrenar uno, y aquí ya hay una decisión tomada.
      lastCostCurrency={null}
    />
  );
}
