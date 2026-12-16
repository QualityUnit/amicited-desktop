import { Globe } from "lucide-react";
import { useId, useState, type CSSProperties, type Ref } from "react";
export type Brand = { website: string; name: string };
export function readBrand(): Brand | null {
  try {
    return JSON.parse(localStorage.getItem("amicited.brand") ?? "null") as Brand | null;
  } catch {
    return null;
  }
}
export function saveBrand(brand: Brand) {
  localStorage.setItem("amicited.brand", JSON.stringify(brand));
}
export function normalizeWebsite(value: string): Brand {
  const url = new URL(value.includes("://") ? value : `https://${value}`);
  if (!["https:", "http:"].includes(url.protocol) || !url.hostname.includes("."))
    throw new Error("Enter a website like example.com.");
  const name = url.hostname
    .replace(/^www\./, "")
    .split(".")[0]!
    .replace(/-/g, " ");
  return { website: url.origin, name: name.charAt(0).toUpperCase() + name.slice(1) };
}
export function BrandFavicon({ website, name }: { website?: string | undefined; name: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="am-favicon">
      {website && !failed ? (
        <img alt="" src={website + "/favicon.ico"} onError={() => setFailed(true)} />
      ) : website ? (
        <Globe size={16} aria-hidden="true" />
      ) : (
        name.slice(0, 1)
      )}
    </span>
  );
}
export function AmICitedMark() {
  return (
    <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
      <AmICitedLogo size={26} />
      <strong>
        Am<span>I</span>Cited<small className="hidden">by FlowHunt</small>
      </strong>
    </span>
  );
}
export function AmICitedLogo({ size }: { size: number }) {
  const mask = useId();
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 32 32">
      <defs>
        <mask id={mask}>
          <rect width="32" height="32" fill="white" />
          <path
            d="M9 23v-4m5 4v-8m5 8V11m5 12V7"
            stroke="black"
            strokeWidth="3"
            strokeLinecap="round"
          />
        </mask>
      </defs>
      <rect width="32" height="32" rx="9" fill="currentColor" mask={`url(#${mask})`} />
    </svg>
  );
}
export type SignalState = "resting" | "listening" | "working" | "done" | "attention";
const SIGNAL_LEVELS = {
  resting: [0, 0, 0, 0],
  listening: [0.45, 0.8, 0.6, 0.35],
  working: [1, 0.4, 0, 0],
  done: [0.25, 0.5, 0.75, 1],
  attention: [0.25, 0.5, 0.75, 1],
} as const satisfies Record<SignalState, readonly number[]>;
const clampLevel = (level: number) =>
  Number.isFinite(level) ? Math.min(1, Math.max(0, level)) : 0;
