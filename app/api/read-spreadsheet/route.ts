import { NextResponse } from "next/server";
import { SESSION_EXPIRED, actionContext, trackAs } from "@/lib/auth/action-context";
import { flowContext } from "@/lib/analytics/amounts";
import type { SheetFailReason } from "@/lib/analytics/events";
import { MAX_SHEET_FILE_BYTES, SheetError, readSpreadsheet, type SheetData } from "@/lib/products/spreadsheet-read";

// «IMPORTAR EXCEL»: ONE FILE IN, ITS ROWS OUT (2026-12-18). Nothing is stored: the file is read in
// memory and the screen decides what each column is. Why it is read here and not in the phone is
// written in `spreadsheet-read.ts`.
//
// The raw bytes as the body and not a form: the file's name travels nowhere it is needed.
export const runtime = "nodejs";
// A real list is read in well under a second. The ceiling is for a file built to keep the server
// busy: see `elements` in `spreadsheet-read.ts`. Without it the platform's own limit applies.
export const maxDuration = 15;

export type SpreadsheetResponse = { sheets: SheetData[] };

export async function POST(request: Request) {
  const a = await actionContext("catalog.create");
  if (!a.ok) return NextResponse.json({ error: a.error }, { status: a.error === SESSION_EXPIRED ? 401 : 403 });

  // «Product Excel Used»: its business question is above `createProductsFromSheet`, in
  // `app/(app)/productos/actions.ts`. The id of this file travels in a header because the body is
  // the file itself.
  const flow = flowContext({ flowId: request.headers.get("x-flow-id") });
  const rejected = (reason: SheetFailReason) =>
    trackAs(a, "Product Excel Used", { ...flow, action: "file_rejected", reason });

  if (Number(request.headers.get("content-length") ?? 0) > MAX_SHEET_FILE_BYTES) {
    rejected("too_large");
    return NextResponse.json({ error: "El archivo pesa más de 4 MB. Quítale las imágenes o divídelo en dos." }, { status: 413 });
  }
  try {
    const sheets = readSpreadsheet(new Uint8Array(await request.arrayBuffer()), "Archivo");
    trackAs(a, "Product Excel Used", { ...flow, action: "file_read", rows_in_file: sheets[0].rows.length });
    return NextResponse.json({ sheets } satisfies SpreadsheetResponse);
  } catch (error) {
    rejected(error instanceof SheetError ? error.reason : "damaged");
    if (error instanceof SheetError) return NextResponse.json({ error: error.message }, { status: 422 });
    console.error("[read-spreadsheet]", error);
    return NextResponse.json({ error: "No pudimos leer el archivo. Guárdalo como .xlsx o .csv e inténtalo otra vez." }, { status: 422 });
  }
}
