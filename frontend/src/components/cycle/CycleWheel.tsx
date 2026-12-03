import { cn } from "@/lib/utils";
import { phaseSegments, type CycleLayout } from "@/lib/cycle";
import { PHASE_STROKE } from "./styles";

/**
 * A ring split into the four estimated phases, with a marker on today's cycle day.
 * Purely visual; the numbers next to it carry the meaning for screen readers.
 */
export function CycleWheel({
  layout,
  cycleDay,
  topLabel,
  bottomLabel,
  className,
}: {
  layout: CycleLayout;
  cycleDay: number | null;
  topLabel: string;
  bottomLabel: string;
  className?: string;
}) {
  const size = 176;
  const stroke = 18;
  const radius = (size - stroke) / 2 - 4;
  const circumference = 2 * Math.PI * radius;
  const perDay = circumference / layout.cycleLength;
  const gap = 2;
  const centre = size / 2;
  const markerAngle = cycleDay ? ((cycleDay - 0.5) / layout.cycleLength) * 2 * Math.PI - Math.PI / 2 : 0;

  return (
    <div className={cn("relative shrink-0", className)} style={{ width: size, height: size }} aria-hidden="true">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <g transform={`rotate(-90 ${centre} ${centre})`}>
          {phaseSegments(layout).map((segment) => {
            const length = (segment.to - segment.from + 1) * perDay;
            return (
              <circle
                key={segment.phase}
                cx={centre}
                cy={centre}
                r={radius}
                fill="none"
                strokeWidth={stroke}
                className={PHASE_STROKE[segment.phase]}
                strokeDasharray={`${Math.max(0, length - gap)} ${circumference}`}
                strokeDashoffset={-(segment.from - 1) * perDay}
              />
            );
          })}
        </g>
        {cycleDay ? (
          <circle
            cx={centre + radius * Math.cos(markerAngle)}
            cy={centre + radius * Math.sin(markerAngle)}
            r={stroke / 2 + 2}
            className="fill-surface stroke-ink"
            strokeWidth={3}
          />
        ) : null}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="text-[11px] font-bold uppercase tracking-wider text-muted">{topLabel}</span>
        <span className="text-4xl font-black leading-tight text-ink">{cycleDay ?? "—"}</span>
        <span className="text-xs font-semibold text-muted">{bottomLabel}</span>
      </div>
    </div>
  );
}
