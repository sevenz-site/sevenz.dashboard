import Page from "@/app/(app)/apartados/page";
import { HojaDelChat } from "@/components/dashboard/hoja-del-chat";

// `/apartados` opened from the assistant: over the chat, in its sheet. See `app/(app)/asistente/layout.tsx`.
export default function EnLaHojaDelChat() {
  return (
    <HojaDelChat>
      <Page />
    </HojaDelChat>
  );
}
