"use client";

import { CheckCircle, DotsThree, EnvelopeSimple, PencilSimple, Prohibit, UserPlus } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { AppShell, PageBody } from "@/components/shell/app-shell";
import { useRegisterCommands } from "@/components/shell/commands";
import { Button, IconButton } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { ContextMenu, Dropdown, type MenuItem } from "@/components/ui/menus";
import { Spinner } from "@/components/ui/spinner";
import { Status } from "@/components/ui/status";
import { Table, Td, Th } from "@/components/ui/table";
import { Empty, Tile, TileHeader } from "@/components/ui/tile";
import { toast } from "@/components/ui/toast";
import { ApiError, api, newIdempotencyKey } from "@/lib/api";
import { fmtDate, fmtDateTime } from "@/lib/format";
import type { StaffMember } from "@/types/api";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function ReviewerDialog({ open, editing, onClose }: { open: boolean; editing: StaffMember | null; onClose: () => void }) {
  const qc = useQueryClient();
  const formId = useId();
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");
  const [email, setEmail] = useState("");
  const [key, setKey] = useState(newIdempotencyKey);
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (open) {
      setFirst(editing?.first_name ?? "");
      setLast(editing?.last_name ?? "");
      setEmail(editing?.email ?? "");
      setKey(newIdempotencyKey());
      setTouched(false);
    }
  }, [open, editing]);

  const errors = {
    first: first.trim() ? null : "Enter a first name.",
    last: last.trim() ? null : "Enter a last name.",
    email: editing || EMAIL_RE.test(email.trim()) ? null : "Enter a valid email address.",
  };
  const valid = !errors.first && !errors.last && !errors.email;

  const save = useMutation({
    mutationFn: async () => {
      if (editing) {
        return api<StaffMember>(`/admin/reviewers/${editing.id}`, { method: "PATCH", body: { first_name: first.trim(), last_name: last.trim() }, idempotencyKey: key });
      }
      const res = await api<{ reviewer: StaffMember; email_sent: boolean }>("/admin/reviewers", {
        method: "POST",
        body: { first_name: first.trim(), last_name: last.trim(), email: email.trim() },
        idempotencyKey: key,
      });
      return res;
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ["admin-reviewers"] });
      qc.invalidateQueries({ queryKey: ["admin-overview"] });
      if (editing) toast.success("Reviewer updated");
      else if ("email_sent" in res && !res.email_sent) toast.info("Reviewer created", "The invitation email could not be sent. Use Resend invitation.");
      else toast.success("Invitation sent", `${email.trim()} can sign in after confirming their email.`);
      onClose();
    },
    onError: (e) => toast.error(editing ? "The reviewer was not updated" : "The reviewer was not created", (e as ApiError).message),
  });

  const submit = () => {
    setTouched(true);
    if (valid) save.mutate();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={editing ? "Edit reviewer" : "Invite a reviewer"}
      description={editing ? undefined : "They receive an email to confirm the account, then sign in with a one-time code."}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form={formId} loading={save.isPending}>
            {editing ? "Save changes" : "Send invitation"}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="First name" error={touched ? errors.first : null}>
            {(p) => <Input {...p} value={first} onChange={(e) => setFirst(e.target.value)} autoComplete="given-name" maxLength={120} />}
          </Field>
          <Field label="Last name" error={touched ? errors.last : null}>
            {(p) => <Input {...p} value={last} onChange={(e) => setLast(e.target.value)} autoComplete="family-name" maxLength={120} />}
          </Field>
        </div>
        <Field label="Email" error={touched ? errors.email : null} hint={editing ? "The email cannot be changed." : undefined}>
          {(p) => <Input {...p} type="email" value={email} onChange={(e) => setEmail(e.target.value)} disabled={!!editing} autoComplete="email" />}
        </Field>
      </form>
    </Dialog>
  );
}

