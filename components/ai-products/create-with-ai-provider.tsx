"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { fileToResizedDataUrlForOcr } from "@/lib/image";
import type { CostChange } from "@/lib/products/cost-change";
import type { PackChoice } from "@/lib/products/pack";
import type { ReadCurrency } from "@/lib/products/ai-reading";
import type { ReadingResponse } from "@/app/api/extract-productos/route";

// «CREAR CON AI» KEEPS ITS PHOTOS AND WHAT WAS READ HERE, mounted in `app/(app)/layout.tsx`
// next to `ImportProvider`, for the same reason that one lives there: the owner leaves the
// list to finish each product in «Crear producto» and comes back, and a reading he waited
// up to a minute for cannot be thrown away by that trip. Owner's request of 2026-12-13: the
// upload and the result follow «Subir libreta».
//
// MEMORY ONLY. A full reload of the page loses the list (the products already created or
// added are saved, of course). «Subir libreta» keeps a draft in the database; this does
// not, and that gap is written in CT-195.

export type AiJobStatus = "queued" | "processing" | "done" | "error";

export type AiJob = {
  id: string;
  file: File;
  fileName: string;
  previewUrl: string;
  status: AiJobStatus;
  response: ReadingResponse | null;
  error: string | null;
};

export type LineOutcome =
  | { status: "created"; productId: string | null }
  | { status: "added"; productId: string; stock: number; productName: string; change: CostChange | null };

type Value = {
  jobs: AiJob[];
  isProcessing: boolean;
  outcomes: Record<string, LineOutcome>;
  // The line whose «Crear producto» is open, so the form knows what to fill in.
  pending: { jobId: string; lineId: string } | null;
  // Which half of the screen is open. Held here, not in the screen, because «Crear producto»
  // unmounts it: coming back from saving a line has to land on the list, not on the photos.
  showResults: boolean;
  setShowResults: (v: boolean) => void;
  // Where the upload's back arrow goes: the Catálogo, or «Crear producto» when it was entered from
  // its button. Held here because coming back from a saved line would lose it.
  backHref: string;
  setBackHref: (href: string) => void;
  // WHAT HE ANSWERED (owner's decisions of 2026-12-27): how each pack enters, by line, and the
  // currency of the costs, by invoice. Here and not in the screen, which «Crear producto» unmounts.
  packs: Record<string, PackChoice>;
  setPack: (lineId: string, choice: PackChoice) => void;
  costCurrency: Record<string, ReadCurrency>;
  setCostCurrency: (jobId: string, currency: ReadCurrency) => void;
  start: (files: File[]) => void;
  removeJob: (id: string) => void;
  clearJobs: () => void;
  setOutcome: (lineId: string, outcome: LineOutcome) => void;
  setPending: (p: { jobId: string; lineId: string } | null) => void;
};

// The same ceiling as «Subir libreta» per selection: each photo is one model call on a
// shared free quota.
export const MAX_AI_PHOTOS = 10;

const Context = createContext<Value | null>(null);

export function useCreateWithAi(): Value {
  const v = useContext(Context);
  if (!v) throw new Error("useCreateWithAi needs CreateWithAiProvider");
  return v;
}

function failureMessage(error: unknown): string {
  // A dropped connection reaches here as TypeError «Failed to fetch»: in English and
  // meaningless to the owner (the same reading as `ImportProvider`).
  if (error instanceof TypeError) {
    return "Se cortó la conexión mientras leíamos la foto. Puede ser tu internet, o que la lectura tardara demasiado. Inténtalo otra vez.";
  }
  if (error instanceof Error && error.message.trim()) return error.message;
  return "No pudimos leer la foto. Inténtalo otra vez.";
}

export function CreateWithAiProvider({ children }: { children: ReactNode }) {
  const [jobs, setJobs] = useState<AiJob[]>([]);
  const [outcomes, setOutcomes] = useState<Record<string, LineOutcome>>({});
  const [pending, setPending] = useState<{ jobId: string; lineId: string } | null>(null);
  const [packs, setPacks] = useState<Record<string, PackChoice>>({});
  const [costCurrency, setCurrencies] = useState<Record<string, ReadCurrency>>({});
  const [showResults, setShowResults] = useState(false);
  const [backHref, setBackHref] = useState("/productos");

  const updateJob = useCallback((id: string, patch: Partial<AiJob>) => {
    setJobs((prev) => prev.map((j) => (j.id === id ? { ...j, ...patch } : j)));
  }, []);

  const start = useCallback(
    (files: File[]) => {
      const selected = files.slice(0, MAX_AI_PHOTOS);
      if (selected.length === 0) return;
      if (files.length > selected.length) {
        toast.message(`Se leerán las primeras ${MAX_AI_PHOTOS} fotos.`);
      }
      const added: AiJob[] = selected.map((file) => ({
        id: crypto.randomUUID(),
        file,
        fileName: file.name,
        previewUrl: URL.createObjectURL(file),
        status: "queued",
        response: null,
        error: null,
      }));
      setJobs((prev) => [...prev, ...added]);

      // One photo at a time, like the libreta: the rate limiter spaces the calls anyway,
      // and in order the owner sees each photo finish where he expects it.
      void (async () => {
        for (const job of added) {
          updateJob(job.id, { status: "processing" });
          try {
            const image = await fileToResizedDataUrlForOcr(job.file);
            const res = await fetch("/api/extract-productos", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ image }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error ?? "No pudimos leer la foto.");
            updateJob(job.id, { status: "done", response: data as ReadingResponse });
          } catch (error) {
            console.error("extract-productos:", error);
            updateJob(job.id, { status: "error", error: failureMessage(error) });
          }
        }
        toast.success("Fotos leídas: revisa los productos antes de guardarlos.");
      })();
    },
    [updateJob],
  );

  const removeJob = useCallback((id: string) => {
    setJobs((prev) => {
      const gone = prev.find((j) => j.id === id);
      if (gone) URL.revokeObjectURL(gone.previewUrl);
      return prev.filter((j) => j.id !== id);
    });
  }, []);

  const clearJobs = useCallback(() => {
    setJobs((prev) => {
      prev.forEach((j) => URL.revokeObjectURL(j.previewUrl));
      return [];
    });
    setOutcomes({});
    setPacks({});
    setCurrencies({});
    setPending(null);
    setShowResults(false);
  }, []);

  const setOutcome = useCallback((lineId: string, outcome: LineOutcome) => {
    setOutcomes((prev) => ({ ...prev, [lineId]: outcome }));
  }, []);

  const setPack = useCallback((lineId: string, choice: PackChoice) => {
    setPacks((prev) => ({ ...prev, [lineId]: choice }));
  }, []);
  const setCostCurrency = useCallback((jobId: string, currency: ReadCurrency) => {
    setCurrencies((prev) => ({ ...prev, [jobId]: currency }));
  }, []);

  const isProcessing = jobs.some((j) => j.status === "queued" || j.status === "processing");

  return (
    <Context.Provider value={{ jobs, isProcessing, outcomes, pending, showResults, setShowResults, backHref, setBackHref, packs, setPack, costCurrency, setCostCurrency, start, removeJob, clearJobs, setOutcome, setPending }}>
      {children}
    </Context.Provider>
  );
}
