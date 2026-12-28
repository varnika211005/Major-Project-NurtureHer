import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { AuthContext, type AuthContextValue } from "@/context/auth-context";
import { LanguageProvider } from "@/context/LanguageContext";
import { api } from "@/lib/api";
import { EmergencyPage, PCOSPage, PPDPage } from "./ClinicalPages";
import { pcosBlankDefaults, pcosSchema } from "./clinical-schemas";

vi.mock("@/lib/api", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...original,
    api: {
      ...original.api,
      pcosHistory: vi.fn(),
      predictPCOS: vi.fn(),
      ppdHistory: vi.fn(),
      assessPPD: vi.fn(),
    },
  };
});

vi.mock("@/lib/reportPdf", () => ({
  generatePrintableReportWindow: vi.fn(),
}));

const predictPCOS = vi.mocked(api.predictPCOS);
const pcosHistory = vi.mocked(api.pcosHistory);
const assessPPD = vi.mocked(api.assessPPD);
const ppdHistory = vi.mocked(api.ppdHistory);

const prediction = {
  id: "pred-1",
  risk_level: "Moderate",
  probability: 0.42,
  recommendations: "Moderate screening risk detected. Consider clinical review if symptoms persist.",
  created_at: new Date().toISOString(),
};

function renderPage() {
  return render(
    <LanguageProvider>
      <AuthContext.Provider
        value={{
          user: null,
          loading: false,
          signIn: async () => undefined,
          signUp: async () => undefined,
          signOut: async () => undefined,
        }}
      >
        <PCOSPage />
      </AuthContext.Provider>
    </LanguageProvider>,
  );
}

async function fillValidForm(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Age"), "28");
  await user.type(screen.getByLabelText("BMI"), "24.5");
  await user.selectOptions(screen.getByLabelText(/cycle category/i), "4");
  await user.type(screen.getByLabelText(/^Period duration/), "5");
  await user.click(screen.getByLabelText("Excess hair growth"));
  await user.click(screen.getByLabelText("Pimples / acne"));
}

beforeEach(() => {
  vi.clearAllMocks();
  pcosHistory.mockResolvedValue([]);
  predictPCOS.mockResolvedValue({ ...prediction });
  ppdHistory.mockResolvedValue([]);
  assessPPD.mockResolvedValue({
    id: "ppd-1",
    epds_score: 4,
    risk_level: "Low",
    sentiment: "neutral",
    created_at: new Date().toISOString(),
  });
});

afterEach(() => {
  cleanup();
});

describe("PCOS screening schema", () => {
  it("starts blank: numerics/cycle undefined, symptoms unchecked", () => {
    expect(pcosBlankDefaults.age).toBeUndefined();
    expect(pcosBlankDefaults.bmi).toBeUndefined();
    expect(pcosBlankDefaults.cycle).toBeUndefined();
    expect(pcosBlankDefaults.cycleLength).toBeUndefined();
    expect(pcosBlankDefaults.weightGain).toBe(false);
    expect(pcosBlankDefaults.hairGrowth).toBe(false);
    expect(pcosBlankDefaults.skinDarkening).toBe(false);
    expect(pcosBlankDefaults.hairLoss).toBe(false);
    expect(pcosBlankDefaults.pimples).toBe(false);
  });

  it("blank inputs fail with understandable required messages", () => {
    const parsed = pcosSchema.safeParse({ ...pcosBlankDefaults });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      const messages = parsed.error.issues.map((issue) => issue.message);
      expect(messages).toContain("Age is required.");
      expect(messages).toContain("BMI is required.");
      expect(messages).toContain("Period duration is required.");
      expect(messages).toContain("Please select a cycle category.");
      expect(messages.join(" ")).not.toMatch(/nan/i);
    }
  });

  it("treats the duration field as days of bleeding, not the gap between periods", () => {
    const base = { age: 28, bmi: 24.5, cycle: 2, weightGain: false, hairGrowth: false, skinDarkening: false, hairLoss: false, pimples: false };
    expect(pcosSchema.safeParse({ ...base, cycleLength: 5 }).success).toBe(true);
    expect(pcosSchema.safeParse({ ...base, cycleLength: 15 }).success).toBe(true);
    const gap = pcosSchema.safeParse({ ...base, cycleLength: 28 });
    expect(gap.success).toBe(false);
    if (!gap.success) {
      expect(gap.error.issues[0].message).toMatch(/days of bleeding, not the gap between periods/);
    }
  });

  it("accepts cycle 2 and 4 but rejects other values", () => {
    const base = {
      age: 28,
      bmi: 24.5,
      cycleLength: 5,
      weightGain: false,
      hairGrowth: false,
      skinDarkening: false,
      hairLoss: false,
      pimples: false,
    };
    expect(pcosSchema.safeParse({ ...base, cycle: 2 }).success).toBe(true);
    expect(pcosSchema.safeParse({ ...base, cycle: 4 }).success).toBe(true);
    expect(pcosSchema.safeParse({ ...base, cycle: 3 }).success).toBe(false);
    expect(pcosSchema.safeParse({ ...base, cycle: 5 }).success).toBe(false);
  });
});

