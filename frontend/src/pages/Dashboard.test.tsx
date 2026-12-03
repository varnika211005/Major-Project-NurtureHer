import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext, type AuthContextValue } from "@/context/auth-context";
import { LanguageProvider } from "@/context/LanguageContext";
import { api } from "@/lib/api";
import { dayNumberToIso, todayDayNumber } from "@/lib/cycle";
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
  vi.spyOn(api, "journals").mockResolvedValue([{ id: "j1", title: "Slow morning", content: "Rested well.", created_at: now }]);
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

function renderDashboard() {
  return render(
    <LanguageProvider>
      <AuthContext.Provider value={mother}>
        <MemoryRouter initialEntries={["/dashboard"]}>
          <Dashboard />
        </MemoryRouter>
      </AuthContext.Provider>
    </LanguageProvider>,
  );
}

describe("merged mother dashboard (C1)", () => {
  it("shows the date and cycle day, quick metrics and the former Health Insights sections", async () => {
    renderDashboard();
    expect(await screen.findByRole("heading", { level: 1, name: "A calmer way to understand your health today." })).toBeInTheDocument();
    expect(screen.getByText(/Cycle day 4/)).toBeInTheDocument();
    for (const label of ["PCOS Risk", "PPD Status", "Latest Mood", "Active Symptoms", "7-Day Consistency", "Cycle Rhythm"]) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    expect(screen.getByText("Emotional Energy Flow Curve")).toBeInTheDocument();
    expect(screen.getByText("Emotional Balance")).toBeInTheDocument();
    expect(screen.getByText("Reported Symptom Frequency")).toBeInTheDocument();
    expect(screen.getByText("Care Suite & Tools")).toBeInTheDocument();
    expect(document.getElementById("mother-dashboard-herreach-card")).not.toBeNull();
    expect(screen.getByRole("link", { name: /SOS 112/ })).toHaveAttribute("href", "tel:112");
  });

  it("switches between the Symptoms, Cycle, Screenings and Journal tabs", async () => {
    const user = userEvent.setup();
    renderDashboard();
    const tabs = await screen.findByRole("tablist");
    await user.click(within(tabs).getByRole("tab", { name: "Cycle" }));
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Cycle day 4");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("All dates are estimates");
    await user.click(within(tabs).getByRole("tab", { name: "Screenings" }));
    expect(screen.getByRole("tabpanel")).toHaveTextContent("PPD Screening Observation");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("11 / 30");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("not a psychiatric diagnosis");
    await user.click(within(tabs).getByRole("tab", { name: "Mood Journal" }));
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Slow morning");
  });

  it("saves a mood check-in through the existing mood API", async () => {
    const createMood = vi.spyOn(api, "createMood").mockResolvedValue({ id: "mo2", mood: "happy", note: "Good walk", created_at: now });
    const user = userEvent.setup();
    renderDashboard();
    const checkIn = await screen.findByRole("group", { name: "How do you feel?" });
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    await user.click(within(checkIn).getByRole("button", { name: /Happy/ }));
    await user.type(screen.getByLabelText("Write your private note..."), "Good walk");
    await user.click(save);
    await waitFor(() => expect(createMood).toHaveBeenCalledWith("happy", "Good walk"));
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

  it("steps through the next-step suggestions", async () => {
    const user = userEvent.setup();
    renderDashboard();
    const next = await screen.findByRole("button", { name: "Next step" });
    const counter = screen.getByText(/^1 \/ \d+$/);
    await user.click(next);
    expect(counter.textContent).toMatch(/^2 \/ \d+$/);
  });
});
