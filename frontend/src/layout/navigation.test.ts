import { describe, expect, it } from "vitest";
import { en } from "@/i18n/translations/en";
import { getNavigationSections, isNavItemActive } from "./navigation";

function activeKeys(role: string, url: string): string[] {
  const items = getNavigationSections(en, role).flatMap((section) => section.items);
  const parsed = new URL(url, "http://test.local");
  const location = { pathname: parsed.pathname, search: parsed.search };
  return items.filter((item) => isNavItemActive(item, location, items)).map((item) => item.key);
}

describe("sidebar active item", () => {
  it("highlights only the AI Clinical Assistant on the doctor's assistant tab", () => {
    expect(activeKeys("doctor", "/doctor?tab=assistant")).toEqual(["coach"]);
    expect(activeKeys("doctor", "/doctor")).toEqual(["doctor"]);
    // A dashboard tab with no sidebar item of its own keeps the dashboard highlighted.
    expect(activeKeys("doctor", "/doctor?tab=herreach")).toEqual(["doctor"]);
  });

  it("highlights only one caregiver item per tab", () => {
    expect(activeKeys("caregiver", "/caregiver")).toEqual(["caregiver"]);
    expect(activeKeys("caregiver", "/caregiver?tab=coach")).toEqual(["coach"]);
    expect(activeKeys("caregiver", "/caregiver?tab=connect")).toEqual(["carecircle-connect"]);
    expect(activeKeys("caregiver", "/caregiver?tab=shared-status")).toEqual(["caregiver"]);
  });

  it("matches the mother's items by path", () => {
    expect(activeKeys("mother", "/dashboard")).toEqual(["dashboard"]);
    expect(activeKeys("mother", "/cycle")).toEqual(["cycle"]);
    expect(activeKeys("mother", "/offline-library?tab=offline")).toEqual(["offline-library"]);
    expect(activeKeys("mother", "/library")).toEqual(["library"]);
  });

  it("has a single mother Dashboard item at /dashboard and no separate Health Insights item", () => {
    const items = getNavigationSections(en, "mother").flatMap((section) => section.items);
    expect(items.filter((item) => item.key === "dashboard").map((item) => item.path)).toEqual(["/dashboard"]);
    expect(items.some((item) => item.key === "insights" || item.path === "/insights")).toBe(false);
  });

  it("uses one translated name for the caregiver chatbot in every language", async () => {
    const { translations } = await import("@/i18n");
    const dictionaries = import.meta.glob<{ default: Record<string, string> }>("../i18n/ui/*.ts", { eager: true });
    for (const [language, t] of Object.entries(translations)) {
      const coach = getNavigationSections(t, "caregiver").flatMap((section) => section.items).find((item) => item.key === "coach");
      const name = language === "en" ? "Care Companion AI" : dictionaries[`../i18n/ui/${language}.ts`].default["Care Companion AI"];
      expect(name).toBeTruthy();
      expect(coach?.label).toBe(name);
    }
  });

  it("keeps Logout only in the admin sidebar", () => {
    for (const role of ["mother", "doctor", "caregiver"]) {
      const keys = getNavigationSections(en, role).flatMap((section) => section.items.map((item) => item.key));
      expect(keys).not.toContain("logout");
      expect(keys).toContain("settings");
    }
    const adminKeys = getNavigationSections(en, "admin").flatMap((section) => section.items.map((item) => item.key));
    expect(adminKeys).toContain("logout");
  });
});
