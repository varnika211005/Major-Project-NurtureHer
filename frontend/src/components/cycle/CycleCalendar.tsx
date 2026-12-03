import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/context/useLanguage";
import { dayInfo, dayNumberToDate, MONTHS_AHEAD, todayDayNumber, type CycleLayout, type CyclePhase } from "@/lib/cycle";
import { dateFormatter } from "@/lib/locale";
import { cn } from "@/lib/utils";
import { CELL_CLASS, TODAY_RING, type CellKind } from "./styles";

const MONTHS_PER_BATCH = 12;

const monthIndexOfDay = (dayNumber: number) => {
  const date = dayNumberToDate(dayNumber);
  return date.getUTCFullYear() * 12 + date.getUTCMonth();
};
const firstDayOfMonth = (monthIndex: number) => Math.round(Date.UTC(Math.floor(monthIndex / 12), monthIndex % 12, 1) / 86_400_000);
const daysInMonth = (monthIndex: number) => new Date(Date.UTC(Math.floor(monthIndex / 12), (monthIndex % 12) + 1, 0)).getUTCDate();

type Labels = {
  phase: Record<CyclePhase, string>;
  predicted: string;
  cycleDay: string;
  today: string;
  periodStarts: string;
  weekdays: string[];
  monthTitle: Intl.DateTimeFormat;
  shortDate: Intl.DateTimeFormat;
  longDate: Intl.DateTimeFormat;
};

function cellKind(dayNumber: number, startDay: number | null, layout: CycleLayout): { kind: CellKind | null; cycleDay: number | null } {
  if (startDay === null) return { kind: null, cycleDay: null };
  const info = dayInfo(dayNumber, startDay, layout);
  if (!info) return { kind: null, cycleDay: null };
  const kind: CellKind = info.phase === "period" && info.cycleIndex > 0 ? "predicted" : info.phase;
  return { kind, cycleDay: info.cycleDay };
}

type MonthProps = {
  monthIndex: number;
  startDay: number | null;
  layout: CycleLayout;
  today: number;
  activeDay: number | null;
  focusDay: number | null;
  labels: Labels;
  onHover: (dayNumber: number | null) => void;
  onPick: (dayNumber: number) => void;
};

