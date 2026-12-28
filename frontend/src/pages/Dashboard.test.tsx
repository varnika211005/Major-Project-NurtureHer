import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext, type AuthContextValue } from "@/context/auth-context";
import { LanguageProvider } from "@/context/LanguageContext";
import { api } from "@/lib/api";
import { dayNumberToIso, todayDayNumber } from "@/lib/cycle";
import { usePageHeading } from "@/layout/page-heading";
import { Dashboard } from "./Dashboard";

const mother: AuthContextValue = {
  user: { id: "m1", name: "Ananya Rao", email: "m@example.com", phone: null, role: "mother", preferred_language: "en", is_verified: true, is_active: true },
  loading: false,
  signIn: async () => undefined,
  signUp: async () => undefined,
  signOut: async () => undefined,
};

const now = new Date().toISOString();
const start = todayDayNumber() - 3;

beforeEach(() => {
  vi.spyOn(api, "dashboard").mockResolvedValue({
    today_mood: { id: "mo1", mood: "tired", note: null, created_at: now },
    symptoms: { id: "s1", fatigue: true, headache: false, sleep_issue: true, anxiety: false, cramps: false, created_at: now },
    cycle_prediction: dayNumberToIso(start + 28),
    pcos_risk: "Low",
    ppd_status: "Moderate",
  });
  vi.spyOn(api, "analytics").mockResolvedValue({ cycle_insights: { regularity: "regular", average_cycle_length: 28 } });
  vi.spyOn(api, "moods").mockResolvedValue([{ id: "mo1", mood: "tired", note: null, created_at: now }]);
  vi.spyOn(api, "symptoms").mockResolvedValue([{ id: "s1", fatigue: true, headache: false, sleep_issue: true, anxiety: false, cramps: false, created_at: now }]);
  vi.spyOn(api, "checkinToday").mockRejectedValue(new Error("not loaded"));
  vi.spyOn(api, "cycles").mockResolvedValue([
    { id: "c1", last_period_date: dayNumberToIso(start), cycle_length: 28, next_period_prediction: dayNumberToIso(start + 28), created_at: now },
  ]);
  vi.spyOn(api, "cyclePrediction").mockResolvedValue({
    id: "c1",
    last_period_date: dayNumberToIso(start),
    cycle_length: 28,
    next_period_prediction: dayNumberToIso(start + 28),
    ovulation_prediction: dayNumberToIso(start + 14),
    fertility_window_start: dayNumberToIso(start + 9),
    fertility_window_end: dayNumberToIso(start + 15),
    created_at: now,
  });
  vi.spyOn(api, "ppdHistory").mockResolvedValue([{ id: "p1", epds_score: 11, sentiment: "neutral", risk_level: "moderate", created_at: now }]);
  vi.spyOn(api, "pcosHistory").mockResolvedValue([{ id: "q1", risk_level: "Low", probability: 0.2, recommendations: "", created_at: now }]);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** Stands in for the top bar, which shows the dashboard's heading. */
function HeadingProbe() {
  const heading = usePageHeading();
  return heading ? (
    <header>
      <p>{heading.eyebrow}</p>
      <h1>{heading.title}</h1>
    </header>
  ) : null;
}

function renderDashboard() {
  return render(
    <LanguageProvider>
      <AuthContext.Provider value={mother}>
        <MemoryRouter initialEntries={["/dashboard"]}>
          <HeadingProbe />
          <Dashboard />
        </MemoryRouter>
      </AuthContext.Provider>
    </LanguageProvider>,
  );
}

describe("merged mother dashboard (C1)", () => {
  it("puts the date, cycle day and greeting in the header, and keeps every earlier section", async () => {
    renderDashboard();
    expect(await screen.findByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening), Ananya$/ })).toBeInTheDocument();
    expect(await screen.findByText(/Cycle day 4/)).toBeInTheDocument();
    for (const label of ["PCOS Risk", "PPD Status", "Latest Mood", "Active Symptoms", "7-Day Consistency", "Cycle Rhythm"]) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    // One check-in card: the mood map is part of "Today's check-in".
    const checkin = screen.getByRole("region", { name: "Today's check-in" });
    expect(within(checkin).getByRole("heading", { name: "How does today feel?" })).toBeInTheDocument();
    expect(within(checkin).getAllByRole("button", { name: "Save" })).toHaveLength(1);
    expect(screen.getByRole("img", { name: "Check-in rhythm: 14%" })).toBeInTheDocument(); // 1 of the last 7 days
    expect(screen.getByText("Reported Symptom Frequency")).toBeInTheDocument(); // Body tab is open first
    expect(screen.getByRole("heading", { name: "Need someone right now?" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Call SOS 112/ })).toHaveAttribute("href", "tel:112");
    expect(screen.getByRole("button", { name: "Open emergency help" })).toBeInTheDocument();
    expect(screen.getByText("Care Suite & Tools")).toBeInTheDocument();
    expect(document.getElementById("mother-dashboard-herreach-card")).not.toBeNull();
  });

  it("switches between the Body, Cycle and Mind tabs, and links to the full journal", async () => {
    const user = userEvent.setup();
    renderDashboard();
    const tabs = await screen.findByRole("tablist");
    expect(within(tabs).getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Body", "Cycle", "Mind"]);
    await user.click(within(tabs).getByRole("tab", { name: "Cycle" }));
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Cycle day 4");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("All dates are estimates");
    await user.click(within(tabs).getByRole("tab", { name: "Mind" }));
    const mind = screen.getByRole("tabpanel");
    expect(mind).toHaveTextContent("PPD Screening Observation");
    expect(mind).toHaveTextContent("11 / 30");
    expect(mind).toHaveTextContent("not a psychiatric diagnosis");
    expect(mind).toHaveTextContent("Emotional Energy Flow Curve");
    expect(mind).toHaveTextContent("Emotional Balance");
    expect(within(mind).getByRole("button", { name: "Open Mood Journal" })).toBeInTheDocument();
  });

  it("places a mood with a chip and saves it through the existing mood API", async () => {
    const createMood = vi.spyOn(api, "createMood").mockResolvedValue({ id: "mo2", mood: "happy", note: null, created_at: now });
    const user = userEvent.setup();
    renderDashboard();
    const chips = await screen.findByRole("group", { name: "Or choose a mood" });
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    await user.click(within(chips).getByRole("button", { name: "Bright" }));
    expect(within(chips).getByRole("button", { name: "Bright" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("heading", { name: "Today feels Bright" })).toBeInTheDocument();
    expect(screen.getByText(/Saved in your log as "Happy"/)).toBeInTheDocument();
    await user.click(save);
    await waitFor(() => expect(createMood).toHaveBeenCalledWith("happy", null));
    expect(await screen.findByText("Check-in saved.")).toBeInTheDocument();
  });

  it("maps every chip to an existing mood value", async () => {
    const createMood = vi.spyOn(api, "createMood").mockResolvedValue({ id: "mo3", mood: "sad", note: null, created_at: now });
    const user = userEvent.setup();
    renderDashboard();
    const chips = await screen.findByRole("group", { name: "Or choose a mood" });
    const expected: [string, string][] = [["Heavy", "sad"], ["Restless", "anxious"], ["Frustrated", "angry"], ["Tired", "tired"], ["Bright", "happy"]];
    for (const [chip, mood] of expected) {
      await user.click(within(chips).getByRole("button", { name: chip }));
      await user.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(createMood).toHaveBeenLastCalledWith(mood, null));
    }
  });

  it("moves the marker with the arrow keys and shows recent check-ins", async () => {
    renderDashboard();
    const field = await screen.findByRole("group", { name: /Mood field/ });
    expect(within(field).getByRole("listitem")).toHaveTextContent(/· Tired$/); // last check-in, listed for screen readers
    fireEvent.keyDown(field, { key: "ArrowDown" }); // first key press starts from the centre
    expect(screen.getByRole("heading", { name: "Today feels Restless" })).toBeInTheDocument();
    for (let i = 0; i < 4; i++) fireEvent.keyDown(field, { key: "ArrowDown" });
    for (let i = 0; i < 2; i++) fireEvent.keyDown(field, { key: "ArrowLeft" });
    expect(screen.getByRole("heading", { name: "Today feels Heavy" })).toBeInTheDocument();
  });

  it("opens the symptom-logging modal prefilled from the latest entry", async () => {
    const user = userEvent.setup();
    renderDashboard();
    await screen.findByRole("heading", { level: 1 });
    await user.click(document.getElementById("open-symptoms-modal-btn") as HTMLElement);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Log Today's Symptoms")).toBeInTheDocument();
    expect(dialog.querySelector("#symptom-toggle-fatigue")).toHaveAttribute("aria-pressed", "true");
    expect(dialog.querySelector("#symptom-toggle-headache")).toHaveAttribute("aria-pressed", "false");
  });

  it("does not wait for the slow summary endpoint; the records fill the summary", async () => {
    vi.spyOn(api, "dashboard").mockReturnValue(new Promise(() => undefined));
    renderDashboard();
    expect(await screen.findByRole("heading", { level: 1 })).toBeInTheDocument();
    expect(screen.getAllByText("Moderate").length).toBeGreaterThan(0); // PPD status from the latest assessment
    expect(screen.getByText("Fatigue, Sleep")).toBeInTheDocument(); // active symptoms from the latest entry
  });

  it("steps through the gentle steps", async () => {
    const user = userEvent.setup();
    renderDashboard();
    const next = await screen.findByRole("button", { name: "Next step" });
    expect(screen.getByText(/^Gentle step 1 of \d+/)).toBeInTheDocument();
    await user.click(next);
    expect(screen.getByText(/^Gentle step 2 of \d+/)).toBeInTheDocument();
  });
});
