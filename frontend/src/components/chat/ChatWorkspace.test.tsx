import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { ChatWorkspace } from "./ChatWorkspace";
import { api } from "@/lib/api";
import * as voice from "@/lib/voiceUtils";

vi.mock("@/context/useLanguage", () => ({
  useLanguage: () => ({
    language: "en",
    setLanguage: vi.fn(),
    t: {},
    languages: [],
    currentLanguage: { code: "en", name: "English", nativeName: "English" },
  }),
}));

describe("ChatWorkspace (ChatGPT-style session UI)", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("opens on a clean New Chat canvas even when past sessions exist in History", async () => {
    vi.spyOn(api, "chatSessions").mockResolvedValue([
      {
        id: "sess-old-1",
        role: "mother",
        title: "Old Postpartum Question",
        created_at: "2026-11-28T10:00:00Z",
        last_message_at: "2026-11-28T10:05:00Z",
        message_count: 2,
        preview: "Old preview response",
      },
    ]);
    const loadSessionSpy = vi.spyOn(api, "chatSessionMessages").mockResolvedValue([
      {
        id: "m-1",
        session_id: "sess-old-1",
        message: "Old question message",
        response: "Loaded old answer text.",
        language: "en",
        created_at: "2026-11-28T10:00:00Z",
        sources: [],
      },
    ]);

    render(<ChatWorkspace role="mother" />);

    expect(screen.getByText("Start a New Conversation")).toBeInTheDocument();
    expect(screen.queryByText("Loaded old answer text.")).not.toBeInTheDocument();

    // Open History Drawer and select previous session
    fireEvent.click(screen.getByRole("button", { name: /History/i }));

    await waitFor(() => {
      expect(screen.getByText("Old Postpartum Question")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText("Old Postpartum Question"));

    await waitFor(() => {
      expect(loadSessionSpy).toHaveBeenCalledWith("sess-old-1");
      expect(screen.getByText("Loaded old answer text.")).toBeInTheDocument();
    });

    // Clicking New Chat returns to clean starter view
    fireEvent.click(screen.getByRole("button", { name: /New Chat/i }));
    expect(screen.getByText("Start a New Conversation")).toBeInTheDocument();
    expect(screen.queryByText("Loaded old answer text.")).not.toBeInTheDocument();
  });

  it("sends mother message, tracks returned session_id, and displays language + sources", async () => {
    vi.spyOn(api, "chatSessions").mockResolvedValue([]);
    const sendSpy = vi.spyOn(api, "sendChat").mockResolvedValue({
      id: "msg-1",
      session_id: "sess-new-1",
      message: "Why am I tired today?",
      response: "Fatigue can come from sleep disruption or low iron.",
      language: "en",
      created_at: "2026-11-29T11:00:00Z",
      sources: [
        {
          id: "curated-wellness-fatigue-01",
          title: "Daily Fatigue & Anemia Guidance",
          kind: "internal_knowledge",
          publisher: "NurtureHer Medical Library",
          source: "Check hydration, rest, and iron levels.",
        },
      ],
    });

    render(<ChatWorkspace role="mother" />);

    const input = screen.getByPlaceholderText(/Why you feel tired/i);
    fireEvent.change(input, { target: { value: "Why am I tired today?" } });
    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));

    await waitFor(() => {
      expect(sendSpy).toHaveBeenCalledWith("Why am I tired today?", "en");
      expect(screen.getByText(/Fatigue can come from sleep disruption/i)).toBeInTheDocument();
    });

    // Clinical reference source card renders and can collapse
    expect(screen.getByText("Daily Fatigue & Anemia Guidance")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Sources \(1\)/i }));
    expect(screen.queryByText("Daily Fatigue & Anemia Guidance")).not.toBeInTheDocument();
  });

  describe.each(["mother", "caregiver", "doctor"] as const)("voice input for the %s", (role) => {
    it.each([
      ["en", "English", "I feel tired today"],
      ["hi", "हिन्दी", "मुझे थकान है"],
      ["kn", "ಕನ್ನಡ", "ನನಗೆ ಸುಸ್ತಾಗಿದೆ"],
      ["ta", "தமிழ்", "எனக்கு சோர்வாக இருக்கிறது"],
      ["te", "తెలుగు", "నాకు అలసటగా ఉంది"],
      ["ml", "മലയാളം", "എനിക്ക് ക്ഷീണമുണ്ട്"],
      ["hi", "हिन्दी", "mujhe dard hai"],
    ])("puts %s words in the box to edit, and sends only plain text", async (code, name, words) => {
      const audio = new File(["x"], "voice.webm", { type: "audio/webm" });
      vi.spyOn(voice, "startAudioRecorder").mockImplementation(async (ready) => ({ stop: () => void ready(audio) }));
      const transcribe = vi.spyOn(api, "transcribeVoice").mockResolvedValue({ text: words, language: code });
      const reply = { id: "m", session_id: "s", message: words, response: "ok", language: code, created_at: "2026-12-29T10:00:00Z", sources: [] };
      const sends = {
        mother: vi.spyOn(api, "sendChat").mockResolvedValue(reply as never),
        caregiver: vi.spyOn(api, "caregiverChat").mockResolvedValue(reply as never),
        doctor: vi.spyOn(api, "doctorChat").mockResolvedValue(reply as never),
      };
      render(<ChatWorkspace role={role} />);

      fireEvent.change(screen.getByLabelText("Language you speak in"), { target: { value: code } });
      fireEvent.click(screen.getByRole("button", { name: "Record voice message" }));
      expect(await screen.findByText(`Listening in ${name}…`)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Stop recording" }));

      const box = await screen.findByDisplayValue(words);
      expect(transcribe).toHaveBeenCalledWith(audio, code);
      expect(sends[role]).not.toHaveBeenCalled();

      fireEvent.change(box, { target: { value: `${words}!` } });
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
      await waitFor(() => expect(sends[role]).toHaveBeenCalled());
      expect(sends[role].mock.calls[0][0]).toBe(`${words}!`);
    });
  });

  it("keeps what she typed and shows a message when her voice cannot be read", async () => {
    vi.spyOn(voice, "startAudioRecorder").mockImplementation(async (ready) => ({ stop: () => void ready(new File(["x"], "v.webm")) }));
    vi.spyOn(api, "transcribeVoice").mockRejectedValue(new Error("Voice input is not available right now. Please type instead."));
    render(<ChatWorkspace role="mother" />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Hello" } });
    fireEvent.click(screen.getByRole("button", { name: "Record voice message" }));
    fireEvent.click(await screen.findByRole("button", { name: "Stop recording" }));
    expect(await screen.findByText("Voice input is not available right now. Please type instead.")).toBeInTheDocument();
    expect(screen.getByRole("textbox")).toHaveValue("Hello");
  });
});
