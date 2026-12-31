"use client";

import { useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ChevronDown, ChevronUp, Loader2, Search, X } from "lucide-react";
import { SearchField } from "@/components/dashboard/client-search-sheet";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { useIsMobile } from "@/hooks/use-mobile";
import { fileToResizedBlob } from "@/lib/image";
import { uploadFile, discardUploads } from "@/lib/storage/upload";
import {
  AVISO_DESCUENTO,
  AVISO_SIN_DESCUENTO,
  CUAL_DE_ESTOS,
  BIENVENIDA_APP,
  CUENTAME,
  DESCARTAR,
  ES_ALGUNO,
  ES_ESTE,
  GUARDAR_VENTA,
  PREGUNTAS_DE_BIENVENIDA,
  TARJETA_ANTERIOR,
  TARJETA_CORREGIR,
  TARJETA_DESCARTADA,
  TARJETA_TITULO,
  TARJETA_TITULO_APARTADO,
  GUARDAR_APARTADO,
  horaDelNegocio,
  VER_CIERRE,
  VER_FICHA,
  VER_VENTA,
  ventaDeLote,
  verVentaRepetida,
} from "@/lib/sales-chat/text";
import { useStepHistory } from "@/hooks/use-step-history";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Input } from "@/components/ui/input";
import { clientHref } from "@/lib/client-origin";
import type { ClienteDeLista, ListaDelAsistente } from "@/lib/sales-chat/business";
import { ASSISTANT_SEND_DISC, AssistantSendIcon } from "@/components/dashboard/assistant-send";
import { FotoCompleta } from "@/components/dashboard/foto-completa";
import { ProductThumbnail } from "@/components/product-thumbnail";
import { productHref } from "@/lib/product-origin";
import { getPublicProductPhotoUrl } from "@/lib/supabase/storage";
import { formatCantidad } from "@/lib/products/cantidad";
import { foldForSearch } from "@/lib/search/fold";
import { leaveChat, useChatSheetOpen } from "@/lib/navigation/chat-sheet";
import { QuickProductSheet, type ProductoInicial } from "@/components/dashboard/quick-product-sheet";
import { uploadProductPhoto } from "@/lib/products/upload-photo";
import { filasDelResumen, reemplaza, type FilaDeTarjeta, type VistaTarjeta } from "@/lib/sales-chat/card";
import {
  abrirVentaDeWhatsApp,
  buscarEnElChat,
  contestarOpcion,
  listaDelAsistente,
  ventasDelProductoEnElChat,
  descartarVentaDelChat,
  productoCreadoEnElChat,
  productoParaLaHoja,
  enviarAlAsistente,
  guardarVentaDelChat,
  type Coincidencia,
  type ResultadoAsistente,
  type ResultadoDeVentas,
} from "@/app/(app)/asistente/actions";
import type { PedidoDeVentas } from "@/lib/sales-chat/business-products";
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
// THE SALE BY CHAT (D85 to D88, frames V1 to V4, V8, V12, V20 of «Chat de ventas · MS-58 · venta
// por chat, sin formulario»). The three-step form went (D85, «Se quita»): a sale is told in messages
// and the assistant answers with a card, saved only with its «Guardar venta». The owner's
// adjustments of 2026-12-29 (D87): the header gained a search and the whole header stays put while
// the chat scrolls. «Registrar» moved from the footer to the right of the title that morning and
// was REMOVED that evening, owner's request on testing it on his phone: «Elimina el botón
// "Registrar"». A sale is told straight in the field. `?venta=nueva` (WhatsApp's «Registrar venta»)
// still opens with «Cuéntame la venta». The footer holds only the field, so nothing besides it is
// pinned to the bottom with the keyboard up.

const MAX_FOTOS = 5;

type Pendiente = { id: string; path: string | null; preview: string };

function diaDe(iso: string, country: string | null): string {
  const zone = country === "CO" ? "America/Bogota" : "America/Caracas";
  return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}

/** «Hoy», «Ayer» or «27 de dic.», for the turns the search brings from other days (V20). */
function nombreDelDia(iso: string, country: string | null): string {
  const hoy = diaDe(new Date().toISOString(), country);
  const ayer = diaDe(new Date(Date.now() - 86_400_000).toISOString(), country);
  const d = diaDe(iso, country);
  if (d === hoy) return "Hoy";
  if (d === ayer) return "Ayer";
  const zone = country === "CO" ? "America/Bogota" : "America/Caracas";
  return new Intl.DateTimeFormat("es-VE", { timeZone: zone, day: "numeric", month: "short" }).format(new Date(iso));
}

/** «Hoy, 8:00 a. m.» before the first turn of each day; the bare hour after a gap of 15 minutes or more. */
function marcas(turnos: Turno[], country: string | null): (string | null)[] {
  const hora = (iso: string) => horaDelNegocio(new Date(iso), country);
  return turnos.map((t, i) => {
    if (i === 0 || diaDe(t.at, country) !== diaDe(turnos[i - 1].at, country)) return `${nombreDelDia(t.at, country)}, ${hora(t.at)}`;
    const gap = new Date(t.at).getTime() - new Date(turnos[i - 1].at).getTime();
    return gap >= 15 * 60_000 ? hora(t.at) : null;
  });
}

// V20: the search marks every match, accent and case aside, one folded letter per letter.
function partesConCoincidencia(texto: string, q: string): { t: string; si: boolean }[] {
  const buscado = foldForSearch(q.trim());
  if (buscado.length < 2) return [{ t: texto, si: false }];
  const plegado = Array.from(texto)
    .map((ch) => foldForSearch(ch).charAt(0) || ch.toLowerCase())
    .join("");
  const out: { t: string; si: boolean }[] = [];
  const letras = Array.from(texto);
  let desde = 0;
  for (let i = plegado.indexOf(buscado); i >= 0; i = plegado.indexOf(buscado, i + buscado.length)) {
    if (i > desde) out.push({ t: letras.slice(desde, i).join(""), si: false });
    out.push({ t: letras.slice(i, i + buscado.length).join(""), si: true });
    desde = i + buscado.length;
  }
  if (desde < letras.length) out.push({ t: letras.slice(desde).join(""), si: false });
  return out.length ? out : [{ t: texto, si: false }];
}

function Texto({ texto, q }: { texto: string; q: string }) {
  if (!q) return <>{texto}</>;
  return (
    <>
      {partesConCoincidencia(texto, q).map((p, i) =>
        p.si ? (
          <span key={i} className="font-semibold underline underline-offset-2">
            {p.t}
          </span>
        ) : (
          <span key={i}>{p.t}</span>
        ),
      )}
    </>
  );
}

