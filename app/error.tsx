"use client";

import { AppErrorScreen } from "@/components/app-error-screen";

// THE ERROR SCREEN FOR EVERY PAGE OUTSIDE THE OWNER'S SCREENS (2026-12-09): sign-in, sign-up,
// the customer's /s/ and /c/ links, and an error in app/(app)/layout.tsx itself. Until this
// file they fell through to Next's default page, in English. That is how the owner met it,
// on the sign-in screen of the store app: «This page couldn't load». The screen and its two
// cases are in components/app-error-screen.tsx.
//
// Centred in a phone-width column, the width the sign-in card uses, so on a computer it does
// not stretch across the window.
export default function RootError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <main className="flex flex-1 flex-col justify-center p-4">
      <div className="mx-auto w-full max-w-sm">
        <AppErrorScreen error={error} retry={retry} />
      </div>
    </main>
  );
}
