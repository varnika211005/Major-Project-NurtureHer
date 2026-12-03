import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/context/LanguageContext";
import { api } from "@/lib/api";
import { dayNumberToIso, todayDayNumber } from "@/lib/cycle";
import { CyclePage } from "./ClinicalPages";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

function mockPrediction(daysAgo: number, cycleLength = 28) {
  const start = todayDayNumber() - daysAgo;
  vi.spyOn(api, "cyclePrediction").mockResolvedValue({
    id: "c1",
    last_period_date: dayNumberToIso(start),
    cycle_length: cycleLength,
    next_period_prediction: dayNumberToIso(start + cycleLength),
    ovulation_prediction: dayNumberToIso(start + cycleLength - 14),
    fertility_window_start: dayNumberToIso(start + cycleLength - 19),
    fertility_window_end: dayNumberToIso(start + cycleLength - 13),
    created_at: new Date().toISOString(),
  });
  return start;
}

function renderPage() {
  return render(
    <LanguageProvider>
      <CyclePage />
    </LanguageProvider>,
  );
}

describe("Cycle Tracker (C2)", () => {
  it("shows the legend, estimate note and summary cards from the saved cycle", async () => {
    mockPrediction(3);
    renderPage();
    await waitFor(() => expect(screen.getByTestId("cycle-current-phase")).toHaveTextContent("Period"));
    for (const label of ["Predicted period", "Follicular", "Ovulation", "Luteal"]) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    expect(screen.getByText(/All dates are estimates/)).toBeInTheDocument();
    expect(screen.getByText("Next ovulation")).toBeInTheDocument();
    expect(screen.getByText("in 25 days")).toBeInTheDocument();
    // Today carries a ring and is announced as the current date.
    const todayCell = document.querySelector(`button[data-day="${todayDayNumber()}"]`);
    expect(todayCell).toHaveAttribute("aria-current", "date");
    expect(todayCell).toHaveAttribute("data-phase", "period");
  });

  it("lists period starts under month titles and dashes predicted periods", async () => {
    const start = mockPrediction(3);
    renderPage();
    await waitFor(() => expect(screen.getAllByText(/^Period starts /).length).toBeGreaterThan(0));
    expect(document.querySelector(`button[data-day="${start}"]`)).toHaveAttribute("data-phase", "period");
    expect(document.querySelector(`button[data-day="${start + 28}"]`)).toHaveAttribute("data-phase", "predicted");
  });

  it("updates the calendar instantly when the lengths change", async () => {
    const start = mockPrediction(3);
    const user = userEvent.setup();
    renderPage();
    await waitFor(() => expect(screen.getByTestId("cycle-current-phase")).toBeInTheDocument());
    const day27 = () => document.querySelector(`button[data-day="${start + 26}"]`);
    expect(day27()).toHaveAttribute("data-phase", "luteal");
    const cycleGroup = screen.getByRole("group", { name: "Cycle length (days)" });
    await user.click(within(cycleGroup).getByRole("button", { name: /Decrease/ }));
    await user.click(within(cycleGroup).getByRole("button", { name: /Decrease/ }));
    expect(within(cycleGroup).getByText("26 days")).toBeInTheDocument();
    // With a 26-day cycle, day start+26 begins a predicted period.
    expect(day27()).toHaveAttribute("data-phase", "predicted");

    const periodGroup = screen.getByRole("group", { name: "Period length" });
    for (let i = 0; i < 10; i += 1) await user.click(within(periodGroup).getByRole("button", { name: /Increase/ }));
    expect(within(periodGroup).getByText("10 days")).toBeInTheDocument();
    expect(within(periodGroup).getByRole("button", { name: /Increase/ })).toBeDisabled();
    expect(window.localStorage.getItem("nurtureher_period_length")).toBe("10");
  });

  it("shows the phase and cycle day in a tooltip on hover", async () => {
    const start = mockPrediction(3);
    renderPage();
    await waitFor(() => expect(screen.getByTestId("cycle-current-phase")).toBeInTheDocument());
    const ovulationDay = document.querySelector(`button[data-day="${start + 14}"]`) as HTMLElement;
    fireEvent.mouseEnter(ovulationDay);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Ovulation · Cycle day 15");
    fireEvent.mouseLeave(ovulationDay);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("loads more months on request, up to ten years ahead", async () => {
    mockPrediction(3);
    const user = userEvent.setup();
    renderPage();
    await waitFor(() => expect(screen.getByTestId("cycle-current-phase")).toBeInTheDocument());
    const calendar = screen.getByTestId("cycle-calendar");
    expect(within(calendar).getAllByRole("heading", { level: 3 })).toHaveLength(12);
    await user.click(screen.getByRole("button", { name: "Show more months" }));
    expect(within(calendar).getAllByRole("heading", { level: 3 })).toHaveLength(24);
  });

  it("saves the date and cycle length through the existing cycle API", async () => {
    mockPrediction(3);
    const createCycle = vi.spyOn(api, "createCycle").mockResolvedValue({} as never);
    const user = userEvent.setup();
    renderPage();
    await waitFor(() => expect(screen.getByTestId("cycle-current-phase")).toBeInTheDocument());
    const save = screen.getByRole("button", { name: "Save Cycle" });
    expect(save).toBeDisabled(); // nothing changed yet
    const cycleGroup = screen.getByRole("group", { name: "Cycle length (days)" });
    await user.click(within(cycleGroup).getByRole("button", { name: /Increase/ }));
    await user.click(save);
    await waitFor(() => expect(createCycle).toHaveBeenCalledWith(dayNumberToIso(todayDayNumber() - 3), 29));
  });
});