const EYE_X = [12, 21] as const;
const WORKING_BARS = [0, 1, 2, 3] as const;
function SignalEyes({ state, color }: { state: SignalState; color: string }) {
  const line = { stroke: color, strokeWidth: 1.8, strokeLinecap: "round", fill: "none" } as const;
  return EYE_X.map((x) =>
    state === "resting" ? (
      <path key={x} d={`M${x - 2} 12.1h4`} {...line} />
    ) : state === "done" ? (
      <path key={x} d={`M${x - 2.2} 12.7q2.2 -3 4.4 0`} {...line} />
    ) : state === "working" ? (
      <circle key={x} cx={x + 0.8} cy={12.4} r={1.9} fill={color} />
    ) : state === "attention" ? (
      <circle key={x} cx={x} cy={11.2} r={2.5} fill={color} />
    ) : (
      <circle key={x} cx={x} cy={11.5} r={2.1} fill={color} />
    ),
  );
}
export function SignalMark({
  size,
  state = "done",
  levels,
  face = size >= 18,
  surface = "solid",
  warningBar = true,
  label,
  className,
  style,
  ref,
}: {
  size: number;
  state?: SignalState;
  levels?: readonly number[];
  /** Two eyes above the bars; off by default below 18px, where they are not legible. */
  face?: boolean;
  surface?: "solid" | "card";
  warningBar?: boolean;
  label?: string;
  className?: string;
  style?: CSSProperties;
  /** A working mark moves only while this ref is the app's visible-animation observer. */
  ref?: Ref<SVGSVGElement> | undefined;
}) {
  const mask = useId();
  const heights = (levels?.length ? levels.slice(0, 6) : SIGNAL_LEVELS[state]).map(clampLevel);
  const gap = heights.length > 1 ? 15 / (heights.length - 1) : 0;
  const strokeWidth = Math.min(3, gap ? gap * 0.6 : 3);
  const [baseline, tallest] = face ? [25, 8.5] : [23, 16];
  const bar = (height: number, index: number) =>
    `M${heights.length > 1 ? 9 + index * gap : 16.5} ${baseline}v${-tallest * height}`;
  const flagged = state === "attention" && warningBar ? heights.length - 1 : -1;
  const features = heights.flatMap((height, index) =>
    index === flagged ? [] : [bar(height, index)],
  );
  const card = surface === "card";
  const drawBars = (color: string) =>
    state === "working" && !levels?.length ? (
      <g stroke={color} strokeWidth={strokeWidth} strokeLinecap="round">
        <path d={heights.map((_, index) => bar(0, index)).join("")} />
        {WORKING_BARS.map((index) => (
          <path
            key={index}
            className="am-signal-bar"
            data-bar={index}
            pathLength={1}
            d={bar(1, index)}
          />
        ))}
      </g>
    ) : (
      <path d={features.join("")} stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
    );
  return (
    <svg
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
      ref={ref}
      className={className}
      style={style}
      width={size}
      height={size}
      viewBox="0 0 32 32"
    >
      {card ? (
        <>
          <rect
            x=".5"
            y=".5"
            width="31"
            height="31"
            rx="8.5"
            fill="var(--card)"
            stroke="var(--border)"
          />
          {drawBars("currentColor")}
          {face && <SignalEyes state={state} color="currentColor" />}
        </>
      ) : (
        <>
          <defs>
            <mask id={mask}>
              <rect width="32" height="32" fill="white" />
              {drawBars("black")}
              {face && <SignalEyes state={state} color="black" />}
            </mask>
          </defs>
          <rect width="32" height="32" rx="9" fill="currentColor" mask={`url(#${mask})`} />
        </>
      )}
      {flagged >= 0 && (
        <path
          d={bar(heights[flagged]!, flagged)}
          stroke="var(--warning)"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}
const LOADER_BARS = [
  { x: 7.5, y: 17.5, height: 7 },
  { x: 12.5, y: 13.5, height: 11 },
  { x: 17.5, y: 9.5, height: 15 },
  { x: 22.5, y: 5.5, height: 19 },
] as const;
// The boot splash in apps/web/index.html pins its copy the same way, so this one continues it.
function pinToDocumentTimeline(node: SVGSVGElement | null) {
  for (const animation of node?.getAnimations?.({ subtree: true }) ?? []) animation.startTime = 0;
}
export function AmICitedLoader({ label }: { label: string }) {
  const id = useId();
  return (
    <div className="am-loader" role="status">
      <svg
        ref={pinToDocumentTimeline}
        aria-hidden="true"
        width="64"
        height="64"
        viewBox="0 0 32 32"
      >
        <defs>
          {LOADER_BARS.map((bar, index) => (
            <clipPath key={bar.x} id={`${id}-${index}`}>
              <rect {...bar} width="3" rx="1.5" />
            </clipPath>
          ))}
        </defs>
        <rect width="32" height="32" rx="9" fill="currentColor" />
        {LOADER_BARS.map((bar, index) => (
          <g key={bar.x} clipPath={`url(#${id}-${index})`}>
            <rect className="am-loader-track" {...bar} width="3" />
            <rect className="am-loader-fill" data-bar={index + 1} {...bar} width="3" />
          </g>
        ))}
      </svg>
      <p>{label}</p>
    </div>
  );
}
