import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/context/LanguageContext";
import { api, type DoctorNutritionData } from "@/lib/api";
import { NutritionPage } from "./NutritionPage";

vi.mock("@/context/useAuth", () => ({
  useAuth: () => ({ user: { id: "d1", name: "Doctor", role: "doctor" }, loading: false }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

function patientData(canAssign: boolean): DoctorNutritionData {
  return {
    patient: {
      id: "m1",
      name: "Asha",
      age: 28,
      pregnancy_stage: null,
      postpartum: false,
      breastfeeding: null,
      pcos_screening: null,
      ppd_screening: null,
      dietary_preferences: [],
      dietary_restrictions: [],
      allergies: [],
    },
    plans: [],
    can_assign: canAssign,
    disclaimer: "Decision support only.",
  };
}

function renderPage() {
  return render(
    <MemoryRouter>
      <LanguageProvider>
        <NutritionPage />
      </LanguageProvider>
    </MemoryRouter>,
  );
}

describe("Doctor nutrition guideline assignment (E2)", () => {
  it("lets the assigned doctor assign a standard guideline with a note", async () => {
    vi.spyOn(api, "doctorNutritionPatients").mockResolvedValue([{ id: "m1", name: "Asha", assigned: true }]);
    vi.spyOn(api, "doctorPatientNutrition").mockResolvedValue(patientData(true));
    const assign = vi.spyOn(api, "assignStandardNutrition").mockResolvedValue({} as Awaited<ReturnType<typeof api.assignStandardNutrition>>);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderPage();

    const select = await screen.findByLabelText("Guideline");
    await userEvent.selectOptions(select, "pcos");
    await userEvent.type(screen.getByLabelText("Notes for the patient (optional)"), "Review in 4 weeks");
    await userEvent.click(screen.getByRole("button", { name: "Assign guideline" }));

    await waitFor(() => expect(assign).toHaveBeenCalledWith("m1", "pcos", "Review in 4 weeks"));
    expect(await screen.findByText(/Guideline assigned/)).toBeInTheDocument();
  });

  it("hides assignment controls from a doctor who is not assigned", async () => {
    vi.spyOn(api, "doctorNutritionPatients").mockResolvedValue([{ id: "m1", name: "Asha", assigned: false }]);
    vi.spyOn(api, "doctorPatientNutrition").mockResolvedValue(patientData(false));
    renderPage();

    expect(await screen.findByText(/Only the patient's assigned doctor can assign/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Assign guideline" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Create draft/ })).not.toBeInTheDocument();
  });
});
