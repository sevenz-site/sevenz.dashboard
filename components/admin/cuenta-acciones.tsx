"use client";

import { useActionState, useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { Ban, CalendarClock, CreditCard, Gift, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  accionBloquear,
  accionCambiarPlan,
  accionDarDemo,
  accionDesbloquear,
  accionMarcarPrueba,
  accionRegistrarPago,
  type AccionState,
} from "@/app/admin/cuentas/actions";
import type { Cuenta } from "@/lib/admin/subscriptions";
import { isPaidPlan, planLabel, toOwnerPlan } from "@/lib/plans";
import {
  adjuntaComprobante,
  ComprobanteInput,
  useComprobante,
} from "@/components/admin/comprobante-input";

const inicial: AccionState = { error: null, ok: false };

// Los tres botones de una cuenta.
//
// EL ORDEN NO ES CASUAL: "Registrar pago" va el primero. Cuando la Fase 3
// traiga "Bloquear", el botón que cobra tiene que estar antes que el que
// castiga — el peor escenario de todo este sistema es bloquear a alguien que
// sí pagó, y el orden de los botones empuja al orden correcto de los actos.
export function CuentaAcciones({ cuenta }: { cuenta: Cuenta }) {
  return (
    <div className="flex flex-wrap gap-2">
      <RegistrarPago cuenta={cuenta} />
      <DarDemo cuenta={cuenta} />
      <CambiarPlan cuenta={cuenta} />
      {/* `motivo_de_bloqueo` and not `estado`: since migration 171 an
          expired trial is blocked before the daily cron writes 'bloqueada',
          and the button that unblocks it has to be there already. */}
      {cuenta.motivo_de_bloqueo ? (
        <Desbloquear cuenta={cuenta} />
      ) : (
        <Bloquear cuenta={cuenta} />
      )}
      <MarcarPrueba cuenta={cuenta} />
    </div>
  );
}

function Bloquear({ cuenta }: { cuenta: Cuenta }) {
  const formId = useId();
  const [state, formAction, pending] = useActionState(accionBloquear, inicial);
  const [comprobante, setComprobante] = useComprobante(state);

  return (
    <DialogoDeAccion
      titulo={`Bloquear a ${cuenta.business_name}`}
      descripcion="Deja de poder fiar, abonar, crear clientes y subir libretas. Sigue viendo lo que le deben y el enlace de sus clientes sigue funcionando."
      disparador={
        <Button type="button" variant="ghost" size="sm" className="text-muted-foreground hover:text-destructive">
          <Ban className="size-4" />
          Bloquear
        </Button>
      }
      state={state}
      pending={pending}
      formId={formId}
    >
      <form
        id={formId}
        action={(fd) => formAction(adjuntaComprobante(fd, comprobante))}
        className="flex flex-col gap-4"
      >
        <input type="hidden" name="owner_id" value={cuenta.owner_id} />
        <div className="flex flex-col gap-2">
          <Label htmlFor={`motivo-${formId}`}>Por qué lo bloqueas</Label>
          <Input
            id={`motivo-${formId}`}
            name="motivo"
            placeholder="No paga desde julio; avisado dos veces"
            required
          />
          <p className="text-xs text-muted-foreground">
            Obligatorio, y queda en el historial. El día que diga que sí pagó, esta nota es la
            respuesta. Él no la ve.
          </p>
        </div>
        <ComprobanteInput
          value={comprobante}
          onChange={setComprobante}
          ayuda="La conversación, el recordatorio que le mandaste, lo que respalde el bloqueo. El tendero no lo ve."
        />
        <p className="rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          Al tendero le saldrá: «Tu cuenta está pausada. Escríbenos por WhatsApp para reactivarla.»
          Sin el motivo.
        </p>
      </form>
    </DialogoDeAccion>
  );
}

function Desbloquear({ cuenta }: { cuenta: Cuenta }) {
  const formId = useId();
  const [state, formAction, pending] = useActionState(accionDesbloquear, inicial);

  return (
    <DialogoDeAccion
      titulo={`Reactivar a ${cuenta.business_name}`}
      descripcion="Vuelve a poder registrar transacciones. Queda como activa, no como demo."
      disparador={
        <Button type="button" variant="outline" size="sm">
          <Undo2 className="size-4" />
          Reactivar
        </Button>
      }
      state={state}
      pending={pending}
      formId={formId}
    >
      {/* Reactivar no lleva comprobante: no hay nada que probar. Lo que se
          respalda es cobrar y bloquear, no levantar un bloqueo. */}
      <form id={formId} action={formAction} className="flex flex-col gap-4">
        <input type="hidden" name="owner_id" value={cuenta.owner_id} />
        <div className="flex flex-col gap-2">
          <Label htmlFor={`motivo-re-${formId}`}>Nota (opcional)</Label>
          <Input id={`motivo-re-${formId}`} name="motivo" placeholder="Pagó lo pendiente" />
        </div>
        {/* Si volvía de una demo, no vuelve a demo: una prueba que se bloqueó y
            se reactiva ya no es una prueba. Si hay que darle más días, se le da
            una demo nueva y queda dicho en el historial. */}
        {cuenta.demo_termina_el ? (
          <p className="rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            Estaba en demo. Al reactivar queda como activa, no vuelve a la prueba. Si quieres darle
            más días, usa «Dar demo» después.
          </p>
        ) : null}
        {/* Migration 171: reactivating clears an EXPIRED paid period, or the
            rule would block the account again on the spot. Said here so it is
            not a surprise that «Pagado hasta» disappears. */}
        {cuenta.motivo_de_bloqueo === "pago_vencido" ? (
          <p className="rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            Su periodo pagado ya venció. Al reactivar queda activa sin fecha de pago, hasta que
            registres el siguiente pago.
          </p>
        ) : null}
      </form>
    </DialogoDeAccion>
  );
}

// Un diálogo con su formulario. Se cierra solo cuando la acción responde bien,
// y deja el error dentro cuando no — si se cerrara siempre, el error se iría
// con él.
export function DialogoDeAccion({
  titulo,
  descripcion,
  disparador,
  state,
  children,
  pending,
  formId,
  confirmar = "Confirmar",
  extra,
}: {
  titulo: string;
  descripcion?: string;
  disparador: React.ReactNode;
  // The word on the submit button, when «Confirmar» says less than the frame does.
  confirmar?: string;
  // A second button in the footer, next to the submit one.
  extra?: React.ReactNode;
  state: AccionState;
  children: React.ReactNode;
  pending: boolean;
  // ÚNICO por diálogo, y esto era un fallo de verdad. El botón de enviar vive
  // fuera del <form> —está en el pie del diálogo— así que los une el atributo
  // form="...". Con un id fijo, los 24 negocios × 3 diálogos daban 72
  // elementos con el MISMO id, y el navegador resuelve al primero del
  // documento: pulsar "Confirmar" en la fila 20 habría enviado el formulario
  // de la fila 1. Cambiarle el plan al negocio equivocado, en silencio.
  formId: string;
}) {
  const [open, setOpen] = useState(false);
  const [visto, setVisto] = useState(state);

  // El aviso no cabe en el dialogo: cuando llega, el dialogo ya se ha cerrado
  // porque la accion SI se hizo. El toast es lo unico que sobrevive a eso.
  useEffect(() => {
    if (state.ok && state.aviso) toast.warning(state.aviso);
  }, [state]);

  if (state !== visto) {
    setVisto(state);
    if (state.ok) setOpen(false);
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{disparador}</DialogTrigger>
      <DialogContent className="max-h-[90svh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{titulo}</DialogTitle>
          {descripcion ? <DialogDescription>{descripcion}</DialogDescription> : null}
        </DialogHeader>
        {children}
        {state.error ? <p className="text-xs text-destructive">{state.error}</p> : null}
        <DialogFooter>
          {extra}
          <Button type="submit" form={formId} disabled={pending}>
            {pending ? "Guardando…" : confirmar}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DarDemo({ cuenta }: { cuenta: Cuenta }) {
  const formId = useId();
  const [state, formAction, pending] = useActionState(accionDarDemo, inicial);
  const [comprobante, setComprobante] = useComprobante(state);
  // 60 días es el defecto acordado, pero se teclea: el trato real no cabe en
  // una lista de botones. Mismo razonamiento que "Otro plazo…" en el fiado.
  // 90 SINCE 2026-10-31: «3 meses gratis» is the trial every signup gets now
  // (migration 171), so a hand-given demo starts from the same length.
  const [dias, setDias] = useState("90");

  return (
    <DialogoDeAccion
      titulo={`Dar demo a ${cuenta.business_name}`}
      descripcion="Acceso completo durante los días que acuerden, y el precio que pagará después. Al vencer, la cuenta pasa sola a solo lectura (desde el 2026-10-31)."
      disparador={
        <Button type="button" variant="outline" size="sm">
          <Gift className="size-4" />
          Dar demo
        </Button>
      }
      state={state}
      pending={pending}
      formId={formId}
    >
      <form
        id={formId}
        action={(fd) => formAction(adjuntaComprobante(fd, comprobante))}
        className="flex flex-col gap-4"
      >
        <input type="hidden" name="owner_id" value={cuenta.owner_id} />
        <div className="flex flex-col gap-2">
          <Label htmlFor="dias">Días de demo</Label>
          <div className="flex flex-wrap gap-2">
            {["30", "60", "90"].map((d) => (
              <Button
                key={d}
                type="button"
                size="sm"
                variant={dias === d ? "default" : "outline"}
                className="rounded-full px-3.5"
                onClick={() => setDias(d)}
              >
                {d} días
              </Button>
            ))}
          </div>
          <Input
            id="dias"
            name="dias"
            type="number"
            min="1"
            max="365"
            inputMode="numeric"
            value={dias}
            onChange={(e) => setDias(e.target.value)}
            className="w-32"
          />
          <p className="text-xs text-muted-foreground">
            Termina al final de ese día, hora de Caracas. Se le empezaría a cobrar al día
            siguiente.
          </p>
        </div>
        {/* El precio se acuerda en la MISMA conversación que los días. Antes
            había que acordarse de abrir "Cambiar plan" semanas después, justo
            cuando ya nadie recuerda qué se dijo. */}
        <div className="flex flex-col gap-2">
          <Label htmlFor="precio-demo">Qué pagará al terminar (USD)</Label>
          <Input
            id="precio-demo"
            name="precio"
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            placeholder="19.50"
            defaultValue={cuenta.precio_pactado_usd ?? ""}
            className="w-32"
          />
          <p className="text-xs text-muted-foreground">
            Déjalo vacío si todavía no hablaron de precio. Vacío no es gratis — para eso está el
            plan Free.
          </p>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="periodicidad-demo">Cada cuánto pagará</Label>
          <Select name="periodicidad" defaultValue={cuenta.periodicidad ?? "mensual"}>
            <SelectTrigger id="periodicidad-demo" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="mensual">Mensual</SelectItem>
              <SelectItem value="trimestral">Trimestral</SelectItem>
              <SelectItem value="anual">Anual</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="notas-demo">Nota (opcional)</Label>
          <Input id="notas-demo" name="notas" placeholder="Con quién se acordó, qué se prometió…" />
        </div>
        <ComprobanteInput
          value={comprobante}
          onChange={setComprobante}
          ayuda="El acuerdo por escrito, si lo hay."
        />
      </form>
    </DialogoDeAccion>
  );
}

function CambiarPlan({ cuenta }: { cuenta: Cuenta }) {
  const formId = useId();
  const [state, formAction, pending] = useActionState(accionCambiarPlan, inicial);
  const [comprobante, setComprobante] = useComprobante(state);
  const [plan, setPlan] = useState<string>(toOwnerPlan(cuenta.plan_code));
  // Owner's rule of 2026-12-03: a change of plan, up or down, asks the price. So a new paid
  // plan starts with the field empty and required, instead of carrying over the price of the
  // plan the business is leaving. `accionCambiarPlan` checks the same thing on the server.
  const newPlan = plan !== toOwnerPlan(cuenta.plan_code);

  return (
    <DialogoDeAccion
      titulo={`Cambiar el plan de ${cuenta.business_name}`}
      descripcion="Free es un regalo: acceso indefinido, revocable cuando quieras. Pro y Max son de pago."
      disparador={
        <Button type="button" variant="outline" size="sm">
          <CalendarClock className="size-4" />
          Cambiar plan
        </Button>
      }
      state={state}
      pending={pending}
      formId={formId}
    >
      <form
        id={formId}
        action={(fd) => formAction(adjuntaComprobante(fd, comprobante))}
        className="flex flex-col gap-4"
      >
        <input type="hidden" name="owner_id" value={cuenta.owner_id} />
        <input type="hidden" name="plan" value={plan} />
        <div className="flex flex-col gap-2">
          <Label>Plan</Label>
          <div className="flex flex-wrap gap-2">
            {[
              { code: "free", label: "Free (regalo)" },
              { code: "pro", label: "Pro (de pago)" },
              // Max (migration 234, 2026-12-03): up to 5 photos per product. The
              // server copies the catalogue's limits into the subscription.
              { code: "max", label: "Max (de pago)" },
            ].map((p) => (
              <Button
                key={p.code}
                type="button"
                size="sm"
                variant={plan === p.code ? "default" : "outline"}
                className="rounded-full px-3.5"
                onClick={() => setPlan(p.code)}
              >
                {p.label}
              </Button>
            ))}
          </div>
        </div>

        {isPaidPlan(plan) ? (
          <>
            <div className="flex flex-col gap-2">
              <Label htmlFor="periodicidad">Cada cuánto paga</Label>
              <Select name="periodicidad" defaultValue={cuenta.periodicidad ?? "mensual"}>
                <SelectTrigger id="periodicidad" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="mensual">Mensual</SelectItem>
                  <SelectItem value="trimestral">Trimestral</SelectItem>
                  <SelectItem value="anual">Anual</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="precio">Precio pactado (USD)</Label>
              {/* Keyed by plan so going from one plan to another starts empty again: a price
                  typed for Pro is not Max's. */}
              <Input
                key={newPlan ? `new-${plan}` : "current"}
                id="precio"
                name="precio"
                type="number"
                min={newPlan ? "0.01" : "0"}
                step="0.01"
                inputMode="decimal"
                required={newPlan}
                placeholder={plan === "max" ? "29.50" : "19.50"}
                defaultValue={newPlan ? "" : (cuenta.precio_pactado_usd ?? "")}
                className="w-32"
              />
              <p className="text-xs text-muted-foreground">
                {newPlan
                  ? `Obligatorio al cambiar de plan: escribe lo que pagará este negocio en ${planLabel(plan)}.`
                  : "Vacío usa el del catálogo."}{" "}
                Lo que pongas aquí es lo que paga ESTE negocio, y no cambia si mañana subes el
                precio de {planLabel(plan)}.
              </p>
            </div>
          </>
        ) : null}

        <div className="flex flex-col gap-2">
          <Label htmlFor="notas-plan">Nota (opcional)</Label>
          <Input id="notas-plan" name="notas" placeholder="Por qué se le da este plan" />
        </div>
        <ComprobanteInput
          value={comprobante}
          onChange={setComprobante}
          ayuda="El acuerdo por escrito, si lo hay."
        />
      </form>
    </DialogoDeAccion>
  );
}

function RegistrarPago({ cuenta }: { cuenta: Cuenta }) {
  const formId = useId();
  const [state, formAction, pending] = useActionState(accionRegistrarPago, inicial);
  const [comprobante, setComprobante] = useComprobante(state);

  return (
    <DialogoDeAccion
      titulo={`Registrar un pago de ${cuenta.business_name}`}
      descripcion="Queda en el historial con la fecha, el monto y cómo pagó. La cuenta pasa a activa."
      disparador={
        <Button type="button" variant="outline" size="sm">
          <CreditCard className="size-4" />
          Registrar pago
        </Button>
      }
      state={state}
      pending={pending}
      formId={formId}
    >
      <form
        id={formId}
        action={(fd) => formAction(adjuntaComprobante(fd, comprobante))}
        className="flex flex-col gap-4"
      >
        <input type="hidden" name="owner_id" value={cuenta.owner_id} />
        <div className="flex flex-col gap-2">
          <Label htmlFor="monto">Monto (USD)</Label>
          <Input
            id="monto"
            name="monto"
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            placeholder="19.50"
            defaultValue={cuenta.precio_pactado_usd ?? ""}
            className="w-32"
            required
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="metodo">Cómo pagó</Label>
          <Select name="metodo" defaultValue="pago_movil">
            <SelectTrigger id="metodo" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="pago_movil">Pago Móvil</SelectItem>
              <SelectItem value="zelle">Zelle</SelectItem>
              <SelectItem value="transferencia">Transferencia</SelectItem>
              <SelectItem value="efectivo">Efectivo</SelectItem>
              <SelectItem value="otro">Otro</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="hasta">Cubre hasta</Label>
          <Input id="hasta" name="hasta" type="date" required />
          <p className="text-xs text-muted-foreground">
            Hasta el final de ese día, hora de Caracas. No se calcula solo: quién sabe hasta cuándo
            cubre este pago eres tú.
          </p>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="notas-pago">Nota (opcional)</Label>
          <Input id="notas-pago" name="notas" placeholder="Referencia, quién lo confirmó…" />
        </div>
        <ComprobanteInput
          value={comprobante}
          onChange={setComprobante}
          ayuda="La captura del Zelle o del Pago Móvil, o el PDF de la transferencia."
        />
      </form>
    </DialogoDeAccion>
  );
}

// TEST BUSINESS ON / OFF (migration 171). No dialog: it changes no money and
// no access, only whether the metrics count this business, and it is undone
// with the same button. It still goes to the history with your email.
function MarcarPrueba({ cuenta }: { cuenta: Cuenta }) {
  const [state, formAction, pending] = useActionState(accionMarcarPrueba, inicial);
  useEffect(() => {
    if (state.error) toast.error(state.error);
  }, [state]);
  return (
    <form action={formAction}>
      <input type="hidden" name="owner_id" value={cuenta.owner_id} />
      <input type="hidden" name="es_prueba" value={cuenta.es_prueba ? "0" : "1"} />
      <Button type="submit" variant="outline" size="sm" disabled={pending}>
        {cuenta.es_prueba ? "Quitar marca de prueba" : "Marcar como prueba"}
      </Button>
    </form>
  );
}
