"use client";

import { useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { ArrowLeft, Camera, Image as ImageIcon, Loader2, Paperclip, Plus, SendHorizontal, X } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { useIsMobile } from "@/hooks/use-mobile";
import { useKeyboardOpen } from "@/hooks/use-keyboard-open";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { fileToResizedBlob } from "@/lib/image";
import { uploadFile, discardUploads } from "@/lib/storage/upload";
import { horaDelNegocio, VER_CIERRE, VER_VENTA } from "@/lib/sales-chat/text";
import { useStepHistory } from "@/hooks/use-step-history";
import { VentaDelAsistente } from "@/components/dashboard/venta-del-asistente";
import { contestarOpcion, enviarAlAsistente, type ResultadoAsistente } from "@/app/(app)/asistente/actions";
import type { Abrir, Opcion, Turno } from "@/lib/sales-chat/assistant";

// THE ASSISTANT'S SCREEN (MS-58). Frames, all approved on 2026-12-28, page Foundations:
//   · B1 `2831:23029` and W-B1 `2837:34983`: the dark header, the day's conversation, «Registrar
//     venta» and the field with its send button (#A908B1 → #0024A8, the D54 gradient).
//   · B8 `2849:40500`: the clip opens «Adjuntar foto» (gallery, several at once) and «Tomar foto»
//     (camera), the two every photo input of Sevenz keeps (CLAUDE.md, «NUNCA SE ELIMINA UNA
//     FUNCIÓN»: `multiple` takes the camera out of Android's picker, so they are two inputs).
//   · B9 `2849:40555`: the photos wait above the text, each with its ×, until it is sent.
//
// NOT IN ANY FRAME, said in the report of 2026-12-28: the three dots while the answer is on its
// way, and on a computer the clip opening the file picker straight away (W-B1 predates the clip
// and has no camera to offer).
//
// WITH THE KEYBOARD UP, «Registrar venta» hides (CLAUDE.md, «CON EL TECLADO ARRIBA NO QUEDA NADA
// PEGADO AL BORDE DE ABAJO»). The field stays: it is what is being typed in.

const MAX_FOTOS = 5;

type Pendiente = { id: string; path: string | null; preview: string };

/** «Hoy, 8:00 a. m.» before the first turn; the bare hour after a gap of 15 minutes or more. */
function marcas(turnos: Turno[], country: string | null): (string | null)[] {
  const hora = (iso: string) => horaDelNegocio(new Date(iso), country);
  return turnos.map((t, i) => {
    if (i === 0) return `Hoy, ${hora(t.at)}`;
    const gap = new Date(t.at).getTime() - new Date(turnos[i - 1].at).getTime();
    return gap >= 15 * 60_000 ? hora(t.at) : null;
  });
}

export function AsistenteChat({
  ownerId,
  country,
  turnosIniciales,
  fotosIniciales,
  abrirAlEntrar,
  back,
}: {
  ownerId: string;
  country: string | null;
  turnosIniciales: Turno[];
  fotosIniciales: Record<string, string>;
  abrirAlEntrar: Abrir;
  back: { href: string; label: string };
}) {
  const [turnos, setTurnos] = useState<Turno[]>(turnosIniciales);
  const [urls, setUrls] = useState<Record<string, string>>(fotosIniciales);
  const [texto, setTexto] = useState("");
  const [pendientes, setPendientes] = useState<Pendiente[]>([]);
  const [subiendo, setSubiendo] = useState(0);
  const [hojaFoto, setHojaFoto] = useState(false);
  // THE FORM IS A STEP OF THIS PAGE (CLAUDE.md, «VOLVER REGRESA A DONDE SE ENTRÓ»): the phone's
  // back closes the review to the form and the form to the chat, and once a sale is saved the
  // form's entries leave the history, so back never reopens it («Un registro terminado NUNCA se
  // reabre con "<"»). The chat is always the first entry, also when the page opens with the form
  // (the WhatsApp door, D64), so back from that form lands on the chat and not out of the app.
  const [formulario, setFormulario] = useState<string | null>(null);
  const [vista, setVista] = useState<"chat" | "form" | "review">("chat");
  // Back from a form with something typed asks before leaving, like its ×. Owner's decision of
  // 2026-12-28, «Que pregunte», with the case of a back tapped by mistake in front of the client.
  // The form answers whether it asked; if it did, the form's entry is put back, so the history
  // still holds chat → form and «Salir» rewinds it as any close does.
  const atrasDelFormularioRef = useRef<(() => boolean) | null>(null);
  useStepHistory(vista, (to) => {
    if (to === "chat" && vista === "form" && atrasDelFormularioRef.current?.()) {
      window.history.forward();
      return;
    }
    setVista(to);
  });
  function abrirFormulario(abrir: Abrir) {
    if (!abrir) return;
    setFormulario(abrir);
    setVista("form");
  }
  useEffect(() => {
    if (!abrirAlEntrar) return;
    // A tick later, so the chat's own history entry is written first (`useStepHistory`).
    // The `?venta=` that opened it leaves the address first: kept, a reload or a return to this
    // entry after the sale was registered opened the form again («Un registro terminado NUNCA se
    // reabre con "<"», measured 2026-12-28). The entry's state is passed along, marks included.
    const t = setTimeout(() => {
      const url = new URL(window.location.href);
      url.searchParams.delete("venta");
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
      abrirFormulario(abrirAlEntrar);
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [enviando, startEnvio] = useTransition();
  const isMobile = useIsMobile();
  const keyboardOpen = useKeyboardOpen();
  const galeriaRef = useRef<HTMLInputElement>(null);
  const camaraRef = useRef<HTMLInputElement>(null);
  const finRef = useRef<HTMLDivElement>(null);
  const campoRef = useRef<HTMLTextAreaElement>(null);

  // The newest turn in view, on arrival and after every answer.
  useLayoutEffect(() => {
    finRef.current?.scrollIntoView({ block: "end" });
  }, [turnos.length, enviando]);

  async function subir(list: FileList | null) {
    const files = Array.from(list ?? []);
    if (galeriaRef.current) galeriaRef.current.value = "";
    if (camaraRef.current) camaraRef.current.value = "";
    if (!files.length) return;
    const caben = MAX_FOTOS - pendientes.length;
    if (caben <= 0) {
      toast.message(`Puedes adjuntar hasta ${MAX_FOTOS} fotos por mensaje.`);
      return;
    }
    if (files.length > caben) toast.message(`Solo cabían ${caben} fotos más. Adjunté las primeras ${caben}.`);
    for (const file of files.slice(0, caben)) {
      const id = crypto.randomUUID();
      const preview = URL.createObjectURL(file);
      setPendientes((p) => [...p, { id, path: null, preview }]);
      setSubiendo((n) => n + 1);
      try {
        const path = `${ownerId}/chat/${id}.jpg`;
        await uploadFile("attachments", path, await fileToResizedBlob(file), { contentType: "image/jpeg" });
        setPendientes((p) => p.map((x) => (x.id === id ? { ...x, path } : x)));
      } catch (e) {
        console.error("[asistente] foto:", e);
        toast.error("No pude subir una de las fotos. Intenta de nuevo.");
        setPendientes((p) => p.filter((x) => x.id !== id));
        URL.revokeObjectURL(preview);
      } finally {
        setSubiendo((n) => n - 1);
      }
    }
  }

  function quitar(p: Pendiente) {
    setPendientes((all) => all.filter((x) => x.id !== p.id));
    if (p.path) discardUploads("attachments", [p.path]);
    URL.revokeObjectURL(p.preview);
  }

  function recibir(r: ResultadoAsistente, optimista: string) {
    if (!r.ok) {
      setTurnos((t) => t.filter((x) => x.id !== optimista));
      toast.error(r.error);
      return false;
    }
    setUrls((u) => ({ ...u, ...r.fotos }));
    setTurnos((t) => [...t.filter((x) => x.id !== optimista), ...r.turnos]);
    if (r.abrir) abrirFormulario(r.abrir);
    return true;
  }

  function enviar() {
    const limpio = texto.trim();
    const listas = pendientes.filter((p) => p.path);
    if (enviando || subiendo > 0 || (!limpio && !listas.length)) return;
    const optimista = `local-${crypto.randomUUID()}`;
    const previews: Record<string, string> = {};
    for (const p of listas) previews[p.path!] = p.preview;
    setUrls((u) => ({ ...previews, ...u }));
    setTurnos((t) => [
      ...t,
      {
        id: optimista,
        at: new Date().toISOString(),
        role: "owner",
        source: "app",
        body: limpio,
        photos: listas.length ? listas.map((p) => ({ path: p.path!, kind: "producto" as const })) : null,
        draftId: null,
        link: null,
        choices: null,
        venta: null,
      },
    ]);
    setTexto("");
    setPendientes([]);
    startEnvio(async () => {
      const r = await enviarAlAsistente({ texto: limpio, fotos: listas.map((p) => p.path!) });
      if (!recibir(r, optimista)) {
        // Nothing was lost: the words and the photos go back where they were.
        setTexto(limpio);
        setPendientes(listas);
      }
    });
  }

  function elegir(opcion: Opcion) {
    if (enviando) return;
    const optimista = `local-${crypto.randomUUID()}`;
    setTurnos((t) => [
      ...t,
      { id: optimista, at: new Date().toISOString(), role: "owner", source: "app", body: opcion.title, photos: null, draftId: null, link: null, choices: null, venta: null },
    ]);
    startEnvio(async () => {
      recibir(await contestarOpcion(opcion), optimista);
    });
  }

  function tocarClip() {
    // A computer has no camera to offer: the clip opens the files straight away.
    if (isMobile) setHojaFoto(true);
    else galeriaRef.current?.click();
  }

  const lista = marcas(turnos, country);
  const puedeEnviar = !enviando && subiendo === 0 && (texto.trim().length > 0 || pendientes.some((p) => p.path));

  return (
    <div className="-mx-4 -mt-4 flex min-h-[100dvh] flex-col md:-mb-4">
      {/* B1 «cabecera»: #272727, 16 all round, 4 between rows. */}
      <header className="flex flex-col gap-1 bg-brand-primary p-4 md:px-8">
        <Link
          href={back.href}
          aria-label={back.label}
          className="-m-2 w-fit rounded-md p-2 text-[#f5f5f5] outline-none focus-visible:ring-2 focus-visible:ring-white/40"
        >
          <ArrowLeft className="size-6" aria-hidden="true" />
        </Link>
        <div className="md:mx-auto md:w-full md:max-w-[560px]">
          <h1 className="text-2xl font-medium text-[#f5f5f5]">Asistente</h1>
          <p className="text-sm text-[#9a9a9a]">Pregúntame por tus ventas y registra las de hoy.</p>
        </div>
      </header>

      {/* B1 «conversación»: 16 all round, 12 between turns; W-B1 centres it at 560. */}
      <div className="flex flex-1 flex-col gap-3 p-4 md:mx-auto md:w-full md:max-w-[560px]">
        {turnos.map((t, i) => (
          <div key={t.id} className="flex flex-col gap-3">
            {lista[i] ? <p className="text-center text-xs text-[#737373]">{lista[i]}</p> : null}
            <Burbuja turno={t} urls={urls} onElegir={elegir} onRegistrar={(d) => abrirFormulario(d ?? "nueva")} desactivado={enviando} />
          </div>
        ))}
        {enviando ? (
          <div className="flex">
            <div className="flex items-center gap-1 rounded-xl bg-[#f5f5f5] px-3 py-3" aria-label="El asistente está escribiendo">
              {[0, 1, 2].map((n) => (
                <span key={n} className="size-1.5 animate-pulse rounded-full bg-[#737373]" style={{ animationDelay: `${n * 150}ms` }} />
              ))}
            </div>
          </div>
        ) : null}
        <div ref={finRef} />
      </div>

      {/* B1 «pie»: white, a top line, 8/16/16/16, 8 between. Sticky so it stays under the thumb. */}
      <div className="sticky bottom-0 border-t border-[#e5e5e5] bg-white px-4 pt-2 pb-4">
        <div className="flex flex-col gap-2 md:mx-auto md:max-w-[560px]">
          {keyboardOpen ? null : (
            <button
              type="button"
              onClick={() => abrirFormulario("nueva")}
              className="flex h-9 items-center justify-center gap-2 rounded-full border border-[#272727] bg-white px-3.5 text-sm font-medium text-[#272727]"
            >
              <Plus className="size-4" aria-hidden="true" />
              Registrar venta
            </button>
          )}
          <div className="flex items-end gap-2 rounded-lg border border-[#e5e5e5] bg-white py-1.5 pr-1.5 pl-3">
            <button
              type="button"
              onClick={tocarClip}
              aria-label="Adjuntar foto"
              disabled={pendientes.length >= MAX_FOTOS}
              className="flex size-10 shrink-0 items-center justify-center rounded-full text-[#525252] disabled:opacity-40"
            >
              <Paperclip className="size-[22px]" aria-hidden="true" />
            </button>
            <div className="flex min-w-0 flex-1 flex-col gap-2 py-2">
              {pendientes.length ? (
                <div className="flex flex-wrap gap-2">
                  {pendientes.map((p) => (
                    <div key={p.id} className="relative size-16 overflow-hidden rounded-lg bg-[#e5e5e5]">
                      {/* eslint-disable-next-line @next/next/no-img-element -- a local blob preview */}
                      <img src={p.preview} alt="" className="size-full object-cover" />
                      {p.path ? null : (
                        <span className="absolute inset-0 flex items-center justify-center bg-black/30">
                          <Loader2 className="size-5 animate-spin text-white" aria-hidden="true" />
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => quitar(p)}
                        aria-label="Quitar la foto"
                        className="absolute top-1 right-1 flex size-5 items-center justify-center rounded-full bg-[#272727] text-white"
                      >
                        <X className="size-3" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}
              <textarea
                ref={campoRef}
                value={texto}
                onChange={(e) => setTexto(e.target.value.slice(0, 1000))}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !isMobile) {
                    e.preventDefault();
                    enviar();
                  }
                }}
                rows={2}
                placeholder="Escribe tu pregunta"
                aria-label="Escribe tu pregunta"
                // 16px on a phone: Safari zooms into any smaller field it focuses.
                className="field-sizing-content max-h-40 min-h-11 w-full resize-none bg-transparent text-base text-[#272727] outline-none placeholder:text-[#737373] md:text-sm"
              />
            </div>
            <button
              type="button"
              onClick={enviar}
              disabled={!puedeEnviar}
              aria-label="Enviar"
              className="flex size-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#A908B1] to-[#0024A8] text-white disabled:opacity-50"
            >
              {enviando ? <Loader2 className="size-5 animate-spin" aria-hidden="true" /> : <SendHorizontal className="size-5" aria-hidden="true" />}
            </button>
          </div>
        </div>
      </div>

      <input ref={galeriaRef} type="file" accept="image/*" multiple className="sr-only" onChange={(e) => subir(e.target.files)} />
      <input ref={camaraRef} type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => subir(e.target.files)} />

      {/* B8: «Agregar foto», the two options and «Cancelar». */}
      <Sheet open={hojaFoto} onOpenChange={setHojaFoto}>
        {/* No × in the corner: B8 draws «Cancelar» instead. */}
        <SheetContent side="bottom" showCloseButton={false} aria-describedby={undefined} className="gap-1 rounded-t-2xl px-4 pt-5 pb-8">
          <SheetTitle className="text-lg font-medium text-[#272727]">Agregar foto</SheetTitle>
          {[
            { icono: ImageIcon, titulo: "Adjuntar foto", nota: "De la galería del teléfono. Puedes elegir varias.", input: galeriaRef },
            { icono: Camera, titulo: "Tomar foto", nota: "Con la cámara.", input: camaraRef },
          ].map(({ icono: Icono, titulo, nota, input }) => (
            <button
              key={titulo}
              type="button"
              onClick={() => {
                setHojaFoto(false);
                input.current?.click();
              }}
              className="flex items-center gap-3 py-3 text-left"
            >
              <Icono className="size-[22px] shrink-0 text-[#272727]" aria-hidden="true" />
              <span className="flex flex-col gap-0.5">
                <span className="text-base font-medium text-[#272727]">{titulo}</span>
                <span className="text-[13px] text-[#737373]">{nota}</span>
              </span>
            </button>
          ))}
          <button
            type="button"
            onClick={() => setHojaFoto(false)}
            className="mt-1 flex h-9 items-center justify-center rounded-full border border-[#272727] text-sm font-medium text-[#272727]"
          >
            Cancelar
          </button>
        </SheetContent>
      </Sheet>
      {formulario && vista !== "chat" ? (
        <VentaDelAsistente
          key={formulario}
          ownerId={ownerId}
          abrir={formulario}
          paso={vista}
          onPaso={setVista}
          atrasRef={atrasDelFormularioRef}
          onCerrar={() => setVista("chat")}
          onRegistrada={(nuevos) => {
            setTurnos((t) => [...t, ...nuevos]);
            setVista("chat");
            setFormulario(null);
          }}
        />
      ) : null}
    </div>
  );
}

function Burbuja({
  turno,
  urls,
  onElegir,
  onRegistrar,
  desactivado,
}: {
  turno: Turno;
  urls: Record<string, string>;
  onElegir: (o: Opcion) => void;
  onRegistrar: (draftId: string | null) => void;
  desactivado: boolean;
}) {
  const delDueno = turno.role === "owner";
  return (
    <div className={cn("flex", delDueno ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "flex max-w-[280px] flex-col gap-2 rounded-xl px-3 py-2.5 text-sm",
          delDueno ? "bg-[#272727] text-white" : "bg-[#f5f5f5] text-[#272727]",
        )}
      >
        {turno.photos?.length ? (
          <div className="flex flex-wrap gap-2">
            {turno.photos.map((f) =>
              urls[f.path] ? (
                // eslint-disable-next-line @next/next/no-img-element -- a signed, private photo
                <img key={f.path} src={urls[f.path]} alt="" className="size-16 rounded-lg object-cover" />
              ) : (
                <span key={f.path} className="size-16 rounded-lg bg-white/20" />
              ),
            )}
          </div>
        ) : null}
        {turno.body ? (
          turno.link === "venta" ? (
            // B7: «Venta registrada» on its own line, in medium weight.
            <p className="whitespace-pre-line">
              <span className="font-medium">{turno.body.split("\n")[0]}</span>
              {"\n"}
              {turno.body.split("\n").slice(1).join("\n")}
            </p>
          ) : (
            <p className="whitespace-pre-line">{turno.body}</p>
          )
        ) : null}
        {turno.link === "venta" && turno.venta ? (
          <Link
            href={
              turno.venta.fiadoId
                ? `/transacciones/${turno.venta.fiadoId}?volver=asistente`
                : `/transacciones/venta/${turno.venta.saleId}/${turno.venta.book}?volver=asistente`
            }
            className="w-fit font-medium underline underline-offset-2"
          >
            {VER_VENTA}
          </Link>
        ) : null}
        {turno.link === "cierre" ? (
          <Link href="/reportes?tab=facturacion&seccion=cierre-del-dia" className="w-fit font-medium underline underline-offset-2">
            {VER_CIERRE}
          </Link>
        ) : null}
        {turno.link === "registrar" ? (
          <button type="button" onClick={() => onRegistrar(turno.draftId)} className="w-fit font-medium underline underline-offset-2">
            Registrar venta
          </button>
        ) : null}
        {turno.choices?.length ? (
          <div className="flex flex-col gap-2">
            {turno.choices.map((c) => (
              <button
                key={c.id}
                type="button"
                disabled={desactivado}
                onClick={() => onElegir(c)}
                className="rounded-full border border-[#272727] bg-white px-3 py-1.5 text-sm font-medium text-[#272727] disabled:opacity-50"
              >
                {c.title}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
