import Page from "@/app/(app)/clients/page";
import { HojaDelChat } from "@/components/dashboard/hoja-del-chat";

// `/clients` opened from the assistant: over the chat, in its sheet. See `app/(app)/asistente/layout.tsx`.
export default function EnLaHojaDelChat() {
  return (
    <HojaDelChat>
      <Page />
    </HojaDelChat>
  );
}
