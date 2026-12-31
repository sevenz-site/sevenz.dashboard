import Page from "@/app/(app)/notificaciones/page";
import { HojaDelChat } from "@/components/dashboard/hoja-del-chat";

// `/notificaciones` opened from the assistant (V18: «Ver notificaciones» after a sale is cancelled,
// where its «Restaurar» lives): over the chat, in its sheet. See `app/(app)/asistente/layout.tsx`.
export default function EnLaHojaDelChat() {
  return (
    <HojaDelChat>
      <Page />
    </HojaDelChat>
  );
}