export function ReviewersView() {
  const qc = useQueryClient();
  const [dialog, setDialog] = useState<{ open: boolean; editing: StaffMember | null }>({ open: false, editing: null });
  const q = useQuery({ queryKey: ["admin-reviewers"], queryFn: () => api<StaffMember[]>("/admin/reviewers") });

  const setActive = useMutation({
    mutationFn: (v: { r: StaffMember; active: boolean }) => api<StaffMember>(`/admin/reviewers/${v.r.id}`, { method: "PATCH", body: { active: v.active } }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["admin-reviewers"] });
      qc.invalidateQueries({ queryKey: ["admin-overview"] });
      toast.success(r.active ? "Reviewer reactivated" : "Reviewer deactivated", r.active ? `${r.email} can sign in again.` : `${r.email} can no longer sign in.`);
    },
    onError: (e) => toast.error("The change was not saved", (e as ApiError).message),
  });
  const resend = useMutation({
    mutationFn: (r: StaffMember) => api(`/admin/reviewers/${r.id}/resend`, { method: "POST" }),
    onSuccess: (_, r) => toast.success("Invitation sent again", r.email),
    onError: (e) => toast.error("The invitation was not sent", (e as ApiError).message),
  });

  useRegisterCommands("admin-reviewers", [{ id: "invite", label: "Invite a reviewer", group: "Reviewers", run: () => setDialog({ open: true, editing: null }) }]);

  const itemsFor = (r: StaffMember): MenuItem[] => [
    { label: "Edit name", icon: <PencilSimple size={14} />, onSelect: () => setDialog({ open: true, editing: r }) },
    { label: "Resend invitation", icon: <EnvelopeSimple size={14} />, onSelect: () => resend.mutate(r), disabled: !r.active },
    r.active
      ? { label: "Deactivate", icon: <Prohibit size={14} />, danger: true, onSelect: () => setActive.mutate({ r, active: false }) }
      : { label: "Reactivate", icon: <CheckCircle size={14} />, onSelect: () => setActive.mutate({ r, active: true }) },
  ];

  return (
    <AppShell
      role="admin"
      title="Reviewers"
      actions={
        <Button variant="primary" size="sm" icon={<UserPlus size={14} aria-hidden />} onClick={() => setDialog({ open: true, editing: null })}>
          Invite reviewer
        </Button>
      }
    >
      <PageBody>
        <Tile>
          <TileHeader title="Reviewer accounts" as="h2" meta={q.data ? `${q.data.filter((r) => r.active).length} active` : undefined} />
          {q.isPending ? (
            <div className="flex justify-center py-12">
              <Spinner size={20} />
            </div>
          ) : q.isError ? (
            <Empty title="Reviewers could not be loaded" body={(q.error as ApiError).message} action={<Button onClick={() => q.refetch()}>Try again</Button>} />
          ) : q.data.length ? (
            <Table label="Reviewers">
              <thead>
                <tr>
                  <Th>Name</Th>
                  <Th>Email</Th>
                  <Th>Status</Th>
                  <Th>Last invitation</Th>
                  <Th>Created</Th>
                  <Th>
                    <span className="sr-only">Actions</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {q.data.map((r) => (
                  <ContextMenu key={r.id} items={itemsFor(r)} label={`Actions for ${r.first_name} ${r.last_name}`}>
                    <tr className="transition-tone hover:bg-surface-3">
                      <Td>
                        {r.first_name} {r.last_name}
                      </Td>
                      <Td className="text-fg-muted">{r.email}</Td>
                      <Td>
                        <Status tone={r.active ? "pass" : "neutral"}>{r.active ? "Active" : "Deactivated"}</Status>
                      </Td>
                      <Td className="text-fg-muted">{fmtDateTime(r.last_email_sent_at)}</Td>
                      <Td className="text-fg-muted">{fmtDate(r.created_at)}</Td>
                      <Td className="text-right">
                        <Dropdown
                          trigger={
                            <IconButton label={`Actions for ${r.first_name} ${r.last_name}`} size="sm">
                              <DotsThree size={16} />
                            </IconButton>
                          }
                          groups={[{ items: itemsFor(r) }]}
                        />
                      </Td>
                    </tr>
                  </ContextMenu>
                ))}
              </tbody>
            </Table>
          ) : (
            <Empty
              title="No reviewers yet"
              body="Invite reviewers to score candidates and export results."
              action={
                <Button variant="primary" onClick={() => setDialog({ open: true, editing: null })}>
                  Invite reviewer
                </Button>
              }
            />
          )}
        </Tile>
      </PageBody>
      <ReviewerDialog open={dialog.open} editing={dialog.editing} onClose={() => setDialog({ open: false, editing: null })} />
    </AppShell>
  );
}
