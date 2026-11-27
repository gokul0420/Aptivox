"use client";

import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import "./globals.css";

export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body>
        <main id="main" className="mx-auto flex min-h-dvh max-w-form flex-col justify-center gap-3 px-6">
          <h1 className="text-2xl">The app could not load</h1>
          <p className="text-base text-fg-muted">Reload to try again. If you are taking a test, your code is kept on this device and autosaved to the server.</p>
          <button
            type="button"
            onClick={reset}
            className="tap inline-flex h-control w-fit items-center rounded-control bg-accent px-3 text-base font-medium text-accent-fg transition-tone hover:bg-accent-hover hover:shadow-inset-hi-strong"
          >
            Reload
          </button>
        </main>
      </body>
    </html>
  );
}
