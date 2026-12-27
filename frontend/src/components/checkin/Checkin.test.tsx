import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CareAlertCenter } from "@/components/alerts/CareAlertCenter";
import * as chime from "@/components/alerts/chime";
import { AuthContext, type AuthContextValue } from "@/context/auth-context";
import { LanguageProvider } from "@/context/LanguageContext";
import { translations } from "@/i18n";
import { api, type CheckinToday, type PatientCheckins, type User } from "@/lib/api";
import * as voice from "@/lib/voiceUtils";
import { moodWeek } from "./checkin-utils";
import { DailyCheckinCard } from "./DailyCheckinCard";
import { HelpTodayCard } from "./HelpTodayCard";
import { PatientCheckinsCard } from "./PatientCheckinsCard";

const week = Array.from({ length: 7 }, (_, i) => ({ date: `2026-12-${21 + i}`, topic: null, score: null })) as CheckinToday["week"];

const today = (over: Partial<CheckinToday> = {}): CheckinToday => ({
  date: "2026-12-27",
  topic: "sleep",
  status: "pending",
  score: null,
  note: null,
  week,
  suggest_epds: false,
  tip: null,
  emergency_message: null,
  ...over,
});

function Where() {
  const { pathname, search, hash } = useLocation();
  return <p data-testid="where">{pathname + search + hash}</p>;
}

