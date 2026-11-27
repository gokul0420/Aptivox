"use client";

import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Spinner } from "./spinner";

type Variant = "primary" | "secondary" | "ghost" | "danger";
type Size = "sm" | "md" | "lg";

const variants: Record<Variant, string> = {
  primary:
    "bg-accent text-accent-fg hover:bg-accent-hover hover:shadow-inset-hi-strong active:bg-accent-press disabled:bg-surface-4 disabled:text-fg-muted",
  secondary:
    "bg-surface-3 text-fg border border-line hover:bg-surface-4 hover:border-line-strong hover:shadow-inset-hi active:bg-surface-3",
  ghost: "bg-transparent text-fg-muted hover:bg-surface-3 hover:text-fg hover:shadow-inset-hi active:bg-surface-2",
  danger: "bg-surface-3 text-fail border border-line hover:bg-surface-4 hover:shadow-inset-hi active:bg-surface-3",
};

const sizes: Record<Size, string> = {
  sm: "h-control gap-1 px-2 text-sm",
  md: "h-control gap-2 px-3 text-base",
  lg: "h-tap gap-2 px-4 text-md",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
  iconRight?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "secondary", size = "md", loading, icon, iconRight, className, children, disabled, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        "tap inline-flex select-none items-center justify-center whitespace-nowrap rounded-control font-medium transition-tone duration-tone disabled:cursor-not-allowed",
        variants[variant],
        sizes[size],
        className,
      )}
      {...rest}
    >
      {loading ? <Spinner size={14} /> : icon}
      {children}
      {iconRight}
    </button>
  );
});

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  variant?: Variant;
  size?: "sm" | "md";
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, variant = "ghost", size = "md", className, children, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      className={cn(
        "tap inline-flex shrink-0 items-center justify-center rounded-control transition-tone duration-tone disabled:cursor-not-allowed disabled:text-fg-faint",
        variants[variant],
        size === "sm" ? "h-control w-control" : "h-tap w-tap",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
});
