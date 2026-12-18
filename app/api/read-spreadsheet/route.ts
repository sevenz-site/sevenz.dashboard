import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { MAX_SHEET_FILE_BYTES, SheetError, readSpreadsheet, type SheetData } from "@/lib/products/spreadsheet-read";

// «IMPORTAR EXCEL»: ONE FILE IN, ITS ROWS OUT (2026-12-18). Nothing is stored: the file is read in
// memory and the screen decides what each column is. Why it is read here and not in the phone is
// written in `spreadsheet-read.ts`.
//
// The raw bytes as the body and not a form: the file's name travels nowhere it is needed.
export const runtime = "nodejs";

export type SpreadsheetResponse = { sheets: SheetData[] };

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sesión expirada, vuelve a entrar." }, { status: 401 });

  if (Number(request.headers.get("content-length") ?? 0) > MAX_SHEET_FILE_BYTES) {
    return NextResponse.json({ error: "El archivo pesa más de 4 MB. Quítale las imágenes o divídelo en dos." }, { status: 413 });
  }
  try {
    const sheets = readSpreadsheet(new Uint8Array(await request.arrayBuffer()), "Archivo");
    return NextResponse.json({ sheets } satisfies SpreadsheetResponse);
  } catch (error) {
    if (error instanceof SheetError) return NextResponse.json({ error: error.message }, { status: 422 });
    console.error("[read-spreadsheet]", error);
    return NextResponse.json({ error: "No pudimos leer el archivo. Guárdalo como .xlsx o .csv e inténtalo otra vez." }, { status: 422 });
  }
}
