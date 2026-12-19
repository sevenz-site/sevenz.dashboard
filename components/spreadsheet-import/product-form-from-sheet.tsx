"use client";

import { useEffect, type ComponentProps } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { ProductoFlujo, type ProductPrefill } from "@/components/dashboard/producto-flujo";
import { useSpreadsheetImport } from "@/components/spreadsheet-import/spreadsheet-import-provider";
import { IMPORT_SHEET_ROUTE } from "@/lib/products/routes";

type FormProps = Omit<ComponentProps<typeof ProductoFlujo>, "prefill" | "exitHref" | "exitLabel" | "onCreated">;

const LIST = `${IMPORT_SHEET_ROUTE}?paso=productos`;

// «CREAR PRODUCTO», OPENED FROM A ROW OF «IMPORTAR EXCEL» (`/productos/nuevo?desde=excel`): his «poder
// subir 1 a uno». Filled with the row, and back to the list on save or on the arrow.
//
// NO PENDING ROW (a reload, or the address typed by hand): back to the import screen.
export function ProductFormFromSheet(props: FormProps) {
  const router = useRouter();
  const { state, patch } = useSpreadsheetImport();
  const row = state.rows.find((r) => r.id === state.pendingId);

  const categoryId = props.categorias?.find((c) => c.name.toLocaleLowerCase("es") === row?.category?.toLocaleLowerCase("es"))?.id ?? null;

  useEffect(() => {
    // Already created: the phone's back button reached the form again, and saving would duplicate it.
    if (!row || state.outcomes[row.id] === "created") {
      router.replace(LIST);
      return;
    }
    // SAID, NOT CREATED HERE: the form can only pick a category that exists, and making one on entry
    // would leave an empty one behind if he cancels. The bulk button does create them.
    if (row.category && !categoryId) {
      toast.info(`La categoría «${row.category}» no existe todavía. Puedes crearla en «Categoría».`, { id: "import-category", duration: 8000 });
    }
    // Only on entry: after a save the form itself leaves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!row) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Abriendo el producto...
      </div>
    );
  }

  const prefill: ProductPrefill = {
    name: row.name,
    stock: row.stock,
    cost: row.cost,
    costCurrency: row.cost == null ? null : row.costCurrency,
    supplier: row.supplier,
    photoPath: null,
    price: row.price,
    wholesale: row.wholesale,
    description: row.description,
    categoryId,
  };

  return (
    <ProductoFlujo
      {...props}
      initialCurrencies={{
        retail: row.price != null ? [row.priceCurrency] : props.initialCurrencies.retail,
        wholesale: row.wholesale != null ? [row.wholesaleCurrency] : props.initialCurrencies.wholesale,
      }}
      initialCodes={row.barcode ? [row.barcode] : []}
      prefill={prefill}
      source="excel"
      exitHref={LIST}
      exitLabel="Volver a la lista del Excel"
      onCreated={() => patch((s) => ({ outcomes: { ...s.outcomes, [row.id]: "created" } }))}
    />
  );
}
