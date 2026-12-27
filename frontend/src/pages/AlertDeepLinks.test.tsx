import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/context/LanguageContext";
import { api, type DoctorPatientItem } from "@/lib/api";
import * as offlineStore from "@/lib/offlineLibraryStore";
import { CaregiverPage } from "./CaregiverPage";
import { DoctorDashboard } from "./DoctorDashboard";

const scrolled: string[] = [];
const original = Element.prototype.scrollIntoView;

beforeEach(() => {
  scrolled.length = 0;
  Element.prototype.scrollIntoView = function scroll(this: Element) {
    scrolled.push(this.id);
  };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Element.prototype.scrollIntoView = original;
});

const names: Record<string, string> = { m1: "Asha Rao", m2: "Bina Das" };

function rosterItem(id: string) {
  return {
    id, name: names[id], email: `${id}@example.com`, phone: null, age: 28, blood_group: "O+", pregnancy_status: "Postpartum",
    latest_pcos_risk: "low", latest_ppd_risk: "low",
  } as unknown as DoctorPatientItem;
}

function mockDoctorApi() {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(api, "doctorPatients").mockResolvedValue([rosterItem("m1"), rosterItem("m2")]);
  vi.spyOn(api, "doctorEscalations").mockResolvedValue(
    ["m2", "m1"].map((id) => ({
      case_id: `case-${id}`, mother_id: id, mother_name: names[id], severity: "high", risk_type: "chat_triage", status: "open",
      created_at: "2026-12-27T10:00:00Z",
    })),
  );
  vi.spyOn(api, "doctorPatientChatHistory").mockResolvedValue([]);
  // Like the server: 404 for anyone who is not this doctor's patient.
  return vi.spyOn(api, "doctorPatientTimeline").mockImplementation(async (id: string) => {
    if (!names[id]) throw new Error("Patient not found");
    return {
      patient: { id, name: names[id], email: `${id}@example.com`, phone: null, age: 28, blood_group: "O+", pregnancy_status: "Postpartum" },
      pcos_screenings: [], ppd_screenings: [], cycles: [], moods: [], symptoms: [], journals: [], doctor_notes: [],
    } as never;
  });
}

function renderAt(path: string, page: React.ReactNode, links: string[] = []) {
  return render(
    <LanguageProvider>
      <MemoryRouter initialEntries={[path]}>
        {links.map((to) => (
          <Link key={to} to={to}>{to}</Link>
        ))}
        {page}
      </MemoryRouter>
    </LanguageProvider>,
  );
}

describe("doctor alert deep link", () => {
  it("opens the linked patient, scrolls to her panel and highlights her case", async () => {
    const timeline = mockDoctorApi();
    renderAt("/doctor?patient=m1&alert=a1&case=latest", <DoctorDashboard />);
    const panel = await screen.findByRole("region", { name: "Patient details" });
    expect(await within(panel).findByRole("heading", { name: "Asha Rao" })).toBeInTheDocument();
    expect(timeline).toHaveBeenCalledWith("m1");
    expect(within(panel).getByRole("note", { name: "Related emergency case" })).toBeInTheDocument();
    expect(screen.getByRole("button", { current: true })).toHaveTextContent("Asha Rao");
    expect(within(screen.getByRole("row", { name: /Asha Rao/ })).getByRole("button")).toHaveTextContent("Active");
    await waitFor(() => expect(scrolled).toEqual(["patient-inspect"]));
  });

  it("does not highlight a case for alerts that did not come from chat", async () => {
    mockDoctorApi();
    renderAt("/doctor?patient=m1&alert=a1", <DoctorDashboard />);
    await screen.findByRole("heading", { name: "Asha Rao" });
    expect(screen.queryByRole("note", { name: "Related emergency case" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { current: true })).not.toBeInTheDocument();
  });

  it("refuses an unassigned patient and never leaves another patient's record on screen", async () => {
    mockDoctorApi();
    const stranger = "/doctor?patient=stranger&alert=a9&case=latest";
    renderAt("/doctor?patient=m1&alert=a1", <DoctorDashboard />, [stranger]);
    await screen.findByRole("heading", { name: "Asha Rao" });
    await userEvent.click(screen.getByRole("link", { name: stranger }));
    expect(await screen.findByRole("alert")).toHaveTextContent("She may not be assigned to you");
    expect(screen.queryByRole("heading", { name: "Asha Rao" })).not.toBeInTheDocument();
    expect(screen.queryByRole("note", { name: "Related emergency case" })).not.toBeInTheDocument();
  });

  it("works again when the same alert is followed twice", async () => {
    const timeline = mockDoctorApi();
    const link = "/doctor?patient=m1&alert=a1&case=latest";
    renderAt(link, <DoctorDashboard />, [link]);
    await screen.findByRole("heading", { name: "Asha Rao" });
    await userEvent.click(screen.getByRole("link", { name: link }));
    await waitFor(() => expect(timeline).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(scrolled).toHaveLength(2));
  });
});

describe("caregiver alert deep link", () => {
  function mockCaregiverApi() {
    vi.spyOn(api, "educationResources").mockResolvedValue([]);
    vi.spyOn(offlineStore, "getAllOfflineRecords").mockResolvedValue([]);
    vi.spyOn(api, "careCircleConnections").mockResolvedValue(
      ["m2", "m1"].map((id) => ({
        access_id: `access-${id}`, mother_id: id, mother_name: names[id], relationship_label: "Sister", permissions: {},
      })) as never,
    );
    vi.spyOn(api, "careCircleChatHistory").mockRejectedValue(new Error("not consented"));
    return vi
      .spyOn(api, "careCircleSharedSummary")
      .mockImplementation(async (id: string) => ({ mother_name: names[id.replace("access-", "")], permissions: {} }) as never);
  }

  it("opens the linked mother's shared status", async () => {
    const summary = mockCaregiverApi();
    renderAt("/caregiver?tab=shared-status&mother=m1", <CaregiverPage />);
    expect(await screen.findByRole("heading", { name: "Asha Rao" })).toBeInTheDocument();
    expect(summary).toHaveBeenCalledTimes(1);
    expect(summary).toHaveBeenCalledWith("access-m1");
  });

  it("does not open another mother when the linked one is not shared", async () => {
    const summary = mockCaregiverApi();
    renderAt("/caregiver?tab=shared-status&mother=stranger", <CaregiverPage />);
    expect(await screen.findByText(/not shared with you/)).toBeInTheDocument();
    expect(summary).not.toHaveBeenCalled();
  });
});
