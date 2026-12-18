import { redirect } from "next/navigation";
import { getCurrentUser, getRequestClient } from "@/lib/supabase/current-user";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { SetupNotice } from "@/components/setup-notice";
import { ProductoFlujo } from "@/components/dashboard/producto-flujo";
import { ProductFormFromAi } from "@/components/ai-products/product-form-from-ai";
import { ProductFormFromSheet } from "@/components/spreadsheet-import/product-form-from-sheet";
import { cargarDatosDelFlujo } from "@/lib/products/datos-del-flujo";
import { normalizeBarcode } from "@/lib/barcodes/normalize";
import { requirePageContext } from "@/lib/auth/session-context";

export const metadata = { title: "Crear producto — Sevenz" };

// EL ALTA DE UN PRODUCTO, EN CUATRO PANTALLAS — frame `1465:18582`.
//
// Era un diálogo de 1634 líneas hasta el 2026-10-20. Palabras del dueño:
// *«actualmente es un popup y es muy extenso, lo que afecta la experiencia
// del usuario»*.
//
// SE ENTRA POR DOS PUERTAS y las dos acaban aquí: el botón flotante de la
// barra y el del estado vacío del catálogo. Lo dicen los conectores del
// propio frame.
// THE CODE OF A SCAN (frames 50 to 53, 2026-11-29): `?codigo=` comes from the scanner's
// «Código nuevo» panel on the Catálogo. It goes through the same normaliser as a scan, and
// the save checks it again (`checkBarcodes`), so a hand-typed URL cannot put anything else in.
export default async function NuevoProductoPage({ searchParams }: { searchParams: Promise<{ codigo?: string | string[]; desde?: string | string[] }> }) {
  const { codigo, desde } = await searchParams;
  const escaneado = normalizeBarcode(typeof codigo === "string" ? codigo : null);
  const initialCodes = escaneado ? [escaneado] : [];
  if (!isSupabaseConfigured()) return <SetupNotice />;

  const supabase = await getRequestClient();
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const ctx = await requirePageContext();

  const datos = await cargarDatosDelFlujo(supabase, ctx.ownerId);

  // «Crear con AI» (2026-12-13): the same form, filled from a line that was read. Same props,
  // so nothing the plain form does is lost on this door.
  // «Importar excel» (2026-12-18) does the same with a row of the file.
  const Form = desde === "ai" ? ProductFormFromAi : desde === "excel" ? ProductFormFromSheet : ProductoFlujo;
  return (
    <Form
      product={null}
      ownerId={ctx.ownerId}
      rates={datos.rates}
      defaultCurrency={datos.defaultCurrency}
      overrides={{ retail: {}, wholesale: {} }}
      // UN PRODUCTO NUEVO ARRANCA IGUAL EN LOS DOS ESCALONES. La decisión del
      // dueño del 2026-10-14 --abrir con la moneda del último producto
      // creado-- no dice nada de escalones, y empezar con dos listas
      // distintas sería inventarse una intención.
      initialCurrencies={{
        retail: [datos.lastBaseCurrency ?? datos.defaultCurrency],
        wholesale: [datos.lastBaseCurrency ?? datos.defaultCurrency],
      }}
      photoCap={datos.photoCap}
      supplierSuggestions={datos.supplierSuggestions}
      categorias={datos.categorias}
      lastCostCurrency={datos.lastCostCurrency}
      initialCodes={initialCodes}
    />
  );
}
