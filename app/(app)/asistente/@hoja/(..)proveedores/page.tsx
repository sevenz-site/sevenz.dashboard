import Page from "@/app/(app)/proveedores/page";
import { HojaDelChat } from "@/components/dashboard/hoja-del-chat";

// `/proveedores` opened from the assistant: over the chat, in its sheet. See `app/(app)/asistente/layout.tsx`.
export default function EnLaHojaDelChat() {
  return (
    <HojaDelChat>
      <Page />
    </HojaDelChat>
  );
}
