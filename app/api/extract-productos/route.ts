import { NextResponse } from "next/server";
import { readImageWithGemini } from "@/lib/ai/gemini-vision";
import { mensajeDeError } from "@/lib/errores-legibles";
import {
  normalizeReading,
  undoThousandDots,
  similarProduct,
  productReadingPrompt,
  type AiReading,
  type CatalogProduct,
} from "@/lib/products/ai-reading";
import { SESSION_EXPIRED, actionContext, trackAs } from "@/lib/auth/action-context";
import { readAllPages } from "@/lib/supabase/read-all";
import { stockReceiptKeys } from "@/lib/suppliers/invoice";
import { saveInvoice } from "@/lib/suppliers/save-invoice";
import { puedeEscribir } from "@/lib/cuenta-pausada-server";
import { readOwnerCountry } from "@/lib/owner-country";
import { packOptions, type OfficialRate } from "@/lib/products/pack";
import { officialRateOn } from "@/lib/exchange-rate/official-rate-on";

// «CREAR CON AI»: ONE PHOTO IN, WHAT IT SAYS OUT (owner's request of 2026-12-13).
//
// One request per photo, like `/api/extract`: the screen shows each photo's own progress,
// and each request only budgets time for one model call (60 s is the Hobby ceiling).
//
// AUTHENTICATED ONLY, so error text may stay readable (CLAUDE.md, «Mask raw errors on
// unauthenticated endpoints»), and it still goes through `mensajeDeError`, which logs the
// real cause and shows the owner a sentence.
//
// THE MATCHES AND THE «ALREADY ADDED» CHECK RIDE IN THE SAME ANSWER, read with the owner's
// own session (RLS + `.eq("owner_id")`, CLAUDE.md «Explicit ownership checks»): the list
// needs both before it draws a line, and a second round trip per photo would be a second
// wait with the customer in front of him.
export const runtime = "nodejs";
export const maxDuration = 60;

export type ReadingResponse = {
  reading: AiReading;
  // Line id → the catalogue product it most likely is. `<id>:unit` is the match of the loose unit
  // of a pack: «Mortadela Alibal 10x1kg» and «Mortadela Alibal 1 kg» are different products.
  matches: Record<string, CatalogProduct>;
  receiptKey: string | null;
  // When this receipt's stock was already added, the ISO date it happened; else null.
  alreadyAddedAt: string | null;
  // Whether the invoice was kept with its photo (CT-197); null when it is not an invoice, or the
  // account is paused.
  invoice: "saved" | "failed" | null;
  // The kept invoice, so each purchase opens it (migration 299).
  invoiceId: string | null;
  // For the currency question of each invoice (owner, 2026-12-27): the BCV's rate of ITS day, never
  // today's, and the country, which decides what to offer when the paper shows no currency.
  officialRate: OfficialRate | null;
  country: "VE" | "CO" | null;
};

