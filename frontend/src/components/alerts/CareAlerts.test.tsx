import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/context/LanguageContext";
import { api, type CareAlert, type CareAlertList } from "@/lib/api";
import { AlertSoundSetting } from "./AlertSoundSetting";
import { CareAlertCenter } from "./CareAlertCenter";
import { UnassignedEmergencies } from "./UnassignedEmergencies";
import * as chime from "./chime";
import { setMotherNoteSlot } from "./mother-note-slot";

const auth = vi.hoisted(() => ({ role: "doctor" as string }));
vi.mock("@/context/useAuth", () => ({
  useAuth: () => ({ user: { id: `${auth.role}-1`, name: "Me", role: auth.role }, loading: false }),
}));

beforeEach(() => {
  // Default: live stream unavailable, so the polling fallback is used.
  vi.spyOn(api, "careAlertStream").mockRejectedValue(new Error("offline"));
  vi.spyOn(api, "openCareAlert").mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  chime.stopAlarm();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

function alert(extra: Partial<CareAlert> = {}): CareAlert {
  return {
    id: "a1",
    alert_type: "self_harm",
    created_at: "2026-12-04T10:00:00Z",
    last_triggered_at: "2026-12-04T10:00:00Z",
    trigger_count: 1,
    mother_id: "m1",
    mother_name: "Asha Rao",
    recipient_role: "doctor",
    unassigned: false,
    delivered_at: "2026-12-04T10:00:05Z",
    opened_at: null,
    acknowledged_at: null,
    events: [{ id: "e1", source: "chat", created_at: "2026-12-04T10:00:00Z" }],
    ...extra,
  };
}

function Where() {
  const loc = useLocation();
  return <p data-testid="where">{loc.pathname + loc.search}</p>;
}

function renderCenter() {
  return render(
    <LanguageProvider>
      <MemoryRouter initialEntries={["/"]}>
        <CareAlertCenter />
        <Routes>
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </LanguageProvider>,
  );
}

describe("CareAlertCenter", () => {
  it("shows a pop-up with type and name (no message text), chimes once, and acknowledges", async () => {
    auth.role = "doctor";
    vi.spyOn(api, "careAlerts").mockResolvedValue({ alerts: [alert()], unread_count: 1, sound_enabled: true });
    const ack = vi.spyOn(api, "acknowledgeCareAlert").mockResolvedValue(undefined);
    const play = vi.spyOn(chime, "startAlarm").mockImplementation(() => undefined);
    renderCenter();

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Self-harm risk");
    expect(dialog).toHaveTextContent("Asha Rao may need attention now.");
    expect(screen.getByTestId("care-alert-unread")).toHaveTextContent("1");
    expect(play).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "Acknowledge" }));
    expect(ack).toHaveBeenCalledWith("a1");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(screen.queryByTestId("care-alert-unread")).not.toBeInTheDocument();
  });

  it("opens the patient view for doctors", async () => {
    auth.role = "doctor";
    vi.spyOn(api, "careAlerts").mockResolvedValue({ alerts: [alert()], unread_count: 1, sound_enabled: true });
    vi.spyOn(api, "acknowledgeCareAlert").mockResolvedValue(undefined);
    vi.spyOn(chime, "startAlarm").mockImplementation(() => undefined);
    renderCenter();
    await userEvent.click(await screen.findByRole("button", { name: "Open patient view" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/doctor?patient=m1&alert=a1&case=latest");
  });

  it("stays silent when muted but still shows the pop-up", async () => {
    auth.role = "caregiver";
    vi.spyOn(api, "careAlerts").mockResolvedValue({
      alerts: [alert({ recipient_role: "caregiver", alert_type: "high_depression" })],
      unread_count: 1,
      sound_enabled: false,
    });
    const play = vi.spyOn(chime, "startAlarm").mockImplementation(() => undefined);
    renderCenter();
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("High depression risk");
    expect(screen.getByRole("button", { name: "Open her shared status" })).toBeInTheDocument();
    expect(play).not.toHaveBeenCalled();
  });

  it("shows the mother a gentle note with SOS guidance and no chime", async () => {
    auth.role = "mother";
    vi.spyOn(api, "careAlerts").mockResolvedValue({
      alerts: [alert({ recipient_role: "mother" })],
      unread_count: 1,
      sound_enabled: true,
    });
    const play = vi.spyOn(chime, "startAlarm").mockImplementation(() => undefined);
    renderCenter();
    const note = await screen.findByRole("status");
    expect(note).toHaveTextContent("Your care team has been notified");
    expect(note).toHaveTextContent("call 112");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(play).not.toHaveBeenCalled();
  });

  it("shows the call-112 note, without an alarm, when a mother has no care team", async () => {
    auth.role = "mother";
    vi.spyOn(api, "careAlerts").mockResolvedValue({
      alerts: [alert({ recipient_role: "mother", unassigned: true })],
      unread_count: 1,
      sound_enabled: true,
    });
    const play = vi.spyOn(chime, "startAlarm").mockImplementation(() => undefined);
    renderCenter();
    const note = await screen.findByRole("status");
    expect(note).toHaveTextContent("Call 112 now");
    expect(note).not.toHaveTextContent("has been notified");
    expect(play).not.toHaveBeenCalled();
  });

  it("alerts admins about an unassigned emergency and lists it in the admin portal", async () => {
    auth.role = "admin";
    vi.spyOn(api, "careAlerts").mockResolvedValue({
      alerts: [alert({ recipient_role: "admin", unassigned: true })],
      unread_count: 1,
      sound_enabled: true,
    });
    const play = vi.spyOn(chime, "startAlarm").mockImplementation(() => undefined);
    renderCenter();
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Unassigned emergency");
    expect(dialog).toHaveTextContent("Asha Rao has no doctor or caregiver");
    expect(play).toHaveBeenCalledTimes(1);
    cleanup();
    render(
      <LanguageProvider>
        <MemoryRouter initialEntries={["/admin?alert=a1"]}>
          <UnassignedEmergencies />
        </MemoryRouter>
      </LanguageProvider>,
    );
    const card = await screen.findByRole("region", { name: "Unassigned emergency" });
    const linked = within(card).getByRole("listitem", { current: true });
    expect(linked).toHaveTextContent("Self-harm risk · Asha Rao");
    expect(linked).toHaveTextContent("Chat message");
  });

  it("splits New and Earlier, and logs an opening each time details are shown", async () => {
    auth.role = "doctor";
    vi.spyOn(api, "careAlerts").mockResolvedValue({
      alerts: [alert(), alert({ id: "a2", mother_name: "Old Case", acknowledged_at: "2026-12-04T10:01:00Z" })],
      unread_count: 1,
      sound_enabled: false,
    });
    const open = vi.spyOn(api, "openCareAlert").mockResolvedValue(undefined);
    renderCenter();
    await screen.findByRole("alertdialog");
    await userEvent.click(screen.getByRole("button", { name: /^Notifications/ }));
    const fresh = within(screen.getByRole("region", { name: "New" }));
    expect(within(screen.getByRole("region", { name: "Earlier" })).getByText(/Old Case/)).toBeInTheDocument();
    expect(fresh.getByText("Not opened yet")).toBeInTheDocument();
    expect(open).not.toHaveBeenCalled();
    await userEvent.click(fresh.getByRole("button", { name: "View details" }));
    expect(open).toHaveBeenCalledWith("a1");
    expect(fresh.getByText(/Chat message/)).toBeInTheDocument();
    expect(fresh.getByText(/You opened this/)).toBeInTheDocument();
    await userEvent.click(fresh.getByRole("button", { name: "Hide details" }));
    expect(open).toHaveBeenCalledTimes(1);
    await userEvent.click(fresh.getByRole("button", { name: "View details" }));
    expect(open).toHaveBeenCalledTimes(2);
  });

  it("portals the pop-up to the body so a filtered header cannot clip it, and scrolls inside when tall", async () => {
    auth.role = "doctor";
    vi.spyOn(api, "careAlerts").mockResolvedValue({ alerts: [alert()], unread_count: 1, sound_enabled: true });
    vi.spyOn(chime, "startAlarm").mockImplementation(() => undefined);
    const { container } = render(
      <LanguageProvider>
        <MemoryRouter>
          <header data-testid="header" className="sticky top-0 backdrop-blur-2xl">
            <CareAlertCenter />
          </header>
        </MemoryRouter>
      </LanguageProvider>,
    );
    const dialog = await screen.findByRole("alertdialog");
    const overlay = screen.getByTestId("care-alert-overlay");
    expect(screen.getByTestId("header")).not.toContainElement(dialog);
    expect(container).not.toContainElement(dialog);
    expect(overlay.parentElement).toBe(document.body);
    expect(overlay).toHaveClass("fixed", "inset-0", "flex", "items-center", "justify-center", "p-4");
    expect(dialog.className).toMatch(/max-h-\[calc\(100dvh-2rem\)\]/);
    expect(dialog).toHaveClass("overflow-y-auto");
  });

  it("puts the mother's note in the chat's slot above the composer, not floating over it", async () => {
    auth.role = "mother";
    vi.spyOn(api, "careAlerts").mockResolvedValue({ alerts: [alert({ recipient_role: "mother" })], unread_count: 1, sound_enabled: true });
    render(
      <LanguageProvider>
        <MemoryRouter>
          <CareAlertCenter />
          <div data-testid="slot" ref={setMotherNoteSlot} />
        </MemoryRouter>
      </LanguageProvider>,
    );
    const note = await screen.findByRole("status");
    expect(screen.getByTestId("slot")).toContainElement(note);
    expect(note).not.toHaveClass("fixed");
  });

  it("portals the mother's note to the body too", async () => {
    auth.role = "mother";
    vi.spyOn(api, "careAlerts").mockResolvedValue({ alerts: [alert({ recipient_role: "mother" })], unread_count: 1, sound_enabled: true });
    vi.spyOn(chime, "startAlarm").mockImplementation(() => undefined);
    const { container } = renderCenter();
    const note = await screen.findByRole("status");
    expect(container).not.toContainElement(note);
    expect(note.parentElement).toBe(document.body);
    expect(note).toHaveClass("overflow-y-auto");
  });
});

describe("AlertSoundSetting", () => {
  it("loads the saved preference and saves the mute toggle", async () => {
    vi.spyOn(api, "careAlertPreferences").mockResolvedValue({ sound_enabled: true });
    const save = vi.spyOn(api, "setCareAlertSound").mockResolvedValue({ sound_enabled: false });
    const heard = vi.fn();
    window.addEventListener(chime.SOUND_PREF_EVENT, heard);
    render(
      <LanguageProvider>
        <AlertSoundSetting />
      </LanguageProvider>,
    );
    const toggle = await screen.findByRole("switch", { name: "Alert sound" });
    await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "true"));
    await userEvent.click(toggle);
    expect(save).toHaveBeenCalledWith(false);
    await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "false"));
    expect(screen.getByText("Sound off")).toBeInTheDocument();
    expect(heard).toHaveBeenCalled();
    window.removeEventListener(chime.SOUND_PREF_EVENT, heard);
  });
});