export function AsistenteChat({
  ownerId,
  country,
  turnosIniciales,
  fotosIniciales,
  abrirAlEntrar,
  escribirAlEntrar = false,
  listaAlEntrar = null,
  back,
}: {
  ownerId: string;
  country: string | null;
  // From WhatsApp's «Ver lista completa»: the assistant opens with that list's sheet up.
  listaAlEntrar?: ListaDelAsistente | null;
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
  // «chat-foto»: a photo of the chat open whole. Owner's request of 2026-12-28: «la foto en el
  // chat al seleccionarla debe abrirse completa en la pantalla». «buscar»: the search of V20. Both
  // are steps of the page, so the phone's back closes them and stays in the chat.
  const [vista, setVista] = useState<"chat" | "chat-foto" | "buscar" | "lista" | "ventas" | "ayuda" | "producto">("chat");
  // «Crear producto» (owner's request of 2026-12-30): the sale's own quick sheet, with «Ver más»,
  // filled from the card's line. A step of the page like the others: back closes it.
  const [productoNuevo, setProductoNuevo] = useState<{ draftId: string; linea: number; inicial: ProductoInicial } | null>(null);
  // The Ayuda, read in a sheet over the chat (owner's rule of 2026-12-30, «nada saca al usuario del
  // chat»). A step of the page like the others: back closes it.
  const [ayuda, setAyuda] = useState<string | null>(null);
  const abrirAyuda = (url: string) => {
    setAyuda(url);
    setVista("ayuda");
  };
  // A client of «Ver lista completa» opens in the chat's sheet too, over the chat. The list closes
  // first: its sheet is a step of this page, and a navigation pushed while it rewinds would be
  // undone by the rewind.
  const irDesdeLaLista = (href: string) => {
    let ido = false;
    const ir = () => {
      if (ido) return;
      ido = true;
      window.removeEventListener("popstate", alVolver);
      router.push(href);
    };
    const alVolver = () => window.setTimeout(ir, 0);
    window.addEventListener("popstate", alVolver);
    setVista("chat");
    window.setTimeout(ir, 400);
  };
  // What the chat shows after a sheet: the turns the server reads again when the sheet closes by
  // address (a product created in the sheet comes back to `/asistente` with its new turns). Only
  // then: a refresh from another device while typing here keeps this screen's own list.
  const hojaAbierta = useChatSheetOpen();
  const [vistos, setVistos] = useState(turnosIniciales);
  const [huboHoja, setHuboHoja] = useState(false);
  if (hojaAbierta && !huboHoja) setHuboHoja(true);
  if (turnosIniciales !== vistos) {
    setVistos(turnosIniciales);
    if (huboHoja || hojaAbierta) {
      setTurnos(turnosIniciales);
      setUrls((u) => ({ ...u, ...fotosIniciales }));
      setHuboHoja(hojaAbierta);
    }
  }
  // «Ver lista completa» (owner's request of 2026-12-29): the whole list an answer cut at five, read
  // fresh when the sheet opens. `clientes` null while it loads.
  const [hoja, setHoja] = useState<{ pedida: ListaDelAsistente; titulo: string; clientes: ClienteDeLista[] | null; error: string | null } | null>(null);
  const abrirLista = async (pedida: ListaDelAsistente, titulo: string) => {
    setHoja({ pedida, titulo, clientes: null, error: null });
    setVista("lista");
    const r = await listaDelAsistente(pedida);
    setHoja((l) => (l?.pedida === pedida ? (r.ok ? { pedida, titulo: r.titulo, clientes: r.clientes, error: null } : { ...l, error: r.error }) : l));
  };
  // V15's «Ver ventas» (owner's decision of 2026-12-30, «Hoja nueva en el chat»): one product's sales,
  // read fresh when the sheet opens. `res` null while it loads.
  const [hojaDeVentas, setHojaDeVentas] = useState<{ pedido: PedidoDeVentas; res: ResultadoDeVentas | null } | null>(null);
  const abrirVentas = async (pedido: PedidoDeVentas) => {
    setHojaDeVentas({ pedido, res: null });
    setVista("ventas");
    const res = await ventasDelProductoEnElChat(pedido);
    setHojaDeVentas((h) => (h?.pedido === pedido ? { pedido, res } : h));
  };
  // `urls` only for a product's photo in V5's card: it lives in the public `product-photos`
  // bucket, not among the chat's signed URLs.
  const [fotoDelChat, setFotoDelChat] = useState<{ fotos: FotoDeVenta[]; i: number; urls?: Record<string, string> } | null>(null);
  useStepHistory(vista, (to) => {
    // Leaving the search clears it, so it opens empty next time.
    if (to !== "buscar") {
      setQ("");
      setCoincidencias(null);
    }
    setVista(to);
  });
  // The card whose «Guardar venta» or «Descartar» is on its way: its buttons turn off at once, so a
  // second tap sends nothing (V4). The server refuses a second save anyway (migration 309).
  const [enCurso, setEnCurso] = useState<string | null>(null);

  // V20, the search.
  const [q, setQ] = useState("");
  const [coincidencias, setCoincidencias] = useState<Coincidencia[] | null>(null);
  const [actual, setActual] = useState(0);
  const [buscando, setBuscando] = useState(false);
  useEffect(() => {
    if (vista !== "buscar") return;
    const texto = q.trim();
    if (texto.length < 2) return;
    // One read per pause in the typing, not per letter.
    const t = setTimeout(async () => {
      setBuscando(true);
      const r = await buscarEnElChat(texto);
      setBuscando(false);
      if (!r.ok) {
        // A failed search is not «nothing found»: no count and no «No hay nada con…».
        setCoincidencias(null);
        toast.error(r.error);
        return;
      }
      const orden = [...r.coincidencias].sort((a, b) => a.at.localeCompare(b.at));
      setCoincidencias(orden);
      // The newest first, as the chat is read from the bottom.
      setActual(Math.max(0, orden.length - 1));
    }, 300);
    return () => clearTimeout(t);
  }, [q, vista]);
  // A query under two letters searches nothing, whatever the last answer was.
  const hallados = vista === "buscar" && q.trim().length >= 2 ? coincidencias : null;
  const idActual = hallados?.length ? hallados[actual]?.id : null;
  useEffect(() => {
    if (!idActual) return;
    document.querySelector(`[data-turno="${idActual}"]`)?.scrollIntoView({ block: "center" });
  }, [idActual]);

  // V8: WhatsApp's «Registrar venta» with nothing said yet asks for the sale (the header's
  // «Registrar» that also called this went on 2026-12-29). A bubble of this screen, not a turn: it costs no question of the day.
  function pedirLaVenta() {
    setTurnos((t) => [
      ...t,
      { id: `local-${crypto.randomUUID()}`, at: new Date().toISOString(), role: "assistant", source: "app", body: CUENTAME, photos: null, draftId: null, link: null, choices: null, venta: null },
    ]);
    campoRef.current?.focus();
  }
  useEffect(() => {
    if (!abrirAlEntrar) return;
    // The `?venta=` that opened the chat leaves the address first, so a reload never repeats it
    // («Un registro terminado NUNCA se reabre con "<"»). The entry's state is passed along.
    const url = new URL(window.location.href);
    url.searchParams.delete("venta");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    if (abrirAlEntrar === "nueva") {
      // A tick later, so the chat's own history entry is written first (`useStepHistory`).
      const t = setTimeout(pedirLaVenta, 0);
      return () => clearTimeout(t);
    }
    startEnvio(async () => {
      const r = await abrirVentaDeWhatsApp(abrirAlEntrar);
      if (r.ok && r.turnos.length) recibirTurnos(r.turnos, r.fotos);
      else if (!r.ok) toast.error(r.error);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!listaAlEntrar) return;
    // Same as `?venta=`: the `?lista=` leaves the address, so a reload does not open it again, and
    // the sheet opens a tick later, after the chat's own history entry.
    const url = new URL(window.location.href);
    url.searchParams.delete("lista");
    url.searchParams.delete("dias");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    const t = setTimeout(() => void abrirLista(listaAlEntrar, "Ver lista completa"), 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [enviando, startEnvio] = useTransition();
  const router = useRouter();
  const campoRef = useRef<HTMLTextAreaElement>(null);
  const isMobile = useIsMobile();
  const galeriaRef = useRef<HTMLInputElement>(null);
  const camaraRef = useRef<HTMLInputElement>(null);
  const finRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!escribirAlEntrar || abrirAlEntrar || listaAlEntrar) return;
    // The cursor goes in the field. Android raises the keyboard with it; iOS Safari only raises it
    // for a focus inside the tap itself, and this tap happened on the page before, so on an iPhone
    // the field is ready but the keyboard waits for one more tap. Not testable here (no device).
    campoRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The newest turn in view, on arrival and after every answer.
  useLayoutEffect(() => {
    if (vista === "buscar") return;
    finRef.current?.scrollIntoView({ block: "end" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  /** New turns in; a new open card turns every earlier open one grey (V2). */
  function recibirTurnos(nuevos: Turno[], fotos: Record<string, string>, quitar?: string) {
    setUrls((u) => ({ ...u, ...fotos }));
    const abiertas = nuevos.map((n) => n.tarjeta).filter((v): v is VistaTarjeta => v?.estado === "abierta");
    setTurnos((t) => [
      ...t
        .filter((x) => x.id !== quitar)
        .map((x) => (x.tarjeta?.estado === "abierta" && abiertas.some((v) => reemplaza(v, x.tarjeta!)) ? { ...x, tarjeta: { estado: "anterior" as const } } : x)),
      ...nuevos,
    ]);
  }

  function recibir(r: ResultadoAsistente, optimista: string) {
    if (!r.ok) {
      setTurnos((t) => t.filter((x) => x.id !== optimista));
      toast.error(r.error);
      return false;
    }
    recibirTurnos(r.turnos, r.fotos, optimista);
    return true;
  }

  function cambiarTarjeta(draftId: string, vista: VistaTarjeta) {
    setTurnos((t) => t.map((x) => (x.draftId === draftId && x.link === "registrar" ? { ...x, tarjeta: vista } : x)));
  }

  // «Dejaste esta venta sin guardar» (owner's decision of 2026-12-29) is drawn, not stored: it goes
  // as soon as its card is saved or discarded, by its buttons or by the card's own.
  function sinRecordatorio() {
    setTurnos((t) => t.filter((x) => !x.id.startsWith("recordatorio-")));
  }

  // «Guardar venta» (V4) and «Descartar» (V1).
  function guardar(draftId: string) {
    if (enCurso) return;
    setEnCurso(draftId);
    startEnvio(async () => {
      const r = await guardarVentaDelChat(draftId);
      setEnCurso(null);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      cambiarTarjeta(draftId, { estado: "guardada", hora: horaDelNegocio(new Date(), country) });
      sinRecordatorio();
      recibirTurnos(r.turnos, {});
    });
  }
  function descartar(draftId: string) {
    if (enCurso) return;
    setEnCurso(draftId);
    startEnvio(async () => {
      const r = await descartarVentaDelChat(draftId);
      setEnCurso(null);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      cambiarTarjeta(draftId, { estado: "descartada" });
      sinRecordatorio();
      recibirTurnos(r.turnos, {});
    });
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

  function abrirProductoNuevo(draftId: string, linea: number) {
    startEnvio(async () => {
      const r = await productoParaLaHoja(draftId, linea);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      const p = r.producto;
      // The card's photo is copied into the product's own bucket first, as the full form did: the
      // chat's photos are deleted by the nightly cleanup once nothing points to them.
      let photoPath: string | null = null;
      if (p.photoUrl) {
        try {
          const res = await fetch(p.photoUrl);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const blob = await res.blob();
          photoPath = await uploadProductPhoto(ownerId, new File([blob], "foto.jpg", { type: blob.type || "image/jpeg" }));
        } catch (e) {
          console.error("[asistente] foto del producto:", e);
          toast.error("No pudimos copiar la foto del chat. Puedes agregarla en la hoja.");
        }
      }
      setProductoNuevo({
        draftId,
        linea,
        inicial: {
          nombre: p.nombre,
          precio: p.precio,
          moneda: p.moneda,
          cantidad: p.cantidad,
          publicar: true,
          descripcion: p.descripcion,
          costo: p.costo,
          costoMoneda: p.costoMoneda,
          // V9: brought from a colleague, it was never on his shelf and the sale does not discount
          // it, so it is created at 0 («Agotado»), the state a normal V6 product ends the sale in.
          inventario: p.deOtroLado ? "0" : String(p.cantidad),
          photoPath,
        },
      });
      setVista("producto");
    });
  }

  function productoCreado(productId: string, cantidad: number) {
    const abierto = productoNuevo;
    if (!abierto) return;
    startEnvio(async () => {
      const r = await productoCreadoEnElChat(abierto.draftId, abierto.linea, productId, cantidad);
      if (r.ok) recibirTurnos(r.turnos, r.fotos);
      else toast.warning(r.error);
    });
  }

  function elegir(opcion: Opcion) {
    if (enviando) return;
    // The reminder's buttons are the card's own «Guardar venta» and «Descartar».
    const rec = /^rec:([0-9a-f-]{36}):(guardar|descartar)$/.exec(opcion.id);
    if (rec) {
      if (rec[2] === "guardar") guardar(rec[1]);
      else descartar(rec[1]);
      return;
    }
    // V6 «Crear producto» / «No es ninguno: crear producto» (2026-12-29): the product's form, filled
    // from the card; on save it puts the product in the sale and comes back here.
    // Since 2026-12-30 it is the sale's quick sheet, not the full form (owner: «debe mostrar el
    // sheet de creación rápida en el flujo de ventas con el botón text "Ver más"»). The full form's
    // door, `/productos/nuevo?desde=asistente`, stays: nothing that used it is lost.
    const crear = /^nuevo:([0-9a-f-]{36}):(\d{1,2})$/.exec(opcion.id);
    if (crear) {
      abrirProductoNuevo(crear[1], Number(crear[2]));
      return;
    }
    const optimista = `local-${crypto.randomUUID()}`;
    setTurnos((t) => [
      ...t,
      { id: optimista, at: new Date().toISOString(), role: "owner", source: "app", body: opcion.title, photos: null, draftId: null, link: null, choices: null, venta: null },
    ]);
    startEnvio(async () => {
      recibir(await contestarOpcion(opcion), optimista);
    });
  }

  // SPENT BUTTONS (owner's request of 2026-12-30: «deben desactivarse cuando la acción/transacción de
  // ese producto o item ya se completó»). An answer button (not a link to a source, which stays
  // live on an old turn) turns off when its sale moved on: its card version was replaced, saved or
  // discarded, a newer card came, or a newer turn asks something else. Until then it stays live,
  // also when the shopkeeper asked something unrelated in between.
  const posicion = new Map(turnos.map((t, i) => [t.id, i]));
  const ultimoDelDueno = turnos.reduce((m, t, i) => (t.role === "owner" ? i : m), -1);
  const conRespuestas = (t: Turno) => t.role === "assistant" && !!t.choices?.some((c) => !c.href && !c.lista && !c.ventas);
  const cerradas = new Set(
    turnos
      .filter((t) => t.draftId && (t.link === "venta" || (t.link === "registrar" && t.tarjeta && t.tarjeta.estado !== "abierta")))
      .map((t) => t.draftId!),
  );
  // V13: the sales of one message are drawn together, «Venta 1 de 2» and «Venta 2 de 2», and stay
  // open together. An OPEN card of the message keeps its buttons until it is saved or discarded:
  // answering the other one, or its own older versions turning grey, never spends them. Since V17
  // (2026-12-31) every one of them asks «De contado / Fiado / Apartado», and the second card's
  // buttons were off the moment it was drawn. A card that is replaced turns grey and draws none.
  const deUnLote = (t: Turno) => t.tarjeta?.estado === "abierta" && !!t.tarjeta.abierta?.lote;
  const apagada = (turno: Turno, c: Opcion): boolean => {
    const i = posicion.get(turno.id);
    if (i == null) return true;
    const d = /^[a-z]+:([0-9a-f-]{36})/.exec(c.id)?.[1] ?? null;
    if (d && cerradas.has(d)) return true;
    if (deUnLote(turno)) return false;
    // V18: «¿Anular esta venta?» and «¿Cuál venta?» are answered once; any later message of his
    // spends them, «Listo, la venta sigue igual» included (it carries no buttons of its own).
    if (c.id.startsWith("anular:") && i < ultimoDelDueno) return true;
    const despues = turnos.slice(i + 1);
    // A newer version of the card: each version is a draft of its own, so the button's is spent. It
    // also covers what was done outside the chat's text (the quick sheet's product, 2026-12-30),
    // which leaves no turn of the shopkeeper's to count from.
    if (d && despues.some((x) => x.link === "registrar" && x.draftId && x.draftId !== d)) return true;
    if (i > ultimoDelDueno) return false;
    return despues.some(conRespuestas);
  };

  // While searching, the matches of other days join the conversation under their date (V20).
  const mostrados =
    hallados?.length
      ? [
          ...turnos,
          ...hallados
            .filter((c) => !turnos.some((t) => t.id === c.id))
            .map((c): Turno => ({ id: c.id, at: c.at, role: c.role, source: "app", body: c.body, photos: null, draftId: null, link: null, choices: null, venta: null })),
        ].sort((a, b) => a.at.localeCompare(b.at))
      : turnos;
  const lista = marcas(mostrados, country);
  const qVisible = hallados?.length ? q : "";
  const puedeEnviar = !enviando && subiendo === 0 && (texto.trim().length > 0 || pendientes.some((p) => p.path));

  return (
    <div className="-mx-4 -mt-4 flex min-h-[100dvh] flex-col md:-mb-4">
      {/* V1 «cabecera · fija al bajar»: #272727, 16 all round, 4 between rows, pinned while the
          chat scrolls (D87). V20 swaps it for the search bar, pinned too. */}
      {vista === "buscar" ? (
        <header className="sticky top-0 z-20 flex items-center gap-3 bg-brand-primary px-4 py-3 md:px-8">
          <button
            type="button"
            onClick={() => window.history.back()}
            aria-label="Cerrar la búsqueda"
            className="-m-2 rounded-md p-2 text-[#f5f5f5] outline-none focus-visible:ring-2 focus-visible:ring-white/40"
          >
            <ArrowLeft className="size-6" aria-hidden="true" />
          </button>
          {/* The app's dark search field, the one of Inicio, Clientes and Catálogo (owner, 2026-12-29:
              «El search debe ser el mismo estilo que el search del home»). Mounted, not copied. */}
          <div className="min-w-0 flex-1">
            <SearchField tone="dark" autoFocus value={q} onChange={(v) => setQ(v.slice(0, 60))} placeholder="Buscar en el chat" />
          </div>
          <span className="shrink-0 text-[13px] text-[#d4d4d4]" aria-live="polite">
            {buscando ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : hallados?.length ? `${actual + 1} de ${hallados.length}` : null}
          </span>
          <button
            type="button"
            aria-label="Coincidencia anterior"
            disabled={!hallados?.length || actual === 0}
            onClick={() => setActual((i) => Math.max(0, i - 1))}
            className="text-[#f5f5f5] disabled:opacity-40"
          >
            <ChevronUp className="size-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Coincidencia siguiente"
            disabled={!hallados?.length || actual >= hallados.length - 1}
            onClick={() => setActual((i) => Math.min((hallados?.length ?? 1) - 1, i + 1))}
            className="text-[#f5f5f5] disabled:opacity-40"
          >
            <ChevronDown className="size-5" aria-hidden="true" />
          </button>
        </header>
      ) : (
        <header className="sticky top-0 z-20 flex flex-col gap-1 bg-brand-primary p-4 md:px-8">
          <div className="flex items-center justify-between">
            <Link
              href={back.href}
              // Leaving the chat, not a screen in its sheet: see `leaveChat` (2026-12-30).
              onClick={(e) => {
                if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                e.preventDefault();
                leaveChat(back.href);
              }}
              aria-label={back.label}
              className="-m-2 w-fit rounded-md p-2 text-[#f5f5f5] outline-none focus-visible:ring-2 focus-visible:ring-white/40"
            >
              <ArrowLeft className="size-6" aria-hidden="true" />
            </Link>
            <button
              type="button"
              onClick={() => setVista("buscar")}
              aria-label="Buscar en el chat"
              className="flex size-8 items-center justify-center rounded-md text-white outline-none focus-visible:ring-2 focus-visible:ring-white/40"
            >
              <Search className="size-6" aria-hidden="true" />
            </button>
          </div>
          <div className="md:mx-auto md:w-full md:max-w-[560px]">
            <h1 className="text-2xl font-medium text-[#f5f5f5]">Asistente</h1>
            <p className="text-sm text-[#9a9a9a]">Pregúntame por tus ventas y registra las de hoy.</p>
          </div>
        </header>
      )}

      {/* B1 «conversación»: 16 all round, 12 between turns; W-B1 centres it at 560. */}
      <div className="flex flex-1 flex-col gap-3 p-4 md:mx-auto md:w-full md:max-w-[560px]">
        {hallados && hallados.length === 0 && !buscando ? (
          <p className="text-center text-sm text-[#737373]">No hay nada con «{q.trim()}» en los últimos 30 días.</p>
        ) : null}
        {mostrados.length === 0 && !enviando ? (
          <Bienvenida onPreguntar={(q) => enviar(q)} desactivado={enviando} />
        ) : null}
        {mostrados.map((t, i) => (
          <div key={t.id} data-turno={t.id} className="flex flex-col gap-3">
            {lista[i] ? <p className="text-center text-xs text-[#737373]">{lista[i]}</p> : null}
            <Burbuja
              turno={t}
              urls={urls}
              q={qVisible}
              actual={t.id === idActual}
              onElegir={elegir}
              onGuardar={guardar}
              onDescartar={descartar}
              ocupada={enCurso === t.draftId}
              onVerFoto={(i) => {
                if (!t.photos?.length) return;
                setFotoDelChat({ fotos: t.photos, i });
                setVista("chat-foto");
              }}
              onAbrirLista={abrirLista}
              onAbrirVentas={abrirVentas}
              onAbrirAyuda={abrirAyuda}
              onVerFotoDeProducto={(path) => {
                setFotoDelChat({ fotos: [{ path, kind: "producto" }], i: 0, urls: { [path]: getPublicProductPhotoUrl(path) } });
                setVista("chat-foto");
              }}
              desactivado={enviando}
              apagada={(c) => apagada(t, c)}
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

      <HojaDeLista lista={hoja} abierta={vista === "lista"} onCerrar={() => setVista("chat")} onIr={irDesdeLaLista} />
      <HojaDeVentas hoja={hojaDeVentas} abierta={vista === "ventas"} onCerrar={() => setVista("chat")} onIr={irDesdeLaLista} />
      {vista === "ayuda" && ayuda ? <HojaDeAyuda url={ayuda} onCerrar={() => setVista("chat")} /> : null}
      {vista === "producto" && productoNuevo ? (
        <QuickProductSheet
          key={`${productoNuevo.draftId}:${productoNuevo.linea}`}
          open
          onOpenChange={(o) => {
            if (!o) setVista("chat");
          }}
          ownerId={ownerId}
          // The card's book: the price said in the chat is in it, and the sale is in it.
          monedas={[productoNuevo.inicial.moneda]}
          inicial={productoNuevo.inicial}
          fuente="assistant"
          textoBoton="Guardar y agregar"
          onCreado={(id, unidades) => productoCreado(id, unidades)}
        />
      ) : null}
      {vista === "chat-foto" && fotoDelChat ? (
        <FotoCompleta fotos={fotoDelChat.fotos} urls={fotoDelChat.urls ?? urls} inicial={fotoDelChat.i} pagoLeido={null} onCerrar={() => setVista("chat")} />
      ) : null}

    </div>
  );
}

function Burbuja({
  turno,
  urls,
  q,
  actual,
  onElegir,
  onGuardar,
  onDescartar,
  ocupada,
  onVerFoto,
  onVerFotoDeProducto,
  onAbrirLista,
  onAbrirVentas,
  onAbrirAyuda,
  desactivado,
  apagada,
}: {
  apagada: (c: Opcion) => boolean;
  onAbrirLista: (l: ListaDelAsistente, titulo: string) => void;
  onAbrirVentas: (p: PedidoDeVentas) => void;
  onAbrirAyuda: (url: string) => void;
  turno: Turno;
  urls: Record<string, string>;
  q: string;
  actual: boolean;
  onElegir: (o: Opcion) => void;
  onGuardar: (draftId: string) => void;
  onDescartar: (draftId: string) => void;
  ocupada: boolean;
  onVerFoto: (i: number) => void;
  onVerFotoDeProducto: (path: string) => void;
  desactivado: boolean;
}) {
  const delDueno = turno.role === "owner";
  // V20: the match on display carries the brand's orange border.
  const marca = actual ? "ring-2 ring-brand" : "";
  if (turno.link === "registrar" && turno.draftId && turno.tarjeta) {
    return (
      <div className={cn("rounded-xl", marca)}>
        <TarjetaDeVenta
          turno={turno}
          vista={turno.tarjeta}
          q={q}
          ocupada={ocupada}
          desactivado={desactivado}
          onGuardar={() => onGuardar(turno.draftId!)}
          onDescartar={() => onDescartar(turno.draftId!)}
          onElegir={onElegir}
          apagada={apagada}
        />
      </div>
    );
  }
  // V18 (frame `2874:43510`): «¿Anular esta venta?», a card with its red button.
  if (!delDueno && turno.choices?.some((c) => /^anular:[0-9a-f-]{36}:(si|abono):/.test(c.id))) {
    return (
      <div className={cn("rounded-xl", marca)}>
        <TarjetaDeAnular turno={turno} q={q} onElegir={onElegir} desactivado={desactivado} apagada={apagada} />
      </div>
    );
  }
  // V5: products the photo or the name looks like come as their own card, under what was said.
  const conProductos = !delDueno && !!turno.choices?.some((c) => c.producto);
  if (conProductos) {
    return (
      <div className={cn("flex flex-col gap-2", marca && "rounded-xl", marca)}>
        {turno.body ? (
          <div className="w-fit max-w-[280px] whitespace-pre-line rounded-xl bg-[#f5f5f5] px-3 py-2.5 text-sm text-[#272727]">
            <Texto texto={turno.body} q={q} />
          </div>
        ) : null}
        <OpcionesDeProducto opciones={turno.choices!} onElegir={onElegir} onVerFoto={onVerFotoDeProducto} desactivado={desactivado} apagada={apagada} q={q} />
      </div>
    );
  }
  return (
    <div className={cn("flex", delDueno ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "flex max-w-[280px] flex-col gap-2 rounded-xl px-3 py-2.5 text-sm",
          delDueno ? "bg-[#272727] text-white" : "bg-[#f5f5f5] text-[#272727]",
          marca,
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
          turno.link === "venta" && turno.body.includes("\n") ? (
            // B7, V4: «Venta guardada.» on its own line, in medium weight.
            <p className="whitespace-pre-line">
              <span className="font-medium">
                <Texto texto={turno.body.split("\n")[0]} q={q} />
              </span>
              {"\n"}
              <Texto texto={turno.body.split("\n").slice(1).join("\n")} q={q} />
            </p>
          ) : (
            <p className="whitespace-pre-line">
              <Texto texto={turno.body} q={q} />
            </p>
          )
        ) : null}
        {turno.link === "venta" && turno.venta ? (
          <Link
            href={
              turno.venta.fiadoId
                ? `/transacciones/${turno.venta.fiadoId}?volver=asistente`
                : `/transacciones/venta/${turno.venta.saleId}/${turno.venta.book}?volver=asistente`
            }
            className={BOTON}
          >
            {verVentaRepetida(turno.body) ?? VER_VENTA}
          </Link>
        ) : null}
        {turno.link === "cierre" ? (
          <Link href="/reportes?tab=facturacion&seccion=cierre-del-dia" className={BOTON}>
            {VER_CIERRE}
          </Link>
        ) : null}
        {turno.choices?.length ? (
          <Opciones opciones={turno.choices} onElegir={onElegir} onAbrirLista={onAbrirLista} onAbrirVentas={onAbrirVentas} onAbrirAyuda={onAbrirAyuda} desactivado={desactivado} apagada={apagada} />
        ) : null}
      </div>
    </div>
  );
}

// An answer's source (the owner's hard rule of 2026-12-29): a link, or the list's sheet. Never an
// answer sent back, so it stays live on an old turn and is never turned off while one is sending.
// The href is the server's own, and still only an internal path or the Ayuda is followed.
function enlaceSeguro(href: string): string | null {
  if (href.startsWith("/") && !href.startsWith("//")) return href;
  if (href.startsWith("https://sevenz.site/ayuda")) return href;
  return null;
}

// ONE BUTTON FOR THE WHOLE CHAT (owner's request of 2026-12-30: «Todos los botones que muestra el chat
// deben tener el mismo estilo outlined y texto centrado (igual a botones "Es otra venta")»). It
// displaces V5's dark «Es este», V6's left-aligned grey-bordered «Crear producto» / «Venderlo sin
// crearlo», the welcome's pills and the underlined «Ver venta» / «Ver cierre del día». The card's
// «Guardar venta» (V1's dark, filled button) and «Descartar» (bare text) take it too: owner's decision
// of 2026-12-30, «Cámbialos también», asked after they were first left with V1's look.
const BOTON =
  "block rounded-lg border border-[#272727] bg-white px-3 py-1.5 text-center text-sm font-medium text-[#272727] disabled:opacity-50";
const BOTON_FUENTE = BOTON;

function Opciones({
  opciones,
  onElegir,
  onAbrirLista,
  onAbrirVentas,
  onAbrirAyuda,
  desactivado,
  apagada,
}: {
  opciones: Opcion[];
  onElegir: (o: Opcion) => void;
  onAbrirLista?: (l: ListaDelAsistente, titulo: string) => void;
  onAbrirVentas?: (p: PedidoDeVentas) => void;
  onAbrirAyuda?: (url: string) => void;
  desactivado: boolean;
  apagada?: (c: Opcion) => boolean;
}) {
  return (
    <div className="flex flex-col gap-2">
      {opciones.map((c) => {
        if (c.lista) {
          if (!onAbrirLista) return null;
          const l = c.lista;
          return (
            <button key={c.id} type="button" onClick={() => onAbrirLista(l, c.title)} className={BOTON_FUENTE}>
              {c.title}
            </button>
          );
        }
        if (c.ventas) {
          if (!onAbrirVentas) return null;
          const v = c.ventas;
          return (
            <button key={c.id} type="button" onClick={() => onAbrirVentas(v)} className={BOTON_FUENTE}>
              {c.title}
            </button>
          );
        }
        if (c.href) {
          const href = enlaceSeguro(c.href);
          if (!href) return null;
          return href.startsWith("/") ? (
            <Link key={c.id} href={href} className={BOTON_FUENTE}>
              {c.title}
            </Link>
          ) : onAbrirAyuda ? (
            // The Ayuda opens in the chat's sheet, not in another tab (2026-12-30).
            <button key={c.id} type="button" onClick={() => onAbrirAyuda(href)} className={BOTON_FUENTE}>
              {c.title}
            </button>
          ) : null;
        }
        return (
          <button
            key={c.id}
            type="button"
            disabled={desactivado || !!apagada?.(c)}
            onClick={() => onElegir(c)}
            className={cn(BOTON, "w-full")}
          >
            {c.title}
          </button>
        );
      })}
    </div>
  );
}

// V10b's field (frame `2875:43818`): «Bs. por $1», filled with the capture's rate, and «Usar esta
// tasa». The rate goes after the button's id as typed; the server reads it (`leerTasa`) and asks
// again if it is far from the BCV.
function CampoDeTasa({
  opcion,
  campo,
  onElegir,
  desactivado,
}: {
  opcion: Opcion;
  campo: NonNullable<Opcion["campo"]>;
  onElegir: (o: Opcion) => void;
  desactivado: boolean;
}) {
  const [valor, setValor] = useState(campo.valor);
  const limpio = valor.trim();
  const valido = /^\d[\d.,]{0,15}$/.test(limpio);
  const id = `tasa-${opcion.id}`;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs font-medium text-[#272727]">
        {campo.rotulo}
      </label>
      <Input
        id={id}
        inputMode="decimal"
        autoComplete="off"
        value={valor}
        onChange={(e) => setValor(e.target.value)}
        className="h-10 bg-white"
        aria-invalid={!valido || undefined}
      />
      <p className="text-xs text-[#737373]">{campo.ayuda}</p>
      <button
        type="button"
        disabled={desactivado || !valido}
        onClick={() => onElegir({ ...opcion, id: `${opcion.id}:${limpio}` })}
        className={cn(BOTON, "w-full")}
      >
        {opcion.title}
      </button>
    </div>
  );
}

// The sheet behind «Ver lista completa»: every client of the list, each one opening their page and
// coming back here (client-origin `asistente`). Same rows as the answer, from the same function.
function HojaDeLista({
  lista,
  abierta,
  onCerrar,
  onIr,
}: {
  lista: { pedida: ListaDelAsistente; titulo: string; clientes: ClienteDeLista[] | null; error: string | null } | null;
  abierta: boolean;
  onCerrar: () => void;
  onIr: (href: string) => void;
}) {
  const n = lista?.clientes?.length ?? 0;
  return (
    <Sheet open={abierta && !!lista} onOpenChange={(o) => !o && onCerrar()}>
      <SheetContent side="bottom" className="flex max-h-[90svh] flex-col rounded-t-xl">
        <SheetHeader>
          <SheetTitle>{lista?.titulo}</SheetTitle>
          <SheetDescription>
            {lista?.clientes ? (n === 1 ? "1 cliente" : `${n} clientes`) : lista?.error ? "" : "Cargando…"}
            {lista?.pedida.tipo === "sin_pagar" ? " · Los días cuentan desde su último abono, o desde que lo registraste si nunca abonó." : ""}
          </SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
          {lista?.error ? (
            <p className="py-4 text-sm text-[#737373]">{lista.error}</p>
          ) : !lista?.clientes ? (
            <div className="flex justify-center py-6">
              <Loader2 className="size-5 animate-spin text-[#737373]" aria-hidden />
            </div>
          ) : n === 0 ? (
            <p className="py-4 text-sm text-[#737373]">Ningún cliente cumple esta condición hoy.</p>
          ) : (
            <ul className="divide-y divide-[#e5e5e5]">
              {lista.clientes.map((c) => (
                <li key={c.clientId}>
                  <Link
                    href={clientHref(c.clientId, "asistente")}
                    onClick={(e) => {
                      e.preventDefault();
                      onIr(clientHref(c.clientId, "asistente"));
                    }}
                    className="flex items-center justify-between gap-3 py-3"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-[#272727]">{c.nombre}</span>
                      {c.detalle ? <span className="block text-xs text-[#737373]">{c.detalle}</span> : null}
                    </span>
                    <span className="shrink-0 text-right text-sm font-medium text-[#272727]">{c.debe}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

// V15's sheet behind «Ver ventas» (NOT IN THE FRAMES: the owner chose it on 2026-12-30 and it is drawn
// before release). Built as «Ver lista completa»'s sheet: the product (with the size asked) as the
// title, the period and the units below, and one row per sale, newest first: when, how many and the
// sale's note, where the size was read from. Each row opens that sale, and back returns here.
function HojaDeVentas({
  hoja,
  abierta,
  onCerrar,
  onIr,
}: {
  hoja: { pedido: PedidoDeVentas; res: ResultadoDeVentas | null } | null;
  abierta: boolean;
  onCerrar: () => void;
  onIr: (href: string) => void;
}) {
  const res = hoja?.res ?? null;
  return (
    <Sheet open={abierta && !!hoja} onOpenChange={(o) => !o && onCerrar()}>
      <SheetContent side="bottom" className="flex max-h-[90svh] flex-col rounded-t-xl">
        <SheetHeader>
          <SheetTitle>{res?.ok ? res.titulo : hoja?.pedido.nombre}</SheetTitle>
          <SheetDescription>{res ? (res.ok ? res.descripcion : "") : "Cargando…"}</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
          {res && !res.ok ? (
            <p className="py-4 text-sm text-[#737373]">{res.error}</p>
          ) : !res ? (
            <div className="flex justify-center py-6">
              <Loader2 className="size-5 animate-spin text-[#737373]" aria-hidden />
            </div>
          ) : res.ventas.length === 0 ? (
            <p className="py-4 text-sm text-[#737373]">No hay ventas en ese tiempo.</p>
          ) : (
            <ul className="divide-y divide-[#e5e5e5]">
              {res.ventas.map((v) => (
                <li key={v.saleId}>
                  <Link
                    href={v.href}
                    onClick={(e) => {
                      e.preventDefault();
                      onIr(v.href);
                    }}
                    className="flex items-center justify-between gap-3 py-3"
                  >
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-[#272727]">{v.cuando}</span>
                      {v.nota ? <span className="block text-xs break-words text-[#737373]">{v.nota}</span> : null}
                    </span>
                    <span className="shrink-0 text-right text-sm font-medium text-[#272727]">{v.cantidad}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

// V5 «tarjeta · ¿Es alguno de tu inventario?» (`2874:42938`): white, #e5e5e5 border, radius 12,
// 12 all round, 10 between. Each product: a bordered row, radius 8, 8 all round, 10 between; a
// 48px photo (radius 6), its name (14 medium), «$75,00 · quedan 5» (12, #737373), «Ver ficha»
// (12 medium) and the dark «Es este» (13 medium, 6/10, radius 8). Then the amber notice and
// «No es ninguno: crear producto», outlined, full width. V5's «Lo traje de otro lado» is left out
// on purpose: the owner's decision of 2026-12-29, «V5 sin ese botón» (it comes with V9).
// The photo opens whole when tapped (CLAUDE.md, «TODA FOTO SE ABRE COMPLETA AL TOCARLA»).
function OpcionesDeProducto({
  opciones,
  onElegir,
  onVerFoto,
  desactivado,
  apagada,
  q,
}: {
  opciones: Opcion[];
  onElegir: (o: Opcion) => void;
  onVerFoto: (path: string) => void;
  desactivado: boolean;
  apagada: (c: Opcion) => boolean;
  q: string;
}) {
  const productos = opciones.filter((c) => c.producto);
  const otras = opciones.filter((c) => !c.producto);
  // V9: after «Lo traje de otro lado» the same products are asked with «Ninguno», and choosing one
  // does not discount the inventory (owner's decision of 2026-12-29, «Pregunta cuál es»).
  const deOtroLado = otras.some((c) => c.id.startsWith("ninguno:"));
  return (
    <div className="flex w-full flex-col gap-2.5 rounded-xl border border-[#e5e5e5] bg-white p-3 text-[#272727]">
      <p className="text-base font-semibold">{deOtroLado ? CUAL_DE_ESTOS : ES_ALGUNO}</p>
      {productos.map((c) => {
        const f = c.producto!;
        const datos = [f.precio, f.quedan != null ? `quedan ${formatCantidad(f.quedan)}` : null].filter(Boolean).join(" · ");
        return (
          <div key={c.id} className="flex items-center gap-2.5 rounded-lg border border-[#e5e5e5] p-2">
            {f.foto ? (
              <button type="button" aria-label={`Ver la foto de ${c.title} completa`} onClick={() => onVerFoto(f.foto!)} className="size-12 shrink-0">
                <ProductThumbnail path={f.foto} alt="" width={48} height={48} fit="list" className="size-12 rounded-md" />
              </button>
            ) : (
              <span className="size-12 shrink-0 rounded-md bg-[#d9d9d9]" aria-hidden="true" />
            )}
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-sm font-medium">
                <Texto texto={c.title} q={q} />
              </span>
              {datos ? <span className="text-xs text-[#737373]">{datos}</span> : null}
              <Link
                href={productHref(f.productId, { kind: "pantalla", key: "asistente" })}
                className="w-fit text-xs font-medium text-[#272727] underline-offset-2 hover:underline"
              >
                {VER_FICHA}
              </Link>
            </div>
            <button
              type="button"
              disabled={desactivado || apagada(c)}
              onClick={() => onElegir(c)}
              aria-label={`${ES_ESTE}: ${c.title}`}
              className={cn(BOTON, "shrink-0")}
            >
              {ES_ESTE}
            </button>
          </div>
        );
      })}
      <p className="rounded-lg bg-[#fff7e5] px-2.5 py-2 text-[13px] text-[#995405]">{deOtroLado ? AVISO_SIN_DESCUENTO : AVISO_DESCUENTO}</p>
      {otras.map((c) => (
        <button
          key={c.id}
          type="button"
          disabled={desactivado || apagada(c)}
          onClick={() => onElegir(c)}
          className={BOTON}
        >
          {c.title}
        </button>
      ))}
    </div>
  );
}

function Dato({ fila, gris, q }: { fila: FilaDeTarjeta; gris?: boolean; q: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs text-[#737373]">{fila.rotulo}</span>
      <span className={cn("text-sm font-medium", gris ? "text-[#737373]" : "text-[#272727]")}>
        <Texto texto={fila.valor} q={q} />
      </span>
      {fila.ayuda ? <span className="text-xs text-[#737373]">{fila.ayuda}</span> : null}
    </div>
  );
}

// THE SALE CARD (frames V1 to V4). Open: every row of V1, what is missing, «Guardar venta» and
// «Descartar». Replaced by a correction: grey, «Versión anterior», one row, no buttons (V2), so the
// old version cannot be saved. Saved: three rows and «Guardada · 3:42 p. m.», no buttons (V4).
// NOT IN ANY FRAME: the list of what is missing and the warnings (V1 draws a sale with nothing
// missing), and the grey «Descartada».
function TarjetaDeVenta({
  turno,
  vista,
  q,
  ocupada,
  desactivado,
  onGuardar,
  onDescartar,
  onElegir,
  apagada,
}: {
  apagada: (c: Opcion) => boolean;
  turno: Turno;
  vista: VistaTarjeta;
  q: string;
  ocupada: boolean;
  desactivado: boolean;
  onGuardar: () => void;
  onDescartar: () => void;
  onElegir: (o: Opcion) => void;
}) {
  const resumen = filasDelResumen(turno.body);
  if (vista.estado === "anterior" || vista.estado === "descartada") {
    const venta = resumen.filter((f) => f.rotulo === "Venta" || f.rotulo === "Pago" || f.rotulo === "Pagos" || f.rotulo === "Fiado a");
    const valor = venta.map((f) => (f.rotulo === "Fiado a" ? `Fiado a ${f.valor}` : f.valor)).join(" · ");
    return (
      <div className="flex flex-col gap-2.5 rounded-xl border border-[#e5e5e5] bg-[#f6f6f6] p-3">
        <p className="text-base font-semibold text-[#737373]">{vista.estado === "anterior" ? TARJETA_ANTERIOR : TARJETA_DESCARTADA}</p>
        {valor ? <Dato fila={{ rotulo: "Venta", valor }} gris q={q} /> : null}
      </div>
    );
  }
  if (vista.estado === "guardada" || !vista.abierta) {
    const filas = resumen.filter((f) => ["Venta", "Pago", "Pagos", "Fiado a", "Apartado para", "Ganancia"].includes(f.rotulo));
    const deApartado = resumen.some((f) => f.rotulo === "Apartado para");
    return (
      <div className="flex flex-col gap-2.5 rounded-xl border border-[#e5e5e5] bg-white p-3">
        <p className="text-base font-semibold text-[#272727]">{deApartado ? TARJETA_TITULO_APARTADO : TARJETA_TITULO}</p>
        {filas.map((f) => (
          <Dato key={f.rotulo} fila={f} q={q} />
        ))}
        {vista.estado === "guardada" ? (
          <span className="w-fit rounded-full bg-[#f6f6f6] px-2.5 py-1 text-xs font-medium text-[#272727]">
            Guardada{vista.hora ? ` · ${vista.hora}` : ""}
          </span>
        ) : null}
      </div>
    );
  }
  const a = vista.abierta;
  // V9 (frame `2874:43090`): what he owes the colleague is asked in its own yellow notice, with its
  // two answers inside it, not in the grey list.
  const deuda = turno.choices?.some((c) => c.id.startsWith("deuda:")) ? a.faltan.find((x) => x.startsWith("¿Ya le pagaste")) : undefined;
  // V10 (frames `2874:43155`, `2875:43818`): a capture short of the price at the rate, asked in the
  // same yellow notice, with its answers (and V10b's rate field) inside it.
  const cobro = turno.choices?.some((c) => c.id.startsWith("bcv:"))
    ? a.faltan.find((x) => /no cubre el precio|^¿A qué tasa cobraste\?|^La tasa .* lejos|^¿A cuál producto le rebajaste|^Te dio .* y el total es .*¿Qué pasó\?$/.test(x))
    : undefined;
  const aviso = deuda ?? cobro;
  const lista = [...a.faltan, ...a.avisos].filter((x) => x !== aviso);
  // V13 (frame `2874:43312`): one of a message's sales, «Venta 1 de 2» with the frame's three rows
  // (Venta, Pago, Cliente) and no «Para corregir algo» line. «Descartar» stays although the frame
  // draws only «Guardar venta» (CLAUDE.md: a frame that omits a function is not an order to remove it).
  const lote = a.lote;
  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-[#e5e5e5] bg-white p-3">
      <p className="text-base font-semibold text-[#272727]">{lote ? ventaDeLote(lote.n, lote.de) : a.apartado ? TARJETA_TITULO_APARTADO : TARJETA_TITULO}</p>
      {(lote ? lote.filas : a.filas).map((f) => (
        <Dato key={f.rotulo} fila={f} q={q} />
      ))}
      {lista.length ? (
        <ul className="flex flex-col gap-1 rounded-lg bg-[#f6f6f6] px-2.5 py-2 text-[13px] text-[#272727]">
          {lista.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      ) : null}
      {aviso ? (
        <div className="flex flex-col gap-2 rounded-lg bg-[#fff7e5] px-2.5 py-2">
          <p className="text-[13px] font-medium text-[#995405]">{aviso}</p>
          {turno.choices!.some((c) => c.campo) ? (
            turno.choices!.map((c) =>
              c.campo ? (
                <CampoDeTasa key={c.id} opcion={c} campo={c.campo} onElegir={onElegir} desactivado={desactivado || !!apagada(c)} />
              ) : null,
            )
          ) : (
            <Opciones opciones={turno.choices!} onElegir={onElegir} desactivado={desactivado} apagada={apagada} />
          )}
        </div>
      ) : turno.choices?.length ? (
        <Opciones opciones={turno.choices} onElegir={onElegir} desactivado={desactivado} apagada={apagada} />
      ) : null}
      {lote ? null : <p className="text-xs text-[#737373]">{TARJETA_CORREGIR}</p>}
      {a.sinGuardar ? null : (
        <button
          type="button"
          onClick={onGuardar}
          disabled={!a.listo || ocupada || desactivado}
          className={cn(BOTON, "flex w-full items-center justify-center gap-2")}
        >
          {ocupada ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
          {a.apartado ? GUARDAR_APARTADO : GUARDAR_VENTA}
        </button>
      )}
      <button type="button" onClick={onDescartar} disabled={ocupada || desactivado} className={cn(BOTON, "w-full")}>
        {DESCARTAR}
      </button>
    </div>
  );
}

// V18, frame `2874:43510`: the card that cancels a saved sale. Its rows come in the turn's text
// («Venta: …», «Pagos: …», «Aviso: …»), so an old turn draws the same after a reload. The red
// button is the only way to cancel: the frame's note, «un mensaje solo nunca borra nada». A fiado
// with abonos asks about them first («Pregunta en la tarjeta», owner's decision of 2026-12-31), its
// two answers in the same yellow notice; the red button comes with the answer.
function TarjetaDeAnular({
  turno,
  q,
  onElegir,
  desactivado,
  apagada,
}: {
  turno: Turno;
  q: string;
  onElegir: (o: Opcion) => void;
  desactivado: boolean;
  apagada: (c: Opcion) => boolean;
}) {
  const lineas = turno.body.split("\n");
  const filas = filasDelResumen(turno.body).filter((f) => f.rotulo !== "Aviso");
  const aviso = filasDelResumen(turno.body).find((f) => f.rotulo === "Aviso")?.valor ?? null;
  const pregunta = lineas.find((l) => l.startsWith("¿Y el abono")) ?? null;
  const opciones = turno.choices ?? [];
  const anular = opciones.find((c) => /:si:/.test(c.id));
  const no = opciones.find((c) => /:no(:|$)/.test(c.id));
  const abono = opciones.filter((c) => /:abono:/.test(c.id));
  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-[#e5e5e5] bg-white p-3">
      <p className="text-base font-semibold text-[#272727]">{lineas[0]}</p>
      {filas.map((f) => (
        <Dato key={f.rotulo} fila={f} q={q} />
      ))}
      {aviso ? (
        <div className="flex flex-col gap-2 rounded-lg bg-[#fff7e5] px-2.5 py-2">
          <p className="text-[13px] leading-[18px] text-[#995405]">
            <Texto texto={aviso} q={q} />
          </p>
          {pregunta ? <p className="text-[13px] font-medium leading-[18px] text-[#995405]">{pregunta}</p> : null}
          {abono.length ? <Opciones opciones={abono} onElegir={onElegir} desactivado={desactivado} apagada={apagada} /> : null}
        </div>
      ) : null}
      {anular ? (
        <button
          type="button"
          onClick={() => onElegir(anular)}
          disabled={desactivado || apagada(anular)}
          className="w-full rounded-lg bg-[#bf1a1a] py-2.5 text-base font-semibold text-white disabled:opacity-50"
        >
          {anular.title}
        </button>
      ) : null}
      {no ? (
        <button
          type="button"
          onClick={() => onElegir(no)}
          disabled={desactivado || apagada(no)}
          className="w-full py-1 text-sm font-medium text-[#272727] disabled:opacity-50"
        >
          {no.title}
        </button>
      ) : null}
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
              className={BOTON}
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

// The Ayuda of sevenz.site in the chat's sheet (owner's rule of 2026-12-30): the same frame as the
// screens' sheet (`hoja-del-chat.tsx`). Sandboxed without top navigation or popups, so a link inside
// the Ayuda stays in the sheet and never takes the shopkeeper out of the chat.
function HojaDeAyuda({ url, onCerrar }: { url: string; onCerrar: () => void }) {
  return (
    <div className="fixed inset-0 z-[45] flex flex-col justify-end bg-black/40" onClick={(e) => e.target === e.currentTarget && onCerrar()}>
      <div role="dialog" aria-modal="true" aria-label="Ayuda de Sevenz" className="relative flex h-[92svh] w-full flex-col overflow-hidden rounded-t-xl bg-background shadow-xl md:mx-auto md:max-w-2xl">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-2">
          <span aria-hidden className="mx-auto h-1 w-10 rounded-full bg-muted-foreground/30" />
          <button
            type="button"
            onClick={onCerrar}
            aria-label="Cerrar y volver al chat"
            className="absolute right-2 top-1 inline-flex size-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
          >
            <X className="size-5" />
          </button>
        </div>
        <iframe src={url} title="Ayuda de Sevenz" sandbox="allow-scripts allow-same-origin" className="min-h-0 w-full flex-1 border-0" />
      </div>
    </div>
  );
}
