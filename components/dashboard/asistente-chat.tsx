"use client";

import { useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { ArrowLeft, Loader2, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { useIsMobile } from "@/hooks/use-mobile";
import { useKeyboardOpen } from "@/hooks/use-keyboard-open";
import { fileToResizedBlob } from "@/lib/image";
import { uploadFile, discardUploads } from "@/lib/storage/upload";
import { BIENVENIDA_APP, PREGUNTAS_DE_BIENVENIDA, horaDelNegocio, VER_CIERRE, VER_VENTA } from "@/lib/sales-chat/text";
import { useStepHistory } from "@/hooks/use-step-history";
import { ASSISTANT_SEND_DISC, AssistantSendIcon } from "@/components/dashboard/assistant-send";
import { FotoCompleta, VentaDelAsistente, type PasoVenta } from "@/components/dashboard/venta-del-asistente";
import { contestarOpcion, enviarAlAsistente, type ResultadoAsistente } from "@/app/(app)/asistente/actions";
import type { Abrir, FotoDeVenta, Opcion, Turno } from "@/lib/sales-chat/assistant";

// THE ASSISTANT'S SCREEN (MS-58). Frames, all approved on 2026-12-28, page Foundations:
//   · B1 `2831:23029` and W-B1 `2837:34983`: the dark header, the day's conversation, «Registrar
//     venta» and the field with its send button (#A908B1 → #0024A8, the D54 gradient).
//   · The field, `2831:23313` (B7's «pie», updated by the owner on 2026-12-28: «clip para adjuntar
//     foto y cámara para abrir la cámara»): the clip and the camera inside the box, on its right,
//     and the send circle outside it. The clip opens the gallery (several at once) and the camera
//     opens the camera, each straight away. Until that day both lived behind the clip, in B8's
//     «Agregar foto» sheet (`2849:40500`); the two ways in are the same, only the sheet in between
//     went, by the owner's own instruction. Still two inputs (CLAUDE.md, «NUNCA SE ELIMINA UNA
//     FUNCIÓN»: `multiple` takes the camera out of Android's picker).
//   · B9 `2849:40555`: the photos wait above the text, each with its ×, until it is sent.
//
// NOT IN ANY FRAME, said in the report of 2026-12-28: the three dots while the answer is on its
// way; on a computer, no camera button (W-B1 predates it, and a computer's file input ignores
// `capture`, so it would open the same picker as the clip); and the welcome of an empty day, asked
// for by the owner that day («un mensaje de bienvenida genérico cuando esté vacío con call to
// action para que el usuario pregunte por sus ventas»), with its words proposed, not drawn.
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
  escribirAlEntrar = false,
  back,
}: {
  ownerId: string;
  country: string | null;
  turnosIniciales: Turno[];
  fotosIniciales: Record<string, string>;
  abrirAlEntrar: Abrir;
  // Arrived from the field in Reportes' card (A1, D44): «Tocar el campo o el botón abre la
  // pantalla del asistente (B1) con el teclado arriba».
  escribirAlEntrar?: boolean;
  back: { href: string; label: string };
}) {
  const [turnos, setTurnos] = useState<Turno[]>(turnosIniciales);
  const [urls, setUrls] = useState<Record<string, string>>(fotosIniciales);
  const [texto, setTexto] = useState("");
  const [pendientes, setPendientes] = useState<Pendiente[]>([]);
  const [subiendo, setSubiendo] = useState(0);
  // THE FORM IS A STEP OF THIS PAGE (CLAUDE.md, «VOLVER REGRESA A DONDE SE ENTRÓ»): the phone's
  // back steps back one step (review → Pago → Precio → Producto → chat; an open photo closes to
  // Producto, D84) and the first step to the chat, and once a sale is saved the
  // form's entries leave the history, so back never reopens it («Un registro terminado NUNCA se
  // reabre con "<"»). The chat is always the first entry, also when the page opens with the form
  // (the WhatsApp door, D64), so back from that form lands on the chat and not out of the app.
  const [formulario, setFormulario] = useState<string | null>(null);
  // «chat-foto»: a photo of the chat open whole. Owner's request of 2026-12-28: «la foto en el
  // chat al seleccionarla debe abrirse completa en la pantalla». It is a step of the page, so the
  // phone's back closes it and stays in the chat.
  const [vista, setVista] = useState<"chat" | "chat-foto" | PasoVenta>("chat");
  const [fotoDelChat, setFotoDelChat] = useState<{ fotos: FotoDeVenta[]; i: number } | null>(null);
  // Back from a form with something typed asks before leaving, like its ×. Owner's decision of
  // 2026-12-28, «Que pregunte», with the case of a back tapped by mistake in front of the client.
  // The form answers whether it asked; if it did, the form's entry is put back, so the history
  // still holds chat → form and «Salir» rewinds it as any close does.
  const atrasDelFormularioRef = useRef<(() => boolean) | null>(null);
  useStepHistory(vista, (to) => {
    if (to === "chat" && vista === "producto" && atrasDelFormularioRef.current?.()) {
      window.history.forward();
      return;
    }
    setVista(to);
  });
  function abrirFormulario(abrir: Abrir) {
    if (!abrir) return;
    setFormulario(abrir);
    // D84: the form opens on its first step, «Producto».
    setVista("producto");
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
  useEffect(() => {
    if (!escribirAlEntrar || abrirAlEntrar) return;
    // The cursor goes in the field. Android raises the keyboard with it; iOS Safari only raises it
    // for a focus inside the tap itself, and this tap happened on the page before, so on an iPhone
    // the field is ready but the keyboard waits for one more tap. Not testable here (no device).
    campoRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  // `pregunta`: one of the welcome's questions, sent as if typed, without touching what is in the field.
  function enviar(pregunta?: string) {
    const limpio = (pregunta ?? texto).trim();
    const listas = pregunta ? [] : pendientes.filter((p) => p.path);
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
    if (!pregunta) {
      setTexto("");
      setPendientes([]);
    }
    startEnvio(async () => {
      const r = await enviarAlAsistente({ texto: limpio, fotos: listas.map((p) => p.path!) });
      if (!recibir(r, optimista) && !pregunta) {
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
        {turnos.length === 0 && !enviando ? (
          <Bienvenida onPreguntar={(q) => enviar(q)} desactivado={enviando} />
        ) : null}
        {turnos.map((t, i) => (
          <div key={t.id} className="flex flex-col gap-3">
            {lista[i] ? <p className="text-center text-xs text-[#737373]">{lista[i]}</p> : null}
            <Burbuja
              turno={t}
              urls={urls}
              onElegir={elegir}
              onRegistrar={(d) => abrirFormulario(d ?? "nueva")}
              onVerFoto={(i) => {
                if (!t.photos?.length) return;
                setFotoDelChat({ fotos: t.photos, i });
                setVista("chat-foto");
              }}
              desactivado={enviando}
            />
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
          {/* Hidden too while photos wait in the field (owner's request of 2026-12-28: «Al adjuntar
              una o más fotos en el chat el botón outlined "Registrar venta" no debería verse»).
              Those photos ARE a sale: «Enviar» reads them and opens the form filled in (D64, D70),
              and this button would open an empty one beside them. */}
          {keyboardOpen || pendientes.length > 0 ? null : (
            <button
              type="button"
              onClick={() => abrirFormulario("nueva")}
              className="flex h-9 items-center justify-center gap-2 rounded-full border border-[#272727] bg-white px-3.5 text-sm font-medium text-[#272727]"
            >
              <Plus className="size-4" aria-hidden="true" />
              Registrar venta
            </button>
          )}
          {/* `2831:23313` «Frame 427319520»: the box and the send circle, 8 apart. */}
          <div className="flex items-center gap-2">
            {/* «campo»: 8 radius, a #e5e5e5 line, 6/6/6/12, 8 between, 80 high. */}
            <div className="flex min-h-20 min-w-0 flex-1 items-center gap-2 rounded-lg border border-[#e5e5e5] bg-white py-1.5 pr-1.5 pl-3">
              <div className="flex min-w-0 flex-1 flex-col gap-2 py-1">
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
                  rows={1}
                  placeholder="Escribe tu pregunta"
                  aria-label="Escribe tu pregunta"
                  // 16px on a phone, not the frame's 14: Safari zooms into any smaller field it focuses.
                  className="field-sizing-content max-h-40 min-h-6 w-full resize-none bg-transparent text-base text-[#272727] outline-none placeholder:text-[#737373] md:text-sm"
                />
              </div>
              {/* The frame's 24px icons, with a 40px tap area that does not move them. */}
              <button
                type="button"
                onClick={() => galeriaRef.current?.click()}
                aria-label="Adjuntar foto"
                disabled={pendientes.length >= MAX_FOTOS}
                className="relative flex size-6 shrink-0 items-center justify-center text-[#525252] after:absolute after:-inset-2 disabled:opacity-40"
              >
                <IconoClip />
              </button>
              {isMobile ? (
                <button
                  type="button"
                  onClick={() => camaraRef.current?.click()}
                  aria-label="Tomar foto"
                  disabled={pendientes.length >= MAX_FOTOS}
                  className="relative flex size-6 shrink-0 items-center justify-center text-[#525252] after:absolute after:-inset-2 disabled:opacity-40"
                >
                  <IconoCamara />
                </button>
              ) : null}
            </div>
            {/* «botón · Enviar»: 40, round, the D54 gradient from top to bottom, a #dadada arrow. */}
            <button
              type="button"
              onClick={() => enviar()}
              disabled={!puedeEnviar}
              aria-label="Enviar"
              className={cn(ASSISTANT_SEND_DISC, "disabled:opacity-50")}
            >
              {enviando ? <Loader2 className="size-5 animate-spin" aria-hidden="true" /> : <AssistantSendIcon />}
            </button>
          </div>
        </div>
      </div>

      <input ref={galeriaRef} type="file" accept="image/*" multiple className="sr-only" onChange={(e) => subir(e.target.files)} />
      <input ref={camaraRef} type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => subir(e.target.files)} />

      {vista === "chat-foto" && fotoDelChat ? (
        <FotoCompleta fotos={fotoDelChat.fotos} urls={urls} inicial={fotoDelChat.i} pagoLeido={null} onCerrar={() => setVista("chat")} />
      ) : null}

      {formulario && vista !== "chat" && vista !== "chat-foto" ? (
        <VentaDelAsistente
          key={formulario}
          ownerId={ownerId}
          abrir={formulario}
          paso={vista as PasoVenta}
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
  onVerFoto,
  desactivado,
}: {
  turno: Turno;
  urls: Record<string, string>;
  onElegir: (o: Opcion) => void;
  onRegistrar: (draftId: string | null) => void;
  onVerFoto: (i: number) => void;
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
            {turno.photos.map((f, i) =>
              urls[f.path] ? (
                <button key={f.path} type="button" aria-label={`Ver la foto ${i + 1} completa`} onClick={() => onVerFoto(i)} className="size-16 shrink-0">
                  {/* eslint-disable-next-line @next/next/no-img-element -- a signed, private photo */}
                  <img src={urls[f.path]} alt="" className="size-16 rounded-lg object-cover" />
                </button>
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

// THE WELCOME OF AN EMPTY DAY. Owner on 2026-12-28: «agrega un mensaje de bienvenida genérico cuando
// esté vacío con call to action para que el usuario pregunte por sus ventas». No frame draws it, so
// it takes the assistant's own bubble and the reply buttons the conversation already uses. Each
// button sends its question as if typed; the three are worded so they are understood even with the
// model down (`understand.ts`, the fallback reads «cuánto», «semana», «mes»).
function Bienvenida({ onPreguntar, desactivado }: { onPreguntar: (q: string) => void; desactivado: boolean }) {
  return (
    <div className="flex justify-start">
      <div className="flex max-w-[280px] flex-col gap-2 rounded-xl bg-[#f5f5f5] px-3 py-2.5 text-sm text-[#272727]">
        <p className="whitespace-pre-line">{BIENVENIDA_APP}</p>
        <div className="flex flex-col gap-2">
          {PREGUNTAS_DE_BIENVENIDA.map((q) => (
            <button
              key={q}
              type="button"
              disabled={desactivado}
              onClick={() => onPreguntar(q)}
              className="rounded-full border border-[#272727] bg-white px-3 py-1.5 text-sm font-medium text-[#272727] disabled:opacity-50"
            >
              {q}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

// The frame's own icons (`2831:23313`: attach_file, photo_camera and send), each in its 24 box.
function IconoClip() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path transform="translate(6 2)" d="M 12.5 13.75 C 12.5 15.483333468437195 11.891666889190674 16.95833444595337 10.675000190734863 18.17500114440918 C 9.458333492279053 19.39166784286499 7.983333468437195 20 6.25 20 C 4.516666531562805 20 3.0416667461395264 19.39166784286499 1.8250000476837158 18.17500114440918 C 0.6083333492279053 16.95833444595337 0 15.483333468437195 0 13.75 L 0 4.5 C 0 3.25 0.4375 2.1875 1.3125 1.3125 C 2.1875 0.4375 3.25 0 4.5 0 C 5.75 0 6.8125 0.4375 7.6875 1.3125 C 8.5625 2.1875 9 3.25 9 4.5 L 9 13.25 C 9 14.016666650772095 8.733333170413971 14.666666448116302 8.199999809265137 15.199999809265137 C 7.6666664481163025 15.733333170413971 7.016666650772095 16 6.25 16 C 5.483333349227905 16 4.8333335518836975 15.733333170413971 4.300000190734863 15.199999809265137 C 3.766666829586029 14.666666448116302 3.5 14.016666650772095 3.5 13.25 L 3.5 4 L 5.5 4 L 5.5 13.25 C 5.5 13.46666668355465 5.570833429694176 13.64583371579647 5.712500095367432 13.787500381469727 C 5.854166761040688 13.929167047142982 6.033333316445351 14 6.25 14 C 6.466666683554649 14 6.645833238959312 13.929167047142982 6.787499904632568 13.787500381469727 C 6.929166570305824 13.64583371579647 7 13.46666668355465 7 13.25 L 7 4.5 C 6.983333332464099 3.800000011920929 6.7375002801418304 3.2083334922790527 6.262500286102295 2.7250001430511475 C 5.787500292062759 2.241666793823242 5.199999988079071 2 4.5 2 C 3.800000011920929 2 3.2083334922790527 2.241666793823242 2.7250001430511475 2.7250001430511475 C 2.241666793823242 3.2083334922790527 2 3.800000011920929 2 4.5 L 2 13.75 C 1.983333332464099 14.933333277702332 2.391666829586029 15.937500774860382 3.2250001430511475 16.762500762939453 C 4.058333456516266 17.587500751018524 5.0666667222976685 18 6.25 18 C 7.416666746139526 18 8.408333659172058 17.587500751018524 9.225000381469727 16.762500762939453 C 10.041667103767395 15.937500774860382 10.466666664928198 14.933333277702332 10.5 13.75 L 10.5 4 L 12.5 4 L 12.5 13.75 Z" />
    </svg>
  );
}

function IconoCamara() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path transform="translate(2 3)" d="M 10 14.5 C 11.25 14.5 12.3125 14.0625 13.1875 13.1875 C 14.0625 12.3125 14.5 11.25 14.5 10 C 14.5 8.75 14.0625 7.6875 13.1875 6.8125 C 12.3125 5.9375 11.25 5.5 10 5.5 C 8.75 5.5 7.6875 5.9375 6.8125 6.8125 C 5.9375 7.6875 5.5 8.75 5.5 10 C 5.5 11.25 5.9375 12.3125 6.8125 13.1875 C 7.6875 14.0625 8.75 14.5 10 14.5 Z M 10 12.5 C 9.300000011920929 12.5 8.708333730697632 12.258333921432495 8.225000381469727 11.77500057220459 C 7.741667032241821 11.291667222976685 7.5 10.699999988079071 7.5 10 C 7.5 9.300000011920929 7.741667032241821 8.708333730697632 8.225000381469727 8.225000381469727 C 8.708333730697632 7.741667032241821 9.300000011920929 7.5 10 7.5 C 10.699999988079071 7.5 11.291667222976685 7.741667032241821 11.77500057220459 8.225000381469727 C 12.258333921432495 8.708333730697632 12.5 9.300000011920929 12.5 10 C 12.5 10.699999988079071 12.258333921432495 11.291667222976685 11.77500057220459 11.77500057220459 C 11.291667222976685 12.258333921432495 10.699999988079071 12.5 10 12.5 Z M 2 18 C 1.449999988079071 18 0.979166716337204 17.804167062044144 0.5875000357627869 17.412500381469727 C 0.19583335518836975 17.02083370089531 0 16.55000001192093 0 16 L 0 4 C 0 3.449999988079071 0.19583335518836975 2.9791667759418488 0.5875000357627869 2.5875000953674316 C 0.979166716337204 2.1958334147930145 1.449999988079071 2 2 2 L 5.150000095367432 2 L 7 0 L 13 0 L 14.850000381469727 2 L 18 2 C 18.55000001192093 2 19.02083370089531 2.1958334147930145 19.412500381469727 2.5875000953674316 C 19.804167062044144 2.9791667759418488 20 3.449999988079071 20 4 L 20 16 C 20 16.55000001192093 19.804167062044144 17.02083370089531 19.412500381469727 17.412500381469727 C 19.02083370089531 17.804167062044144 18.55000001192093 18 18 18 L 2 18 Z M 2 16 L 18 16 L 18 4 L 13.949999809265137 4 L 12.125 2 L 7.875 2 L 6.050000190734863 4 L 2 4 L 2 16 Z" />
    </svg>
  );
}

