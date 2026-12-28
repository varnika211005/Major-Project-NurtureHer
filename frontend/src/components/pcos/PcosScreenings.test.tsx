import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { loadUiLanguage } from "@/i18n/tr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext, type AuthContextValue } from "@/context/auth-context";
import { LanguageProvider } from "@/context/LanguageContext";
import { api, type CareCircleRequestItem, type Conversation, type PCOSPrediction } from "@/lib/api";
import * as report from "@/lib/reportPdf";
import { doctorsWhoSeeScreenings, isRetakeDue } from "./pcos-history";
import { PcosScreenings } from "./PcosScreenings";

const item = (over: Partial<PCOSPrediction> = {}): PCOSPrediction => ({
  id: "p1",
  risk_level: "moderate",
  probability: 0.4321,
  recommendations: "server text",
  created_at: "2026-12-26T10:00:00Z",
  top_factors: [
    { feature: "Cycle", value: 4, shap_value: 0.2 },
    { feature: "Hair growth", value: 1, shap_value: 0.1 },
    { feature: "BMI", value: 22.1, shap_value: -0.05 },
  ],
  ...over,
});
const conversation = { kind: "mother_doctor", members: [{ id: "d1", name: "Dr. Rao", role: "doctor" }] } as unknown as Conversation;
const share = (over: Partial<CareCircleRequestItem>) =>
  ({ requester_name: "Dr. Rao", requester_role: "doctor", status: "approved", revoked_at: null, share_risk_category: true, ...over }) as CareCircleRequestItem;

function show(history: PCOSPrediction[], onRetake = vi.fn()) {
  const auth = { user: { id: "m", name: "Asha", role: "mother" }, loading: false } as unknown as AuthContextValue;
  return render(
    <LanguageProvider>
      <AuthContext.Provider value={auth}>
        <PcosScreenings history={history} onRetake={onRetake} />
      </AuthContext.Provider>
    </LanguageProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(api, "conversations").mockResolvedValue({ conversations: [conversation], total_unread: 0 });
  vi.spyOn(api, "careCircleRequests").mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("PcosScreenings", () => {
  it("shows date, tier, meaning, factors and the supported status, but never the probability", async () => {
    const { container } = show([item()]);
    expect(screen.getAllByRole("heading")).toHaveLength(1);
    expect(screen.getByRole("heading", { name: "My PCOS screenings" })).toBeInTheDocument();
    expect(screen.getByText("26 Dec 2026")).toBeInTheDocument();
    expect(screen.getByText("Moderate risk")).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "What influenced this estimate" })).getAllByRole("listitem")).toHaveLength(3);
    expect(await screen.findByText("Shared with Dr. Rao")).toBeInTheDocument();
    expect(container).not.toHaveTextContent(/43|%|server text|reviewed/i);
    expect(screen.queryByText(/last time/)).not.toBeInTheDocument();
  });

  it("compares with last time by tier, expands details and prints without the probability", async () => {
    const print = vi.spyOn(report, "generatePrintableReportWindow").mockImplementation(() => undefined);
    show([item({ id: "old", risk_level: "high", created_at: "2026-09-01T10:00:00Z", top_factors: null }), item()]);
    expect(screen.getByText("Lower than last time")).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("button", { name: "View details" })[0]);
    expect(screen.getByText(/Irregular · Raised the estimate/)).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("button", { name: /Download or print/ })[0]);
    expect(JSON.stringify(print.mock.calls[0][0])).not.toMatch(/43|%/);
  });

  it("has a friendly empty state that starts a screening", async () => {
    const start = vi.fn();
    show([], start);
    await userEvent.click(screen.getByRole("button", { name: "Take screening" }));
    expect(start).toHaveBeenCalled();
  });

  it("shows no status when it cannot be known", async () => {
    vi.mocked(api.conversations).mockRejectedValue(new Error("down"));
    show([item()]);
    await Promise.resolve();
    expect(screen.queryByText(/hared with/)).not.toBeInTheDocument();
  });

  it("is translated", async () => {
    await loadUiLanguage("kn");
    localStorage.setItem("nurtureher_language", "kn");
    const { container } = show([item()]);
    expect(screen.getByText("ನನ್ನ PCOS ತಪಾಸಣೆಗಳು")).toBeInTheDocument();
    expect(container.textContent?.replace(/PCOS|BMI/g, "")).not.toMatch(/[A-Za-z]{3,}/);
  });
});

describe("follow-up rules", () => {
  it("follows the doctor API's consent rule", () => {
    expect(doctorsWhoSeeScreenings([conversation], [])).toEqual(["Dr. Rao"]);
    expect(doctorsWhoSeeScreenings([conversation], [share({ share_risk_category: false })])).toEqual([]);
    expect(doctorsWhoSeeScreenings([], [share({})])).toEqual(["Dr. Rao"]);
    expect(doctorsWhoSeeScreenings([], [share({ status: "revoked" }), share({ requester_role: "caregiver" })])).toEqual([]);
  });

  it("suggests a retake after three months", () => {
    expect(isRetakeDue("2026-09-26T00:00:00Z", new Date("2026-12-27T00:00:00Z"))).toBe(true);
    expect(isRetakeDue("2026-10-26T00:00:00Z", new Date("2026-12-27T00:00:00Z"))).toBe(false);
  });
});
