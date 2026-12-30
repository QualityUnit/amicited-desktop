import { UserRound } from "lucide-react";
import { useState } from "react";

const sizes = {
  compact: "size-7 text-xs",
  regular: "size-9 text-sm",
  large: "size-12 text-base",
};

export function MemberAvatar({
  name,
  photo,
  size = "regular",
}: {
  name: string | null;
  photo?: string | null | undefined;
  size?: keyof typeof sizes;
}) {
  const [failed, setFailed] = useState<string>();
  const words = name?.trim().split(/\s+/u) ?? [];
  const initials = (words.length > 1 ? [words[0], words.at(-1)] : words)
    .map((s) => s?.match(/[\p{L}\p{N}]/u)?.[0])
    .join("")
    .toUpperCase();
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted font-medium text-foreground/80 ring-1 ring-border/60 ${sizes[size]}`}
      role="img"
      aria-label={name ?? "LinkedIn member"}
    >
      {photo && failed !== photo ? (
        <img
          alt=""
          className="size-full object-cover"
          src={`data:image/jpeg;base64,${photo}`}
          onError={() => setFailed(photo)}
        />
      ) : (
        initials || <UserRound className="size-4" aria-hidden />
      )}
    </span>
  );
}
