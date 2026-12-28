import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { AuthContext, type AuthContextValue } from "./context/auth-context";
import { LanguageProvider } from "./context/LanguageContext";
import type { UserRole } from "./lib/api";

// Stand-ins for each role's home page, so this test checks routing only.
vi.mock("@/layout/AppShell", () => ({ AppShell: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock("@/pages/Dashboard", () => ({ Dashboard: () => <p>mother dashboard</p> }));
vi.mock("@/pages/DoctorDashboard", () => ({ DoctorDashboard: () => <p>doctor dashboard</p> }));
vi.mock("@/pages/AdminDashboard", () => ({ AdminDashboard: () => <p>admin dashboard</p> }));
vi.mock("@/pages/CaregiverPage", () => ({ CaregiverPage: () => <p>caregiver dashboard</p> }));

afterEach(() => cleanup());

function Where() {
  return <output data-testid="path">{useLocation().pathname}</output>;
}

function renderAs(role: UserRole, path: string) {
  const auth: AuthContextValue = {
    user: { id: "u1", name: "Test User", email: "u@example.com", phone: null, role, preferred_language: "en", is_verified: true, is_active: true },
    loading: false,
    signIn: async () => undefined,
    signUp: async () => undefined,
    signOut: async () => undefined,
  };
  return render(
    <LanguageProvider>
      <AuthContext.Provider value={auth}>
        <MemoryRouter initialEntries={[path]}>
          <App />
          <Where />
        </MemoryRouter>
      </AuthContext.Provider>
    </LanguageProvider>,
  );
}

describe("home route per role (C1)", () => {
  it("sends a mother from / to the merged dashboard at /dashboard", async () => {
    renderAs("mother", "/");
    expect(await screen.findByText("mother dashboard")).toBeInTheDocument();
    expect(screen.getByTestId("path")).toHaveTextContent("/dashboard");
  });

  it.each([
    ["doctor", "doctor dashboard"],
    ["admin", "admin dashboard"],
    ["caregiver", "caregiver dashboard"],
  ] as [UserRole, string][])("keeps / as the %s home page", async (role, text) => {
    renderAs(role, "/");
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.getByTestId("path")).toHaveTextContent(/^\/$/);
  });

  it("redirects the old /insights address to /dashboard", async () => {
    renderAs("mother", "/insights");
    expect(await screen.findByText("mother dashboard")).toBeInTheDocument();
    expect(screen.getByTestId("path")).toHaveTextContent("/dashboard");
  });
});
