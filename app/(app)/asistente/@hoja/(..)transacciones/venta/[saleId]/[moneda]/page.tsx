import Page from "@/app/(app)/transacciones/venta/[saleId]/[moneda]/page";
import { HojaDelChat } from "@/components/dashboard/hoja-del-chat";
import { TransactionDetailTracker } from "@/components/dashboard/transaction-detail-tracker";

// `/transacciones/venta/[saleId]/[moneda]` opened from the assistant: over the chat, in its sheet. See `app/(app)/asistente/layout.tsx`.
// The tracker of `transacciones/layout.tsx` goes with it: an intercepted page does not get the
// layout of the route it stands for.
export default function EnLaHojaDelChat(props: React.ComponentProps<typeof Page>) {
  return (
    <HojaDelChat>
      <TransactionDetailTracker />
      <Page {...props} />
    </HojaDelChat>
  );
}