export async function POST(request: Request) {
  // The reading costs the business AI quota, so it asks for the permission of what it is for
  // (PL-52), not only for a session.
  const a = await actionContext("catalog.create");
  if (!a.ok) return NextResponse.json({ error: a.error }, { status: a.error === SESSION_EXPIRED ? 401 : 403 });
  const { supabase, ctx } = a;

  const body = await request.json().catch(() => null);
  const dataUrl: unknown = body?.image;
  if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:image/")) {
    return NextResponse.json({ error: "Envía una imagen válida." }, { status: 400 });
  }

  let reading: AiReading;
  const country = await readOwnerCountry(supabase, ctx.ownerId);
  try {
    const { json } = await readImageWithGemini(dataUrl, productReadingPrompt());
    reading = normalizeReading(undoThousandDots(json, country));
  } catch (error) {
    trackAs(a, "Product Photo Read", { result: "failed" });
    return NextResponse.json({ error: mensajeDeError("leer la foto", error, "extract-productos") }, { status: 502 });
  }

  // IN COLOMBIA THE INVOICE IS IN PESOS, whatever was read (owner, 2026-12-27; `costCurrencyOptions`).
  // Set before it is kept, so the kept invoice, its total and the products' costs say the same. A
  // product's photo with no price currency stays without one: its cost is left out, as before.
  const currencySeen = reading.comprobante.moneda != null;
  if (country === "CO" && (currencySeen || reading.tipo !== "producto")) reading.comprobante.moneda = "COP";

  // A failed catalogue read must not lose a reading the owner waited for: the lines still
  // come back, just without the «Ya tienes …» hint, and the failure is logged.
  const matches: Record<string, CatalogProduct> = {};
  try {
    const catalogue = await readAllPages<CatalogProduct>((from, to) =>
      supabase
        .from("products")
        .select("id, name, stock_opening")
        .eq("owner_id", ctx.ownerId)
        .is("trashed_at", null)
        .order("id")
        .range(from, to),
    );
    for (const line of reading.productos) {
      const names: [string, string | null][] = [[line.id, line.nombre], [`${line.id}:unit`, line.nombre_unidad]];
      for (const [key, name] of names) {
        const p = name ? similarProduct(name, catalogue) : null;
        if (p) matches[key] = { id: p.id, name: p.name, stock_opening: p.stock_opening == null ? null : Number(p.stock_opening) };
      }
    }
  } catch (error) {
    console.error("[extract-productos] no se pudo leer el catálogo:", error);
  }

  // ── THE INVOICE, KEPT WITH ITS PHOTO (CT-197; migrations 272 and 285) ──
  //
  // Owner's answer of 2026-12-20: «Guardar todas». Written here and not when a product is created,
  // so an invoice whose lines are never used is kept too. A paused account reads what it has and
  // adds nothing, as everywhere else.
  const kept = (await puedeEscribir(supabase, ctx.ownerId))
    ? await saveInvoice({ ownerId: ctx.ownerId, userId: ctx.userId, reading, image: dataUrl })
    : null;
  const invoice = kept === null ? null : "id" in kept ? "saved" : "failed";

  // AFTER KEEPING IT, not before: with no number on the paper, the kept invoice is what tells that
  // this photo is of the one whose stock he already added.
  const receipt = stockReceiptKeys(reading, kept && "id" in kept ? kept : null);
  let alreadyAddedAt: string | null = null;
  if (receipt.look.length > 0) {
    const { data, error } = await supabase
      .from("stock_receipts")
      .select("created_at")
      .eq("owner_id", ctx.ownerId)
      .in("receipt_key", receipt.look)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) console.error("[extract-productos] no se pudo mirar si la factura ya se sumó:", error);
    alreadyAddedAt = data?.created_at ?? null;
  }

  const officialRate = country === "CO" || reading.tipo === "producto" ? null : await officialRateOn(supabase, reading.comprobante.fecha);

  // ── «PRODUCT PHOTO READ», ONE PER PHOTO ──
  //
  // BUSINESS QUESTION: does reading the photo save the owner work, or does he end up typing it
  // anyway? Compare `lines_read` with what came out of them: «Product Created» and «Product Updated»
  // with `source: "photo"`. Many lines read and few products: the reading is not trusted, and
  // `lines_to_review` says whether it is because it reads badly. `document_kind` says what to teach
  // it next: if almost all are «producto», the invoices are not what they bring. `failed` is the
  // share that never got a list, and it spends the AI's free quota all the same.
  //
  // `lines_in_packs` (2026-12-27): how much of what he buys comes by the pack. If it is most of it,
  // the per-product question he chose is a lot of taps and worth asking once per invoice.
  //
  // Filed under the owner. Numbers and the kind of document only: never a product, a supplier or a
  // line of the invoice. A photo that does not reach the server is not here, so it is a floor.
  trackAs(
    a,
    "Product Photo Read",
    {
      result: "read",
      document_kind: reading.tipo,
      lines_read: reading.productos.length,
      lines_to_review: reading.productos.filter((l) => l.requiere_revision).length,
      lines_matched: reading.productos.filter((l) => matches[l.id] || matches[`${l.id}:unit`]).length,
      lines_in_packs: reading.productos.filter((l) => packOptions(l).length > 0).length,
      currency_seen: currencySeen,
      already_added: alreadyAddedAt != null,
      ...(invoice ? { invoice } : {}),
    },
  );

  return NextResponse.json({ reading, matches, receiptKey: receipt.add, alreadyAddedAt, invoice, invoiceId: kept && "id" in kept ? kept.id : null, officialRate, country } satisfies ReadingResponse);
}
