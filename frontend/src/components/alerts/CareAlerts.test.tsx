import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/context/LanguageContext";
import { api, type CareAlert } from "@/lib/api";
import { AlertSoundSetting } from "./AlertSoundSetting";
import { CareAlertCenter } from "./CareAlertCenter";
import * as chime from "./chime";

const auth = vi.hoisted(() => ({ role: "doctor" as string }));
vi.mock("@/context/useAuth", () => ({
  useAuth: () => ({ user: { id: `${auth.role}-1`, name: "Me", role: auth.role }, loading: false }),
}));

afterEach(() => {
  cleanup();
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
    delivered_at: "2026-12-04T10:00:05Z",
    acknowledged_at: null,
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
    const play = vi.spyOn(chime, "playChime").mockReturnValue(true);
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
    vi.spyOn(chime, "playChime").mockReturnValue(true);
    renderCenter();
    await userEvent.click(await screen.findByRole("button", { name: "Open patient view" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/doctor?patient=m1");
  });

  it("stays silent when muted but still shows the pop-up", async () => {
    auth.role = "caregiver";
    vi.spyOn(api, "careAlerts").mockResolvedValue({
      alerts: [alert({ recipient_role: "caregiver", alert_type: "high_depression" })],
      unread_count: 1,
      sound_enabled: false,
    });
    const play = vi.spyOn(chime, "playChime").mockReturnValue(true);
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
    const play = vi.spyOn(chime, "playChime").mockReturnValue(true);
    renderCenter();
    const note = await screen.findByRole("status");
    expect(note).toHaveTextContent("Your care team has been notified");
    expect(note).toHaveTextContent("call 112");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(play).not.toHaveBeenCalled();
  });

  it("renders nothing for admins", () => {
    auth.role = "admin";
    const list = vi.spyOn(api, "careAlerts");
    const { container } = renderCenter();
    expect(list).not.toHaveBeenCalled();
    expect(container.querySelector("[role=alertdialog]")).toBeNull();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("portals the pop-up to the body so a filtered header cannot clip it, and scrolls inside when tall", async () => {
    auth.role = "doctor";
    vi.spyOn(api, "careAlerts").mockResolvedValue({ alerts: [alert()], unread_count: 1, sound_enabled: true });
    vi.spyOn(chime, "playChime").mockReturnValue(true);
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

  it("portals the mother's note to the body too", async () => {
    auth.role = "mother";
    vi.spyOn(api, "careAlerts").mockResolvedValue({ alerts: [alert({ recipient_role: "mother" })], unread_count: 1, sound_enabled: true });
    vi.spyOn(chime, "playChime").mockReturnValue(true);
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
