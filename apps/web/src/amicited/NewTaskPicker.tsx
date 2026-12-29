import { Globe, SquarePen } from "lucide-react";
import { useState } from "react";
import { ProjectId } from "@t3tools/contracts";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { Domain } from "@amicited/cloud-client/domains";
import type { useDomains } from "../marketingDomains";
import { Button } from "../components/ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import {
  Command,
  CommandDialog,
  CommandDialogPopup,
  CommandInput,
  CommandItem,
  CommandList,
} from "../components/ui/command";
import { useSidebar } from "../components/ui/sidebar";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import { DomainLogo } from "./DomainLogo";

export function NewTaskPicker({
  domains,
  workspaceName,
  onAdd,
  onStarted,
}: {
  domains: ReturnType<typeof useDomains>;
  workspaceName: (domain: Domain) => string | undefined;
  onAdd: () => void;
  onStarted: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const newThread = useNewThreadHandler();
  const { isMobile, setOpenMobile } = useSidebar();
  const start = async (domain: Domain) => {
    if (!domains.environmentId || pending) return;
    setPending(true);
    setFailed(false);
    try {
      await newThread(scopeProjectRef(domains.environmentId, ProjectId.make(domain.projectId)));
      onStarted();
      setOpen(false);
      if (isMobile) setOpenMobile(false);
    } catch {
      setFailed(true);
    }
    setPending(false);
  };
  const search = query.trim().toLowerCase();
  const matches = open
    ? domains.rows.filter((domain) =>
        [domain.hostname, domain.brand, workspaceName(domain)].some((value) =>
          value?.toLowerCase().includes(search),
        ),
      )
    : [];
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={<Button size="icon-sm" aria-label="New task" />}
          onClick={() => {
            setQuery("");
            setFailed(false);
            setOpen(true);
          }}
        >
          <SquarePen />
        </TooltipTrigger>
        <TooltipPopup side="top">New task</TooltipPopup>
      </Tooltip>
      <CommandDialog open={open} onOpenChange={setOpen}>
        <CommandDialogPopup aria-label="New task" className="overflow-hidden">
          <Command mode="none" value={query} onValueChange={setQuery}>
            <CommandInput
              placeholder="Search domains"
              aria-label="Search domains"
              disabled={pending}
            />
            <CommandList className="max-h-80 overflow-y-auto">
              {matches.map((domain) => {
                const workspace = workspaceName(domain);
                return (
                  <CommandItem
                    key={domain.projectId}
                    value={domain.projectId}
                    disabled={pending}
                    onClick={() => void start(domain)}
                  >
                    <DomainLogo
                      hostname={domain.hostname}
                      className="size-4 shrink-0 rounded-sm"
                      fallback={<Globe className="size-4 shrink-0" />}
                    />
                    <span className="truncate">{domain.hostname}</span>
                    {workspace && (
                      <span className="truncate text-muted-foreground">{workspace}</span>
                    )}
                  </CommandItem>
                );
              })}
              {matches.length === 0 && (
                <div role="status" className="px-3 py-6 text-center text-sm text-muted-foreground">
                  {domains.readFailed
                    ? "Could not load domains"
                    : !domains.loaded
                      ? "Loading domains…"
                      : domains.rows.length
                        ? "No matching domains"
                        : "No domains yet"}
                </div>
              )}
              {domains.loaded && !domains.rows.length && !domains.readFailed && (
                <CommandItem
                  value="add"
                  onClick={() => {
                    setOpen(false);
                    onAdd();
                  }}
                >
                  Add a domain
                </CommandItem>
              )}
            </CommandList>
            {failed && (
              <p role="alert" className="px-3 py-2 text-sm text-destructive">
                Could not start the task. Please try again.
              </p>
            )}
          </Command>
        </CommandDialogPopup>
      </CommandDialog>
    </>
  );
}
