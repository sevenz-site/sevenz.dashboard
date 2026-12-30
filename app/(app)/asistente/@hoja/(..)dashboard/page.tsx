import Page from "@/app/(app)/dashboard/page";
import { HojaDelChat } from "@/components/dashboard/hoja-del-chat";

// `/dashboard` opened from the assistant: over the chat, in its sheet. See `app/(app)/asistente/layout.tsx`.
export default function EnLaHojaDelChat(props: React.ComponentProps<typeof Page>) {
  return (
    <HojaDelChat>
      <Page {...props} />
    </HojaDelChat>
  );
}
