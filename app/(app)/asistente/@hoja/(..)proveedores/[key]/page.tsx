import Page from "@/app/(app)/proveedores/[key]/page";
import { HojaDelChat } from "@/components/dashboard/hoja-del-chat";

// `/proveedores/[key]` opened from the assistant (V16, «Ver Leonardo en Proveedores»): over the chat,
// in its sheet. See `app/(app)/asistente/layout.tsx`.
export default function EnLaHojaDelChat(props: React.ComponentProps<typeof Page>) {
  return (
    <HojaDelChat>
      <Page {...props} />
    </HojaDelChat>
  );
}
