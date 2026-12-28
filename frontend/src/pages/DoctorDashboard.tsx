import { tr } from "@/i18n/tr";
import { useTr } from "@/i18n/useTr";
import { useEffect, useRef, useState, useMemo } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import {
  Activity,
  Bot,
  CheckCircle,
  Clock,
  Compass,
  Download,
  ExternalLink,
  HeartPulse,
  LocateFixed,
  Mail,
  MapPin,
  MessageCircle,
  Navigation,
  Phone,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Stethoscope,
  User,
  Users,
  X,
} from "lucide-react";
import { useLanguage } from "@/context/useLanguage";
import { api, ChatMessage, DoctorPatientItem, FacilityItem, OfficialHelpline } from "@/lib/api";
import { ChatWorkspace } from "@/components/chat/ChatWorkspace";
import { MarkdownMessage } from "@/components/chat/MarkdownMessage";
import { formatDate, formatDateTime } from "@/lib/locale";
import { generatePrintableReportWindow } from "@/lib/reportPdf";
import { CARE_ALERTS_CHANGED_EVENT } from "@/components/alerts/care-alert-utils";
import { Page } from "@/components/common/Page";
import { SectionHeader } from "@/components/common/Premium";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { LoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { PatientCheckinsCard } from "@/components/checkin/PatientCheckinsCard";
import { PcosFactorsPanel } from "@/components/doctor/PcosFactorsPanel";
import type { PcosFactor } from "@/components/doctor/pcosFactors";

interface PatientTimelineData {
  patient: {
    id: string;
    name: string;
    email: string;
    phone: string | null;
    age: number | null;
    blood_group: string | null;
    pregnancy_status: string | null;
    emergency_contact: string | null;
  };
  moods: Array<{ id: string; mood: string; note: string | null; created_at: string }>;
  symptoms: Array<{ id: string; fatigue: boolean; headache?: boolean; sleep_issue: boolean; anxiety: boolean; cramps?: boolean; created_at: string }>;
  pcos_screenings: Array<{ id: string; risk_level: string; probability?: number; recommendations?: string; top_factors?: PcosFactor[] | null; created_at: string }>;
  ppd_screenings: Array<{ id: string; risk_level: string; epds_score?: number; sentiment?: string; created_at: string }>;
  cycles: Array<{ id: string; last_period_date: string; cycle_length: number; next_period_prediction: string }>;
  doctor_notes: Array<{ id: string; clinical_observations: string; follow_up_recommendation: string | null; prescribed_advice: string | null; created_at: string }>;
}

export function DoctorDashboard() {
  const { t } = useLanguage();
  const navigate = useNavigate();
  const [patients, setPatients] = useState<DoctorPatientItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [riskFilter, setRiskFilter] = useState<"all" | "high" | "moderate" | "low">("all");
  // The URL's ?tab= is the single source of truth, so the sidebar highlight and the visible tab always agree.
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get("tab");
  const portalTab: "patients" | "assistant" | "herreach" =
    tabParam === "assistant" || tabParam === "herreach" ? tabParam : "patients";
  const setPortalTab = (tab: "patients" | "assistant" | "herreach") =>
    setSearchParams(tab === "patients" ? {} : { tab });

  // Selected patient for detail inspection drawer/modal
  const [selectedPatientId, setSelectedPatientId] = useState<string | null>(null);
  const [timelineData, setTimelineData] = useState<PatientTimelineData | null>(null);
  const [timelineLoading, setTimelineLoading] = useState(false);
  const [escalations, setEscalations] = useState<{ case_id: string; mother_id: string; mother_name: string; severity: string; risk_type: string; status: string; created_at: string }[]>([]);
  const [escalationsLoaded, setEscalationsLoaded] = useState(false);
  const [patientChat, setPatientChat] = useState<ChatMessage[] | null>(null);

  // Clinical note form state
  const [observations, setObservations] = useState("");
  const [recommendations, setRecommendations] = useState("");
  const [prescribedAdvice, setPrescribedAdvice] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  const [noteSuccess, setNoteSuccess] = useState("");

  useEffect(() => {
    fetchPatients();
    const loadEscalations = () => api.doctorEscalations().then(setEscalations);
    loadEscalations().catch(() => setEscalations([])).finally(() => setEscalationsLoaded(true));
    // A live alert means the queue may have changed; keep the current rows if the refresh fails.
    const onAlerts = () => void loadEscalations().catch(() => undefined);
    window.addEventListener(CARE_ALERTS_CHANGED_EVENT, onAlerts);
    return () => window.removeEventListener(CARE_ALERTS_CHANGED_EVENT, onAlerts);
  }, []);

  // ?patient=<id> selects the patient, for roster clicks and care-team alert links alike. The server decides
  // whether this doctor may see her. An alert raised by a chat message adds case=latest to point at its case.
  const { key: linkKey } = useLocation();
  const patientParam = searchParams.get("patient");
  const fromAlert = searchParams.has("alert");
  // The queue is newest first, so the first match is the case the alert belongs to.
  const highlightedCase =
    searchParams.get("case") === "latest" ? escalations.find((item) => item.mother_id === patientParam) : undefined;
  const scrollPending = useRef(false);
  const latestRequest = useRef(0);
  useEffect(() => {
    if (!patientParam) return;
    if (fromAlert) {
      setSearchQuery("");
      setRiskFilter("all");
    }
    void selectPatient(patientParam);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- react to each navigation, even to the same patient
  }, [linkKey]);

  // Scroll once everything above the panel has loaded, so late content cannot push it away.
  useEffect(() => {
    if (!scrollPending.current || loading || timelineLoading || !escalationsLoaded) return;
    scrollPending.current = false;
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    document.getElementById("patient-inspect")?.scrollIntoView?.({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
  }, [loading, timelineLoading, escalationsLoaded, linkKey]);

  const inspectPatient = (patientId: string) => setSearchParams({ patient: patientId }, { replace: true });

  async function fetchPatients() {
    setLoading(true);
    setError("");
    try {
      const data = await api.doctorPatients();
      setPatients(data);
    } catch (err) {
      setError(err instanceof Error ? tr(err.message) : tr("Failed to load patient roster"));
    } finally {
      setLoading(false);
    }
  }

  async function selectPatient(patientId: string) {
    const request = ++latestRequest.current;
    const isCurrent = () => request === latestRequest.current;
    scrollPending.current = true;
    setSelectedPatientId(patientId);
    setTimelineLoading(true);
    // Never leave the previous patient's record on screen while loading, or if access is refused.
    setTimelineData(null);
    setNoteSuccess("");
    setPatientChat(null);
    try {
      const data = await api.doctorPatientTimeline(patientId);
      if (!isCurrent()) return;
      setTimelineData(data as unknown as PatientTimelineData);
      // Ask only when she shares it; the server refuses otherwise.
      const chats = data.chat_history_shared ? await api.doctorPatientChatHistory(patientId).catch(() => []) : [];
      if (isCurrent()) setPatientChat(chats);
    } catch (err) {
      console.error(err);
    } finally {
      if (isCurrent()) setTimelineLoading(false);
    }
  }

  async function handleAddNote(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedPatientId || !observations.trim()) return;
    setSavingNote(true);
    setNoteSuccess("");
    try {
      await api.doctorAddNote(selectedPatientId, {
        clinical_observations: observations.trim(),
        follow_up_recommendation: recommendations.trim() || undefined,
        prescribed_advice: prescribedAdvice.trim() || undefined,
      });
      setNoteSuccess(tr("Clinical note saved to patient record"));
      setObservations("");
      setRecommendations("");
      setPrescribedAdvice("");
      // Refresh timeline
      const updated = await api.doctorPatientTimeline(selectedPatientId);
      setTimelineData(updated as unknown as PatientTimelineData);
    } catch (err) {
      alert(err instanceof Error ? tr(err.message) : tr("Failed to save clinical note"));
    } finally {
      setSavingNote(false);
    }
  }

  const filteredPatients = useMemo(() => {
    return patients.filter((p) => {
      const matchesSearch =
        p.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        p.email.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (p.phone && p.phone.includes(searchQuery));

      if (!matchesSearch) return false;

      if (riskFilter === "all") return true;
      const pcosHigh = p.latest_pcos_risk.toLowerCase().includes("high");
      const ppdHigh = p.latest_ppd_risk.toLowerCase().includes("high");
      const pcosMod = p.latest_pcos_risk.toLowerCase().includes("mod");
      const ppdMod = p.latest_ppd_risk.toLowerCase().includes("mod");
      const hasSharedRisk = [p.latest_pcos_risk, p.latest_ppd_risk].some(
        (risk) => risk !== "Not shared" && risk !== "Not screened",
      );

      if (riskFilter === "high") return pcosHigh || ppdHigh;
      if (riskFilter === "moderate") return pcosMod || ppdMod;
      if (riskFilter === "low") return hasSharedRisk && !pcosHigh && !ppdHigh && !pcosMod && !ppdMod;
      return true;
    });
  }, [patients, searchQuery, riskFilter]);

  const stats = useMemo(() => {
    const total = patients.length;
    const highRiskPCOS = patients.filter((p) => p.latest_pcos_risk.toLowerCase().includes("high")).length;
    const highRiskPPD = patients.filter((p) => p.latest_ppd_risk.toLowerCase().includes("high")).length;
    const pregnant = patients.filter((p) => p.pregnancy_status && p.pregnancy_status.toLowerCase() !== "not pregnant").length;
    return { total, highRiskPCOS, highRiskPPD, pregnant };
  }, [patients]);

  const printPatientSummary = (patient: PatientTimelineData) => {
    generatePrintableReportWindow({
      patientName: patient.patient.name,
      patientAge: patient.patient.age,
      pregnancyStage: patient.patient.pregnancy_status || tr("Not specified"),
      emergencyContact: patient.patient.emergency_contact || tr("Not provided"),
      reports: [
        ...patient.pcos_screenings.map((p) => ({
          title: tr("PCOS Risk Assessment"),
          type: "PCOS",
          date: formatDate(p.created_at),
          risk_level: p.risk_level,
          score: p.probability === undefined ? tr("{0} risk category", p.risk_level) : tr("{0}% risk probability", Math.round(p.probability * 100)),
          recommendations: p.recommendations,
        })),
        ...patient.ppd_screenings.map((d) => ({
          title: tr("Postpartum Depression Screening (EPDS)"),
          type: "PPD",
          date: formatDate(d.created_at),
          risk_level: d.risk_level,
          score: d.epds_score === undefined ? tr("{0} risk category", d.risk_level) : tr("EPDS Score: {0}/30", d.epds_score),
          sentiment: d.sentiment,
        })),
      ],
      disclaimer:
        tr("CONFIDENTIAL MEDICAL SUMMARY: Generated via NurtureHer AI Provider Portal. This synthesis supports triage, multi-disciplinary consultations, and clinical decision making. It does not replace independent clinical evaluation or pathology."),
    });
  };

  return (
    <Page
      title={tr("Doctor Consultation Portal")}
      subtitle={tr("Comprehensive clinical triage, longitudinal patient telemetry, and consultation records for maternal health providers.")}
    >
      {/* Medical Disclaimer Banner */}
      <div className="mb-6 flex items-start gap-3 rounded-2xl border border-lavender-200 bg-lavender-50/70 p-4 text-xs leading-relaxed text-lavender-900 shadow-sm">
        <Stethoscope className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
        <div>
          <span className="font-bold">{tr("Provider Decision Support Notice:")}</span>{" "}{tr("Patient risk scores and timeline trends synthesize self-reported symptoms, Edinburgh Postnatal Depression Scale (EPDS) screening data, and AI biomarker models. Always correlate findings with standard clinical diagnostic criteria and pathology prior to definitive therapy.")}</div>
      </div>

      {/* Portal Tab Switch */}
      <div className="mb-6 flex flex-wrap gap-2 border-b border-lavender-200 pb-3">
        <button
          type="button"
          onClick={() => setPortalTab("patients")}
          className={`flex items-center gap-2 rounded-2xl px-5 py-2.5 text-left text-sm font-black leading-snug transition [&>svg]:shrink-0 ${
            portalTab === "patients"
                ? "bg-primary text-onbrand shadow-glow [&>svg]:text-current"
                : "bg-surface text-ink hover:bg-lavender-50"
          }`}
        >
          <Users className="h-4 w-4" />{" "}{tr("Patient Roster & Telemetry")}</button>
        <button
          id="doctor-assistant-tab"
          type="button"
          onClick={() => setPortalTab("assistant")}
          className={`flex items-center gap-2 rounded-2xl px-5 py-2.5 text-left text-sm font-black leading-snug transition [&>svg]:shrink-0 ${
            portalTab === "assistant"
                ? "bg-primary text-onbrand shadow-glow [&>svg]:text-current"
                : "bg-surface text-ink hover:bg-lavender-50"
          }`}
        >
          <Bot className="h-4 w-4" />{" "}{tr("Clinical AI Assistant (RAG)")}</button>
        <button
          id="doctor-herreach-tab"
          type="button"
          onClick={() => setPortalTab("herreach")}
          className={`flex items-center gap-2 rounded-2xl px-5 py-2.5 text-left text-sm font-black leading-snug transition [&>svg]:shrink-0 ${
            portalTab === "herreach"
                ? "bg-primary text-onbrand shadow-glow [&>svg]:text-current"
                : "bg-surface text-ink hover:bg-lavender-50"
          }`}
        >
          <Compass className="h-4 w-4 text-primary" />{" "}{tr("HerReach Resource Finder")}</button>
      </div>

      {portalTab === "herreach" ? (
        <DoctorHerReachView />
      ) : portalTab === "assistant" ? (
        <ChatWorkspace role="doctor" patients={patients} />
      ) : (
        <>
          {/* Clinical Triage Summary Metrics */}
          <div className="mb-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="border-lavender-100 bg-surface/90 p-5 shadow-soft">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-muted">{tr("Active Roster")}</span>
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <Users className="h-5 w-5" />
            </span>
          </div>
          <div className="mt-3 text-3xl font-black text-ink">{stats.total}</div>
          <p className="mt-1 text-xs text-muted">{tr("Mothers registered under care")}</p>
        </Card>

        <Card className="border-rose-100 bg-rose-50/40 p-5 shadow-soft dark:border-rose-900/30 dark:bg-rose-950/20">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-rose-700 dark:text-rose-300">{tr("High Risk PCOS")}</span>
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-rose-100 text-rose-600 dark:bg-rose-900/50">
              <HeartPulse className="h-5 w-5" />
            </span>
          </div>
          <div className="mt-3 text-3xl font-black text-rose-700 dark:text-rose-200">{stats.highRiskPCOS}</div>
          <p className="mt-1 text-xs text-rose-600/80 dark:text-rose-300/70">{tr("Requires endocrine follow-up")}</p>
        </Card>

        <Card className="border-warning/30 bg-warning/10 p-5 shadow-soft">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-orange-700 dark:text-orange-300">{tr("High Risk PPD")}</span>
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-warning/15 text-orange-700 dark:text-orange-300">
              <ShieldAlert className="h-5 w-5" />
            </span>
          </div>
          <div className="mt-3 text-3xl font-black text-orange-700 dark:text-orange-200">{stats.highRiskPPD}</div>
          <p className="mt-1 text-xs text-orange-700/80 dark:text-orange-300/70">{tr("EPDS score elevated")}</p>
        </Card>

        <Card className="border-lavender-100 bg-lavender-50/40 p-5 shadow-soft">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-primary">{tr("Antenatal Tracking")}</span>
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-lavender-100 text-primary">
              <Activity className="h-5 w-5" />
            </span>
          </div>
          <div className="mt-3 text-3xl font-black text-primary">{stats.pregnant}</div>
          <p className="mt-1 text-xs text-muted">{tr("Active pregnancy telemetry")}</p>
        </Card>
      </div>

      {/* Escalation Queue: open chat-triage cases for authorized patients */}
      {escalations.length > 0 && (
        <Card className="mb-6 border-rose-200 p-6 dark:border-rose-900/40">
          <div className="flex items-center gap-2 text-sm font-black text-ink">
            <ShieldAlert className="h-4 w-4 text-rose-600" />{" "}{tr("Escalation Queue ({0})", escalations.length)}</div>
          <p className="mt-1 text-xs text-muted">{tr("Chat messages flagged by deterministic triage. Select a patient to review.")}</p>
          <div className="mt-3 space-y-2">
            {escalations.map((item) => (
              <button
                key={item.case_id}
                type="button"
                onClick={() => inspectPatient(item.mother_id)}
                aria-current={item === highlightedCase ? "true" : undefined}
                className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs hover:border-primary ${
                  item === highlightedCase
                    ? "border-rose-500 bg-rose-50 ring-2 ring-rose-400 dark:bg-rose-950/40"
                    : "border-lavender-100 bg-lavender-50/40"
                }`}
              >
                <span className="font-bold text-ink">{item.mother_name}</span>
                <span className="font-black uppercase text-rose-600">{tr(item.severity)}</span>
              </button>
            ))}
          </div>
        </Card>
      )}

      {/* Patient roster (full width); the selected patient's details open below it. */}
      <div className="space-y-6">
        <div>
          <Card className="p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-lg font-black text-ink">{tr("Authorized Patient Roster")}</h2>
                <p className="text-xs text-muted">{tr("Select any patient to review longitudinal telemetry and append clinical notes.")}</p>
              </div>

              {/* Filters */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[200px]">
                  <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                  <input
                    type="text"
                    placeholder={tr("Search patient name, email...")}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="h-9 w-full rounded-xl border border-lavender-200 bg-lavender-50/40 pl-9 pr-3 text-xs text-ink outline-none focus:border-primary"
                  />
                </div>

                <div className="flex flex-wrap rounded-xl bg-lavender-100/60 p-0.5">
                  {(["all", "high", "moderate", "low"] as const).map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => setRiskFilter(lvl)}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-bold capitalize transition-colors ${
                        riskFilter === lvl
              ? "bg-surface text-primary shadow-xs"
              : "text-muted hover:text-ink"
                      }`}
                    >
                      {tr(lvl)}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {loading ? (
              <div className="mt-6">
                <LoadingSkeleton />
              </div>
            ) : error ? (
              <div className="mt-6 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs font-semibold text-rose-700">
                {error}
              </div>
            ) : filteredPatients.length === 0 ? (
              <div className="mt-6">
                <EmptyState
                  title={tr("No patients match current filter")}
                  text={tr("Adjust your search keywords or risk filter to view patient records.")}
                />
              </div>
            ) : (
              <div className="mt-6 overflow-hidden rounded-2xl border border-lavender-100">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-lavender-100 bg-lavender-50/60 text-muted">
                      <tr>
                        <th className="px-4 py-3 font-black uppercase tracking-wider">{tr("Patient Name")}</th>
                        <th className="px-4 py-3 font-black uppercase tracking-wider">{tr("Stage & Age")}</th>
                        <th className="px-4 py-3 font-black uppercase tracking-wider">{tr("PCOS Risk")}</th>
                        <th className="px-4 py-3 font-black uppercase tracking-wider">{tr("PPD Risk")}</th>
                        <th className="px-4 py-3 text-right font-black uppercase tracking-wider">{tr("Actions")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-lavender-100">
                      {filteredPatients.map((patient) => {
                        const isSelected = selectedPatientId === patient.id;
                        const riskBadgeClass = (risk: string, highClass: string, moderateClass: string) =>
                          risk.toLowerCase().includes("high")
                            ? highClass
                            : risk.toLowerCase().includes("mod")
                            ? moderateClass
                            : risk === "Not shared" || risk === "Not screened"
                    ? "bg-lavender-100 text-muted"
                    : "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300";

                        return (
                          <tr
                            key={patient.id}
                            className={`cursor-pointer transition-colors ${
                              isSelected
                    ? "bg-lavender-100/70"
                    : "hover:bg-lavender-50/40"
                            }`}
                            onClick={() => inspectPatient(patient.id)}
                          >
                            <td className="px-4 py-3.5">
                              <div className="font-bold text-ink">{patient.name}</div>
                              <div className="text-[11px] text-muted">{patient.email}</div>
                            </td>
                            <td className="px-4 py-3.5">
                              <div className="font-semibold text-ink/90">
                                {tr(patient.pregnancy_status || tr("Not specified"))}
                              </div>
                              <div className="text-[11px] text-muted">
                                {patient.age ? tr("{0} yrs", patient.age) : tr("Age —")} · {patient.blood_group || tr("Blood —")}
                              </div>
                            </td>
                            <td className="px-4 py-3.5">
                              <span
                                className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold capitalize ${riskBadgeClass(patient.latest_pcos_risk, "bg-rose-100 text-rose-700 dark:bg-rose-900/50 dark:text-rose-300", "bg-warning/15 text-orange-700 dark:bg-warning/20 dark:text-orange-300")}`}
                              >
                                {tr(patient.latest_pcos_risk)}
                              </span>
                            </td>
                            <td className="px-4 py-3.5">
                              <span
                                className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold capitalize ${riskBadgeClass(patient.latest_ppd_risk, "bg-rose-100 text-rose-700 dark:bg-rose-900/50 dark:text-rose-300", "bg-warning/15 text-orange-700 dark:bg-warning/20 dark:text-orange-300")}`}
                              >
                                {tr(patient.latest_ppd_risk)}
                              </span>
                            </td>
                            <td className="px-4 py-3.5 text-right">
                              <Button
                                size="sm"
                                variant={isSelected ? "primary" : "secondary"}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  inspectPatient(patient.id);
                                }}
                              >
                                {isSelected ? tr("Active") : tr("Inspect")}
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </Card>
        </div>

        {/* Patient Inspect view: two even columns on wide screens, one column on narrow screens. */}
        {selectedPatientId && (
          <section
            id="patient-inspect"
            aria-label={tr("Patient details")}
            className="grid scroll-mt-28 gap-6 lg:grid-cols-2 lg:items-start"
          >
            {timelineLoading ? (
              <Card className="p-8 text-center lg:col-span-2">
                <LoadingSkeleton />
              </Card>
            ) : timelineData ? (
              <>
                {highlightedCase && (
                  <div
                    role="note"
                    aria-label={tr("Related emergency case")}
                    className="flex flex-wrap items-center gap-2 rounded-2xl border border-rose-400 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-700 lg:col-span-2 dark:bg-rose-950/40 dark:text-rose-200"
                  >
                    <ShieldAlert className="h-4 w-4 shrink-0" />{tr("Emergency case from this alert ·")}{" "}<span className="uppercase">{tr(highlightedCase.severity)}</span> ·{" "}
                    {formatDateTime(highlightedCase.created_at)}
                  </div>
                )}
                {/* Header Card with Patient Profile & PDF Export */}
                <Card className="p-6 lg:col-span-2">
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="flex items-start gap-4">
                      <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-primary to-accent text-onbrand shadow-glow">
                        <User className="h-7 w-7" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <h2 className="text-xl font-black text-ink">{timelineData.patient.name}</h2>
                          <Badge variant="outline" className="border-lavender-300 text-primary">
                            {timelineData.patient.blood_group || tr("Blood Type Unspecified")}
                          </Badge>
                        </div>
                        <p className="mt-0.5 text-xs text-muted">
                          {timelineData.patient.age ? tr("{0} years old", timelineData.patient.age) : tr("Age unrecorded")} ·{" "}
                          {tr(timelineData.patient.pregnancy_status || tr("Not specified"))}
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-muted">
                          <span className="flex items-center gap-1">
                            <Mail className="h-3 w-3" /> {timelineData.patient.email}
                          </span>
                          {timelineData.patient.phone && (
                            <span className="flex items-center gap-1">
                              <Phone className="h-3 w-3" /> {timelineData.patient.phone}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => printPatientSummary(timelineData)}
                        className="gap-1.5"
                      >
                        <Download className="h-3.5 w-3.5" />{" "}{tr("Printable Summary")}</Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => navigate(`/messages?patient=${encodeURIComponent(timelineData.patient.id)}`)}
                        className="gap-1.5"
                      >
                        <MessageCircle className="h-3.5 w-3.5" /> {t.messages.messageButton}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setSelectedPatientId(null);
                          setSearchParams({}, { replace: true });
                        }}
                      >{tr("Close")}</Button>
                    </div>
                  </div>
                </Card>

                {/* Screening Syntheses */}
                  <Card className="h-full p-5">
                    <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-muted">
                      <HeartPulse className="h-4 w-4 text-primary" />{" "}{tr("Screening History")}</div>
                    <div className="mt-3 space-y-3">
                      {timelineData.pcos_screenings.length > 0 ? (
                        timelineData.pcos_screenings.slice(0, 2).map((p) => (
                          <div key={p.id} className="rounded-xl border border-lavender-100 bg-lavender-50/40 p-3 text-xs">
                            <div className="flex items-center justify-between font-bold text-ink">
                              <span>{tr("PCOS Evaluation")}</span>
                              <span className="capitalize text-primary">{tr(p.risk_level)}</span>
                            </div>
                            <p className="mt-1 text-[11px] text-muted">
                              {p.probability === undefined ? "" : tr("Probability: {0}% · ", Math.round(p.probability * 100))}
                              {formatDate(p.created_at)}
                            </p>
                            {p.recommendations && (
                              <p className="mt-1 text-[11px] italic text-muted line-clamp-2">
                                {tr(p.recommendations)}
                              </p>
                            )}
                            <PcosFactorsPanel factors={p.top_factors} />
                          </div>
                        ))
                      ) : (
                        <p className="text-xs text-muted">{tr("No PCOS screenings recorded.")}</p>
                      )}

                      {timelineData.ppd_screenings.length > 0 ? (
                        timelineData.ppd_screenings.slice(0, 2).map((d) => (
                          <div key={d.id} className="rounded-xl border border-lavender-100 bg-lavender-50/40 p-3 text-xs">
                            <div className="flex items-center justify-between font-bold text-ink">
                              <span>{tr("EPDS Postpartum Assessment")}</span>
                              <span className="capitalize text-orange-700 dark:text-orange-300">{tr(d.risk_level)}</span>
                            </div>
                            <p className="mt-1 text-[11px] text-muted">
                              {d.epds_score === undefined ? "" : tr("EPDS Score: {0}/30 · ", d.epds_score)}
                              {d.sentiment ? tr("Sentiment: {0} · ", d.sentiment) : ""}
                              {formatDate(d.created_at)}
                            </p>
                          </div>
                        ))
                      ) : (
                        <p className="text-xs text-muted">{tr("No PPD assessments recorded.")}</p>
                      )}
                    </div>
                  </Card>

                  {/* Conversation History (consent-gated) */}
                  <Card className="h-full p-5">
                    <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-muted">
                      <Mail className="h-4 w-4 text-primary" />{" "}{tr("Conversation History")}</div>
                    <div className="mt-3 space-y-2">
                      {patientChat === null ? (
                        <p className="text-xs text-muted">{tr("Loading shared conversations…")}</p>
                      ) : patientChat.length === 0 ? (
                        <p className="text-xs text-muted">{tr("No conversations shared for this patient yet.")}</p>
                      ) : (
                        patientChat.slice(0, 5).map((chat) => (
                          <div key={chat.id} className="rounded-xl border border-lavender-100 bg-lavender-50/40 p-3 text-xs">
                            <p className="font-bold text-ink">{tr("Patient: {0}", chat.message)}</p>
                            <MarkdownMessage content={chat.response} className="mt-1 text-muted" />
                          </div>
                        ))
                      )}
                    </div>
                  </Card>

                  {/* Self-Reported Symptoms & Moods */}
                  <Card className="p-5 lg:col-span-2">
                    <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-muted">
                      <Activity className="h-4 w-4 text-secondary" />{" "}{tr("Daily Symptoms & Mood")}</div>
                    <div className="mt-3 grid gap-4 sm:grid-cols-2">
                      <div>
                        <span className="text-[11px] font-bold text-ink">{tr("Recent Mood Trend:")}</span>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {timelineData.moods.length > 0 ? (
                            timelineData.moods.slice(0, 5).map((m) => (
                              <span
                                key={m.id}
                                className="inline-flex items-center gap-1 rounded-lg border border-lavender-100 bg-surface px-2 py-1 text-[11px] font-semibold capitalize text-ink shadow-2xs"
                              >
                                {tr(m.mood)}
                              </span>
                            ))
                          ) : (
                            <span className="text-xs text-muted">{tr("No moods logged")}</span>
                          )}
                        </div>
                      </div>

                      <div>
                        <span className="text-[11px] font-bold text-ink">{tr("Latest Symptoms:")}</span>
                        {timelineData.symptoms.length > 0 ? (
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {timelineData.symptoms[0].fatigue && <Badge variant="secondary">{tr("Fatigue")}</Badge>}
                            {timelineData.symptoms[0].headache && <Badge variant="secondary">{tr("Headache")}</Badge>}
                            {timelineData.symptoms[0].sleep_issue && <Badge variant="secondary">{tr("Insomnia")}</Badge>}
                            {timelineData.symptoms[0].anxiety && <Badge variant="secondary">{tr("Anxiety")}</Badge>}
                            {timelineData.symptoms[0].cramps && <Badge variant="secondary">{tr("Cramps")}</Badge>}
                          </div>
                        ) : (
                          <p className="mt-1 text-xs text-muted">{tr("No physical symptoms logged")}</p>
                        )}
                      </div>
                    </div>
                  </Card>

                <PatientCheckinsCard patientId={timelineData.patient.id} />

                {/* Consultation Notes Section: form and previous notes side by side on wide screens */}
                <Card className="p-6 lg:col-span-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-base font-black text-ink">{tr("Clinical Notes & Follow-up")}</h3>
                      <p className="text-xs text-muted">{tr("Append physician observations and prescribed lifestyle or therapeutic advice.")}</p>
                    </div>
                  </div>

                  <div className="mt-4 grid gap-6 xl:grid-cols-2 xl:items-start">
                  {/* Form */}
                  <form onSubmit={handleAddNote} className="space-y-3 rounded-2xl border border-lavender-100 bg-lavender-50/30 p-4">
                    <div>
                      <label className="block text-xs font-bold text-ink">{tr("Clinical Observations & Diagnostic Impression *")}</label>
                      <textarea
                        required
                        rows={3}
                        value={observations}
                        onChange={(e) => setObservations(e.target.value)}
                        placeholder={tr("e.g. Patient presents with irregular cycle symptoms, mild fatigue. EPDS score stable at 6...")}
                        className="mt-1 w-full rounded-xl border border-lavender-200 bg-surface p-3 text-xs text-ink outline-none focus:border-primary"
                      />
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className="block text-xs font-bold text-ink">{tr("Prescribed Advice / Nutrition Guidance")}</label>
                        <input
                          type="text"
                          value={prescribedAdvice}
                          onChange={(e) => setPrescribedAdvice(e.target.value)}
                          placeholder={tr("e.g. High-fiber diet, hydration 2.5L/day")}
                          className="mt-1 w-full rounded-xl border border-lavender-200 bg-surface p-2.5 text-xs text-ink outline-none focus:border-primary"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-ink">{tr("Follow-up Schedule")}</label>
                        <input
                          type="text"
                          value={recommendations}
                          onChange={(e) => setRecommendations(e.target.value)}
                          placeholder={tr("e.g. Repeat EPDS screening in 2 weeks")}
                          className="mt-1 w-full rounded-xl border border-lavender-200 bg-surface p-2.5 text-xs text-ink outline-none focus:border-primary"
                        />
                      </div>
                    </div>

                    {noteSuccess && (
                      <div className="flex items-center gap-2 text-xs font-bold text-emerald-600 dark:text-emerald-400">
                        <CheckCircle className="h-4 w-4" /> {noteSuccess}
                      </div>
                    )}

                    <div className="flex justify-end pt-1">
                      <Button type="submit" disabled={savingNote || !observations.trim()} className="gap-1.5">
                        <Plus className="h-3.5 w-3.5" /> {savingNote ? tr("Saving Note...") : tr("Save Clinical Note")}
                      </Button>
                    </div>
                  </form>

                  {/* Past Doctor Notes Feed */}
                  <div className="space-y-3">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-muted">{tr("Previous Consultation Notes ({0})", timelineData.doctor_notes.length)}</h4>
                    {timelineData.doctor_notes.length > 0 ? (
                      timelineData.doctor_notes.map((note) => (
                        <div
                          key={note.id}
                          className="rounded-xl border border-lavender-100 bg-surface p-4 text-xs shadow-2xs"
                        >
                          <div className="flex items-center justify-between text-muted">
                            <span className="flex items-center gap-1 font-semibold text-primary">
                              <Stethoscope className="h-3.5 w-3.5" />{" "}{tr("Attending Physician")}</span>
                            <span className="flex items-center gap-1 text-[11px]">
                              <Clock className="h-3 w-3" /> {formatDateTime(note.created_at)}
                            </span>
                          </div>
                          <p className="mt-2 text-xs leading-relaxed text-ink">
                            {note.clinical_observations}
                          </p>
                          {note.prescribed_advice && (
                            <div className="mt-2 rounded-lg bg-lavender-50/60 p-2 text-[11px] text-lavender-900">
                              <span className="font-bold">{tr("Advice:")}</span> {note.prescribed_advice}
                            </div>
                          )}
                          {note.follow_up_recommendation && (
                            <p className="mt-1 text-[11px] text-muted">
                              <span className="font-semibold">{tr("Follow-up:")}</span> {note.follow_up_recommendation}
                            </p>
                          )}
                        </div>
                      ))
                    ) : (
                      <p className="text-xs text-muted">{tr("No prior consultation notes on file for this patient.")}</p>
                    )}
                  </div>
                  </div>
                </Card>
              </>
            ) : (
              <Card role="alert" className="p-6 text-sm text-ink lg:col-span-2">{tr("This patient's record could not be opened. She may not be assigned to you, or her access may have ended.")}</Card>
            )}
          </section>
        )}
      </div>
        </>
      )}
    </Page>
  );
}

const DOCTOR_RESOURCE_CATEGORIES = [
  { key: "gynaecology", get label() { return tr("Gynaecologists"); } },
  { key: "obstetrics", get label() { return tr("Obstetricians"); } },
  { key: "mental_health", get label() { return tr("Mental Health Professionals"); } },
  { key: "maternity", get label() { return tr("Maternity Centres"); } },
  { key: "hospital", get label() { return tr("Hospitals"); } },
  { key: "diagnostic_lab", get label() { return tr("Diagnostic Laboratories"); } },
  { key: "general", get label() { return tr("General Practitioners"); } },
  { key: "emergency", get label() { return tr("Emergency Facilities"); } },
];

function DoctorHerReachView() {
  useTr();
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("gynaecology");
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
      setLocationError(tr("Geolocation is not supported by your browser. Please enter area manually."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setLocationLabel(tr("Current Location ({0}, {1})", pos.coords.latitude.toFixed(3), pos.coords.longitude.toFixed(3)));
        setManualArea("");
      },
      (err) => {
        setLocationError(err.code === err.PERMISSION_DENIED ? tr("Location permission denied. Please enter an area or PIN code.") : tr("Could not determine location."));
      },
      { timeout: 8000 }
    );
  };

  return (
    <div className="space-y-6">
      {/* Professional Scope Notice */}
        <div className="rounded-2xl border border-lavender-200 bg-lavender-50/70 p-4 text-xs text-lavender-900">
        <span className="font-black text-ink">{tr("Clinical Guidance Notice:")}</span>{" "}{tr("This resource finder enables clinicians to discover nearby specialized facilities and diagnostic partners for patient referral discussions. It does not automate clinical appointments, formal referral exchanges, or electronic medical record handovers. Facilities are verified via map providers without independent clinical endorsement.")}</div>

          <Card className="border-lavender-100 bg-surface/90 p-5 shadow-soft">
        <SectionHeader
          title={tr("Healthcare Resource Finder")}
          subtitle={tr("Discover nearby specialists, diagnostic labs, hospitals, and emergency casualty units")}
        />

        <div className="mt-4 space-y-4">
          <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
              <Input
                id="doctor-search-resource-input"
                type="text"
                placeholder={tr("Search facility name, clinic, or diagnostic centre...")}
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
                id="doctor-search-area-input"
                type="text"
                placeholder={tr("Area, city, or PIN code (e.g. Indiranagar, 560038)")}
                value={manualArea}
                onChange={(e) => {
                  setManualArea(e.target.value);
                  setUserCoords(null);
                  setLocationLabel("");
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleSearch();
                }}
                className="pl-10"
              />
            </div>

            <div className="flex items-center gap-2">
              <Button
                id="doctor-locate-btn"
                type="button"
                variant="secondary"
                className="gap-1.5"
                onClick={handleGetLocation}
              >
                <LocateFixed className="h-4 w-4 text-primary" />
                <span className="hidden sm:inline">{tr("Near Me")}</span>
              </Button>
              <Button
                id="doctor-search-submit-btn"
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

          {locationError && <p className="text-xs text-rose-600">{locationError}</p>}

          {/* Professional Category Tabs */}
          <div className="flex flex-wrap gap-2 pt-1">
            {DOCTOR_RESOURCE_CATEGORIES.map((cat) => {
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
                      ? "bg-primary text-onbrand shadow-soft"
                      : "border border-lavender-200 bg-surface text-ink hover:bg-lavender-50"
                  }`}
                >
                  {tr(cat.label)}
                </button>
              );
            })}
          </div>
        </div>
      </Card>

      {/* Provider Status / Fallback */}
      {!isLiveProvider && hasSearched && (
        <Card className="border-warning/30 bg-warning/10 p-5">
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-orange-700 dark:text-orange-300" />
            <div className="space-y-2">
              <p className="text-xs font-black text-orange-800 dark:text-orange-200">{tr("Live Maps Provider Status")}</p>
              <p className="text-xs leading-relaxed text-orange-800 dark:text-orange-300">
                {tr(providerStatus) || tr("Live Google Places API is unconfigured in this environment. In adherence to clinical data integrity, synthetic facility records are never generated.")}
              </p>
              <Button
                variant="secondary"
                size="sm"
                className="gap-2 border border-warning/40 bg-surface text-orange-800 hover:bg-warning/10 dark:border-warning/50 dark:text-orange-200"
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

      {/* Facility Search Results */}
      {loading ? (
        <LoadingSkeleton />
      ) : errorMsg ? (
        <ErrorState title={tr("Healthcare search error")} text={errorMsg} />
      ) : facilities.length > 0 ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {facilities.map((facility) => (
            <Card
              key={facility.id}
              className="flex flex-col justify-between border-lavender-100 p-5 transition hover:shadow-card"
            >
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <Badge variant={facility.is_emergency ? "secondary" : "default"} className="text-[10px]">
                    {tr(facility.facility_type)}
                  </Badge>
                  {facility.distance_km !== null && facility.distance_km !== undefined && (
                    <span className="rounded-xl bg-lavender-100 px-2 py-0.5 text-[10px] font-black text-primary">{tr("{0} km away", facility.distance_km)}</span>
                  )}
                </div>

                <h3 className="text-sm font-black text-ink">{facility.name}</h3>

                <p className="flex items-start gap-1.5 text-xs text-muted">
                  <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-secondary" />
                  <span>{facility.address}</span>
                </p>

                {facility.opening_hours && (
                  <p className="text-[11px] font-bold text-mint">● {tr(facility.opening_hours)}</p>
                )}

                {facility.rating !== null && facility.rating !== undefined && (
                  <p className="text-[11px] font-bold text-muted">{tr("★ {0} ({1} reviews)", facility.rating, facility.user_ratings_total || 0)}</p>
                )}
              </div>

              <div className="mt-4 flex items-center gap-2 border-t border-lavender-100 pt-3">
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
          title={tr("No resources found")}
          text={tr("Try broadening your search query or choosing another clinical category.")}
        />
      ) : null}

      {/* Verified 24/7 Helplines */}
      {helplines.length > 0 && (
        <div className="space-y-3">
          <SectionHeader
            title={tr("Verified 24/7 National Emergency & Health Helplines")}
            subtitle={tr("Immediate clinical tele-guidance and emergency hospital dispatch")}
          />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {helplines.map((helpline, idx) => (
              <Card
                key={idx}
                className="border-lavender-100 bg-surface/80 p-4 transition hover:shadow-soft"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-xs font-black text-ink">{tr(helpline.title)}</p>
                  <span className="font-mono text-sm font-black text-primary">{helpline.number}</span>
                </div>
                <p className="mt-1 text-[11px] text-muted">{tr(helpline.description)}</p>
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
