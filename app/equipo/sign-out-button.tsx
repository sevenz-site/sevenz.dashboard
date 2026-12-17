"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { logout } from "@/app/(app)/actions";

// «Cerrar sesión» of frames 9c and 10.
export function SignOutButton({ variant = "default" }: { variant?: "default" | "outline" }) {
  const [pending, setPending] = useState(false);
  return (
    <Button
      type="button"
      variant={variant}
      className="w-full"
      disabled={pending}
      onClick={async () => {
        setPending(true);
        await logout();
        window.location.assign("/login");
      }}
    >
      {pending ? "Cerrando…" : "Cerrar sesión"}
    </Button>
  );
}