function show(ui: React.ReactNode, role: User["role"] = "mother") {
  const auth = {
    user: { id: "u1", name: "Test", email: "t@example.com", phone: null, role, preferred_language: "en", is_verified: true, is_active: true },
    loading: false,
    signIn: async () => undefined,
    signUp: async () => undefined,
    signOut: async () => undefined,
  } as AuthContextValue;
  return render(
    <LanguageProvider>
      <AuthContext.Provider value={auth}>
        <MemoryRouter>
          {ui}
          <Where />
        </MemoryRouter>
      </AuthContext.Provider>
    </LanguageProvider>,
  );
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("DailyCheckinCard", () => {
  it("asks one question, saves the tap and note, then answers warmly with a sourced tip", async () => {
    vi.spyOn(api, "checkinToday").mockResolvedValue(today());
    const save = vi.spyOn(api, "saveCheckin").mockResolvedValue(
      today({ status: "answered", score: 2, tip: { topic: "sleep", title: "PPD support", publisher: "WHO reference", page: null } }),
    );
    show(<DailyCheckinCard moods={[]} consistency={0} />);
    expect(await screen.findByText("How did you sleep last night?")).toBeInTheDocument();
    expect(screen.getAllByRole("radio")).toHaveLength(5);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.click(screen.getByRole("radio", { name: "Hard" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Your note" }), "woke up a lot");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(save).toHaveBeenCalledWith({ topic: "sleep", score: 2, note: "woke up a lot", language: "en" });
    expect(await screen.findByText(/Thank you for telling us/)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Check-in saved.");
    expect(screen.getByText("Source: PPD support, WHO reference")).toBeInTheDocument();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
  });

  it("can be skipped, and answered or edited later the same day", async () => {
    vi.spyOn(api, "checkinToday").mockResolvedValue(today());
    const skip = vi.spyOn(api, "skipCheckin").mockResolvedValue(today({ status: "skipped" }));
    show(<DailyCheckinCard moods={[]} consistency={0} />);
    await userEvent.click(await screen.findByRole("button", { name: "Skip today" }));
    expect(skip).toHaveBeenCalledWith("sleep");
    await userEvent.click(await screen.findByRole("button", { name: "Answer now" }));
    expect(screen.getAllByRole("radio")).toHaveLength(5);
  });

  it("prefills the earlier answer when editing", async () => {
    vi.spyOn(api, "checkinToday").mockResolvedValue(today({ status: "answered", score: 4, note: "fine" }));
    show(<DailyCheckinCard moods={[]} consistency={0} />);
    await userEvent.click(await screen.findByRole("button", { name: "Change my answer" }));
    expect(screen.getByRole("radio", { name: "Good" })).toBeChecked();
    expect(screen.getByRole("textbox")).toHaveValue("fine");
  });

  it("shows the emergency template and 112 instead of a cheerful reply", async () => {
    vi.spyOn(api, "checkinToday").mockResolvedValue(
      today({ status: "answered", score: 5, suggest_epds: true, emergency_message: "Please get help now." }),
    );
    show(<DailyCheckinCard moods={[]} consistency={0} />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Please get help now.");
    expect(within(alert).getByRole("link", { name: "Call 112" })).toHaveAttribute("href", "tel:112");
    expect(screen.queryByText(/lovely to hear/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /EPDS/ })).not.toBeInTheDocument();
  });

  it("keeps the care-team note inside the card, so it never covers the emergency text", async () => {
    vi.spyOn(api, "checkinToday").mockResolvedValue(today({ status: "answered", score: 2, emergency_message: "Please get help now." }));
    vi.spyOn(api, "careAlertStream").mockImplementation(() => new Promise(() => undefined));
    vi.spyOn(api, "careAlerts").mockResolvedValue({
      alerts: [
        {
          id: "a1", alert_type: "self_harm", created_at: "2026-12-27T08:00:00Z", last_triggered_at: "2026-12-27T08:00:00Z", trigger_count: 1,
          mother_id: "u1", mother_name: "Test", recipient_role: "mother", unassigned: false, delivered_at: null, opened_at: null,
          acknowledged_at: null, events: [{ id: "e1", source: "checkin", created_at: "2026-12-27T08:00:00Z" }],
        },
      ],
      unread_count: 1,
      sound_enabled: true,
    });
    show(
      <>
        <CareAlertCenter />
        <DailyCheckinCard moods={[]} consistency={0} />
      </>,
    );
    const card = await screen.findByRole("region", { name: "Today's check-in" });
    expect(await within(card).findByText("Your care team has been notified")).toBeInTheDocument();
  });

  it("gently suggests the EPDS on a low trend", async () => {
    vi.spyOn(api, "checkinToday").mockResolvedValue(today({ status: "answered", score: 2, suggest_epds: true }));
    show(<DailyCheckinCard moods={[]} consistency={0} />);
    expect(await screen.findByRole("note")).toHaveTextContent("talk to your doctor");
    await userEvent.click(screen.getByRole("button", { name: "Take the EPDS questionnaire" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/ppd");
  });

  it("sends a recorded voice note to the voice endpoint", async () => {
    vi.spyOn(api, "checkinToday").mockResolvedValue(today());
    const file = new File(["audio"], "n.webm", { type: "audio/webm" });
    vi.spyOn(voice, "startAudioRecorder").mockImplementation(async (ready) => ({ stop: () => void ready(file) }));
    const send = vi.spyOn(api, "checkinVoice").mockResolvedValue(today({ status: "answered", score: 3 }));
    show(<DailyCheckinCard moods={[]} consistency={0} />);
    await userEvent.click(await screen.findByRole("radio", { name: "Okay" }));
    await userEvent.click(screen.getByRole("button", { name: "Record a voice note" }));
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Stop recording" }));
    expect(await screen.findByText("Voice note ready")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(send).toHaveBeenCalledWith(file, { topic: "sleep", score: 3, language: "en" });
  });

  it("keeps her answer when saving fails, and still offers the mood map if the question cannot load", async () => {
    const load = vi.spyOn(api, "checkinToday").mockResolvedValue(today());
    vi.spyOn(api, "saveCheckin").mockRejectedValue(new Error("offline"));
    const { unmount } = show(<DailyCheckinCard moods={[]} consistency={0} />);
    await userEvent.click(await screen.findByRole("radio", { name: "Good" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not save");
    expect(screen.getByRole("radio", { name: "Good" })).toBeChecked();
    unmount();
    load.mockRejectedValue(new Error("down"));
    show(<DailyCheckinCard moods={[]} consistency={0} />);
    await waitFor(() => expect(load).toHaveBeenCalled());
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Bright" })).toBeInTheDocument();
  });

  it("saves the mood, the answer and the note together, and sends the note only through the safety-checked check-in", async () => {
    vi.spyOn(api, "checkinToday").mockResolvedValue(today());
    const answer = vi.spyOn(api, "saveCheckin").mockResolvedValue(today({ status: "answered", score: 4, note: "slept well" }));
    const mood = vi.spyOn(api, "createMood").mockResolvedValue({ id: "m9", mood: "happy", note: null, created_at: "2026-12-27T08:00:00Z" });
    show(<DailyCheckinCard moods={[]} consistency={0} />);
    await userEvent.type(await screen.findByRole("textbox", { name: "Your note" }), "slept well");
    await userEvent.click(screen.getByRole("button", { name: "Bright" }));
    // A note without an answer would skip the safety check, so it cannot be saved yet.
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.getByText(/please also answer the question/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "Good" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mood).toHaveBeenCalledWith("happy", null));
    expect(answer).toHaveBeenCalledWith({ topic: "sleep", score: 4, note: "slept well", language: "en" });
    expect(await screen.findByText("slept well")).toBeInTheDocument();
  });

  it("shows the latest mood of each day in My week, from the same moods as the map", () => {
    const at = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString();
    const moods = [
      { id: "a", mood: "happy" as const, note: null, created_at: at(27, 18) },
      { id: "b", mood: "sad" as const, note: null, created_at: at(27, 9) },
      { id: "c", mood: "tired" as const, note: null, created_at: at(24, 9) },
      { id: "d", mood: "angry" as const, note: null, created_at: at(10, 9) },
    ];
    const answers = week.map((day) => (day.date === "2026-12-24" ? { ...day, topic: "sleep" as const, score: 2 } : day));
    const days = moodWeek(moods, answers, new Date(2026, 11, 27, 20));
    expect(days.map((day) => day.mood)).toEqual([null, null, null, "tired", null, null, "happy"]);
    expect(days[3]).toMatchObject({ key: "2026-12-24", topic: "sleep", score: 2 });
  });
});

describe("notification centre", () => {
  beforeEach(() => {
    vi.spyOn(api, "careAlerts").mockResolvedValue({ alerts: [], unread_count: 0, sound_enabled: true });
    vi.spyOn(api, "careAlertStream").mockImplementation(() => new Promise(() => undefined));
  });

  it("reminds the mother once, until she answers or skips", async () => {
    const load = vi.spyOn(api, "checkinToday").mockResolvedValue(today());
    show(<CareAlertCenter />);
    expect(await screen.findByTestId("quiet-dot")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Notifications/ }));
    expect(screen.getByText("Today's check-in")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Answer now" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/dashboard#daily-checkin");
    load.mockResolvedValue(today({ status: "skipped" }));
    window.dispatchEvent(new Event("nurtureher:checkin-changed"));
    await waitFor(() => expect(screen.queryByTestId("quiet-dot")).not.toBeInTheDocument());
  });

  it("shows the doctor a quiet trend note with no pop-up, alarm or red badge", async () => {
    vi.spyOn(api, "checkinNotices").mockResolvedValue([
      { id: "n1", mother_id: "m1", mother_name: "Asha", reason: "low_streak", created_at: "2026-12-27T08:00:00Z", opened_at: null },
    ]);
    const opened = vi.spyOn(api, "openCheckinNotice").mockResolvedValue(undefined);
    const alarm = vi.spyOn(chime, "startAlarm").mockImplementation(() => undefined);
    show(<CareAlertCenter />, "doctor");
    expect(await screen.findByTestId("quiet-dot")).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.queryByTestId("care-alert-unread")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Notifications/ }));
    expect(screen.getByText("Check-in trend · Asha")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Open patient view" }));
    expect(opened).toHaveBeenCalledWith("n1");
    expect(screen.getByTestId("where")).toHaveTextContent("/doctor?patient=m1");
    expect(alarm).not.toHaveBeenCalled();
  });
});

describe("PatientCheckinsCard", () => {
  const data = (over: Partial<PatientCheckins> = {}): PatientCheckins => ({
    days: [
      { date: "2026-12-26", topic: "mood", score: 2, note: null },
      { date: "2026-12-27", topic: "sleep", score: 1, note: null },
    ],
    days_missed: 4,
    answered: 2,
    low_trend: "low_streak",
    notes_shared: false,
    ...over,
  });

  it("shows scores per question, missed days and the flag, and says her words are hidden", async () => {
    vi.spyOn(api, "patientCheckins").mockResolvedValue(data());
    show(<PatientCheckinsCard patientId="m1" />, "doctor");
    const card = await screen.findByRole("region", { name: "Daily check-ins" });
    expect(await within(card).findByText(/Three low days in a row/)).toBeInTheDocument();
    expect(within(card).getByText("Days missed").nextSibling).toHaveTextContent("4");
    expect(within(card).getByTitle(/Mood: 2\/5/)).toHaveTextContent("2");
    expect(card).toHaveTextContent("chat sharing is off");
  });

  it("shows her words only when shared, and labels the AI summary", async () => {
    vi.spyOn(api, "patientCheckins").mockResolvedValue(
      data({ notes_shared: true, days: [{ date: "2026-12-27", topic: "sleep", score: 1, note: "woke a lot" }] }),
    );
    const ai = vi.spyOn(api, "patientCheckinSummary").mockResolvedValue({ summary: "Scores were low." });
    show(<PatientCheckinsCard patientId="m1" />, "doctor");
    expect(await screen.findByText("woke a lot")).toBeInTheDocument();
    expect(ai).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Summarise trend with AI" }));
    expect(await screen.findByText("Scores were low.")).toBeInTheDocument();
    expect(screen.getByText("AI-generated, check before acting")).toBeInTheDocument();
  });
});

describe("HelpTodayCard", () => {
  it("gives two practical ideas for the theme, and nothing when consent is off", async () => {
    const help = vi.spyOn(api, "checkinCaregiverHelp").mockResolvedValue({ topic: "sleep" });
    const { unmount } = show(<HelpTodayCard accessId="a1" />, "caregiver");
    const card = await screen.findByRole("region", { name: "How to help her today" });
    expect(within(card).getAllByRole("listitem")).toHaveLength(2);
    expect(card).toHaveTextContent("night feed");
    unmount();
    help.mockRejectedValue(new Error("Wellness sharing is not consented"));
    show(<HelpTodayCard accessId="a1" />, "caregiver");
    await waitFor(() => expect(help).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });
});

describe("translations", () => {
  it("has translated questions and tips in every language, keeping placeholders", () => {
    for (const [lang, t] of Object.entries(translations)) {
      expect(t.checkin.tipSource).toContain("{source}");
      expect(t.checkin.tipPage).toContain("{page}");
      if (lang === "en") continue;
      for (const topic of Object.keys(t.checkin.questions) as Array<keyof typeof t.checkin.questions>) {
        expect(t.checkin.questions[topic]).not.toBe(translations.en.checkin.questions[topic]);
        expect(t.checkin.tips[topic]).not.toBe(translations.en.checkin.tips[topic]);
      }
    }
  });
});
