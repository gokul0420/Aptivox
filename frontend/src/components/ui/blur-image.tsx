"use client";

import { decode } from "blurhash";
import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { initials } from "@/lib/format";
import { spring } from "@/lib/motion";

function BlurCanvas({ hash, className }: { hash: string; className?: string }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    try {
      const w = 32;
      const h = 32;
      const pixels = decode(hash, w, h);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const img = ctx.createImageData(w, h);
      img.data.set(pixels);
      ctx.putImageData(img, 0, 0);
    } catch {
      /* invalid hash, leave the surface color */
    }
  }, [hash]);
  return <canvas ref={ref} width={32} height={32} className={cn("h-full w-full", className)} aria-hidden />;
}

/** Image with a BlurHash placeholder that stays until the real image has decoded. */
export function BlurImage({
  src,
  hash,
  alt,
  className,
}: {
  src: string | null | undefined;
  hash: string | null | undefined;
  alt: string;
  className?: string;
}) {
  const [loaded, setLoaded] = useState(false);
  return (
    <div className={cn("relative overflow-hidden bg-surface-4", className)}>
      {hash ? <BlurCanvas hash={hash} className="absolute inset-0" /> : null}
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <motion.img
          src={src}
          alt={alt}
          className="absolute inset-0 h-full w-full object-cover"
          initial={false}
          animate={{ opacity: loaded ? 1 : 0 }}
          transition={spring.soft}
          onLoad={() => setLoaded(true)}
        />
      ) : null}
    </div>
  );
}

export function Avatar({
  first,
  last,
  src,
  hash,
  size = 32,
}: {
  first?: string | null;
  last?: string | null;
  src?: string | null;
  hash?: string | null;
  size?: 24 | 32 | 44;
}) {
  const dim = size === 24 ? "h-6 w-6 text-xs" : size === 32 ? "h-8 w-8 text-sm" : "h-tap w-tap text-base";
  if (src || hash) {
    return <BlurImage src={src} hash={hash} alt={`${first ?? ""} ${last ?? ""}`.trim()} className={cn("shrink-0 rounded-full", dim)} />;
  }
  return (
    <span
      className={cn("inline-flex shrink-0 items-center justify-center rounded-full border border-line bg-surface-4 font-medium text-fg-muted", dim)}
      aria-hidden
    >
      {initials(first, last)}
    </span>
  );
}
