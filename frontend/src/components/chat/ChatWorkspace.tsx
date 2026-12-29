import { msg, tr } from "@/i18n/tr";
import { useTr } from "@/i18n/useTr";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import {
  BookOpen,
  ChevronDown,
  ChevronUp,
  Globe2,
  History,
  HeartPulse,
  MessageSquarePlus,
  Mic,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Stethoscope,
  Trash2,
  UserCheck,
  Volume2,
  X,
} from "lucide-react";

import { setMotherNoteSlot } from "@/components/alerts/mother-note-slot";
import {
  api,
  type CaregiverChatResponse,
  type ChatMessage,
  type ChatSessionSummary,
  type ChatSource,
  type DoctorChatResponse,
  type DoctorPatientItem,
} from "@/lib/api";
import { LanguageContext } from "@/context/language-context";
import { SpeechLanguageChip } from "@/components/ui/SpeechLanguageChip";
import { SUPPORTED_LANGUAGES, type LanguageCode } from "@/i18n";
import { MarkdownMessage } from "@/components/chat/MarkdownMessage";
import {
  type AudioRecorderHandle,
  startAudioRecorder,
  speakTextInLanguage,
  stopSpeaking,
} from "@/lib/voiceUtils";

export type ChatRole = "mother" | "caregiver" | "doctor";

type UnifiedMessage = {
  id: string;
  session_id?: string | null;
  message: string;
  response: string;
  language: string;
  created_at: string;
  sources: ChatSource[];
  has_maternal_data?: boolean;
  maternal_consent_status?: string | null;
  patient_id?: string | null;
  patient_name?: string | null;
  patient_scope_applied?: boolean;
};

const LANG_LABELS: Record<string, string> = {
  en: "English",
  kn: "ಕನ್ನಡ (KN)",
  hi: "हिन्दी (HI)",
  ta: "தமிழ் (TA)",
  te: "తెలుగు (TE)",
  ml: "മലയാളം (ML)",
};

const ROLE_CONFIG: Record<
  ChatRole,
  {
    testId: string;
    title: string;
    subtitle: string;
    placeholder: string;
    badgeText: string;
    prompts: string[];
  }
> = {
  mother: {
    testId: "mother-ai-chatbot",
    get title() { return tr("NurtureHer AI Health Companion"); },
    get subtitle() { return tr("Ask any medical, women's health, postpartum, PCOS, or everyday wellness question in 6 languages."); },
    get placeholder() { return tr("Ask about symptoms, why you feel tired today, cycle, PPD, PCOS, or Speak in ಕನ್ನಡ / हिन्दी..."); },
    get badgeText() { return tr("Auto-detects English • ಕನ್ನಡ • हिन्दी • தமிழ் • తెలుగు • മലയാളം"); },
    prompts: [
      msg("Why am I tired today?"),
      msg("Postpartum sadness vs baby blues"),
      msg("PCOS meal & fatigue tips"),
      "ನನಗೆ ಇಂದು ತುಂಬಾ ಸುಸ್ತಾಗುತ್ತಿದೆ ಏಕೆ?",
    ],
  },
  caregiver: {
    testId: "caregiver-rag-chatbot",
    get title() { return tr("Care Companion AI"); },
    get subtitle() { return tr("Maternal care guidance + updates on your connected mother (respecting CareCircle permissions)."); },
    get placeholder() { return tr("Ask about maternal recovery, warning signs, or how she's doing..."); },
    get badgeText() { return tr("Consent-Gated Mother Updates • Multilingual Auto-Detect"); },
    prompts: [
      msg("How is she doing today?"),
      msg("Warning signs of postpartum preeclampsia"),
      msg("How can I emotionally support a new mother?"),
      "ಬಾಣಂತಿಯ ಆರೈಕೆ ಹೇಗೆ ಮಾಡಬೇಕು?",
    ],
  },
  doctor: {
    testId: "doctor-clinical-chatbot",
    get title() { return tr("OB/GYN & Maternal Clinical AI"); },
    get subtitle() { return tr("Evidence-grounded obstetrics, gynecology, and patient status insights for assigned cases."); },
    get placeholder() { return tr("Ask clinical OB/GYN questions or ask how an assigned patient is doing..."); },
    get badgeText() { return tr("WHO & MoHFW STG Clinical Corpus • Patient-Scoped"); },
    prompts: [
      msg("How is my patient progressing today?"),
      msg("Postpartum haemorrhage first-line management"),
      msg("EPDS screening follow-up protocol"),
      msg("PCOS insulin resistance & cycle management"),
    ],
  },
};

