import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/context/LanguageContext";
import { api, type Journal, type Mood } from "@/lib/api";
import { JournalPage } from "./JournalPage";

const now = new Date().toISOString();
const old = "2026-11-02T08:00:00Z";
const entries: Journal[] = [
  { id: "j2", title: "Week 20 check", content: "First line here\nSecond line there", created_at: old },
  { id: "j1", title: "Mood: tired", content: "Slept badly", created_at: "2026-10-01T08:00:00Z" },
];

function show(journals: Journal[] = entries, moods: Mood[] = []) {
  vi.spyOn(api, "journals").mockResolvedValue(journals);
  vi.spyOn(api, "moods").mockResolvedValue(moods);
  render(
    <LanguageProvider>
      <JournalPage />
    </LanguageProvider>,
  );
}

beforeEach(() => localStorage.setItem("nurtureher_language", "en"));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("mood journal", () => {
  it("asks for no mood, and shows today's mood only after a check-in", async () => {
    show([], []);
    expect(await screen.findByText("No journal entries yet")).toBeInTheDocument();
    expect(screen.getByText("Only you can see this")).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: /Today's mood/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Happy/ })).toBeNull();
    cleanup();
    show([], [{ id: "m1", mood: "anxious", note: null, created_at: now }]);
    expect(await screen.findByRole("img", { name: "Today's mood: Anxious" })).toHaveTextContent("😰");
  });

  it("changes the prompt, and saves only the entry once there is text", async () => {
    const createJournal = vi.spyOn(api, "createJournal").mockImplementation(async (title, content) => ({ id: "j3", title, content, created_at: now, emergency_message: null }));
    const createMood = vi.spyOn(api, "createMood");
    show();
    await screen.findByText("Slept badly");
    const before = document.getElementById("journal-prompt")?.textContent;
    await userEvent.click(screen.getByRole("button", { name: "Another prompt" }));
    expect(document.getElementById("journal-prompt")?.textContent).not.toBe(before);

    const save = screen.getByRole("button", { name: "Save entry" });
    expect(save).toBeDisabled();
    await userEvent.type(screen.getByRole("textbox"), "A good walk");
    await userEvent.click(save);
    await waitFor(() => expect(createJournal).toHaveBeenCalledWith("Journal entry", "A good walk", "en"));
    expect(createMood).not.toHaveBeenCalled();
    expect(await screen.findByText("Your entry is saved.")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByRole("textbox")).toHaveValue("");
  });

  it("shows the crisis support text when the safety gate flags an entry", async () => {
    vi.spyOn(api, "createJournal").mockResolvedValue({ id: "j4", title: "Journal entry", content: "x", created_at: now, emergency_message: "Please call **112** now" });
    show();
    expect(screen.getByText(/your care team is alerted \(they won't see what you wrote\)/)).toBeInTheDocument();
    await userEvent.type(screen.getByRole("textbox"), "x");
    await userEvent.click(screen.getByRole("button", { name: "Save entry" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Please call 112 now");
    expect(within(alert).getByRole("link", { name: "Call 112" })).toHaveAttribute("href", "tel:112");
  });

  it("keeps her text when saving fails", async () => {
    vi.spyOn(api, "createJournal").mockRejectedValue(new Error("x"));
    show();
    await userEvent.type(screen.getByRole("textbox"), "Keep me");
    await userEvent.click(screen.getByRole("button", { name: "Save entry" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("textbox")).toHaveValue("Keep me");
  });

  it("lists every old entry with that day's mood, and opens one on tap", async () => {
    show(entries, [{ id: "m1", mood: "happy", note: null, created_at: old }]);
    const [first, second] = await screen.findAllByRole("listitem");
    expect(within(first).getByRole("img", { name: "Happy" })).toBeInTheDocument();
    expect(within(first).getByText("Week 20 check")).toBeInTheDocument();
    expect(within(first).queryByText(/Second line/)).toBeNull();
    await userEvent.click(within(first).getByRole("button"));
    expect(within(first).getByText(/Second line/)).toBeInTheDocument();
    // An old "Mood: tired" title becomes a face, not text.
    expect(within(second).getByRole("img", { name: "Tired" })).toBeInTheDocument();
    expect(within(second).queryByText("Mood: tired")).toBeNull();
  });

  it.each([
    ["en", "en-IN"], ["hi", "hi-IN"], ["kn", "kn-IN"], ["ta", "ta-IN"], ["te", "te-IN"], ["ml", "ml-IN"],
  ])("listens in the app language %s as %s, and the chip switches only the journal", async (code, locale) => {
    localStorage.setItem("nurtureher_language", code);
    const heard: string[] = [];
    vi.stubGlobal(
      "webkitSpeechRecognition",
      class {
        lang = "";
        onend = () => undefined;
        start = () => void heard.push(this.lang);
        stop = () => this.onend();
        abort = () => undefined;
      },
    );
    show();
    await screen.findAllByRole("listitem");
    const chip = screen.getByRole("combobox");
    const speak = document.querySelector("button[aria-pressed]") as HTMLElement;
    expect(chip).toHaveValue(code);
    await userEvent.click(speak);
    expect(chip).toBeDisabled();
    await userEvent.click(speak);
    const other = code === "ta" ? "ml" : "ta";
    await userEvent.selectOptions(chip, other);
    await userEvent.click(speak);
    expect(heard).toEqual([locale, `${other}-IN`]);
    expect(localStorage.getItem("nurtureher_language")).toBe(code);
  });

  it("hides Speak and the chip when the browser has no speech service", async () => {
    show();
    await screen.findByText("Slept badly");
    expect(screen.queryByRole("button", { name: "Speak" })).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByText("Speaking is not available in this browser, but you can type.")).toBeInTheDocument();
  });

  it.each([
    "आज हम धीरे-धीरे टहलने गए।", "ಇಂದು ನಾವು ನಿಧಾನವಾಗಿ ನಡೆದೆವು.", "இன்று நாங்கள் மெதுவாக நடந்தோம்.", "ఈ రోజు మేము నెమ్మదిగా నడిచాము.",
    "ഇന്ന് ഞങ്ങൾ പതുക്കെ നടന്നു.", "ivattu naavu swalpa nadedu bandevu",
  ])("saves and shows an entry exactly as typed: %s", async (entry) => {
    const createJournal = vi.spyOn(api, "createJournal").mockImplementation(async (title, content) => ({ id: "j9", title, content, created_at: now, emergency_message: null }));
    show([]);
    await userEvent.type(screen.getByRole("textbox"), entry);
    await userEvent.click(screen.getByRole("button", { name: "Save entry" }));
    await waitFor(() => expect(createJournal).toHaveBeenCalledWith("Journal entry", entry, "en"));
    expect(await screen.findByText(entry)).toBeInTheDocument();
  });

  it("puts dictated words in the box to edit before saving", async () => {
    type Fake = { lang: string; onresult: (e: unknown) => void; onend: () => void; start: () => void; stop: () => void; abort: () => void };
    const made: Fake[] = [];
    vi.stubGlobal(
      "webkitSpeechRecognition",
      class {
        lang = "";
        onresult = () => undefined;
        onend = () => undefined;
        start = () => undefined;
        abort = () => undefined;
        stop = () => this.onend();
        constructor() {
          made.push(this as unknown as Fake);
        }
      },
    );
    show();
    await screen.findByText("Slept badly");
    await userEvent.type(screen.getByRole("textbox"), "Today");
    await userEvent.click(screen.getByRole("button", { name: "Speak" }));
    expect(made[0].lang).toBe("en-IN");
    act(() => made[0].onresult({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: " we went out" } }] }));
    expect(screen.getByRole("button", { name: "Save entry" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    await userEvent.type(screen.getByRole("textbox"), "side");
    expect(screen.getByRole("textbox")).toHaveValue("Today we went outside");
    expect(screen.getByRole("button", { name: "Save entry" })).toBeEnabled();
  });
});
