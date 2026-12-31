import Page from "@/app/(app)/apartados/[id]/abonos/[paymentId]/page";
import { HojaDelChat } from "@/components/dashboard/hoja-del-chat";

// An abono of a layaway, reached from the layaway opened in the chat's sheet (V17): it stays in the
// sheet (CLAUDE.md, «TODO LO QUE EL ASISTENTE ABRE SE ABRE EN UNA HOJA DENTRO DEL CHAT»).
export default function EnLaHojaDelChat(props: React.ComponentProps<typeof Page>) {
  return (
    <HojaDelChat>
      <Page {...props} />
    </HojaDelChat>
  );
}
