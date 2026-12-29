import { useId } from "react";

type Pose = "wave" | "coffee" | "think" | "search" | "work" | "write" | "chart";

export function SetupMascot({ pose }: { pose: Pose }) {
  const filter = useId();
  return (
    <span key={pose} data-am="am-setup-mascot" data-am-pose={pose} aria-hidden="true">
      <svg width="0" height="0">
        {/* Remove the white paper behind the FlowHunt illustrations on tinted surfaces. */}
        <filter id={filter} colorInterpolationFilters="sRGB">
          <feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -6 -19 -3 0 27.5" />
          <feComposite in="SourceGraphic" operator="in" />
        </filter>
      </svg>
      <span style={{ filter: `url(#${filter})` }} />
    </span>
  );
}