describe("PCOSPage form", () => {
  it("renders blank with a required cycle placeholder and blocks empty submit", async () => {
    const user = userEvent.setup();
    renderPage();

    expect(screen.getByLabelText("Age")).toHaveValue(null);
    expect(screen.getByLabelText("BMI")).toHaveValue(null);
    expect(screen.getByLabelText(/^Period duration/)).toHaveValue(null);
    expect(screen.getByLabelText(/cycle category/i)).toHaveValue("");
    for (const label of ["Excess hair growth", "Pimples / acne"]) {
      expect(screen.getByLabelText(label)).not.toBeChecked();
    }

    await user.click(screen.getByRole("button", { name: /run prediction/i }));

    expect(await screen.findByText("Age is required.")).toBeInTheDocument();
    expect(screen.getByText("BMI is required.")).toBeInTheDocument();
    expect(screen.getByText("Period duration is required.")).toBeInTheDocument();
    expect(screen.getByText("Please select a cycle category.")).toBeInTheDocument();
    expect(predictPCOS).not.toHaveBeenCalled();
  });

  it("submits the exact nine-field payload and shows the returned result", async () => {
    const user = userEvent.setup();
    renderPage();
    await fillValidForm(user);
    await user.click(screen.getByRole("button", { name: /run prediction/i }));

    await waitFor(() => expect(predictPCOS).toHaveBeenCalledTimes(1));
    expect(predictPCOS).toHaveBeenCalledWith({
      age: 28,
      bmi: 24.5,
      cycle: 4,
      cycle_length: 5,
      weight_gain: false,
      hair_growth: true,
      skin_darkening: false,
      hair_loss: false,
      pimples: true,
    });

    // The mother sees the returned tier and its meaning, never the exact probability.
    expect(await screen.findByText("Model-based screening estimate")).toBeInTheDocument();
    expect(screen.queryByText("Validated Screening")).not.toBeInTheDocument();
    // Once in the result and once in the updated history.
    expect(screen.getAllByText("Moderate risk")).toHaveLength(2);
    expect(screen.queryByText(/42/)).not.toBeInTheDocument();
  });

  it("clears inputs after success without erasing the result", async () => {
    const user = userEvent.setup();
    renderPage();
    await fillValidForm(user);
    await user.click(screen.getByRole("button", { name: /run prediction/i }));
    await screen.findByText("Model-based screening estimate");

    expect(screen.getByLabelText("Age")).toHaveValue(null);
    expect(screen.getByLabelText("BMI")).toHaveValue(null);
    expect(screen.getByLabelText(/^Period duration/)).toHaveValue(null);
    expect(screen.getByLabelText(/cycle category/i)).toHaveValue("");
    expect(screen.getByLabelText("Excess hair growth")).not.toBeChecked();
    // Displayed result and history survive the reset.
    expect(screen.getByText("Model-based screening estimate")).toBeInTheDocument();
    expect(screen.getAllByText("Moderate risk")).toHaveLength(2);
  });

  it("keeps user input and reports an error when prediction fails", async () => {
    const user = userEvent.setup();
    predictPCOS.mockRejectedValueOnce(new Error("Network down"));
    renderPage();
    await fillValidForm(user);
    await user.click(screen.getByRole("button", { name: /run prediction/i }));

    expect(await screen.findByText("Network down")).toBeInTheDocument();
    expect(screen.queryByText("Model-based screening estimate")).not.toBeInTheDocument();
    // Inputs preserved for retry.
    expect(screen.getByLabelText("Age")).toHaveValue(28);
    expect(screen.getByLabelText(/cycle category/i)).toHaveValue("4");
    expect(screen.getByLabelText("Excess hair growth")).toBeChecked();
  });

  it("uses newly entered values on each subsequent screening", async () => {
    const user = userEvent.setup();
    renderPage();
    await fillValidForm(user);
    await user.click(screen.getByRole("button", { name: /run prediction/i }));
    await screen.findByText("Model-based screening estimate");

    // Capture handles once, then clear before typing: clearing re-syncs
    // user-event's internal value cache, which a programmatic form reset
    // would otherwise leave stale (test-environment only; real browsers
    // always type into the live DOM value).
    const age = screen.getByLabelText("Age");
    const bmi = screen.getByLabelText("BMI");
    const cycle = screen.getByLabelText(/cycle category/i);
    const cycleLength = screen.getByLabelText(/^Period duration/);
    await user.clear(age);
    await user.type(age, "35");
    await user.clear(bmi);
    await user.type(bmi, "29");
    await user.selectOptions(cycle, "2");
    await user.clear(cycleLength);
    await user.type(cycleLength, "6");
    await user.click(screen.getByRole("button", { name: /run prediction/i }));

    await waitFor(() => expect(predictPCOS).toHaveBeenCalledTimes(2));
    expect(predictPCOS).toHaveBeenLastCalledWith({
      age: 35,
      bmi: 29,
      cycle: 2,
      cycle_length: 6,
      weight_gain: false,
      hair_growth: false,
      skin_darkening: false,
      hair_loss: false,
      pimples: false,
    });
  });

  it("opens quick BMI calculator popup, computes BMI, and explains cycle categories", async () => {
    const user = userEvent.setup();
    renderPage();

    expect(screen.getByRole("option", { name: /category 2.*regular cycle/i })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /category 4.*irregular/i })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /open bmi calculator/i }));
    expect(screen.getByRole("region", { name: /bmi calculator/i })).toBeInTheDocument();

    await user.type(screen.getByLabelText(/weight \(kg\)/i), "62");
    await user.type(screen.getByLabelText(/height \(cm\)/i), "165");
    expect(screen.getByText(/calculated: 22\.8 kg\/m/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /apply bmi/i }));
    expect(screen.getByLabelText("BMI")).toHaveValue(22.8);
    expect(screen.queryByRole("region", { name: /bmi calculator/i })).not.toBeInTheDocument();
  });
});