interface ChatWorkspaceProps {
  role: ChatRole;
  patients?: DoctorPatientItem[];
}

export function ChatWorkspace({ role, patients = [] }: ChatWorkspaceProps) {
  useTr();
  const langCtx = useContext(LanguageContext);
  const language = langCtx?.language ?? "en";
  const cfg = ROLE_CONFIG[role];

  // Opens on a clean "New Chat" canvas by default
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<UnifiedMessage[]>([]);
  const [sessions, setSessions] = useState<ChatSessionSummary[]>([]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [loadingSessionMsgs, setLoadingSessionMsgs] = useState(false);

  const [selectedPatientId, setSelectedPatientId] = useState<string>("");
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  // Follows the app language until another one is picked here; the app language never changes.
  const [pickedLanguage, setPickedLanguage] = useState<LanguageCode | null>(null);
  const speechLanguage = pickedLanguage ?? language;
  const [error, setError] = useState("");
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [expandedSources, setExpandedSources] = useState<Record<string, boolean>>({});

  const recorderHandleRef = useRef<AudioRecorderHandle | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);

  const fetchSessions = useCallback(async () => {
    setLoadingSessions(true);
    try {
      const fn =
        role === "caregiver"
          ? api.caregiverChatSessions
          : role === "doctor"
            ? api.doctorChatSessions
            : api.chatSessions;
      if (typeof fn === "function") {
        const list = await fn();
        setSessions(Array.isArray(list) ? list : []);
      }
    } catch {
      setSessions([]);
    } finally {
      setLoadingSessions(false);
    }
  }, [role]);

  useEffect(() => {
    void fetchSessions();
    return () => {
      stopSpeaking();
    };
  }, [fetchSessions]);

  useEffect(() => {
    if (messages.length > 0) {
      feedEndRef.current?.scrollIntoView?.({ behavior: "smooth" });
    }
  }, [messages.length, sending]);

  function startNewChat() {
    stopSpeaking();
    setSpeakingId(null);
    setActiveSessionId(null);
    setMessages([]);
    setError("");
    setDrawerOpen(false);
  }

  async function openSession(session: ChatSessionSummary) {
    setLoadingSessionMsgs(true);
    setError("");
    try {
      const fn =
        role === "caregiver"
          ? api.caregiverChatSessionMessages
          : role === "doctor"
            ? api.doctorChatSessionMessages
            : api.chatSessionMessages;
      if (typeof fn === "function") {
        const rows = await fn(session.id);
        setMessages((rows || []).map(normalizeReply));
        setActiveSessionId(session.id);
        if (session.patient_id) {
          setSelectedPatientId(session.patient_id);
        }
        setDrawerOpen(false);
      }
    } catch (err) {
      setError(err instanceof Error ? tr(err.message) : tr("Could not load conversation."));
    } finally {
      setLoadingSessionMsgs(false);
    }
  }

  async function removeSession(sessionId: string) {
    try {
      const fn =
        role === "caregiver"
          ? api.deleteCaregiverChatSession
          : role === "doctor"
            ? api.deleteDoctorChatSession
            : api.deleteChatSession;
      if (typeof fn === "function") {
        await fn(sessionId);
      }
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
      if (activeSessionId === sessionId) {
        startNewChat();
      }
    } catch (err) {
      setError(err instanceof Error ? tr(err.message) : tr("Failed to delete chat session."));
    }
  }

  async function clearAllSessions() {
    try {
      const fn =
        role === "caregiver"
          ? api.clearCaregiverChatHistory
          : role === "doctor"
            ? api.clearDoctorChatHistory
            : api.clearChatHistory;
      if (typeof fn === "function") {
        await fn();
      }
      setSessions([]);
      startNewChat();
    } catch (err) {
      setError(err instanceof Error ? tr(err.message) : tr("Failed to clear chat history."));
    }
  }

  function normalizeReply(
    raw: ChatMessage | CaregiverChatResponse | DoctorChatResponse,
  ): UnifiedMessage {
    return {
      id: raw.id,
      session_id: raw.session_id ?? null,
      message: raw.message,
      response: raw.response,
      language: raw.language || "en",
      created_at: raw.created_at,
      sources: Array.isArray(raw.sources) ? raw.sources : [],
      has_maternal_data: "has_maternal_data" in raw ? raw.has_maternal_data : false,
      maternal_consent_status: "maternal_consent_status" in raw ? raw.maternal_consent_status : null,
      patient_id: "patient_id" in raw ? raw.patient_id : null,
      patient_name: "patient_name" in raw ? raw.patient_name : null,
      patient_scope_applied:
        "patient_scope_applied" in raw
          ? Boolean(raw.patient_scope_applied)
          : "has_patient_data" in raw
            ? Boolean(raw.has_patient_data)
            : false,
    };
  }

  async function handleSend(overrideText?: string) {
    const text = (overrideText ?? input).trim();
    if (!text || sending) return;

    setSending(true);
    setError("");
    if (!overrideText) setInput("");

    try {
      let res: ChatMessage | CaregiverChatResponse | DoctorChatResponse;
      if (role === "caregiver") {
        res = activeSessionId
          ? await api.caregiverChat(text, language, activeSessionId)
          : await api.caregiverChat(text, language);
      } else if (role === "doctor") {
        res = await api.doctorChat(text, language, selectedPatientId || null, activeSessionId);
      } else {
        res = activeSessionId
          ? await api.sendChat(text, language, activeSessionId)
          : await api.sendChat(text, language);
      }

      const normalized = normalizeReply(res);
      if (normalized.session_id) {
        setActiveSessionId(normalized.session_id);
      }
      setMessages((prev) => [...prev, normalized]);
      void fetchSessions();
    } catch (err) {
      setError(err instanceof Error ? tr(err.message) : tr("Unable to reach assistant right now."));
      if (!overrideText) setInput(text);
    } finally {
      setSending(false);
    }
  }

  /** Puts the spoken words in the message box, to read and edit before sending. */
  async function addSpokenWords(audioFile: File) {
    setTranscribing(true);
    setError("");
    try {
      const { text } = await api.transcribeVoice(audioFile, speechLanguage);
      setInput((current) => (current.trim() ? `${current.trimEnd()} ${text}` : text));
    } catch (err) {
      setError(err instanceof Error ? tr(err.message) : tr("Voice message failed."));
    } finally {
      setTranscribing(false);
    }
  }

  async function toggleRecording() {
    if (recording) {
      const handle = recorderHandleRef.current;
      recorderHandleRef.current = null;
      setRecording(false);
      handle?.stop();
      return;
    }

    setError("");
    const handle = await startAudioRecorder(
      addSpokenWords,
      (msg) => {
        setRecording(false);
        setError(msg || tr("Voice recording failed."));
      },
    );
    if (!handle) {
      setError(tr("Microphone recording is unavailable in this browser context."));
      return;
    }
    recorderHandleRef.current = handle;
    setRecording(true);
  }

  function handleSpeakToggle(msg: UnifiedMessage) {
    if (speakingId === msg.id) {
      stopSpeaking();
      setSpeakingId(null);
      return;
    }
    setSpeakingId(msg.id);
    speakTextInLanguage(msg.response, msg.language, () => {
      setSpeakingId(null);
    });
  }

  const PortalIcon = role === "doctor" ? Stethoscope : role === "caregiver" ? ShieldCheck : HeartPulse;

  return (
    <div
      data-testid={cfg.testId}
      className="relative flex h-[calc(100vh-11rem)] min-h-[560px] w-full flex-col overflow-hidden rounded-3xl border border-rose-200/60 bg-white/90 shadow-sm backdrop-blur-md dark:border-white/10 dark:bg-slate-900/90"
    >
      {/* Top Bar */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-rose-100/80 bg-gradient-to-r from-rose-50/80 via-white to-teal-50/50 px-5 py-3.5 dark:border-white/10 dark:from-slate-900 dark:via-slate-900 dark:to-slate-800/80">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-rose-500 to-teal-500 text-white shadow-sm">
            <PortalIcon className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold tracking-tight text-slate-900 dark:text-white">
                {cfg.title}
              </h2>
              <span className="hidden items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200/70 sm:inline-flex dark:bg-emerald-950/60 dark:text-emerald-300 dark:ring-emerald-800/60">
                <Globe2 className="h-3 w-3" />{tr("6-Lang Auto")}</span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">{cfg.subtitle}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {role === "doctor" && (
            <select
              aria-label={tr("Filter patient context")}
              value={selectedPatientId}
              onChange={(e) => setSelectedPatientId(e.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 outline-none focus:border-rose-400 dark:border-white/15 dark:bg-slate-800 dark:text-slate-200"
            >
              <option value="">{tr("All Patients / General OB-GYN")}</option>
              {patients.map((p) => (
                <option key={p.id} value={p.id}>{tr("Patient: {0}", p.name)}</option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => {
              const next = !drawerOpen;
              setDrawerOpen(next);
              if (next) void fetchSessions();
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-white/15 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <History className="h-3.5 w-3.5" />
            <span>{tr("History")}</span>
            {sessions.length > 0 && (
              <span className="rounded-full bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-700 dark:bg-rose-900/50 dark:text-rose-200">
                {sessions.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={startNewChat}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800 dark:bg-rose-500 dark:hover:bg-rose-600"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
            <span>{tr("New Chat")}</span>
          </button>
        </div>
      </header>

      {/* Main Content Split: Optional Slide-Over History Drawer + Conversation Feed */}
      <div className="relative flex flex-1 overflow-hidden">
        {drawerOpen && (
          <aside className="z-20 flex w-72 shrink-0 flex-col border-r border-rose-100 bg-slate-50/95 backdrop-blur-md max-sm:absolute max-sm:inset-y-0 max-sm:left-0 max-sm:shadow-xl dark:border-white/10 dark:bg-slate-950/95">
            <div className="flex items-center justify-between border-b border-slate-200/70 px-4 py-3 dark:border-white/10">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">{tr("Saved Conversations")}</span>
              <div className="flex items-center gap-2">
                {sessions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void clearAllSessions()}
                    className="text-[11px] font-semibold text-rose-600 hover:underline dark:text-rose-400"
                  >{tr("Clear all")}</button>
                )}
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-200/60 dark:hover:bg-white/10"
                  aria-label={tr("Close history")}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
              {loadingSessions ? (
                <p className="p-4 text-center text-xs text-slate-400">{tr("Loading saved chats...")}</p>
              ) : sessions.length === 0 ? (
                <div className="p-6 text-center">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{tr("No previous sessions yet.")}</p>
                  <p className="mt-1 text-[11px] text-slate-400">{tr("Your conversations automatically save here when you chat.")}</p>
                </div>
              ) : (
                sessions.map((sess) => {
                  const isActive = activeSessionId === sess.id;
                  return (
                    <div
                      key={sess.id}
                      className={`group flex items-start justify-between gap-2 rounded-2xl p-2.5 transition ${
                        isActive
                          ? "bg-rose-50 ring-1 ring-rose-200 dark:bg-rose-950/40 dark:ring-rose-800/50"
                          : "hover:bg-white dark:hover:bg-white/5"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => void openSession(sess)}
                        className="flex-1 text-left"
                      >
                        <p className="line-clamp-1 text-xs font-semibold text-slate-800 dark:text-slate-100">
                          {tr(sess.title)}
                        </p>
                        <p className="mt-0.5 text-[10px] text-slate-400">{tr("{0} turn{1} • {2}", sess.message_count, sess.message_count === 1 ? "" : "s", new Date(sess.last_message_at || sess.created_at).toLocaleDateString())}</p>
                      </button>
                      <button
                        type="button"
                        onClick={() => void removeSession(sess.id)}
                        aria-label={tr("Delete {0}", sess.title)}
                        className="rounded-lg p-1 text-slate-400 opacity-70 transition hover:bg-rose-100 hover:text-rose-600 group-hover:opacity-100 dark:hover:bg-rose-900/40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </aside>
        )}

        {/* Active Conversation Feed */}
        <div className="flex flex-1 flex-col overflow-hidden">
          <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
            {loadingSessionMsgs ? (
              <div className="flex h-full items-center justify-center text-sm text-slate-400">{tr("Loading conversation...")}</div>
            ) : messages.length === 0 ? (
              /* Fresh New Chat Starter Canvas */
              <div className="mx-auto flex max-w-2xl flex-col items-center justify-center py-6 text-center">
                <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-3xl bg-gradient-to-br from-rose-500/15 to-teal-500/15 text-rose-600 ring-1 ring-rose-200/70 dark:text-rose-300 dark:ring-white/10">
                  <Sparkles className="h-7 w-7" />
                </div>
                <h3 className="text-xl font-bold text-slate-900 dark:text-white">{tr("Start a New Conversation")}</h3>
                <p className="mt-2 max-w-lg text-sm leading-relaxed text-slate-500 dark:text-slate-400">
                  {cfg.subtitle}
                </p>
                <span className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-[11px] font-medium text-slate-600 dark:bg-white/10 dark:text-slate-300">
                  <Globe2 className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
                  {cfg.badgeText}
                </span>

                <div className="mt-7 grid w-full grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {cfg.prompts.map((promptText) => (
                    <button
                      key={promptText}
                      type="button"
                      onClick={() => void handleSend(tr(promptText))}
                      className="group rounded-2xl border border-slate-200/80 bg-slate-50/70 px-4 py-3 text-left text-xs font-medium text-slate-700 transition hover:border-rose-300 hover:bg-rose-50/60 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:border-rose-500/40 dark:hover:bg-rose-950/30"
                    >
                      <span className="line-clamp-2">{tr(promptText)}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              /* Conversation Messages */
              <div className="mx-auto max-w-3xl space-y-6">
                {messages.map((msg) => {
                  const isSourcesOpen = expandedSources[msg.id] ?? true;
                  const isSpeaking = speakingId === msg.id;
                  return (
                    <div key={msg.id} className="space-y-3">
                      {/* User Bubble */}
                      <div className="flex justify-end">
                        <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-slate-900 px-4 py-3 text-sm leading-relaxed text-white shadow-sm dark:bg-rose-600">
                          {msg.message}
                        </div>
                      </div>

                      {/* Assistant Card */}
                      <div className="flex items-start gap-3">
                        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-rose-500 to-teal-500 text-white shadow-sm">
                          <PortalIcon className="h-4 w-4" />
                        </div>
                        <div className="min-w-0 flex-1 space-y-2.5 rounded-2xl rounded-tl-sm border border-slate-200/70 bg-slate-50/70 p-4 dark:border-white/10 dark:bg-slate-800/70">
                          {/* Metadata Pills */}
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span className="rounded-full bg-white px-2 py-0.5 font-semibold text-slate-600 ring-1 ring-slate-200 dark:bg-slate-900 dark:text-slate-300 dark:ring-white/10">
                              {LANG_LABELS[msg.language] || msg.language.toUpperCase()}
                            </span>
                            {role === "caregiver" && msg.has_maternal_data && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2.5 py-0.5 font-semibold text-teal-700 ring-1 ring-teal-200 dark:bg-teal-950/60 dark:text-teal-300 dark:ring-teal-800">
                                <UserCheck className="h-3 w-3" />{tr("Connected Mother Data")}</span>
                            )}
                            {role === "doctor" && msg.patient_name && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 font-semibold text-indigo-700 ring-1 ring-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:ring-indigo-800">
                                <UserCheck className="h-3 w-3" />{tr("Scoped: {0}", msg.patient_name)}</span>
                            )}
                          </div>

                          <MarkdownMessage
                            content={msg.response}
                            className="text-sm leading-relaxed text-slate-800 dark:text-slate-100"
                          />

                          {/* Action Row: Listen + Sources Toggle */}
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => handleSpeakToggle(msg)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:bg-slate-100 dark:border-white/10 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-700"
                            >
                              {isSpeaking ? (
                                <>
                                  <Square className="h-3 w-3 fill-current text-rose-500" />
                                  <span>{tr("Stop")}</span>
                                </>
                              ) : (
                                <>
                                  <Volume2 className="h-3.5 w-3.5" />
                                  <span>{tr("Listen")}</span>
                                </>
                              )}
                            </button>

                            {msg.sources.length > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedSources((prev) => ({
                                    ...prev,
                                    [msg.id]: !isSourcesOpen,
                                  }))
                                }
                                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:bg-slate-100 dark:border-white/10 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-700"
                              >
                                <BookOpen className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
                                <span>{tr("Sources ({0})", msg.sources.length)}</span>
                                {isSourcesOpen ? (
                                  <ChevronUp className="h-3 w-3" />
                                ) : (
                                  <ChevronDown className="h-3 w-3" />
                                )}
                              </button>
                            )}
                          </div>

                          {isSourcesOpen && msg.sources.length > 0 && (
                            <div className="grid gap-2 border-t border-slate-200/70 pt-2.5 dark:border-white/10">
                              {msg.sources.map((src) => (
                                <div
                                  key={src.id}
                                  className="rounded-xl bg-white p-2.5 text-xs ring-1 ring-slate-200/70 dark:bg-slate-900 dark:ring-white/10"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-slate-800 dark:text-slate-100">
                                    <span>{src.title}</span>
                                    <span className="text-[10px] font-medium text-slate-400">
                                      {tr(src.publisher || tr("Clinical Guideline"))}
                                      {src.page ? ` • p.${src.page}` : ""}
                                    </span>
                                  </div>
                                  {(src.source || src.excerpt) && (
                                    <p className="mt-1 line-clamp-2 text-[11px] text-slate-500 dark:text-slate-400">
                                      {src.source || src.excerpt}
                                    </p>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}

                {sending && (
                  <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                    <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-rose-500/80 to-teal-500/80 text-white">
                      <Sparkles className="h-4 w-4 animate-pulse" />
                    </div>
                    <span>{tr("Thinking & checking clinical guidance...")}</span>
                  </div>
                )}
                <div ref={feedEndRef} />
              </div>
            )}
          </div>

          {/* The mother's care-team note appears here, above the composer. */}
          {role === "mother" && <div ref={setMotherNoteSlot} className="shrink-0" />}

          {/* Bottom Composer */}
          <div className="border-t border-rose-100/80 bg-white/95 px-4 py-3.5 sm:px-8 dark:border-white/10 dark:bg-slate-900/95">
            {error && (
              <div className="mx-auto mb-2.5 max-w-3xl rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-medium text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/60 dark:text-rose-200">
                {error}
              </div>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSend();
              }}
              className="mx-auto flex max-w-3xl items-end gap-2 rounded-2xl border border-slate-200 bg-slate-50/70 p-2 shadow-inner focus-within:border-rose-400 focus-within:bg-white dark:border-white/15 dark:bg-slate-800/80 dark:focus-within:border-rose-500"
            >
              <button
                type="button"
                onClick={() => void toggleRecording()}
                disabled={sending || transcribing}
                aria-label={recording ? tr("Stop recording") : tr("Record voice message")}
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition ${
                  recording
                    ? "animate-pulse bg-rose-600 text-white shadow-md"
                    : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100 dark:bg-slate-700 dark:text-slate-200 dark:ring-white/10"
                }`}
              >
                {recording ? <Square className="h-4 w-4 fill-current" /> : <Mic className="h-4 w-4" />}
              </button>

              <textarea
                rows={Math.min(4, Math.max(1, Math.ceil(input.length / 40)))}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void handleSend();
                  }
                }}
                placeholder={cfg.placeholder}
                disabled={sending || recording || transcribing}
                className="max-h-32 min-h-[40px] flex-1 resize-none bg-transparent px-2 py-2 text-sm text-slate-900 outline-none placeholder:text-slate-400 dark:text-white"
              />

              <button
                type="submit"
                disabled={sending || recording || transcribing || !input.trim()}
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-rose-500 to-teal-600 px-4 text-xs font-bold text-white shadow-sm transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Send className="h-3.5 w-3.5" />
                <span>{tr("Send")}</span>
              </button>
            </form>
            <div className="mx-auto mt-2 flex max-w-3xl flex-wrap items-center gap-x-3 gap-y-1">
              <SpeechLanguageChip value={speechLanguage} disabled={recording || transcribing} onChange={setPickedLanguage} />
              <p role="status" className="min-w-0 flex-1 text-xs text-muted">
                {recording
                  ? tr("Listening in {0}…", SUPPORTED_LANGUAGES.find((item) => item.code === speechLanguage)?.nativeName ?? "")
                  : transcribing
                    ? tr("Turning your voice into text…")
                    : null}
              </p>
            </div>
            <p className="mx-auto mt-1.5 max-w-3xl text-center text-[10px] text-slate-400">{tr("Non-diagnostic supportive guidance. In an emergency in India, call 112 immediately.")}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
