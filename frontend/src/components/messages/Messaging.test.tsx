import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/context/LanguageContext";
import { api, type Conversation, type DirectMessage } from "@/lib/api";
import { FloatingMessenger } from "./FloatingMessenger";
import { MessagesPage } from "@/pages/MessagesPage";

const auth = vi.hoisted(() => ({ role: "mother" as string }));
vi.mock("@/context/useAuth", () => ({
  useAuth: () => ({ user: { id: `${auth.role}-1`, name: "Me", role: auth.role }, loading: false }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

function conv(kind: Conversation["kind"], extra: Partial<Conversation> = {}): Conversation {
  return {
    id: `c-${kind}`,
    kind,
    mother_id: "m1",
    mother_name: "Asha",
    doctor_id: kind === "mother_doctor" ? "d1" : null,
    doctor_name: kind === "mother_doctor" ? "Meera Rao" : null,
    caregiver_id: kind === "mother_caregiver" ? "g1" : null,
    caregiver_name: kind === "mother_caregiver" ? "Lakshmi" : null,
    members: [],
    unread_count: 0,
    last_message: null,
    ...extra,
  };
}

function message(body: string, mine = false): DirectMessage {
  return {
    id: `msg-${body}`,
    conversation_id: "c-care_team",
    sender_id: mine ? "me" : "d1",
    sender_name: mine ? "Me" : "Meera Rao",
    sender_role: mine ? "mother" : "doctor",
    body,
    created_at: "2026-12-04T10:00:00Z",
    is_mine: mine,
  };
}

function wrap(node: React.ReactNode) {
  return render(
    <MemoryRouter>
      <LanguageProvider>{node}</LanguageProvider>
    </MemoryRouter>,
  );
}

describe("Floating messenger (E3)", () => {
  it("lists the mother's three conversations with unread counts and labels each window", async () => {
    auth.role = "mother";
    vi.spyOn(api, "conversations").mockResolvedValue({
      conversations: [conv("care_team", { unread_count: 2 }), conv("mother_doctor"), conv("mother_caregiver")],
      total_unread: 2,
    });
    vi.spyOn(api, "conversationMessages").mockResolvedValue({
      conversation_id: "c-care_team",
      kind: "care_team",
      messages: [message("Scan on Monday")],
    });
    const send = vi.spyOn(api, "sendDirectMessage").mockResolvedValue(message("Thank you", true));
    wrap(<FloatingMessenger />);

    const toggle = await screen.findByRole("button", { name: "Open messages" });
    await waitFor(() => expect(within(toggle).getByText("2")).toBeInTheDocument());
    await userEvent.click(toggle);

    const dialog = screen.getByRole("dialog", { name: "Messages" });
    expect(within(dialog).getByText("Care team")).toBeInTheDocument();
    expect(within(dialog).getByText("Dr. Meera Rao")).toBeInTheDocument();
    expect(within(dialog).getByText("Lakshmi")).toBeInTheDocument();

    await userEvent.click(within(dialog).getByText("Care team"));
    expect(await screen.findByText("Care team — visible to mother, doctor and caregiver")).toBeInTheDocument();
    expect(await screen.findByText("Scan on Monday")).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Type a message"), "Thank you{enter}");
    expect(send).toHaveBeenCalledWith("c-care_team", "Thank you");
    expect(await screen.findByText("Thank you")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    await userEvent.click(screen.getByText("Dr. Meera Rao"));
    expect(await screen.findByText("Private — only you and Dr. Meera Rao")).toBeInTheDocument();
  });

  it("shows the caregiver the care team and the private chat with the mother", async () => {
    auth.role = "caregiver";
    vi.spyOn(api, "conversations").mockResolvedValue({
      conversations: [conv("care_team"), conv("mother_caregiver")],
      total_unread: 0,
    });
    wrap(<FloatingMessenger />);
    await userEvent.click(await screen.findByRole("button", { name: "Open messages" }));
    const dialog = screen.getByRole("dialog");
    await waitFor(() => expect(within(dialog).getByText("Asha")).toBeInTheDocument());
    expect(within(dialog).getByText("Care team")).toBeInTheDocument();
  });

  it("is not shown to doctors or admins", () => {
    const list = vi.spyOn(api, "conversations");
    for (const role of ["doctor", "admin"]) {
      auth.role = role;
      const { container, unmount } = wrap(<FloatingMessenger />);
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
    expect(list).not.toHaveBeenCalled();
  });
});

describe("Doctor Messages page (E3)", () => {
  it("groups the care team and private chat under each patient", async () => {
    auth.role = "doctor";
    vi.spyOn(api, "conversations").mockResolvedValue({
      conversations: [conv("care_team"), conv("mother_doctor", { unread_count: 1 })],
      total_unread: 1,
    });
    vi.spyOn(api, "conversationMessages").mockResolvedValue({ conversation_id: "c-mother_doctor", kind: "mother_doctor", messages: [] });
    wrap(<MessagesPage />);

    expect(await screen.findByText("Care team")).toBeInTheDocument();
    const buttons = screen.getAllByRole("button");
    expect(buttons.some((b) => b.textContent?.includes("Asha"))).toBe(true);
    await userEvent.click(buttons.find((b) => b.textContent?.startsWith("Asha"))!);
    expect(await screen.findByText("Private — only you and Asha")).toBeInTheDocument();
  });
});