const MonthGrid = memo(function MonthGrid({ monthIndex, startDay, layout, today, activeDay, focusDay, labels, onHover, onPick }: MonthProps) {
  const first = firstDayOfMonth(monthIndex);
  const count = daysInMonth(monthIndex);
  const leading = dayNumberToDate(first).getUTCDay();
  const titleId = `cycle-month-${monthIndex}`;

  const days = Array.from({ length: count }, (_, i) => {
    const dayNumber = first + i;
    return { dayNumber, label: i + 1, ...cellKind(dayNumber, startDay, layout) };
  });
  const periodStarts = days.filter((day) => day.cycleDay === 1).map((day) => labels.shortDate.format(dayNumberToDate(day.dayNumber)));

  return (
    <section aria-labelledby={titleId} className="min-w-0">
      <div className="mb-2 flex min-h-[2.75rem] flex-col justify-end">
        <h3 id={titleId} className="text-base font-black text-ink">
          {labels.monthTitle.format(dayNumberToDate(first))}
        </h3>
        <p className="text-xs font-semibold text-primary">
          {periodStarts.length ? labels.periodStarts.replace("{dates}", periodStarts.join(", ")) : " "}
        </p>
      </div>
      <div className="mb-1 grid grid-cols-7 gap-1 text-center text-[11px] font-bold text-muted" aria-hidden="true">
        {labels.weekdays.map((weekday, i) => (
          <span key={i}>{weekday}</span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {Array.from({ length: leading }, (_, i) => (
          <span key={`blank-${i}`} aria-hidden="true" />
        ))}
        {days.map((day, i) => {
          const position = leading + i;
          const row = Math.floor(position / 7);
          const col = position % 7;
          const isToday = day.dayNumber === today;
          const active = activeDay === day.dayNumber;
          const tooltipId = `cycle-tip-${day.dayNumber}`;
          const phaseText = day.kind ? (day.kind === "predicted" ? labels.predicted : labels.phase[day.kind]) : null;
          const detail = phaseText ? `${phaseText} · ${labels.cycleDay} ${day.cycleDay}` : null;
          const dateText = labels.longDate.format(dayNumberToDate(day.dayNumber));
          return (
            <div key={day.dayNumber} className="relative">
              <button
                type="button"
                data-day={day.dayNumber}
                data-phase={day.kind ?? "none"}
                tabIndex={focusDay === day.dayNumber ? 0 : -1}
                aria-label={[dateText, isToday ? labels.today : null, detail].filter(Boolean).join(", ")}
                aria-current={isToday ? "date" : undefined}
                aria-describedby={active && detail ? tooltipId : undefined}
                onMouseEnter={() => onHover(day.dayNumber)}
                onMouseLeave={() => onHover(null)}
                onFocus={() => onPick(day.dayNumber)}
                onClick={() => onPick(day.dayNumber)}
                className={cn(
                  "flex h-9 w-full items-center justify-center rounded-xl text-sm font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:h-10",
                  day.kind ? CELL_CLASS[day.kind] : "text-muted hover:bg-lavender-50",
                  isToday && TODAY_RING,
                )}
              >
                {day.label}
              </button>
              {active ? (
                <span
                  id={tooltipId}
                  role="tooltip"
                  className={cn(
                    "pointer-events-none absolute z-20 w-max max-w-[13rem] rounded-xl border border-line bg-surface px-3 py-2 text-left text-xs shadow-soft",
                    row === 0 ? "top-full mt-1.5" : "bottom-full mb-1.5",
                    col <= 1 ? "left-0" : col >= 5 ? "right-0" : "left-1/2 -translate-x-1/2",
                  )}
                >
                  <span className="block font-bold text-ink">{dateText}</span>
                  <span className="block font-semibold text-muted">{detail ?? (isToday ? labels.today : "—")}</span>
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
});

export function CycleLegend() {
  const { t } = useLanguage();
  const items: { label: string; className: string }[] = [
    { label: t.cycle.legendPeriod, className: CELL_CLASS.period },
    { label: t.cycle.legendPredicted, className: CELL_CLASS.predicted },
    { label: t.cycle.legendFollicular, className: CELL_CLASS.follicular },
    { label: t.cycle.legendOvulation, className: CELL_CLASS.ovulation },
    { label: t.cycle.legendLuteal, className: CELL_CLASS.luteal },
    { label: t.cycle.legendToday, className: TODAY_RING },
  ];
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-2 text-xs font-semibold text-muted" aria-label={t.cycle.calendarTitle}>
      {items.map((item) => (
        <li key={item.label} className="flex items-center gap-2">
          <span aria-hidden="true" className={cn("inline-block h-4 w-4 rounded-md", item.className)} />
          {item.label}
        </li>
      ))}
    </ul>
  );
}

/**
 * Month-by-month calendar from the logged cycle up to ten years ahead. Months load in batches
 * of twelve as you scroll (or press "Show more months"). Hover, tap or focus a day to see its
 * estimated phase and cycle day; arrow keys move between days.
 */
export function CycleCalendar({ startDay, layout }: { startDay: number | null; layout: CycleLayout }) {
  const { t } = useLanguage();
  const today = todayDayNumber();
  const todayMonth = monthIndexOfDay(today);
  const firstMonth = startDay === null ? todayMonth : Math.max(monthIndexOfDay(startDay), todayMonth - 1);
  const lastMonth = todayMonth + MONTHS_AHEAD;
  const total = lastMonth - firstMonth + 1;
  const firstDay = firstDayOfMonth(firstMonth);

  const [shown, setShown] = useState(Math.min(MONTHS_PER_BATCH, total));
  const [hoverDay, setHoverDay] = useState<number | null>(null);
  const [pickedDay, setPickedDay] = useState<number | null>(null);
  const [focusDay, setFocusDay] = useState(() => Math.max(today, firstDay));
  const scrollerRef = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef(false);

  const labels = useMemo<Labels>(() => {
    const weekday = dateFormatter({ weekday: "narrow", timeZone: "UTC" });
    return {
      phase: { period: t.cycle.legendPeriod, follicular: t.cycle.legendFollicular, ovulation: t.cycle.legendOvulation, luteal: t.cycle.legendLuteal },
      predicted: t.cycle.legendPredicted,
      cycleDay: t.cycle.cycleDay,
      today: t.common.today,
      periodStarts: t.cycle.periodStarts,
      // 4 January 1970 was a Sunday.
      weekdays: Array.from({ length: 7 }, (_, i) => weekday.format(new Date(Date.UTC(1970, 0, 4 + i)))),
      monthTitle: dateFormatter({ month: "long", year: "numeric", timeZone: "UTC" }),
      shortDate: dateFormatter({ day: "numeric", month: "short", timeZone: "UTC" }),
      longDate: dateFormatter({ day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }),
    };
    // `t` changes with the UI language, which also sets the locale the formatters use.
  }, [t]);

  const loadMore = useCallback(() => setShown((value) => Math.min(total, value + MONTHS_PER_BATCH)), [total]);
  const lastShownDay = firstDayOfMonth(firstMonth + shown) - 1;

  const onScroll = () => {
    const el = scrollerRef.current;
    if (el && shown < total && el.scrollTop + el.clientHeight > el.scrollHeight - 600) loadMore();
  };

  const onPick = useCallback((dayNumber: number) => {
    setPickedDay(dayNumber);
    setFocusDay(dayNumber);
  }, []);

  useEffect(() => {
    if (!pendingFocus.current) return;
    const target = scrollerRef.current?.querySelector<HTMLButtonElement>(`button[data-day="${focusDay}"]`);
    if (target) {
      pendingFocus.current = false;
      target.focus();
    }
  }, [focusDay, shown]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    if (event.key === "Escape") {
      setPickedDay(null);
      return;
    }
    if (!step) return;
    event.preventDefault();
    const lastDay = firstDayOfMonth(lastMonth + 1) - 1;
    const next = Math.min(lastDay, Math.max(firstDay, focusDay + step));
    if (next > lastShownDay) loadMore();
    pendingFocus.current = true;
    setFocusDay(next);
    setPickedDay(next);
  };

  const activeDay = hoverDay ?? pickedDay;
  const months = Array.from({ length: shown }, (_, i) => firstMonth + i);
  const inMonth = (day: number | null, monthIndex: number) => (day !== null && monthIndexOfDay(day) === monthIndex ? day : null);

  return (
    <div
      ref={scrollerRef}
      onScroll={onScroll}
      onKeyDown={onKeyDown}
      onMouseLeave={() => setHoverDay(null)}
      data-testid="cycle-calendar"
      className="max-h-[36rem] overflow-y-auto overscroll-contain pr-1"
    >
      <div className="grid gap-x-8 gap-y-6 md:grid-cols-2">
        {months.map((monthIndex) => (
          <MonthGrid
            key={monthIndex}
            monthIndex={monthIndex}
            startDay={startDay}
            layout={layout}
            today={today}
            activeDay={inMonth(activeDay, monthIndex)}
            focusDay={inMonth(focusDay, monthIndex)}
            labels={labels}
            onHover={setHoverDay}
            onPick={onPick}
          />
        ))}
      </div>
      <div className="mt-6 flex justify-center pb-2">
        {shown < total ? (
          <Button type="button" variant="secondary" size="sm" onClick={loadMore}>
            {t.cycle.loadMoreMonths}
          </Button>
        ) : (
          <p className="text-xs font-semibold text-muted">
            {t.cycle.showingThrough.replace("{date}", labels.monthTitle.format(dayNumberToDate(firstDayOfMonth(lastMonth))))}
          </p>
        )}
      </div>
    </div>
  );
}
