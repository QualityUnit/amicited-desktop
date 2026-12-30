import { useNavigate } from "@tanstack/react-router";
import { MarketingIcon } from "@amicited/ui-marketing";
import type { ComponentProps } from "react";
import { cn } from "~/lib/utils";
import mascotPeekUrl from "./mascot-peek.webp";

const SUGGESTIONS: readonly ({
  label: string;
  icon: ComponentProps<typeof MarketingIcon>["name"];
} & ({ prompt: string } | { to: "/visibility" }))[] = [
  { label: "Run an audit", prompt: "Audit my website for AI search", icon: "seo.site.audit" },
  {
    label: "Monitor AI visibility",
    to: "/visibility",
    icon: "ai.visibility.check",
  },
  { label: "Write content", prompt: "Write or repurpose a LinkedIn post", icon: "content.write" },
  { label: "Find keywords", prompt: "Find keyword and People Also Ask ideas", icon: "search" },
];

/** The marketer headline, with the mascot resting its hands on the composer until there is a draft. */
export function NewChatHeadline({ hasDraft }: { hasDraft: boolean }) {
  return (
    // Above the composer's own layer, so the hands overlap its border.
    <div className="@container pointer-events-none relative z-20">
      <h1 className="w-full text-center font-medium text-2xl text-foreground tracking-tight">
        What should we work on?
      </h1>
      <img
        src={mascotPeekUrl}
        alt=""
        draggable={false}
        className={cn(
          "absolute right-12 -bottom-[19px] hidden w-[60px] transition-opacity duration-150 motion-reduce:transition-none @lg:block group-has-data-[composer-shoulder-tab]/composer-stack:hidden",
          hasDraft && "opacity-0",
        )}
      />
    </div>
  );
}

export function NewChatSuggestions({
  hasDraft,
  onPick,
}: {
  hasDraft: boolean;
  onPick: (prompt: string) => void;
}) {
  const navigate = useNavigate();
  return (
    <ul
      aria-label="Suggestions"
      // Keeps its space while hidden, so the centered composer does not jump on the first key.
      className={cn("flex w-full flex-wrap justify-center gap-2 pt-2", hasDraft && "invisible")}
    >
      {SUGGESTIONS.map((suggestion) => (
        <li key={suggestion.label}>
          <button
            type="button"
            className="flex h-8.5 cursor-pointer items-center gap-2 rounded-full border bg-card px-3.5 text-sm font-medium text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            onClick={() =>
              "to" in suggestion ? void navigate({ to: suggestion.to }) : onPick(suggestion.prompt)
            }
          >
            <span aria-hidden="true" className="flex shrink-0 text-primary [&_svg]:size-4">
              <MarketingIcon name={suggestion.icon} />
            </span>
            {suggestion.label}
          </button>
        </li>
      ))}
    </ul>
  );
}
