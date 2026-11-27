"use client";

import { MagnifyingGlass } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { AppShell, PageBody } from "@/components/shell/app-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Status } from "@/components/ui/status";
import { Table, Td, Th } from "@/components/ui/table";
import { Empty, Tile, TileHeader } from "@/components/ui/tile";
import { ApiError, api } from "@/lib/api";
import type { SafeSetting } from "@/types/api";

export function SettingsView() {
  const [query, setQuery] = useState("");
  const q = useQuery({ queryKey: ["admin-settings"], queryFn: () => api<{ settings: SafeSetting[] }>("/admin/settings") });
  const term = query.trim().toLowerCase();
  const rows = (q.data?.settings ?? []).filter((s) => !term || s.key.toLowerCase().includes(term) || (!s.secret && s.value.toLowerCase().includes(term)));

  return (
    <AppShell role="admin" title="Settings">
      <PageBody>
        <p className="max-w-prose text-base text-fg-muted">
          These values come from the backend <code className="font-mono text-sm text-fg">.env</code> file and are read-only here. Change the file and restart the services to apply new
          values. Secrets only show whether they are set.
        </p>
        <Tile>
          <TileHeader
            title="Environment"
            as="h2"
            meta={q.data ? `${rows.length} of ${q.data.settings.length}` : undefined}
            actions={
              <label className="relative">
                <span className="sr-only">Filter settings</span>
                <MagnifyingGlass size={14} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-muted" />
                <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter" className="w-sidebar pl-8" />
              </label>
            }
          />
          {q.isPending ? (
            <div className="flex justify-center py-12">
              <Spinner size={20} />
            </div>
          ) : q.isError ? (
            <Empty title="Settings could not be loaded" body={(q.error as ApiError).message} action={<Button onClick={() => q.refetch()}>Try again</Button>} />
          ) : rows.length ? (
            <Table label="Environment settings">
              <thead>
                <tr>
                  <Th>Variable</Th>
                  <Th>Value</Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => (
                  <tr key={s.key}>
                    <Td className="font-mono text-sm">{s.key}</Td>
                    <Td className="py-2">
                      {s.secret ? (
                        <Status tone={s.value === "set" ? "pass" : "neutral"}>{s.value === "set" ? "Set" : "Not set"}</Status>
                      ) : (
                        <span className="break-all font-mono text-sm text-fg-muted">{s.value === "" ? "Empty" : s.value}</span>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <Empty title="No settings match" />
          )}
        </Tile>
      </PageBody>
    </AppShell>
  );
}
