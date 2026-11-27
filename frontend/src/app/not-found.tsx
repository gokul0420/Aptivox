import Link from "next/link";

export default function NotFound() {
  return (
    <main id="main" className="mx-auto flex min-h-dvh max-w-form flex-col justify-center gap-3 px-6">
      <p className="num text-sm text-fg-muted">404</p>
      <h1 className="text-2xl">This page does not exist</h1>
      <p className="text-base text-fg-muted">Check the address, or go back to your dashboard.</p>
      <Link
        href="/"
        className="tap inline-flex h-control w-fit items-center rounded-control border border-line bg-surface-3 px-3 text-base text-fg transition-tone hover:bg-surface-4 hover:shadow-inset-hi"
      >
        Go to dashboard
      </Link>
    </main>
  );
}
