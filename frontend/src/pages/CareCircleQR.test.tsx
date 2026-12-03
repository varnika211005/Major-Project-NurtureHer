import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CareCircleQRPage } from "./CareCircleQR";
import { api } from "@/lib/api";
import { LanguageProvider } from "@/context/LanguageContext";
import { AuthContext, type AuthContextValue } from "@/context/auth-context";

const mother: AuthContextValue = {
  user: { id: "m1", name: "Ananya", email: "m@example.com", phone: null, role: "mother", preferred_language: "en", is_verified: true, is_active: true },
  loading: false,
  signIn: async () => undefined,
  signUp: async () => undefined,
  signOut: async () => undefined,
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("CareCircle Configured Information Scope (C4)", () => {
  it("starts with every scope unselected, matching the backend defaults", async () => {
    vi.spyOn(api, "getCareCircleQR").mockResolvedValue({ token: "tok", qr_payload: "/caregiver?tab=connect&token=tok", expires_at: "2027-01-01T00:00:00Z" });
    vi.spyOn(api, "careCircleRequests").mockResolvedValue([]);
    render(
      <AuthContext.Provider value={mother}>
        <MemoryRouter>
          <LanguageProvider>
            <CareCircleQRPage />
          </LanguageProvider>
        </MemoryRouter>
      </AuthContext.Provider>,
    );
    await waitFor(() => expect(screen.getByText("Configured Information Scope")).toBeInTheDocument());
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes).toHaveLength(5);
    for (const box of boxes) expect(box).not.toBeChecked();
  });
});
