import { tr } from "@/i18n/tr";
import { useTr } from "@/i18n/useTr";
import { AlertTriangle, Baby, BookOpen, Bot, CheckCircle2, Clock, Compass, Download, ExternalLink, HardDrive, Heart, Info, LocateFixed, Lock, MapPin, Navigation, Phone, PhoneCall, Play, PlayCircle, QrCode, RefreshCw, Search, ShieldAlert, Trash2, UserCheck, Video, Wifi, X } from "lucide-react";
import { useEffect, useRef, useState, useContext } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { CareCircleConnect } from "@/components/CareCircleConnect";
import { ChatWorkspace } from "@/components/chat/ChatWorkspace";
import { MarkdownMessage } from "@/components/chat/MarkdownMessage";
import { api, type CareCircleConnectionItem, ChatMessage, EducationalResource, FacilityItem, OfficialHelpline } from "@/lib/api";
import {
  OfflineResourceRecord,
  downloadVideoForOffline,
  getAllOfflineRecords,
  removeOfflineResource,
  saveArticleForOffline,
} from "@/lib/offlineLibraryStore";
import { HelpTodayCard } from "@/components/checkin/HelpTodayCard";
import { Page } from "@/components/common/Page";
import { ArticleLanguageBar } from "@/components/library/ArticleLanguageBar";
import type { LanguageCode } from "@/i18n/languages";
import { useArticleTranslation } from "@/lib/useArticleTranslation";
import { SectionHeader } from "@/components/common/Premium";
import { EmptyState, LoadingSkeleton } from "@/components/common/States";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { LanguageContext, LANGUAGE_STORAGE_KEY } from "@/context/language-context";

const OBSOLETE_VIDEO_URLS = [
  "maternal_warning_signs.mp4",
  "newborn_latch_basics.mp4",
  "prenatal_breathing_exercise.mp4",
  "trimester1_care_guide.mp4",
];

const LANGUAGE_NAMES: Record<string, string> = {
  en: "English",
  hi: "Hindi",
  kn: "Kannada",
  ta: "Tamil",
  te: "Telugu",
  ml: "Malayalam",
};

const CAREGIVER_TABS = [
  "education",
  "warning-signs",
  "support-checklist",
  "shared-status",
  "connect",
  "herreach",
  "coach",
] as const;
type CaregiverTab = (typeof CAREGIVER_TABS)[number];

const DEFAULT_TASKS: Record<string, boolean> = {
  task1: false,
  task2: false,
  task3: false,
  task4: false,
  task5: false,
};

function getTodayStorageKey(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `caregiver_daily_tasks_${year}-${month}-${day}`;
}

function loadInitialCheckedTasks(): Record<string, boolean> {
  if (typeof window === "undefined" || !window.localStorage) {
    return DEFAULT_TASKS;
  }
  try {
    const raw = localStorage.getItem(getTodayStorageKey());
    if (!raw) return DEFAULT_TASKS;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const map: Record<string, boolean> = { ...DEFAULT_TASKS };
      parsed.forEach((id: string) => {
        map[id] = true;
      });
      return map;
    }
    if (parsed && typeof parsed === "object") {
      return { ...DEFAULT_TASKS, ...parsed };
    }
  } catch {
    // Malformed JSON fallback
  }
  return DEFAULT_TASKS;
}

function isObsoleteVideoUrl(url?: string | null): boolean {
  if (!url) return false;
  return OBSOLETE_VIDEO_URLS.some((obs) => url.includes(obs));
}

function useCurrentLanguageSafe(): string {
  const context = useContext(LanguageContext);
  if (context?.language) return context.language;
  if (typeof localStorage !== "undefined") {
    const saved = localStorage.getItem(LANGUAGE_STORAGE_KEY) || localStorage.getItem("app_language");
    if (saved) return saved;
  }
  return "en";
}

type CaregiverConnection = {
  access_id: string;
  mother_id: string;
  mother_name: string;
  relationship_label: string;
  permissions: Record<string, boolean>;
};

