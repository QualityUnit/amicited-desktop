import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import type { EnvironmentId } from "@t3tools/contracts";
import { ArrowLeft, ChevronRight, Linkedin, ScanEye } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../components/ui/button";
import { aiAppIcons } from "./aiAppIcons";
import { useAmicitedAccount } from "./amicitedAccount";
import { MemberAvatar } from "./linkedin/MemberAvatar";
import { PublishingPage } from "./linkedin/PublishingPage";
import { useCanManageLinkedIn, useMemberPhotos } from "./linkedin/usePublishing";
import { VisibilitySettings, visibilityApps } from "./VisibilitySettings";

export function ConnectionsHub() {
  const { connect, app } = useLocation({ select: (location) => location.search });
  const navigate = useNavigate();
  const { current, environmentId } = useAmicitedAccount();
  const workspace = current && !current.sessionEnded ? current : undefined;
  const reconnect = visibilityApps.find((site) => site.id === connect);

  let page: ReactNode;
  if (connect === "linkedin") {
    const back = () => void navigate({ to: "/marketing-settings", search: {} });
    page =
      workspace && environmentId ? (
        <PublishingPage
          key={JSON.stringify([environmentId, workspace.id, workspace.email])}
          environmentId={environmentId}
          workspaceId={workspace.id}
          onBack={back}
        />
      ) : (
        <div className="flex flex-col items-start gap-4">
          <Button variant="ghost" size="sm" onClick={back}>
            <ArrowLeft /> Connections
          </Button>
          <h1 className="text-2xl font-semibold tracking-tight">LinkedIn publishing</h1>
          <p>Sign in to your AmICited account to manage LinkedIn profiles.</p>
          <Button render={<Link to="/settings/account" />}>Open account settings</Button>
        </div>
      );
  } else if (connect === "ai-visibility" || reconnect) {
    page = (
      <VisibilitySettings
        workspaceId={workspace?.id}
        selected={reconnect ?? visibilityApps.find((site) => site.id === app)}
        reconnect={!!reconnect}
      />
    );
  } else {
    page = (
      <ConnectionsOverview>
        {environmentId && workspace && (
          <LinkedInMembers environmentId={environmentId} workspaceId={workspace.id} />
        )}
      </ConnectionsOverview>
    );
  }
  return (
    <div className="mx-auto flex min-w-0 max-w-2xl flex-col gap-5 pt-4 pb-10 text-sm">{page}</div>
  );
}

function ConnectionsOverview({ children }: { children: ReactNode }) {
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Connections</h1>
      <div className="grid gap-4">
        <ConnectionLink
          destination="ai-visibility"
          title="AI Visibility settings"
          description="Manage AI sign-ins and the browser used for prompt checks."
          icon={
            <span className="grid size-10 place-items-center rounded-xl bg-primary/10 text-primary">
              <ScanEye className="size-6" />
            </span>
          }
        >
          {visibilityApps.map(({ id, label }) => {
            const Icon = aiAppIcons[id];
            return (
              <span key={id} className="inline-flex items-center gap-2">
                <Icon className="size-5" aria-hidden />
                {id === "google" ? "Google" : label}
              </span>
            );
          })}
        </ConnectionLink>
        <ConnectionLink
          destination="linkedin"
          title="LinkedIn"
          description="Connect accounts and schedule posts and articles."
          icon={
            <span className="grid size-10 place-items-center rounded-xl bg-primary text-primary-foreground">
              <Linkedin className="size-6" fill="currentColor" strokeWidth={0} />
            </span>
          }
        >
          {children}
        </ConnectionLink>
      </div>
    </>
  );
}

function ConnectionLink({
  destination,
  title,
  description,
  icon,
  children,
}: {
  destination: "ai-visibility" | "linkedin";
  title: string;
  description: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <Link
      to="/marketing-settings"
      search={{ connect: destination }}
      aria-label={title}
      aria-describedby={`${destination}-description ${destination}-summary`}
      className="group grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-4 rounded-xl border bg-card p-5 text-card-foreground transition-colors outline-none hover:border-foreground/25 hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <span aria-hidden>{icon}</span>
      <div className="grid gap-1">
        <h2 className="text-base font-semibold">{title}</h2>
        <p id={`${destination}-description`} className="leading-5 text-muted-foreground">
          {description}
        </p>
      </div>
      <ChevronRight
        className="size-5 text-muted-foreground group-hover:text-foreground"
        aria-hidden
      />
      <div
        id={`${destination}-summary`}
        className="col-span-full grid grid-cols-2 items-center gap-x-4 gap-y-2 text-xs empty:hidden sm:col-start-2 sm:flex sm:flex-wrap sm:gap-x-5"
      >
        {children}
      </div>
    </Link>
  );
}

type MemberScope = { environmentId: EnvironmentId; workspaceId: string };

function LinkedInMembers(props: MemberScope) {
  const allowed = useCanManageLinkedIn(props.environmentId);
  return allowed ? <MemberList {...props} /> : null;
}

function MemberList({ environmentId, workspaceId }: MemberScope) {
  const members = useMemberPhotos(environmentId, workspaceId);
  if (!members) return null;
  if (!members.length)
    return <span className="col-span-full text-muted-foreground">No profiles connected yet</span>;
  return (
    <>
      {members.slice(0, 3).map((member) => (
        <span key={member.account_id} className="inline-flex min-w-0 items-center gap-2">
          <MemberAvatar name={member.display_name} photo={member.avatar_base64} size="compact" />
          <span className="max-w-40 truncate">{member.display_name}</span>
        </span>
      ))}
      {members.length > 3 && (
        <span className="text-muted-foreground">+{members.length - 3} more</span>
      )}
    </>
  );
}