describe("PPDPage flashcards", () => {
  it("steps through EPDS flashcards one question at a time and submits", async () => {
    const user = userEvent.setup();
    render(
      <LanguageProvider>
        <AuthContext.Provider
          value={{
            user: null,
            loading: false,
            signIn: async () => undefined,
            signUp: async () => undefined,
            signOut: async () => undefined,
          }}
        >
          <PPDPage />
        </AuthContext.Provider>
      </LanguageProvider>,
    );

    expect(screen.getByText(/question 1 of 10/i)).toBeInTheDocument();
    // C3: no answer is pre-selected.
    const firstOptions = screen.getAllByRole("button").filter((b) => /^\d — /.test(b.textContent ?? ""));
    expect(firstOptions).toHaveLength(4);
    for (const option of firstOptions) expect(option).toHaveAttribute("aria-pressed", "false");

    await user.click(screen.getByRole("button", { name: /2 — yes, quite often/i }));
    await user.click(screen.getByRole("button", { name: /^next/i }));
    expect(screen.getByText(/question 2 of 10/i)).toBeInTheDocument();

    // Submitting is blocked until every question has an answer.
    await user.click(screen.getByRole("button", { name: /jump to submit/i }));
    expect(screen.getByText(/question 10 of 10/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /submit epds assessment/i })).toBeDisabled();
    expect(screen.getByText(/please answer all 10 questions/i)).toBeInTheDocument();

    for (let q = 2; q <= 10; q += 1) {
      await user.click(screen.getByRole("button", { name: `Question ${q}` }));
      const option = screen.getAllByRole("button").find((b) => /^0 — /.test(b.textContent ?? ""));
      await user.click(option!);
    }
    const submitButton = screen.getByRole("button", { name: /submit epds assessment/i });
    expect(submitButton).toBeEnabled();
    await user.click(submitButton);
    await waitFor(() => expect(assessPPD).toHaveBeenCalledTimes(1));
    expect(assessPPD.mock.calls[0][0]).toHaveLength(10);
    expect(assessPPD.mock.calls[0][0].every((value: number) => typeof value === "number")).toBe(true);
    expect(await screen.findByText(/assessment outcome/i)).toBeInTheDocument();
  });
});

describe("EmergencyPage", () => {
  const show = () =>
    render(
      <LanguageProvider>
        <AuthContext.Provider value={{ user: { id: "m1", name: "Asha", role: "mother" }, loading: false } as unknown as AuthContextValue}>
          <MemoryRouter>
            <EmergencyPage />
          </MemoryRouter>
        </AuthContext.Provider>
      </LanguageProvider>,
    );
  type Profile = Awaited<ReturnType<typeof api.profile>>;

  it("calls her saved emergency contact and never claims an alert was sent", async () => {
    vi.spyOn(api, "profile").mockResolvedValue({ emergency_contact: "Ravi +91 98765 43210" } as Profile);
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Call my emergency contact" }));
    expect(open).toHaveBeenCalledWith("tel:+919876543210");
    expect(screen.queryByText(/dispatch/i)).not.toBeInTheDocument();
  });

  it("asks her to add a contact when none is saved", async () => {
    vi.spyOn(api, "profile").mockResolvedValue({ emergency_contact: null } as Profile);
    show();
    expect(await screen.findByRole("link", { name: "Add one in your profile" })).toHaveAttribute("href", "/profile");
    expect(screen.queryByRole("button", { name: "Call my emergency contact" })).not.toBeInTheDocument();
  });
});
