"use client";

import { CaretDown, CaretUp } from "@phosphor-icons/react";
import type { ReactNode, ThHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

export function Table({ children, className, label }: { children: ReactNode; className?: string; label: string }) {
  return (
    <div className={cn("scroll-area", className)}>
      <table className="w-full border-collapse text-left text-base" aria-label={label}>
        {children}
      </table>
    </div>
  );
}

export function Th({ children, className, ...rest }: ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      scope="col"
      className={cn("sticky top-0 z-10 h-row border-b border-line bg-surface-2 px-3 text-sm font-medium text-fg-muted", className)}
      {...rest}
    >
      {children}
    </th>
  );
}

export function SortTh<K extends string>({
  label,
  sortKey,
  sort,
  onSort,
  align = "left",
}: {
  label: string;
  sortKey: K;
  sort: { key: K; dir: "asc" | "desc" };
  onSort: (key: K) => void;
  align?: "left" | "right";
}) {
  const active = sort.key === sortKey;
  return (
    <Th aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"} className={align === "right" ? "text-right" : undefined}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={cn(
          "tap inline-flex items-center gap-1 rounded-control px-1 transition-tone hover:bg-surface-4 hover:text-fg hover:shadow-inset-hi",
          active && "text-fg",
        )}
      >
        {label}
        {active ? sort.dir === "asc" ? <CaretUp size={12} /> : <CaretDown size={12} /> : null}
      </button>
    </Th>
  );
}

export function Td({ children, className, numeric }: { children: ReactNode; className?: string; numeric?: boolean }) {
  return <td className={cn("h-row border-b border-line px-3 text-fg", numeric && "num text-right", className)}>{children}</td>;
}

export function useSorted<T, K extends string>(rows: T[], sort: { key: K; dir: "asc" | "desc" }, get: (row: T, key: K) => string | number | null) {
  return [...rows].sort((a, b) => {
    const va = get(a, sort.key);
    const vb = get(b, sort.key);
    if (va === vb) return 0;
    if (va === null) return 1;
    if (vb === null) return -1;
    const cmp = va < vb ? -1 : 1;
    return sort.dir === "asc" ? cmp : -cmp;
  });
}
