"use client";

import Link from "next/link";
import { useEffect } from "react";

export default function RouteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <main id="main" className="mx-auto flex min-h-dvh max-w-form flex-col justify-center gap-3 px-6">
      <h1 className="text-2xl">This page stopped working</h1>
      <p className="text-base text-fg-muted">
        Something went wrong while showing this page. If you are taking a test, your code is kept on this device and autosaved to the server, and the timer keeps running. Try again to reload
        the page.
      </p>
      {error.digest ? <p className="num text-sm text-fg-muted">Reference {error.digest}</p> : null}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={reset}
          className="tap inline-flex h-control items-center rounded-control bg-accent px-3 text-base font-medium text-accent-fg transition-tone hover:bg-accent-hover hover:shadow-inset-hi-strong"
        >
          Try again
        </button>
        <Link
          href="/"
          className="tap inline-flex h-control items-center rounded-control border border-line bg-surface-3 px-3 text-base text-fg transition-tone hover:bg-surface-4 hover:shadow-inset-hi"
        >
          Go to dashboard
        </Link>
      </div>
    </main>
  );
}
