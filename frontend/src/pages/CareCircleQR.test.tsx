import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CareCircleQRPage } from "./CareCircleQR";
import { api, type CareCircleRequestItem, type CareCircleScopes } from "@/lib/api";
import { LanguageProvider } from "@/context/LanguageContext";
import { AuthContext, type AuthContextValue } from "@/context/auth-context";

const mother: AuthContextValue = {
  user: { id: "m1", name: "Ananya", email: "m@example.com", phone: null, role: "mother", preferred_language: "en", is_verified: true, is_active: true },
  loading: false,
  signIn: async () => undefined,
  signUp: async () => undefined,
  signOut: async () => undefined,
};

function access(id: string, overrides: Partial<CareCircleRequestItem> = {}): CareCircleRequestItem {
  return {
    id,
    requester_name: "Ramesh",
    requester_email: "r@example.com",
    requester_role: "caregiver",
    relationship_label: "Caregiver",
    status: "approved",
    share_emergency: false,
    share_risk_category: false,
    share_wellness_summary: false,
    share_nutrition: false,
    share_chat_history: false,
    share_doctor_notes: false,
    requested_at: "2026-11-01T00:00:00Z",
    responded_at: "2026-11-02T00:00:00Z",
    revoked_at: null,
    ...overrides,
  };
}

/** A tiny stand-in for the backend: what respond saves is what the requests list returns next. */
function fakeBackend(initial: CareCircleRequestItem[]) {
  let rows = initial.map((row) => ({ ...row }));
  vi.spyOn(api, "careCircleRequests").mockImplementation(async () => rows.map((row) => ({ ...row })));
  const respond = vi.spyOn(api, "respondCareCircleRequest").mockImplementation(async (id: string, action: "approve" | "reject", scopes?: CareCircleScopes) => {
    rows = rows.map((row) => (row.id === id ? { ...row, ...scopes, status: action === "approve" ? "approved" : "rejected" } : row));
    return { id, status: "approved", message: "ok" };
  });
  return { respond, rows: () => rows };
}

function renderPage() {
  return render(
    <AuthContext.Provider value={mother}>
      <MemoryRouter>
        <LanguageProvider>
          <CareCircleQRPage />
        </LanguageProvider>
      </MemoryRouter>
    </AuthContext.Provider>,
  );
}

const box = (name: RegExp) => screen.getByRole("checkbox", { name });

beforeEach(() => {
  vi.spyOn(api, "getCareCircleQR").mockResolvedValue({ token: "tok", qr_payload: "/caregiver?tab=connect&token=tok", expires_at: "2027-01-01T00:00:00Z" });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("CareCircle Configured Information Scope (C4)", () => {
  it("starts with every scope unselected when nothing has been saved yet", async () => {
    fakeBackend([]);
    renderPage();
    await waitFor(() => expect(screen.getByText("Configured Information Scope")).toBeInTheDocument());
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes).toHaveLength(5);
    for (const b of boxes) expect(b).not.toBeChecked();
    expect(screen.getByText(/No one is approved yet/)).toBeInTheDocument();
  });

  it("loads the saved scopes of an approved connection when the page opens", async () => {
    fakeBackend([access("a1", { share_emergency: true, share_nutrition: true })]);
    renderPage();
    await waitFor(() => expect(box(/Emergency Details/)).toBeChecked());
    expect(box(/Nutrition Preferences/)).toBeChecked();
    expect(box(/Screening Risk Category/)).not.toBeChecked();
    expect(box(/Conversation History/)).not.toBeChecked();
  });

  it("saves a ticked scope through the consent API and still shows it ticked after a reload", async () => {
    const backend = fakeBackend([access("a1", { share_emergency: true, share_doctor_notes: true })]);
    const user = userEvent.setup();
    const first = renderPage();
    await waitFor(() => expect(box(/Emergency Details/)).toBeChecked());

    await user.click(box(/Conversation History/));
    await waitFor(() => expect(screen.getByText("Sharing choices saved.")).toBeInTheDocument());
    expect(backend.respond).toHaveBeenCalledTimes(1);
    expect(backend.respond).toHaveBeenCalledWith("a1", "approve", {
      share_emergency: true,
      share_risk_category: false,
      share_wellness_summary: false,
      share_nutrition: false,
      share_chat_history: true,
      share_doctor_notes: true, // the hidden scope is sent back unchanged
    });

    // Reload the page: the box comes back ticked from the saved value.
    first.unmount();
    renderPage();
    await waitFor(() => expect(box(/Conversation History/)).toBeChecked());
    expect(box(/Emergency Details/)).toBeChecked();

    // Unticking is saved too.
    await user.click(box(/Emergency Details/));
    await waitFor(() => expect(backend.rows()[0].share_emergency).toBe(false));
    expect(backend.rows()[0].share_chat_history).toBe(true);
  });

  it("only updates approved connections, never pending, rejected or revoked ones", async () => {
    const backend = fakeBackend([
      access("approved"),
      access("pending", { status: "pending", responded_at: null }),
      access("revoked", { status: "revoked", revoked_at: "2026-11-05T00:00:00Z" }),
      access("rejected", { status: "rejected" }),
    ]);
    const user = userEvent.setup();
    renderPage();
    await waitFor(() => expect(screen.getAllByRole("checkbox")).toHaveLength(5));
    await user.click(box(/Screening Risk Category/));
    await waitFor(() => expect(screen.getByText("Sharing choices saved.")).toBeInTheDocument());
    expect(backend.respond).toHaveBeenCalledTimes(1);
    expect(backend.respond.mock.calls[0][0]).toBe("approved");
  });

  it("shows a mixed state when approved connections differ", async () => {
    fakeBackend([access("a1", { share_wellness_summary: true }), access("a2", { requester_name: "Doctor" })]);
    renderPage();
    await waitFor(() => expect(screen.getByText("On for some of your connections")).toBeInTheDocument());
    const wellness = box(/High-Level Wellness/) as HTMLInputElement;
    expect(wellness.indeterminate).toBe(true);
    expect(wellness).not.toBeChecked();
  });

  it("puts the box back and says so when saving fails", async () => {
    fakeBackend([access("a1")]);
    vi.mocked(api.respondCareCircleRequest).mockRejectedValue(new Error("network"));
    const user = userEvent.setup();
    renderPage();
    await waitFor(() => expect(screen.getAllByRole("checkbox")).toHaveLength(5));
    await user.click(box(/Nutrition Preferences/));
    await waitFor(() => expect(screen.getByText(/Could not save your sharing choices/)).toBeInTheDocument());
    expect(box(/Nutrition Preferences/)).not.toBeChecked();
  });
});
