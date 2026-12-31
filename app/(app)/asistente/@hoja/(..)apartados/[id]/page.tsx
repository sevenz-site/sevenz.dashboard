import Page from "@/app/(app)/apartados/[id]/page";
import { HojaDelChat } from "@/components/dashboard/hoja-del-chat";

// `/apartados/[id]` opened from the assistant (V17, «Ver apartado» under «Apartado guardado.»):
// over the chat, in its sheet. See `app/(app)/asistente/layout.tsx`. `apartados` has no layout of
// its own, so nothing else goes with it.
export default function EnLaHojaDelChat(props: React.ComponentProps<typeof Page>) {
  return (
    <HojaDelChat>
      <Page {...props} />
    </HojaDelChat>
  );
}
