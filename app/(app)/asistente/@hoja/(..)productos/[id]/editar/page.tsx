import Page from "@/app/(app)/productos/[id]/editar/page";
import { HojaDelChat } from "@/components/dashboard/hoja-del-chat";
import Layout from "@/app/(app)/productos/[id]/editar/layout";

// `/productos/[id]/editar` opened from the assistant: over the chat, in its sheet. See `app/(app)/asistente/layout.tsx`.
// Its own layout goes with it (the paused-account screen): an intercepted page does not get the
// layout of the route it stands for.
export default function EnLaHojaDelChat(props: React.ComponentProps<typeof Page>) {
  return (
    <HojaDelChat>
      <Layout><Page {...props} /></Layout>
    </HojaDelChat>
  );
}
