"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Profile } from "@/types/api";

export function useMe(enabled = true) {
  return useQuery({
    queryKey: ["me"],
    queryFn: () => api<Profile>("/me"),
    enabled,
    staleTime: 60_000,
  });
}