export function CaregiverPage() {
  useTr();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const language = useCurrentLanguageSafe();
  // One name for the caregiver chatbot everywhere (D1); safe without a LanguageProvider.
  const careCompanionAi = useContext(LanguageContext)?.t?.nav?.careCompanionAi ?? tr("Care Companion AI");
  const initialLangRef = useRef(language);
  const [availableVideos, setAvailableVideos] = useState<EducationalResource[]>([]);
  const [availableArticles, setAvailableArticles] = useState<EducationalResource[]>([]);
  const [educationalVideo, setEducationalVideo] = useState<EducationalResource | null>(null);
  const [educationalArticle, setEducationalArticle] = useState<EducationalResource | null>(null);
  const [offlineRecords, setOfflineRecords] = useState<OfflineResourceRecord[]>([]);
  const [downloadTasks, setDownloadTasks] = useState<Record<string, { progress: number; controller: AbortController }>>({});
  const [savingArticleIds, setSavingArticleIds] = useState<Record<string, boolean>>({});
  const [offlineFeedback, setOfflineFeedback] = useState<{
    resourceId: string;
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [playingVideo, setPlayingVideo] = useState<{
    resource?: EducationalResource;
    offlineRecord?: OfflineResourceRecord;
    blobUrl?: string;
  } | null>(null);
  const [readingArticle, setReadingArticle] = useState<{
    resource?: EducationalResource;
    offlineRecord?: OfflineResourceRecord;
  } | null>(null);
  // E1: articles are read in the chosen language (stored machine translation, English fallback).
  const articleView = useArticleTranslation(
    readingArticle
      ? {
          id: readingArticle.resource?.id ?? readingArticle.offlineRecord?.id,
          title: readingArticle.resource?.title || readingArticle.offlineRecord?.title || "",
          content: readingArticle.resource?.article_content || readingArticle.offlineRecord?.article_content || "",
          language: readingArticle.resource?.language || readingArticle.offlineRecord?.language,
        }
      : null,
    language as LanguageCode,
  );
  const [isOnline, setIsOnline] = useState<boolean>(typeof navigator !== "undefined" ? navigator.onLine : true);

  const [connections, setConnections] = useState<CaregiverConnection[]>([]);
  const [sharedSummary, setSharedSummary] = useState<Record<string, unknown> | null>(null);
  const [selectedConnection, setSelectedConnection] = useState<string | null>(null);
  const [chatHistory, setChatHistory] = useState<ChatMessage[] | null>(null);
  const [chatHistoryDenied, setChatHistoryDenied] = useState(false);
  // The URL's ?tab= is the single source of truth, so the sidebar highlight and the visible tab always agree.
  const tabParam = searchParams.get("tab");
  const initialMotherRef = useRef(searchParams.get("mother"));
  const activeTab: CaregiverTab = CAREGIVER_TABS.find((tab) => tab === tabParam) ?? "education";
  const setActiveTab = (tab: CaregiverTab) =>
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (tab === "education") next.delete("tab");
      else next.set("tab", tab);
      return next;
    });
  const [loading, setLoading] = useState(true);

  const offlineMap = new Map<string, OfflineResourceRecord>(offlineRecords.map((r) => [r.id, r]));

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  // Daily support checklist state with date-specific persistence
  const [checkedTasks, setCheckedTasks] = useState<Record<string, boolean>>(loadInitialCheckedTasks);

  useEffect(() => {
    async function loadCaregiverData() {
      setLoading(true);
      try {
        const [educationalResources, conns, offlineRecs] = await Promise.all([
          api.educationResources().catch(() => [] as EducationalResource[]),
          api.careCircleConnections().catch(() => []),
          getAllOfflineRecords().catch(() => [] as OfflineResourceRecord[]),
        ]);
        setOfflineRecords(offlineRecs);
        setConnections(conns);

        const publishedVideos = educationalResources.filter(
          (r) => r.content_type === "video" && r.is_published,
        );
        const publishedArticles = educationalResources.filter(
          (r) => r.content_type === "article" && r.is_published,
        );
        setAvailableVideos(publishedVideos);
        setAvailableArticles(publishedArticles);

        // Card A: Caregiver Educational Video matching active language
        const activeLang = (initialLangRef.current || "en").toLowerCase();
        let video =
          publishedVideos.find((v) => v.language && v.language.toLowerCase() === activeLang) ||
          (activeLang === "en"
            ? publishedVideos.find((v) => v.video_url?.includes("NurtureHer-English.mp4")) ||
              publishedVideos.find((v) => v.language && v.language.toLowerCase() === "en") ||
              publishedVideos[0]
            : null) ||
          null;

        // Card B: Caregiver Educational Article matching active language
        const langArticles = publishedArticles.filter(
          (a) => a.language && a.language.toLowerCase() === activeLang,
        );
        let article: EducationalResource | null = null;
        if (langArticles.length > 0) {
          article =
            langArticles.find(
              (a) =>
                a.category.toLowerCase().includes("postpartum") ||
                a.category.toLowerCase().includes("newborn") ||
                a.category.toLowerCase().includes("warning"),
            ) || langArticles[0];
        } else if (activeLang === "en") {
          article =
            publishedArticles.find(
              (a) =>
                a.category.toLowerCase().includes("postpartum") ||
                a.category.toLowerCase().includes("newborn") ||
                a.category.toLowerCase().includes("warning"),
            ) ||
            publishedArticles[0] ||
            null;
        }

        // Offline fallback if network is unavailable
        if (!video && offlineRecs.length > 0) {
          const offlineVid = offlineRecs.find(
            (r) => r.content_type === "video" && !isObsoleteVideoUrl(r.video_url),
          );
          if (offlineVid) video = offlineVid as unknown as EducationalResource;
        }
        if (!article && offlineRecs.length > 0) {
          const offlineArt = offlineRecs.find((r) => r.content_type === "article");
          if (offlineArt) article = offlineArt as unknown as EducationalResource;
        }

        setEducationalVideo(video);
        setEducationalArticle(article);

        if (conns.length > 0) {
          // A care-team alert links here with ?mother=<id>; prefer that mother's connection.
          const linked = initialMotherRef.current;
          const wanted = linked ? conns.find((c) => c.mother_id === linked) : conns[0];
          // Not connected (e.g. consent revoked): the page says so instead of opening another mother.
          if (!wanted) return;
          setSelectedConnection(wanted.access_id);
          const summary = await api.careCircleSharedSummary(wanted.access_id).catch(() => null);
          setSharedSummary(summary);
          await loadSharedChatHistory(wanted);
        }
      } finally {
        setLoading(false);
      }
    }
    void loadCaregiverData();
  }, []);

  // Update educational video and article dynamically when application language preference changes
  useEffect(() => {
    if (availableVideos.length === 0 && availableArticles.length === 0) return;
    const activeLang = (language || "en").toLowerCase();

    const matchedVideo =
      availableVideos.find((v) => v.language && v.language.toLowerCase() === activeLang) ||
      (activeLang === "en"
        ? availableVideos.find((v) => v.video_url?.includes("NurtureHer-English.mp4")) ||
          availableVideos.find((v) => v.language && v.language.toLowerCase() === "en") ||
          availableVideos[0]
        : null) ||
      null;

    const langArticles = availableArticles.filter(
      (a) => a.language && a.language.toLowerCase() === activeLang,
    );
    let matchedArticle: EducationalResource | null = null;
    if (langArticles.length > 0) {
      matchedArticle =
        langArticles.find(
          (a) =>
            a.category.toLowerCase().includes("postpartum") ||
            a.category.toLowerCase().includes("newborn") ||
            a.category.toLowerCase().includes("warning"),
        ) || langArticles[0];
    } else if (activeLang === "en") {
      matchedArticle =
        availableArticles.find(
          (a) =>
            a.category.toLowerCase().includes("postpartum") ||
            a.category.toLowerCase().includes("newborn") ||
            a.category.toLowerCase().includes("warning"),
        ) ||
        availableArticles[0] ||
        null;
    }

    setEducationalVideo(matchedVideo);
    setEducationalArticle(matchedArticle);
  }, [language, availableVideos, availableArticles]);

  const handleDownloadVideo = async (resource: EducationalResource) => {
    if (downloadTasks[resource.id] || offlineMap.has(resource.id)) return;
    setOfflineFeedback(null);
    const controller = new AbortController();
    setDownloadTasks((prev) => ({
      ...prev,
      [resource.id]: { progress: 0, controller },
    }));

    try {
      await downloadVideoForOffline(
        resource,
        (pct) => {
          setDownloadTasks((prev) => {
            if (!prev[resource.id]) return prev;
            return {
              ...prev,
              [resource.id]: { ...prev[resource.id], progress: pct },
            };
          });
        },
        controller.signal,
      );

      const refreshed = await getAllOfflineRecords();
      setOfflineRecords(refreshed);
      setOfflineFeedback({
        resourceId: resource.id,
        type: "success",
        message: tr("Video saved to offline library successfully."),
      });
    } catch (err: unknown) {
      if (controller.signal.aborted) {
        setOfflineFeedback({
          resourceId: resource.id,
          type: "error",
          message: tr("Video download cancelled."),
        });
      } else {
        const errorMsg =
          err instanceof Error
            ? (err.name === "QuotaExceededError" || err.message.toLowerCase().includes("quota")
                ? tr("Device storage quota exceeded. Free space to download offline video.")
                : err.message || tr("Failed to download video. Please check your internet connection."))
            : tr("Failed to download video. Please check your internet connection.");
        setOfflineFeedback({
          resourceId: resource.id,
          type: "error",
          message: errorMsg,
        });
      }
    } finally {
      setDownloadTasks((prev) => {
        const updated = { ...prev };
        delete updated[resource.id];
        return updated;
      });
    }
  };

  const handleCancelDownload = (resourceId: string) => {
    const task = downloadTasks[resourceId];
    if (task) {
      task.controller.abort();
    }
  };

  const handleSaveArticle = async (resource: EducationalResource) => {
    if (savingArticleIds[resource.id] || offlineMap.has(resource.id)) return;
    setOfflineFeedback(null);
    setSavingArticleIds((prev) => ({ ...prev, [resource.id]: true }));
    try {
      await saveArticleForOffline(resource);
      const refreshed = await getAllOfflineRecords();
      setOfflineRecords(refreshed);
      setOfflineFeedback({
        resourceId: resource.id,
        type: "success",
        message: tr("Article saved to offline library successfully."),
      });
    } catch (err: unknown) {
      const errorMsg =
        err instanceof Error
          ? (err.name === "QuotaExceededError" || err.message.toLowerCase().includes("quota")
              ? tr("Device storage quota exceeded. Free space to save offline article.")
              : tr("Failed to save article: {0}", err.message))
          : tr("Failed to save article offline.");
      setOfflineFeedback({
        resourceId: resource.id,
        type: "error",
        message: errorMsg,
      });
    } finally {
      setSavingArticleIds((prev) => {
        const updated = { ...prev };
        delete updated[resource.id];
        return updated;
      });
    }
  };

  const handleRemoveOffline = async (resourceId: string) => {
    setOfflineFeedback(null);
    await removeOfflineResource(resourceId);
    const refreshed = await getAllOfflineRecords();
    setOfflineRecords(refreshed);
    setOfflineFeedback({
      resourceId,
      type: "success",
      message: tr("Removed from offline storage."),
    });
  };

  const handlePlayVideo = (resource: EducationalResource) => {
    const offlineRec = offlineMap.get(resource.id);
    if (offlineRec?.video_blob && !isObsoleteVideoUrl(offlineRec.video_url)) {
      const blobUrl = URL.createObjectURL(offlineRec.video_blob);
      setPlayingVideo({ resource, offlineRecord: offlineRec, blobUrl });
    } else {
      setPlayingVideo({ resource });
    }
  };

  const closeVideoPlayer = () => {
    if (playingVideo?.blobUrl) {
      URL.revokeObjectURL(playingVideo.blobUrl);
    }
    setPlayingVideo(null);
  };

  const handleReadArticle = (resource: EducationalResource) => {
    const offlineRec = offlineMap.get(resource.id);
    setReadingArticle({ resource, offlineRecord: offlineRec });
  };

  const closeArticleReader = () => {
    setReadingArticle(null);
  };

  async function loadSharedChatHistory(connection: CareCircleConnectionItem | undefined) {
    setChatHistory(null);
    // Not shared: say so without asking the server for something it will refuse.
    setChatHistoryDenied(!connection?.permissions.chat_history);
    if (!connection?.permissions.chat_history) return;
    try {
      const history = await api.careCircleChatHistory(connection.access_id);
      setChatHistory(history);
    } catch {
      // Missing consent yields 403: show the consent notice instead of history.
      setChatHistoryDenied(true);
    }
  }

  // Following a care-team alert while already on this page: switch to that mother's connection.
  const motherParam = searchParams.get("mother");
  useEffect(() => {
    const target = connections.find((c) => c.mother_id === motherParam);
    if (target && target.access_id !== selectedConnection) void handleSelectConnection(target.access_id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- react only to the link changing
  }, [motherParam]);
  const linkedMotherMissing = Boolean(motherParam) && !connections.some((c) => c.mother_id === motherParam);

  async function handleSelectConnection(accessId: string) {
    setSelectedConnection(accessId);
    setSharedSummary(null); // never show one mother's status under another's name
    try {
      const summary = await api.careCircleSharedSummary(accessId);
      setSharedSummary(summary);
    } catch {
      setSharedSummary(null);
    }
    await loadSharedChatHistory(connections.find((item) => item.access_id === accessId));
  }

  async function handleConnectionApproved(accessId: string) {
    const refreshedConnections = await api.careCircleConnections();
    setConnections(refreshedConnections);
    const connection = refreshedConnections.find((item) => item.access_id === accessId);
    if (!connection) return;
    setSelectedConnection(accessId);
    setSharedSummary(await api.careCircleSharedSummary(accessId));
    await loadSharedChatHistory(connection);
  }

  const activeConnection = connections.find((connection) => connection.access_id === selectedConnection);

  const toggleTask = (taskId: string) => {
    setCheckedTasks((prev) => {
      const next = { ...prev, [taskId]: !prev[taskId] };
      try {
        if (typeof window !== "undefined" && window.localStorage) {
          localStorage.setItem(getTodayStorageKey(), JSON.stringify(next));
        }
      } catch {
        // Safe storage quota or disabled storage fallback
      }
      return next;
    });
  };

  const WARNING_SIGNS = [
    {
      level: tr("EMERGENCY — IMMEDIATE CARE (CALL 112)"),
      color: "border-rose-300 bg-rose-50 dark:bg-rose-950/20 text-rose-800 dark:text-rose-200",
      signs: [
        tr("Heavy vaginal bleeding soaking more than 1 sanitary pad per hour"),
        tr("Severe, persistent headache with blurred vision or seeing spots (Preeclampsia sign)"),
        tr("Sudden chest pain, difficulty breathing, or coughing up blood"),
        tr("Severe abdominal pain that does not subside"),
        tr("Expressed thoughts of harming oneself or the baby"),
      ],
    },
    {
      level: tr("CLINICAL FOLLOW-UP WITHIN 24 HOURS"),
      color: "border-amber-300 bg-amber-50 dark:bg-amber-950/20 text-amber-800 dark:text-amber-200",
      signs: [
        tr("High fever (above 100.4°F / 38°C) or foul-smelling lochia discharge"),
        tr("Red, painful, swollen, or hot area on the breast (Mastitis sign)"),
        tr("Redness, swelling, or warm tender calves in legs (DVT sign)"),
        tr("Persistent feelings of detachment, severe anxiety, or inability to sleep even when baby sleeps"),
      ],
    },
  ];

  const SUPPORT_CHECKLIST = [
    { id: "task1", label: tr("Ensure she drinks at least 8 glasses of clean water today"), category: tr("Hydration") },
    { id: "task2", label: tr("Take over baby soothing so she gets 2-3 hours of uninterrupted sleep"), category: tr("Rest & Sleep") },
    { id: "task3", label: tr("Provide warm, nutritious iron-rich meals without asking her to cook"), category: tr("Nutrition") },
    { id: "task4", label: tr("Gently ask how she feels emotionally and listen without giving unsolicited advice"), category: tr("Emotional Care") },
    { id: "task5", label: tr("Check on diaper, laundry, and household chores before she needs to request them"), category: tr("Household Support") },
  ];

  const COMMUNICATION_TIPS = [
    { doText: tr("Ask: 'I am here with you. What is one small thing I can take off your shoulders right now?'"), dontText: tr("Don't say: 'You should be happy now that the baby is here.'") },
    { doText: tr("Validate: 'It is completely normal to feel exhausted and overwhelmed. You are doing a wonderful job.'"), dontText: tr("Don't say: 'Other mothers manage fine without complaining.'") },
    { doText: tr("Action: 'I will watch the baby while you take a warm bath or rest quietly.'"), dontText: tr("Don't say: 'Just tell me if you need help with anything.'") },
  ];

  return (
    <Page
      title={activeTab === "coach" ? careCompanionAi : tr("Caregiver Companion")}
      subtitle={tr("Empowering husbands and family caregivers with education, warning signs, and support guides")}
    >
      {/* Navigation tabs */}
      <div className="mb-6 flex flex-wrap gap-2 border-b border-lavender-200 pb-3 dark:border-white/10">
        <button
          type="button"
          onClick={() => setActiveTab("education")}
          className={`flex items-center gap-2 rounded-2xl px-5 py-2.5 text-left text-sm font-black leading-snug transition [&>svg]:shrink-0 ${
            activeTab === "education"
              ? "bg-primary text-white shadow-glow [&>svg]:text-current"
              : "bg-white text-ink hover:bg-lavender-50 dark:bg-white/10 dark:text-white"
          }`}
        >
          <Baby className="h-4 w-4" />{" "}{tr("Caregiver Guides & Videos")}</button>
        <button
          type="button"
          onClick={() => setActiveTab("warning-signs")}
          className={`flex items-center gap-2 rounded-2xl px-5 py-2.5 text-left text-sm font-black leading-snug transition [&>svg]:shrink-0 ${
            activeTab === "warning-signs"
              ? "bg-primary text-white shadow-glow [&>svg]:text-current"
              : "bg-white text-ink hover:bg-lavender-50 dark:bg-white/10 dark:text-white"
          }`}
        >
          <AlertTriangle className="h-4 w-4 text-rose-500" />{" "}{tr("Postpartum Warning Signs")}</button>
        <button
          type="button"
          onClick={() => setActiveTab("support-checklist")}
          className={`flex items-center gap-2 rounded-2xl px-5 py-2.5 text-left text-sm font-black leading-snug transition [&>svg]:shrink-0 ${
            activeTab === "support-checklist"
              ? "bg-primary text-white shadow-glow [&>svg]:text-current"
              : "bg-white text-ink hover:bg-lavender-50 dark:bg-white/10 dark:text-white"
          }`}
        >
          <CheckCircle2 className="h-4 w-4 text-emerald-500" />{" "}{tr("Daily Support Checklist")}</button>
        <button
          type="button"
          onClick={() => setActiveTab("shared-status")}
          className={`flex items-center gap-2 rounded-2xl px-5 py-2.5 text-left text-sm font-black leading-snug transition [&>svg]:shrink-0 ${
            activeTab === "shared-status"
              ? "bg-primary text-white shadow-glow [&>svg]:text-current"
              : "bg-white text-ink hover:bg-lavender-50 dark:bg-white/10 dark:text-white"
          }`}
        >
          <UserCheck className="h-4 w-4 text-primary" />{" "}{tr("Mother's Permitted Status ({0})", connections.length)}</button>
        <button
          type="button"
          onClick={() => setActiveTab("connect")}
          className={`flex items-center gap-2 rounded-2xl px-5 py-2.5 text-left text-sm font-black leading-snug transition [&>svg]:shrink-0 ${
            activeTab === "connect"
              ? "bg-primary text-white shadow-glow [&>svg]:text-current"
              : "bg-white text-ink hover:bg-lavender-50 dark:bg-white/10 dark:text-white"
          }`}
        >
          <QrCode className="h-4 w-4 text-primary" />{" "}{tr("Connect to Mother")}</button>
        <button
          id="caregiver-herreach-tab"
          type="button"
          onClick={() => setActiveTab("herreach")}
          className={`flex items-center gap-2 rounded-2xl px-5 py-2.5 text-left text-sm font-black leading-snug transition [&>svg]:shrink-0 ${
            activeTab === "herreach"
              ? "bg-primary text-white shadow-glow [&>svg]:text-current"
              : "bg-white text-ink hover:bg-lavender-50 dark:bg-white/10 dark:text-white"
          }`}
        >
          <Compass className="h-4 w-4 text-primary" />{" "}{tr("HerReach Facility Finder")}</button>
        <button
          id="caregiver-coach-tab"
          type="button"
          onClick={() => setActiveTab("coach")}
          className={`flex items-center gap-2 rounded-2xl px-5 py-2.5 text-left text-sm font-black leading-snug transition [&>svg]:shrink-0 ${
            activeTab === "coach"
              ? "bg-primary text-white shadow-glow [&>svg]:text-current"
              : "bg-white text-ink hover:bg-lavender-50 dark:bg-white/10 dark:text-white"
          }`}
        >
          <Bot className="h-4 w-4 text-primary" /> {careCompanionAi}
        </button>
      </div>

      {loading ? (
        <LoadingSkeleton />
      ) : (
        <>
          {/* TAB 1: CAREGIVER EDUCATION */}
          {activeTab === "education" && (
            <div className="space-y-6">
              <div className="rounded-2xl border border-lavender-200/80 bg-lavender-50 p-4 dark:border-white/10 dark:bg-white/5">
                <div className="flex items-center gap-2">
                  <Heart className="h-5 w-5 text-primary" />
                  <h3 className="font-black text-ink dark:text-white">{tr("The Partner & Family Caregiver Role")}</h3>
                </div>
                <p className="mt-1 text-xs text-muted">{tr("Recovery is easier with support. Sharing the daily work, listening and noticing changes early can help her rest and feel less alone.")}</p>
              </div>

              {/* Communication Do's and Don'ts */}
              <Card>
                <SectionHeader
                  title={tr("Supportive Communication Guide")}
                  subtitle={tr("Phrases that reassure vs phrases that unintentionally increase emotional distress")}
                />
                <div className="grid gap-4 md:grid-cols-3">
                  {COMMUNICATION_TIPS.map((tip, idx) => (
                    <div key={idx} className="rounded-2xl border border-lavender-200/80 p-4 dark:border-white/10">
                      <div className="rounded-xl bg-emerald-50 p-3 text-xs dark:bg-emerald-950/20">
                        <p className="font-black text-emerald-800 dark:text-emerald-200">{tr("✅ WHAT TO SAY")}</p>
                        <p className="mt-1 font-semibold text-emerald-900 dark:text-emerald-100">{tip.doText}</p>
                      </div>
                      <div className="mt-3 rounded-xl bg-rose-50 p-3 text-xs dark:bg-rose-950/20">
                        <p className="font-black text-rose-800 dark:text-rose-200">{tr("❌ WHAT TO AVOID")}</p>
                        <p className="mt-1 font-semibold text-rose-900 dark:text-rose-100">{tip.dontText}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </Card>

              {/* Educational Resource Header & Explore All Actions */}
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-2">
                <div>
                  <h3 className="text-lg font-black text-ink dark:text-white flex items-center gap-2">
                    <Baby className="h-5 w-5 text-primary" />{tr("Caregiver Guides & Educational Resources")}</h3>
                  <p className="mt-0.5 text-xs text-muted">{tr("Clinically verified video demonstrations and postpartum care articles with offline access for partners and caregivers.")}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    variant="secondary"
                    size="sm"
                    className="gap-1.5 text-xs font-bold"
                    onClick={() => navigate("/offline-library")}
                    title={tr("View all saved resources in My Offline Library")}
                  >
                    <HardDrive className="h-3.5 w-3.5 text-primary" />{tr("My Offline Library")}</Button>
                  <Button
                    variant="primary"
                    size="sm"
                    className="gap-1.5 text-xs font-bold"
                    onClick={() => navigate("/library")}
                    title={tr("Browse complete catalog of maternal videos and articles")}
                  >{tr("Explore All Educational Resources →")}</Button>
                </div>
              </div>

              {/* Exactly Two Educational Cards: Card A (Video) & Card B (Article) */}
              {!educationalVideo && !educationalArticle && availableVideos.length === 0 && availableArticles.length === 0 ? (
                <EmptyState
                  title={tr("No Educational Resources Available")}
                  text={tr("No published educational guides or videos were found at this time.")}
                />
              ) : (
                <div className="grid gap-6 md:grid-cols-2">
                  {/* CARD A — EDUCATIONAL VIDEO */}
                  {educationalVideo ? (() => {
                    const isOfflineSaved = offlineMap.has(educationalVideo.id);
                    const activeTask = downloadTasks[educationalVideo.id];

                    return (
                      <Card className="group relative flex flex-col overflow-hidden rounded-2xl border border-lavender-200/80 bg-white p-5 shadow-sm transition hover:shadow-md dark:border-white/10 dark:bg-white/5">
                        {/* Header Badges */}
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-0.5 text-[11px] font-bold text-primary">
                            <Video className="h-3.5 w-3.5" />
                            {tr(educationalVideo.category)}
                          </span>
                          {isOfflineSaved ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                              <CheckCircle2 className="h-3.5 w-3.5" />{" "}{tr("Stored Locally")}</span>
                          ) : activeTask ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-0.5 text-[11px] font-semibold text-primary">{tr("Downloading {0}%", activeTask.progress)}</span>
                          ) : isOnline ? (
                            <span className="inline-flex items-center gap-1 text-[11px] text-muted">
                              <Wifi className="h-3 w-3" />{" "}{tr("Available Online")}</span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] text-amber-500">{tr("Requires Internet")}</span>
                          )}
                        </div>

                        {/* Title & Description */}
                        <h4 className="mt-3 text-base font-black text-ink dark:text-white line-clamp-2">
                          {tr(educationalVideo.title)}
                        </h4>
                        <p className="mt-2 text-xs leading-5 text-muted dark:text-white/60 line-clamp-3 flex-1">
                          {tr(educationalVideo.description)}
                        </p>

                        {/* Metadata row: duration, file size, publisher */}
                        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-lavender-100 pt-3 text-[11px] text-muted dark:border-white/10">
                          <span className="flex items-center gap-1 truncate max-w-[180px]">
                            {educationalVideo.author_publisher ? tr(educationalVideo.author_publisher) : "NurtureHer"}
                          </span>
                          <div className="flex items-center gap-3">
                            {educationalVideo.duration_seconds && (
                              <span className="flex items-center gap-1">
                                <Clock className="h-3 w-3" />
                                {formatDuration(educationalVideo.duration_seconds)}
                              </span>
                            )}
                            {educationalVideo.file_size_bytes && (
                              <span className="flex items-center gap-1">
                                <HardDrive className="h-3 w-3" />
                                {formatBytes(educationalVideo.file_size_bytes)}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Download Progress Bar */}
                        {activeTask && (
                          <div className="mt-3 space-y-1">
                            <div className="flex justify-between text-[11px] text-muted">
                              <span>{tr("Downloading permitted video file...")}</span>
                              <span className="font-semibold text-primary">{activeTask.progress}%</span>
                            </div>
                            <div className="h-2 w-full overflow-hidden rounded-full bg-lavender-100 dark:bg-white/10">
                              <div
                                className="h-full bg-primary transition-all duration-200"
                                style={{ width: `${activeTask.progress}%` }}
                              />
                            </div>
                          </div>
                        )}

                        {/* User Feedback Alert for Video Operations */}
                        {offlineFeedback && offlineFeedback.resourceId === educationalVideo.id && (
                          <div
                            role="status"
                            className={`mt-3 flex items-center justify-between rounded-xl p-2.5 text-xs font-semibold ${
                              offlineFeedback.type === "success"
                                ? "border border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/40 dark:bg-emerald-950/30 dark:text-emerald-200"
                                : "border border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/40 dark:bg-rose-950/30 dark:text-rose-200"
                            }`}
                          >
                            <div className="flex items-center gap-2">
                              {offlineFeedback.type === "success" ? (
                                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                              ) : (
                                <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                              )}
                              <span>{tr(offlineFeedback.message)}</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => setOfflineFeedback(null)}
                              className="ml-2 text-muted hover:text-ink dark:hover:text-white"
                              aria-label={tr("Dismiss feedback message")}
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}

                        {/* Card Action Buttons */}
                        <div className="mt-4 flex items-center gap-2">
                          <Button
                            variant="primary"
                            size="sm"
                            className="flex-1 gap-1.5"
                            onClick={() => handlePlayVideo(educationalVideo)}
                          >
                            <Play className="h-3.5 w-3.5" />
                            {isOfflineSaved ? tr("Play Offline") : tr("Watch Online")}
                          </Button>

                          {isOfflineSaved ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              className="text-rose-500 hover:text-rose-600 dark:hover:bg-rose-950/30"
                              onClick={() => handleRemoveOffline(educationalVideo.id)}
                              title={tr("Delete downloaded video from device")}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          ) : activeTask ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => handleCancelDownload(educationalVideo.id)}
                              title={tr("Cancel download")}
                            >
                              <X className="h-3.5 w-3.5" />
                            </Button>
                          ) : (
                            <Button
                              variant="secondary"
                              size="sm"
                              className="gap-1.5"
                              onClick={() => handleDownloadVideo(educationalVideo)}
                              disabled={!isOnline || Boolean(activeTask)}
                              title={!isOnline ? tr("Connect to internet to download") : tr("Download video for offline viewing")}
                            >
                              <Download className="h-3.5 w-3.5" />{tr("Download")}</Button>
                          )}
                        </div>
                      </Card>
                    );
                  })() : (
                    <Card className="group relative flex flex-col justify-between overflow-hidden rounded-2xl border border-lavender-200/80 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-white/5">
                      <div className="space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-0.5 text-[11px] font-bold text-primary">
                            <Video className="h-3.5 w-3.5" />{tr("Caregiver Video")}</span>
                          <span className="text-[11px] font-semibold text-muted">
                            {tr(LANGUAGE_NAMES[language] || language.toUpperCase())}
                          </span>
                        </div>
                        <h4 className="text-base font-black text-ink dark:text-white">{tr("Video in {0} Pending", LANGUAGE_NAMES[language] || language.toUpperCase())}</h4>
                        <p className="text-xs leading-5 text-muted dark:text-white/60">{tr("Educational demonstrations are currently verified in English, Hindi, Kannada, Tamil, Telugu, and Malayalam. You can explore all available series in the Resource Library.")}</p>
                      </div>
                      <div className="mt-4 flex items-center gap-2 border-t border-lavender-100 pt-3 dark:border-white/10">
                        <Button
                          variant="secondary"
                          size="sm"
                          className="w-full text-xs font-bold"
                          onClick={() => navigate("/library")}
                        >{tr("Explore Resource Library")}</Button>
                      </div>
                    </Card>
                  )}

                  {/* CARD B — EDUCATIONAL ARTICLE */}
                  {educationalArticle ? (() => {
                    const isOfflineSaved = offlineMap.has(educationalArticle.id);
                    const isSaving = Boolean(savingArticleIds[educationalArticle.id]);

                    return (
                      <Card className="group relative flex flex-col overflow-hidden rounded-2xl border border-lavender-200/80 bg-white p-5 shadow-sm transition hover:shadow-md dark:border-white/10 dark:bg-white/5">
                        {/* Header Badges */}
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-accent/10 px-2.5 py-0.5 text-[11px] font-bold text-accent">
                            <BookOpen className="h-3.5 w-3.5" />
                            {tr(educationalArticle.category)}
                          </span>
                          {isOfflineSaved ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                              <CheckCircle2 className="h-3.5 w-3.5" />{" "}{tr("Saved Offline")}</span>
                          ) : isOnline ? (
                            <span className="inline-flex items-center gap-1 text-[11px] text-muted">
                              <Wifi className="h-3 w-3" />{" "}{tr("Available Online")}</span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] text-amber-500">{tr("Requires Internet")}</span>
                          )}
                        </div>

                        {/* Title & Description */}
                        <h4 className="mt-3 text-base font-black text-ink dark:text-white line-clamp-2">
                          {tr(educationalArticle.title)}
                        </h4>
                        <p className="mt-2 text-xs leading-5 text-muted dark:text-white/60 line-clamp-3 flex-1">
                          {tr(educationalArticle.description)}
                        </p>

                        {/* Metadata row: publisher, review date */}
                        <div className="mt-4 flex items-center justify-between border-t border-lavender-100 pt-3 text-[11px] text-muted dark:border-white/10">
                          <span className="truncate max-w-[180px]">
                            {educationalArticle.author_publisher ? tr(educationalArticle.author_publisher) : "NurtureHer"}
                          </span>
                          <span>{tr(educationalArticle.review_date || tr("Current Guidance"))}</span>
                        </div>

                        {/* User Feedback Alert for Article Operations */}
                        {offlineFeedback && offlineFeedback.resourceId === educationalArticle.id && (
                          <div
                            role="status"
                            className={`mt-3 flex items-center justify-between rounded-xl p-2.5 text-xs font-semibold ${
                              offlineFeedback.type === "success"
                                ? "border border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/40 dark:bg-emerald-950/30 dark:text-emerald-200"
                                : "border border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/40 dark:bg-rose-950/30 dark:text-rose-200"
                            }`}
                          >
                            <div className="flex items-center gap-2">
                              {offlineFeedback.type === "success" ? (
                                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                              ) : (
                                <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                              )}
                              <span>{tr(offlineFeedback.message)}</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => setOfflineFeedback(null)}
                              className="ml-2 text-muted hover:text-ink dark:hover:text-white"
                              aria-label={tr("Dismiss feedback message")}
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}

                        {/* Card Action Buttons */}
                        <div className="mt-4 flex items-center gap-2">
                          <Button
                            variant="primary"
                            size="sm"
                            className="flex-1 gap-1.5"
                            onClick={() => handleReadArticle(educationalArticle)}
                          >
                            <BookOpen className="h-3.5 w-3.5" />{tr("Read Article")}</Button>

                          {isOfflineSaved ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              className="text-rose-500 hover:text-rose-600"
                              onClick={() => handleRemoveOffline(educationalArticle.id)}
                              title={tr("Remove saved article from offline storage")}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          ) : (
                            <Button
                              variant="secondary"
                              size="sm"
                              className="gap-1.5"
                              onClick={() => handleSaveArticle(educationalArticle)}
                              disabled={isSaving}
                              title={tr("Save article for offline reading")}
                            >
                              <Download className="h-3.5 w-3.5" />
                              {isSaving ? tr("Saving...") : tr("Save Offline")}
                            </Button>
                          )}
                        </div>
                      </Card>
                    );
                  })() : (
                    <Card className="group relative flex flex-col justify-between overflow-hidden rounded-2xl border border-lavender-200/80 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-white/5">
                      <div className="space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-accent/10 px-2.5 py-0.5 text-[11px] font-bold text-accent">
                            <BookOpen className="h-3.5 w-3.5" />{tr("Clinical Articles")}</span>
                          <span className="text-[11px] font-semibold text-muted">
                            {tr(LANGUAGE_NAMES[language] || language.toUpperCase())}
                          </span>
                        </div>
                        <h4 className="text-base font-black text-ink dark:text-white">{tr("Article in {0} Pending Translation", LANGUAGE_NAMES[language] || language.toUpperCase())}</h4>
                        <p className="text-xs leading-5 text-muted dark:text-white/60">{tr("Medically reviewed caregiver guides are currently published in English. You can browse the complete English catalogue in the Resource Library.")}</p>
                      </div>
                      <div className="mt-4 flex items-center gap-2 border-t border-lavender-100 pt-3 dark:border-white/10">
                        <Button
                          variant="secondary"
                          size="sm"
                          className="w-full text-xs font-bold"
                          onClick={() => navigate("/library")}
                        >{tr("Browse English Guides in Library")}</Button>
                      </div>
                    </Card>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: POSTPARTUM WARNING SIGNS */}
          {activeTab === "warning-signs" && (
            <div className="space-y-6">
              <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-4 dark:border-rose-900/30 dark:bg-rose-950/20">
                <div className="flex items-center gap-2 text-rose-800 dark:text-rose-200">
                  <AlertTriangle className="h-5 w-5" />
                  <h3 className="font-black text-sm">{tr("Postpartum Clinical Warning Signs (Red Flags)")}</h3>
                </div>
                <p className="mt-1 text-xs text-rose-900/80 dark:text-rose-200/80">{tr("As a family caregiver, you are often the first to notice maternal warning signs. Never hesitate to call emergency services or take the mother to the nearest hospital if any red flags appear.")}</p>
              </div>

              <div className="grid gap-6 md:grid-cols-2">
                {WARNING_SIGNS.map((group, idx) => (
                  <div key={idx} className={`rounded-3xl border p-6 ${group.color}`}>
                    <h3 className="text-xs font-black tracking-wider uppercase">{group.level}</h3>
                    <ul className="mt-4 space-y-3">
                      {group.signs.map((sign, i) => (
                        <li key={i} className="flex items-start gap-3 text-xs font-bold leading-5">
                          <span className="shrink-0 mt-0.5 font-black">•</span>
                          <span>{sign}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>

              <Card className="flex flex-col sm:flex-row items-center justify-between gap-4 p-6 bg-gradient-to-r from-rose-50 to-white dark:from-white/10 dark:to-white/5 border border-rose-100">
                <div>
                  <h4 className="font-black text-ink dark:text-white">{tr("Immediate Medical Escalation")}</h4>
                  <p className="text-xs text-muted">{tr("Direct national medical emergency dispatch")}</p>
                </div>
                <a
                  href="tel:112"
                  className="inline-flex items-center justify-center gap-2 rounded-2xl bg-danger px-6 py-3 text-sm font-black text-white shadow-emergency transition hover:bg-rose-700"
                >
                  <PhoneCall className="h-4 w-4" />{" "}{tr("Call 112 Ambulance")}</a>
              </Card>
            </div>
          )}

          {/* TAB 3: DAILY SUPPORT CHECKLIST */}
          {activeTab === "support-checklist" && (
            <Card className="max-w-2xl mx-auto p-7">
              <SectionHeader
                title={tr("Daily Caregiver Support Checklist")}
                subtitle={tr("Track your daily contributions to mother and newborn care")}
              />

              <div className="space-y-3">
                {SUPPORT_CHECKLIST.map((task) => {
                  const isChecked = Boolean(checkedTasks[task.id]);
                  return (
                    <button
                      key={task.id}
                      type="button"
                      role="checkbox"
                      aria-checked={isChecked}
                      aria-label={`${task.category}: ${task.label}`}
                      onClick={() => toggleTask(task.id)}
                      className={`flex w-full items-center justify-between rounded-2xl border p-4 text-left transition ${
                        isChecked
                          ? "border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-900/30 dark:bg-emerald-950/20 dark:text-emerald-100"
                          : "border-lavender-200 bg-white text-ink hover:bg-lavender-50 dark:border-white/10 dark:bg-white/5 dark:text-white"
                      }`}
                    >
                      <div>
                        <Badge className="mb-1">{task.category}</Badge>
                        <p className={`text-sm font-bold ${isChecked ? "line-through opacity-80" : ""}`}>
                          {tr(task.label)}
                        </p>
                      </div>
                      <div
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-xl border ${
                          isChecked
                            ? "border-emerald-600 bg-emerald-600 text-white"
                            : "border-lavender-300 bg-white dark:border-white/20 dark:bg-white/10"
                        }`}
                      >
                        {isChecked && <CheckCircle2 className="h-4 w-4" />}
                      </div>
                    </button>
                  );
                })}
              </div>
            </Card>
          )}

          {/* TAB 4: MOTHER'S PERMITTED STATUS */}
          {activeTab === "shared-status" && (
            <div className="space-y-6">
              {connections.length === 0 ? (
                <Card className="text-center p-8">
                  <Lock className="mx-auto h-12 w-12 text-primary" />
                  <h3 className="mt-3 text-lg font-black text-ink dark:text-white">{tr("No Active CareCircle Connections")}</h3>
                  <p className="mt-1 text-xs text-muted max-w-md mx-auto">{tr("Ask the mother to display her CareCircle QR code. Scan or enter her token to request access. Once she explicitly approves your request, her permitted health overview will appear here.")}</p>
                </Card>
              ) : (
                <div className="space-y-6">
                  {/* Connection Selector */}
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-black uppercase tracking-wider text-muted">{tr("Connected Mothers:")}</span>
                    {connections.map((c) => (
                      <button
                        key={c.access_id}
                        type="button"
                        onClick={() => {
                          void handleSelectConnection(c.access_id);
                          setSearchParams({ tab: "shared-status", mother: c.mother_id }, { replace: true });
                        }}
                        className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                          selectedConnection === c.access_id
                            ? "bg-primary text-white shadow-glow [&>svg]:text-current"
                            : "bg-lavender-100 text-ink dark:bg-white/10 dark:text-white"
                        }`}
                      >
                        {c.mother_name} ({tr(c.relationship_label)})
                      </button>
                    ))}
                  </div>

                  {/* Summary Card */}
                  {linkedMotherMissing ? (
                    <Card role="alert" className="text-sm text-ink dark:text-white">{tr("This mother's status is not shared with you. Her permission may have been removed.")}</Card>
                  ) : sharedSummary ? (
                    <div className="space-y-5">
                      <Card className="overflow-hidden border-primary/20 bg-gradient-to-br from-lavender-50 to-white dark:from-white/10 dark:to-white/5">
                        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                          <div>
                            <p className="text-xs font-black uppercase tracking-widest text-primary">{tr("CareCircle connection")}</p>
                            <h2 className="mt-1 text-2xl font-black text-ink dark:text-white">
                              {String(sharedSummary.mother_name ?? activeConnection?.mother_name ?? tr("Mother"))}
                            </h2>
                            <p className="mt-1 text-sm text-muted dark:text-white/60">
                              {tr(activeConnection?.relationship_label ?? String(sharedSummary.relationship_label ?? "Caregiver"))}
                            </p>
                          </div>
                          <Badge className="w-fit bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200">{tr("Approved by mother")}</Badge>
                        </div>
                        <div className="mt-5 border-t border-lavender-200 pt-4 dark:border-white/10">
                          <p className="text-xs font-bold uppercase tracking-wide text-muted dark:text-white/60">{tr("Permitted sharing")}</p>
                          <div className="mt-2 flex flex-wrap gap-2">
                            {[
                              ["emergency", tr("Emergency details")],
                              ["risk_category", tr("Screening categories")],
                              ["wellness_summary", tr("Wellness summary")],
                            ].map(([key, label]) => {
                              const permitted = Boolean(activeConnection?.permissions[key]);
                              return (
                                <span
                                  key={key}
                                  className={`rounded-full px-3 py-1 text-xs font-bold ${permitted ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200" : "bg-lavender-100 text-muted dark:bg-white/10 dark:text-white/60"}`}
                                >
                                  {label}: {permitted ? tr("Shared") : tr("Not shared")}
                                </span>
                              );
                            })}
                          </div>
                        </div>
                      </Card>

                      {selectedConnection && Boolean(activeConnection?.permissions.wellness_summary) && (
                        <HelpTodayCard accessId={selectedConnection} />
                      )}

                      <div className="grid gap-4 lg:grid-cols-3">
                        {Boolean(sharedSummary.emergency) && (
                          <Card className="h-full border-rose-200/80 dark:border-rose-900/30">
                            <div className="flex items-center gap-2">
                              <PhoneCall className="h-4 w-4 text-rose-600" />
                              <h3 className="text-sm font-black text-ink dark:text-white">{tr("Emergency information")}</h3>
                            </div>
                            <div className="mt-4 space-y-3">
                              <div>
                                <p className="text-xs font-bold text-muted">{tr("Emergency contact")}</p>
                                <p className="mt-0.5 break-words text-sm font-bold text-ink dark:text-white">
                                  {tr((sharedSummary.emergency as Record<string, string>).emergency_contact || "Not configured")}
                                </p>
                              </div>
                              <div>
                                <p className="text-xs font-bold text-muted">{tr("Blood group")}</p>
                                <p className="mt-0.5 text-sm font-bold text-ink dark:text-white">
                                  {tr((sharedSummary.emergency as Record<string, string>).blood_group || "Not recorded")}
                                </p>
                              </div>
                              <a href="tel:112" className="inline-flex items-center gap-1 text-xs font-black text-rose-700 hover:underline dark:text-rose-300">{tr("Emergency services: 112")}</a>
                            </div>
                          </Card>
                        )}

                        {Boolean(sharedSummary.screenings) && (
                          <Card className="h-full">
                            <div className="flex items-center gap-2">
                              <ShieldAlert className="h-4 w-4 text-primary" />
                              <h3 className="text-sm font-black text-ink dark:text-white">{tr("Clinical screening categories")}</h3>
                            </div>
                            <div className="mt-4 space-y-3">
                              {[
                                ["PCOS", (sharedSummary.screenings as Record<string, string>).pcos_risk],
                                [tr("Postpartum wellbeing"), (sharedSummary.screenings as Record<string, string>).ppd_risk],
                              ].map(([label, value]) => (
                                <div key={label} className="flex items-center justify-between gap-3 rounded-xl bg-lavender-50 px-3 py-2 dark:bg-white/5">
                                  <span className="text-xs font-bold text-muted">{label}</span>
                                  <span className="text-sm font-black capitalize text-ink dark:text-white">{tr(String(value ?? "Not shared"))}</span>
                                </div>
                              ))}
                              <p className="text-[11px] leading-4 text-muted dark:text-white/50">{tr("Risk categories are screening information, not a diagnosis.")}</p>
                            </div>
                          </Card>
                        )}

                        {Boolean(sharedSummary.wellness) && (
                          <Card className="h-full">
                            <div className="flex items-center gap-2">
                              <Heart className="h-4 w-4 text-rose-500" />
                              <h3 className="text-sm font-black text-ink dark:text-white">{tr("Wellness and energy")}</h3>
                            </div>
                            <div className="mt-4 space-y-3">
                              <div>
                                <p className="text-xs font-bold text-muted">{tr("Most recent mood")}</p>
                                <p className="mt-0.5 text-sm font-black capitalize text-ink dark:text-white">
                                  {tr(String((sharedSummary.wellness as Record<string, string>).today_mood ?? "Not logged"))}
                                </p>
                              </div>
                              <div>
                                <p className="text-xs font-bold text-muted">{tr("Recent indicators")}</p>
                                <div className="mt-1 flex flex-wrap gap-1.5">
                                  {[
                                    ["recent_fatigue", tr("Fatigue")],
                                    ["recent_sleep_issue", tr("Sleep difficulty")],
                                    ["recent_anxiety", tr("Anxiety")],
                                  ].map(([key, label]) => (
                                    <Badge key={key} className={(sharedSummary.wellness as Record<string, boolean>)[key] ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200" : ""}>
                                      {label}: {(sharedSummary.wellness as Record<string, boolean>)[key] ? tr("Reported") : tr("Not reported")}
                                    </Badge>
                                  ))}
                                </div>
                              </div>
                            </div>
                          </Card>
                        )}
                      </div>

                      {Boolean(sharedSummary.wellness) && (
                        <Card className="border-emerald-200/80 bg-emerald-50/50 dark:border-emerald-900/30 dark:bg-emerald-950/10">
                          <div className="flex items-start gap-3">
                            <Heart className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700 dark:text-emerald-300" />
                            <div>
                              <h3 className="text-sm font-black text-ink dark:text-white">{tr("Everyday support")}</h3>
                              <p className="mt-1 text-xs leading-5 text-muted dark:text-white/60">{tr("Check in gently, offer practical help with meals or baby care, and make space for rest. For urgent concerns or worsening symptoms, contact a qualified healthcare professional.")}</p>
                            </div>
                          </div>
                        </Card>
                      )}
                    </div>
                  ) : (
                    <LoadingSkeleton />
                  )}

                  {/* Shared Conversation History (consent-gated) */}
                  <Card>
                    <SectionHeader
                      title={tr("Shared Conversation History")}
                      subtitle={tr("Visible only when the mother explicitly consents to chat sharing")}
                    />
                    {chatHistoryDenied ? (
                      <p className="text-xs text-muted">{tr("Conversation history is not shared for this connection. The mother can enable it from her CareCircle QR page.")}</p>
                    ) : chatHistory === null ? (
                      <LoadingSkeleton />
                    ) : chatHistory.length === 0 ? (
                      <p className="text-xs text-muted">{tr("No shared conversations yet.")}</p>
                    ) : (
                      <div className="space-y-3">
                        {chatHistory.slice(0, 10).map((chat) => (
                          <div key={chat.id} className="rounded-2xl border border-lavender-200 bg-lavender-50/70 p-4 text-xs dark:border-white/10 dark:bg-white/5">
                            <p className="font-bold text-ink dark:text-white">{tr("Mother: {0}", chat.message)}</p>
                            <MarkdownMessage content={chat.response} className="mt-1 text-muted" />
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>
                </div>
              )}
            </div>
          )}

          {activeTab === "connect" && <CareCircleConnect onApproved={handleConnectionApproved} />}

          {/* TAB 5: HERREACH SIMPLE HEALTHCARE FACILITY SEARCH */}
          {activeTab === "herreach" && <CaregiverHerReachView />}

          {/* TAB 6: CAREGIVER AI CHATBOT */}
          {activeTab === "coach" && <ChatWorkspace role="caregiver" />}
        </>
      )}
      {/* VIDEO PLAYER MODAL */}
      {playingVideo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="relative w-full max-w-3xl overflow-hidden rounded-3xl bg-white shadow-2xl dark:bg-slate-900 border border-border/40 dark:border-slate-800">
            <div className="flex items-center justify-between border-b border-border/40 px-5 py-3.5 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <PlayCircle className="h-4 w-4" />
                </span>
                <span className="text-xs font-bold text-ink dark:text-white truncate max-w-sm">
                  {tr(playingVideo.resource?.title || playingVideo.offlineRecord?.title)}
                </span>
              </div>
              <button
                type="button"
                onClick={closeVideoPlayer}
                className="rounded-lg p-1.5 text-muted hover:bg-lavender-50 hover:text-ink dark:hover:bg-white/10"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="relative aspect-video w-full bg-black">
              <video
                controls
                autoPlay
                playsInline
                src={playingVideo.blobUrl || playingVideo.resource?.video_url || ""}
                className="h-full w-full object-contain"
              >{tr("Your browser does not support the video tag.")}</video>
            </div>
            <div className="p-4 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-primary">
                  {tr(playingVideo.resource?.category || playingVideo.offlineRecord?.category)}
                </span>
                {playingVideo.blobUrl ? (
                  <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-semibold">
                    <CheckCircle2 className="h-3.5 w-3.5" />{" "}{tr("Playing from Local Offline Storage")}</span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-muted">
                    <Wifi className="h-3.5 w-3.5" />{" "}{tr("Streaming Online")}</span>
                )}
              </div>
              <p className="text-xs text-muted leading-relaxed">
                {tr(playingVideo.resource?.description || playingVideo.offlineRecord?.description)}
              </p>
              <div className="rounded-xl bg-lavender-50/60 p-2.5 text-[11px] text-muted dark:bg-white/5 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
                <span>
                  <strong>{tr("Caregiver Clinical Advisory:")}</strong>{" "}{tr("This video provides supportive guidance for maternal healing and newborn care. For active danger signs or emergencies, immediately call emergency medical services (112 / 108).")}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ARTICLE READER MODAL */}
      {readingArticle && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="relative flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl dark:bg-slate-900 border border-border/40 dark:border-slate-800">
            <div className="flex items-center justify-between border-b border-border/40 px-6 py-4 dark:border-slate-800">
              <div className="space-y-0.5">
                <span className="text-[11px] font-bold uppercase tracking-wider text-primary">
                  {tr(readingArticle.resource?.category || readingArticle.offlineRecord?.category)}
                </span>
                <h2 className="text-base font-bold text-ink dark:text-white line-clamp-1" lang={articleView.shownLanguage}>
                  {articleView.title}
                </h2>
              </div>
              <button
                type="button"
                onClick={closeArticleReader}
                className="rounded-lg p-1.5 text-muted hover:bg-lavender-50 hover:text-ink dark:hover:bg-white/10"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              <div className="flex items-center justify-between rounded-xl bg-lavender-50/70 px-3.5 py-2 text-xs text-muted dark:bg-white/5">
                <span>{tr("By:")}{" "}<strong>{tr(readingArticle.resource?.author_publisher || readingArticle.offlineRecord?.author_publisher)}</strong>
                </span>
                <span>{tr("Reviewed: {0}", readingArticle.resource?.review_date || readingArticle.offlineRecord?.review_date)}</span>
              </div>
              <ArticleLanguageBar view={articleView} />
              <div lang={articleView.shownLanguage} data-testid="article-body" className="text-sm leading-relaxed text-ink dark:text-slate-200">
                <MarkdownMessage content={articleView.content} />
              </div>
              {((readingArticle.resource?.sources_json || readingArticle.offlineRecord?.sources_json)) && (
                <div className="mt-6 rounded-2xl border border-lavender-200/80 bg-lavender-50/50 p-4 text-xs dark:bg-white/5 dark:border-white/10">
                  <h4 className="font-bold text-ink dark:text-white flex items-center gap-1.5">
                    <Info className="h-4 w-4 text-primary" />{" "}{tr("Medical References & Review Standards")}</h4>
                  <ul className="mt-2 list-disc list-inside space-y-1 text-muted text-[11px]">
                    {(() => {
                      try {
                        const raw = readingArticle.resource?.sources_json || readingArticle.offlineRecord?.sources_json;
                        const parsed = JSON.parse(raw || "[]");
                        return parsed.map((src: string, idx: number) => <li key={idx}>{src}</li>);
                      } catch {
                        return <li>{tr("Clinical Practice Standards")}</li>;
                      }
                    })()}
                  </ul>
                </div>
              )}
            </div>
            <div className="flex items-center justify-between border-t border-border/40 px-6 py-3.5 text-xs text-muted dark:border-slate-800 bg-surface dark:bg-slate-900/50">
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />{" "}{tr("Medically Reviewed Caregiver Guide")}</span>
              <Button size="sm" variant="primary" onClick={closeArticleReader}>{tr("Done Reading")}</Button>
            </div>
          </div>
        </div>
      )}
    </Page>
  );
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDuration(seconds?: number): string {
  if (!seconds || seconds <= 0) return "";
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

const CAREGIVER_FACILITY_CATEGORIES = [
  { key: "hospital", get label() { return tr("Hospitals"); } },
  { key: "pharmacy", get label() { return tr("Pharmacies / Medical Stores"); } },
  { key: "clinic", get label() { return tr("Clinics"); } },
  { key: "maternity", get label() { return tr("Maternity Centres"); } },
  { key: "gynaecology", get label() { return tr("Gynaecology Services"); } },
  { key: "mental_health", get label() { return tr("Mental Health Services"); } },
  { key: "diagnostic_lab", get label() { return tr("Diagnostic Laboratories"); } },
  { key: "emergency", get label() { return tr("Emergency Facilities"); } },
];

function CaregiverHerReachView() {
  useTr();
  const areaInputRef = useRef<HTMLInputElement>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("hospital");
  const [manualArea, setManualArea] = useState("");
  const [userCoords, setUserCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locationLabel, setLocationLabel] = useState("");
  const [locationError, setLocationError] = useState("");

  const [facilities, setFacilities] = useState<FacilityItem[]>([]);
  const [helplines, setHelplines] = useState<OfficialHelpline[]>([]);
  const [isLiveProvider, setIsLiveProvider] = useState(false);
  const [providerStatus, setProviderStatus] = useState("");
  const [externalSearchUrl, setExternalSearchUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const handleSearch = async (overrideCat?: string) => {
    setLoading(true);
    setErrorMsg("");
    const cat = overrideCat || selectedCategory;

    try {
      const res = await api.herreachFacilities({
        query: searchQuery.trim() || undefined,
        category: cat,
        lat: userCoords?.lat,
        lng: userCoords?.lng,
        area: manualArea.trim() || undefined,
      });

      setFacilities(res.facilities || []);
      setHelplines(res.official_helplines || []);
      setIsLiveProvider(res.is_live_provider);
      setProviderStatus(res.provider_status);
      setExternalSearchUrl(res.external_search_url);
      setHasSearched(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? tr(err.message) : tr("Search failed"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void handleSearch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleGetLocation = () => {
    setLocationError("");
    if (!navigator.geolocation) {
      setLocationError(tr("Geolocation is not supported by your browser. Please enter your locality or PIN code manually."));
      areaInputRef.current?.focus();
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setLocationLabel(tr("Current Location ({0}, {1})", pos.coords.latitude.toFixed(3), pos.coords.longitude.toFixed(3)));
        setManualArea("");
        setLocationError("");
      },
      (err) => {
        setUserCoords(null);
        setLocationLabel("");
        if (err.code === 1 || err.code === err.PERMISSION_DENIED) {
          setLocationError(tr("Location access denied. Please enter your area, city, or PIN code manually below."));
        } else if (err.code === 3 || err.code === err.TIMEOUT) {
          setLocationError(tr("Location request timed out. Please enter your area or PIN code manually below."));
        } else {
          setLocationError(tr("Could not determine location. Please enter your area or PIN code manually below."));
        }
        areaInputRef.current?.focus();
      },
      { timeout: 8000 }
    );
  };

  return (
    <div className="space-y-6">
      <Card className="border-lavender-100 bg-white/90 p-5 shadow-soft dark:border-white/10 dark:bg-card">
        <SectionHeader
          title={tr("HerReach Facility Finder")}
          subtitle={tr("Locate nearby hospitals, medical stores, diagnostic centres, and emergency facilities")}
        />

        <div className="mt-4 space-y-4">
          <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
              <Input
                id="caregiver-search-facility-input"
                type="text"
                placeholder={tr("Search facility name or category...")}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleSearch();
                }}
                className="pl-10"
              />
            </div>

            <div className="relative">
              <MapPin className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
              <Input
                ref={areaInputRef}
                id="caregiver-search-area-input"
                type="text"
                placeholder={tr("Area, city, or PIN code (e.g. 560038)")}
                value={manualArea}
                onChange={(e) => {
                  setManualArea(e.target.value);
                  setUserCoords(null);
                  setLocationLabel("");
                  setLocationError("");
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleSearch();
                }}
                className="pl-10"
              />
            </div>

            <div className="flex items-center gap-2">
              <Button
                id="caregiver-locate-btn"
                type="button"
                variant="secondary"
                className="gap-1.5"
                onClick={handleGetLocation}
              >
                <LocateFixed className="h-4 w-4 text-primary" />
                <span className="hidden sm:inline">{tr("Near Me")}</span>
              </Button>
              <Button
                id="caregiver-search-submit-btn"
                type="button"
                className="gap-1.5 shadow-soft"
                onClick={() => void handleSearch()}
                disabled={loading}
              >
                {loading ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                <span>{tr("Search")}</span>
              </Button>
            </div>
          </div>

          {locationLabel && (
            <div className="flex items-center gap-2 text-xs font-bold text-primary">
              <MapPin className="h-3.5 w-3.5" />
              <span>{tr("Using: {0}", locationLabel)}</span>
              <button
                type="button"
                onClick={() => {
                  setUserCoords(null);
                  setLocationLabel("");
                }}
                className="ml-1 text-muted hover:text-ink"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {locationError && (
            <div
              role="alert"
              className="flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-800 dark:border-amber-900/40 dark:bg-amber-950/30 dark:text-amber-200"
            >
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>{locationError}</span>
              </div>
              <button
                type="button"
                onClick={() => areaInputRef.current?.focus()}
                className="ml-2 font-bold text-primary underline hover:text-primary-dark"
              >{tr("Enter Manually")}</button>
            </div>
          )}

          {/* Searchable categories */}
          <div className="flex flex-wrap gap-2 pt-1">
            {CAREGIVER_FACILITY_CATEGORIES.map((cat) => {
              const active = selectedCategory === cat.key;
              return (
                <button
                  key={cat.key}
                  type="button"
                  onClick={() => {
                    setSelectedCategory(cat.key);
                    void handleSearch(cat.key);
                  }}
                  className={`rounded-2xl px-3.5 py-1.5 text-xs font-bold transition ${
                    active
                      ? "bg-primary text-white shadow-soft"
                      : "border border-lavender-200 bg-white text-ink hover:bg-lavender-50 dark:border-white/10 dark:bg-card dark:text-white"
                  }`}
                >
                  {tr(cat.label)}
                </button>
              );
            })}
          </div>
        </div>
      </Card>

      {/* Fallback notice if provider is unconfigured */}
      {!isLiveProvider && hasSearched && (
        <Card className="border-amber-200 bg-amber-50/60 p-5 dark:border-amber-900/40 dark:bg-amber-950/20">
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
            <div className="space-y-2">
              <p className="text-xs font-black text-amber-900 dark:text-amber-200">{tr("Live Maps Provider Status")}</p>
              <p className="text-xs leading-relaxed text-amber-800 dark:text-amber-300">
                {tr(providerStatus) || tr("Live Google Places API is unconfigured. Direct Google Maps navigation links and verified public emergency helplines are available below.")}
              </p>
              <Button
                variant="secondary"
                size="sm"
                className="gap-2 border border-amber-300 bg-white text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-card dark:text-amber-100"
                onClick={() => {
                  if (externalSearchUrl) window.open(externalSearchUrl, "_blank", "noopener,noreferrer");
                }}
              >
                <Navigation className="h-3.5 w-3.5 text-primary" />
                <span>{tr("Search \"{0}\" on Google Maps", selectedCategory)}</span>
                <ExternalLink className="h-3 w-3" />
              </Button>
            </div>
          </div>
        </Card>
      )}

      {/* Facility Results */}
      {loading ? (
        <LoadingSkeleton />
      ) : errorMsg ? (
        <Card className="border-rose-200 bg-rose-50/50 p-6 text-center dark:border-rose-900/30 dark:bg-rose-950/20">
          <AlertTriangle className="mx-auto h-8 w-8 text-rose-600 dark:text-rose-400" />
          <h3 className="mt-2 text-sm font-black text-ink dark:text-white">{tr("Healthcare Search Error")}</h3>
          <p className="mt-1 text-xs text-muted dark:text-white/70 max-w-md mx-auto">{errorMsg}</p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
            <Button
              variant="primary"
              size="sm"
              className="gap-1.5"
              onClick={() => void handleSearch()}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>{tr("Try Search Again")}</span>
            </Button>
            {externalSearchUrl && (
              <Button
                variant="secondary"
                size="sm"
                className="gap-1.5"
                onClick={() => window.open(externalSearchUrl, "_blank", "noopener,noreferrer")}
              >
                <Navigation className="h-3.5 w-3.5 text-primary" />
                <span>{tr("Search on Google Maps")}</span>
                <ExternalLink className="h-3 w-3" />
              </Button>
            )}
          </div>
        </Card>
      ) : facilities.length > 0 ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {facilities.map((facility) => (
            <Card
              key={facility.id}
              className="flex flex-col justify-between border-lavender-100 p-5 transition hover:shadow-card dark:border-white/10 dark:bg-card"
            >
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <Badge variant={facility.is_emergency ? "secondary" : "default"} className="text-[10px]">
                    {tr(facility.facility_type)}
                  </Badge>
                  {facility.distance_km !== null && facility.distance_km !== undefined && (
                    <span className="rounded-xl bg-lavender-100 px-2 py-0.5 text-[10px] font-black text-primary dark:bg-white/10 dark:text-white">{tr("{0} km away", facility.distance_km)}</span>
                  )}
                </div>

                <h3 className="text-sm font-black text-ink dark:text-white">{facility.name}</h3>

                <p className="flex items-start gap-1.5 text-xs text-muted dark:text-white/60">
                  <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-secondary" />
                  <span>{facility.address}</span>
                </p>

                {facility.opening_hours && (
                  <p className="text-[11px] font-bold text-mint">● {tr(facility.opening_hours)}</p>
                )}
              </div>

              <div className="mt-4 flex items-center gap-2 border-t border-lavender-100 pt-3 dark:border-white/10">
                {facility.contact_number && (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="flex-1 gap-1 text-xs"
                    onClick={() => window.open(`tel:${facility.contact_number}`)}
                  >
                    <Phone className="h-3 w-3 text-mint" />
                    <span>{tr("Call")}</span>
                  </Button>
                )}
                <Button
                  variant="primary"
                  size="sm"
                  className="flex-1 gap-1 text-xs"
                  onClick={() => window.open(facility.directions_url, "_blank", "noopener,noreferrer")}
                >
                  <Navigation className="h-3 w-3" />
                  <span>{tr("Directions")}</span>
                </Button>
              </div>
            </Card>
          ))}
        </div>
      ) : isLiveProvider ? (
        <EmptyState
          title={tr("No facilities found")}
          text={tr("No healthcare facilities matched this search. Try entering a nearby area or selecting a broader category.")}
        />
      ) : null}

      {/* Verified 24/7 Helplines */}
      {helplines.length > 0 && (
        <div className="space-y-3">
          <SectionHeader
            title={tr("Verified 24/7 National Emergency & Health Helplines")}
            subtitle={tr("Immediate phone support accessible at all times")}
          />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {helplines.map((helpline, idx) => (
              <Card
                key={idx}
                className="border-lavender-100 bg-white/80 p-4 transition hover:shadow-soft dark:border-white/10 dark:bg-card"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-xs font-black text-ink dark:text-white">{tr(helpline.title)}</p>
                  <span className="font-mono text-sm font-black text-primary">{helpline.number}</span>
                </div>
                <p className="mt-1 text-[11px] text-muted dark:text-white/60">{tr(helpline.description)}</p>
                <Button
                  variant="secondary"
                  size="sm"
                  className="mt-3 w-full gap-2 text-xs"
                  onClick={() => window.open(`tel:${helpline.number}`)}
                >
                  <Phone className="h-3 w-3 text-primary" />
                  <span>{tr("Call {0}", helpline.number)}</span>
                </Button>
              </Card>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