/** A controllable live stream: push(data) delivers an SSE "alerts" event to the component. */
function liveStream() {
  let send: ((data: CareAlertList) => void) | null = null;
  vi.spyOn(api, "careAlertStream").mockImplementation(
    (onAlerts, signal) =>
      new Promise<void>((resolve) => {
        send = onAlerts;
        signal.addEventListener("abort", () => resolve());
      }),
  );
  return {
    push: (alerts: CareAlert[], sound_enabled = true) =>
      act(() => send!({ alerts, unread_count: alerts.filter((a) => !a.acknowledged_at).length, sound_enabled })),
    ready: () => waitFor(() => expect(send).not.toBeNull()),
  };
}

describe("CareAlertCenter live delivery", () => {
  it("shows a pushed alert, and every new trigger on the same case pops up and alarms again", async () => {
    auth.role = "doctor";
    vi.spyOn(api, "careAlerts").mockResolvedValue({ alerts: [], unread_count: 0, sound_enabled: true });
    vi.spyOn(api, "acknowledgeCareAlert").mockResolvedValue(undefined);
    const start = vi.spyOn(chime, "startAlarm").mockImplementation(() => undefined);
    const stop = vi.spyOn(chime, "stopAlarm");
    const stream = liveStream();
    renderCenter();
    await stream.ready();

    stream.push([alert({ alert_type: "urgent_medical" })]);
    expect(await screen.findByRole("alertdialog")).toHaveTextContent("Asha Rao may need attention now.");
    expect(start).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "Acknowledge" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(stop).toHaveBeenCalled();

    // Third trigger on the same case 10 minutes later: re-armed by the server, so it alerts again.
    stream.push([alert({ alert_type: "urgent_medical", trigger_count: 3, last_triggered_at: "2026-12-04T10:10:00Z" })]);
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Alert 3 for her in 10 min");
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("does not sound the alarm when muted", async () => {
    auth.role = "caregiver";
    vi.spyOn(api, "careAlerts").mockResolvedValue({ alerts: [], unread_count: 0, sound_enabled: false });
    const start = vi.spyOn(chime, "startAlarm").mockImplementation(() => undefined);
    const stream = liveStream();
    renderCenter();
    await stream.ready();
    stream.push([alert({ recipient_role: "caregiver" })], false);
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(start).not.toHaveBeenCalled();
  });

  it("shows the mother her note again for each new trigger, without an alarm", async () => {
    auth.role = "mother";
    vi.spyOn(api, "careAlerts").mockResolvedValue({ alerts: [], unread_count: 0, sound_enabled: true });
    vi.spyOn(api, "acknowledgeCareAlert").mockResolvedValue(undefined);
    const start = vi.spyOn(chime, "startAlarm").mockImplementation(() => undefined);
    const stream = liveStream();
    renderCenter();
    await stream.ready();
    stream.push([alert({ recipient_role: "mother" })]);
    await userEvent.click(await screen.findByRole("button", { name: "Acknowledge" }));
    await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
    stream.push([alert({ recipient_role: "mother", trigger_count: 2 })]);
    expect(await screen.findByRole("status")).toHaveTextContent("Your care team has been notified");
    expect(start).not.toHaveBeenCalled();
  });
});

describe("care alert alarm", () => {
  it("beeps every 10 seconds for at most a minute, restarts on a new alert, and stops on demand", () => {
    vi.useFakeTimers();
    const beeps: number[] = [];
    class FakeCtx {
      state = "running";
      currentTime = 0;
      destination = {};
      resume = () => Promise.resolve();
      createOscillator = () => {
        beeps.push(1);
        return { type: "", frequency: { value: 0 }, connect: (n: unknown) => n, start: () => undefined, stop: () => undefined };
      };
      createGain = () => ({
        gain: { setValueAtTime: () => undefined, exponentialRampToValueAtTime: () => undefined },
        connect: (n: unknown) => n,
      });
    }
    vi.stubGlobal("AudioContext", FakeCtx);
    try {
      chime.unlockChime();
      const bursts = () => beeps.length / 8;
      chime.startAlarm();
      expect(bursts()).toBe(1);
      vi.advanceTimersByTime(chime.ALARM_MAX_MS + 30_000);
      expect(bursts()).toBe(6); // 0, 10, 20, 30, 40, 50 s
      expect(chime.isAlarmActive()).toBe(false);

      chime.startAlarm();
      vi.advanceTimersByTime(25_000);
      chime.startAlarm(); // a new alert restarts the cycle
      vi.advanceTimersByTime(chime.ALARM_MAX_MS);
      expect(bursts()).toBe(6 + 3 + 6);
      chime.startAlarm();
      chime.stopAlarm();
      vi.advanceTimersByTime(30_000);
      expect(bursts()).toBe(16);
    } finally {
      chime.stopAlarm();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
});
