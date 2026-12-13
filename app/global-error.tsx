"use client";

import { Geist } from "next/font/google";
import { AppErrorScreen } from "@/components/app-error-screen";
import "./globals.css";

// THE LAST RESORT (2026-12-09): an error in app/layout.tsx itself, which app/error.tsx cannot
// catch because an error.tsx never wraps the layout of its own segment. This file replaces the
// root layout while it shows, so it brings its own <html>, <body>, styles and font, per Next's
// docs. Same screen as the other two boundaries: components/app-error-screen.tsx.
//
// Only the sans font: the screen has no figures that need Geist Mono.
const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <html lang="es" className={`${geistSans.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col bg-background text-foreground">
        <title>Sevenz</title>
        <main className="flex flex-1 flex-col justify-center p-4">
          <div className="mx-auto w-full max-w-sm">
            <AppErrorScreen error={error} retry={retry} />
          </div>
        </main>
      </body>
    </html>
  );
}
