"use client";

import Link, { type LinkProps } from "next/link";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { useTransitionNavigate } from "@/lib/view-transition";

type Props = LinkProps & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, keyof LinkProps> & { children: ReactNode };

/** next/link that runs the navigation inside a view transition. Modified clicks keep default behavior. */
export function TransitionLink({ href, children, onClick, replace, scroll, ...rest }: Props) {
  const navigate = useTransitionNavigate();
  return (
    <Link
      href={href}
      replace={replace}
      scroll={scroll}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        if (rest.target && rest.target !== "_self") return;
        e.preventDefault();
        navigate(typeof href === "string" ? href : href.toString(), { replace, scroll: scroll ?? undefined });
      }}
      {...rest}
    >
      {children}
    </Link>
  );
}
