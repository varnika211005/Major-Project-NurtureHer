import { tr } from "@/i18n/tr";
import { useTr } from "@/i18n/useTr";
import { Download, FileSpreadsheet, FileText, Filter, Search, ShieldAlert } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api, ReportItem } from "@/lib/api";
import { useAuth } from "@/context/useAuth";
import { Page } from "@/components/common/Page";
import { EmptyState, LoadingSkeleton } from "@/components/common/States";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { formatDate } from "@/lib/locale";
import { exportReportsToCsv, printOrSaveClinicalReport } from "@/lib/reportPdf";

/** The API sends "Dec 03, 2026 - 19:19"; show it in the chosen language. */
function reportDate(value: string): string {
  const date = new Date(value.replace(" - ", " "));
  if (Number.isNaN(date.getTime())) return value;
  return formatDate(date, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
}

export function ReportsZone() {
  useTr();
  const { user } = useAuth();
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedType, setSelectedType] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [activeReportModal, setActiveReportModal] = useState<ReportItem | null>(null);

  useEffect(() => {
    async function loadReports() {
      setLoading(true);
      try {
        const res = await api.reports();
        // Mothers see the PCOS risk tier, not the exact probability.
        const hideProbability = user?.role === "mother";
        setReports(res.reports.map((r) => (hideProbability && r.type.includes("PCOS") ? { ...r, score: r.risk_level, recommendations: r.recommendations?.replace(/^Estimated PCOS risk probability: \d+%\.\s*/, "") } : r)));
      } catch {
        setReports([]);
      } finally {
        setLoading(false);
      }
    }
    void loadReports();
  }, [user?.role]);

  const filteredReports = useMemo(() => {
    return reports.filter((report) => {
      const matchesType =
        selectedType === "all" ||
        (selectedType === "pcos" && report.type.toLowerCase().includes("pcos")) ||
        (selectedType === "ppd" && report.type.toLowerCase().includes("ppd"));
      const matchesSearch =
        report.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
        report.risk_level.toLowerCase().includes(searchQuery.toLowerCase()) ||
        report.score.toLowerCase().includes(searchQuery.toLowerCase());
      return matchesType && matchesSearch;
    });
  }, [reports, selectedType, searchQuery]);

  function handleDownloadReport(report: ReportItem) {
    printOrSaveClinicalReport({
      reportTitle: tr(report.title),
      reportType: report.type.includes("PCOS") ? "PCOS Screening" : "PPD Screening",
      patientName: user?.name || tr("Patient"),
      dateGenerated: reportDate(report.date),
      primaryMetric: {
        label: tr(report.type),
        value: tr(report.score),
        riskCategory: report.risk_level,
      },
      contributingFactors: report.type.includes("PCOS")
        ? [
            ...(user?.role === "mother" ? [] : [{ label: tr("Screening Probability"), value: tr(report.score), note: tr("Calibrated screening risk index") }]),
            { label: tr("Assessed Risk Level"), value: tr(report.risk_level.toUpperCase()), note: tr("Indication requiring clinical follow-up") },
          ]
        : [
            { label: tr("EPDS Numerical Score"), value: tr(report.score), note: tr("Validated 10-question scale") },
            { label: tr("Sentiment Lexicon"), value: tr(report.sentiment || "Neutral"), note: tr("Journal text emotional indicator") },
          ],
      clinicalRecommendations: [
        report.recommendations ? tr(report.recommendations) : tr("Discuss findings with your doctor or healthcare provider."),
        tr("Maintain routine hydration and follow-up clinical visits."),
        tr("This is an educational screening indication and not a confirmed medical diagnosis."),
      ],
      doctorQuestions: [
        tr("What clinical lab tests or ultrasound examinations are recommended next?"),
        tr("Should I make dietary or activity adjustments to manage these risk indications?"),
      ],
    });
  }

  function getRiskBadge(risk: string) {
    const r = risk.toLowerCase();
    if (r === "high") {
      return <span className="shrink-0 rounded-full bg-rose-100 px-3 py-1 text-xs font-black text-rose-700 dark:bg-rose-900/40 dark:text-rose-300">{tr("HIGH RISK")}</span>;
    }
    if (r === "moderate") {
      return <span className="shrink-0 rounded-full bg-amber-100 px-3 py-1 text-xs font-black text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">{tr("MODERATE RISK")}</span>;
    }
    return <span className="shrink-0 rounded-full bg-teal-100 px-3 py-1 text-xs font-black text-teal-700 dark:bg-teal-900/40 dark:text-teal-300">{tr("LOW RISK")}</span>;
  }

  return (
    <Page
      title={tr("Clinical Reports Zone")}
      subtitle={tr("Access, inspect, and download validated screening reports and clinical summaries")}
    >
      {/* Overview Banner */}
      <div className="mb-6 rounded-[24px] border border-lavender-200/80 bg-gradient-to-br from-lavender-100/90 via-white to-lavender-50/70 p-6 shadow-soft dark:border-white/10 dark:from-white/10 dark:to-white/5">
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
          <div>
            <div className="flex items-center gap-2">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary text-white shadow-glow">
                <FileText className="h-5 w-5" />
              </span>
              <h2 className="text-xl font-black text-ink dark:text-white">{tr("Medical & Screening Records")}</h2>
            </div>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-muted dark:text-white/60">{tr("Download clinical PDF reports for your doctor consultations or export data as CSV. All records feature transparent risk indicators, contributing factors, and clinical safety disclaimers.")}</p>
          </div>
          <div className="flex items-center gap-3">
            <Button
              variant="secondary"
              onClick={() => exportReportsToCsv(filteredReports as unknown as Array<Record<string, unknown>>)}
              disabled={filteredReports.length === 0}
            >
              <FileSpreadsheet className="mr-2 h-4 w-4 text-emerald-600" />{" "}{tr("Export CSV")}</Button>
          </div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <Card className="mb-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex items-center text-xs font-black uppercase tracking-wider text-muted">
              <Filter className="mr-1 h-3.5 w-3.5" />{" "}{tr("Type:")}</span>
            <button
              type="button"
              onClick={() => setSelectedType("all")}
              className={`rounded-xl px-3.5 py-1.5 text-xs font-bold transition ${
                selectedType === "all"
                  ? "bg-primary text-white shadow-glow"
                  : "bg-lavender-100/70 text-ink hover:bg-lavender-200/60 dark:bg-white/10 dark:text-white"
              }`}
            >{tr("All Reports ({0})", reports.length)}</button>
            <button
              type="button"
              onClick={() => setSelectedType("pcos")}
              className={`rounded-xl px-3.5 py-1.5 text-xs font-bold transition ${
                selectedType === "pcos"
                  ? "bg-primary text-white shadow-glow"
                  : "bg-lavender-100/70 text-ink hover:bg-lavender-200/60 dark:bg-white/10 dark:text-white"
              }`}
            >{tr("PCOS Assessments")}</button>
            <button
              type="button"
              onClick={() => setSelectedType("ppd")}
              className={`rounded-xl px-3.5 py-1.5 text-xs font-bold transition ${
                selectedType === "ppd"
                  ? "bg-primary text-white shadow-glow"
                  : "bg-lavender-100/70 text-ink hover:bg-lavender-200/60 dark:bg-white/10 dark:text-white"
              }`}
            >{tr("PPD Screenings")}</button>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <Input
              type="text"
              placeholder={tr("Search reports...")}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-10"
            />
          </div>
        </div>
      </Card>

      {/* Reports List */}
      {loading ? (
        <LoadingSkeleton />
      ) : filteredReports.length === 0 ? (
        <EmptyState
          title={tr("No Reports Found")}
          text={tr("Complete a PCOS or Postpartum Depression screening in the Clinical Tools section to generate your first verified clinical report.")}
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {filteredReports.map((report) => (
            <Card key={report.id} className="relative overflow-hidden transition-all hover:shadow-glow">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-lavender-100 text-primary dark:bg-white/10">
                    <FileText className="h-5 w-5" />
                  </span>
                  <div className="min-w-0">
                    <Badge className="mb-1">{tr(report.type)}</Badge>
                    <h3 className="font-black text-ink dark:text-white">{tr(report.title)}</h3>
                    <p className="text-xs text-muted dark:text-white/50">{reportDate(report.date)}</p>
                  </div>
                </div>
                {getRiskBadge(report.risk_level)}
              </div>

              <div className="mt-4 rounded-2xl bg-lavender-50/70 p-3.5 dark:bg-white/5">
                <p className="text-xs font-bold uppercase tracking-wider text-muted">{tr("Assessment Result")}</p>
                <p className="mt-0.5 text-base font-black text-ink dark:text-white">{tr(report.score)}</p>
                {report.recommendations && (
                  <p className="mt-2 text-xs leading-5 text-muted dark:text-white/65">
                    {tr(report.recommendations)}
                  </p>
                )}
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-lavender-100 pt-4 dark:border-white/10">
                <span className="text-xs font-semibold text-muted">{tr("Status: {0}", report.status)}</span>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    className="h-9 px-3 text-xs"
                    onClick={() => setActiveReportModal(report)}
                  >{tr("View Details")}</Button>
                  <Button
                    className="h-9 px-3 text-xs"
                    onClick={() => handleDownloadReport(report)}
                  >
                    <Download className="mr-1.5 h-3.5 w-3.5" />{" "}{tr("Download PDF")}</Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Detail Modal */}
      {activeReportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 backdrop-blur-sm">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-[28px] border border-lavender-200 bg-white p-6 shadow-glow dark:border-white/10 dark:bg-[#241627]">
            <div className="flex items-start justify-between">
              <div>
                <Badge>{tr(activeReportModal.type)}</Badge>
                <h2 className="mt-2 text-xl font-black text-ink dark:text-white">{tr(activeReportModal.title)}</h2>
                <p className="text-xs text-muted">{reportDate(activeReportModal.date)}</p>
              </div>
              {getRiskBadge(activeReportModal.risk_level)}
            </div>

            <div className="mt-5 space-y-3">
              <div className="rounded-2xl bg-lavender-50 p-4 dark:bg-white/5">
                <p className="text-xs font-bold uppercase text-muted">{tr("Screening Result Metric")}</p>
                <p className="text-2xl font-black text-ink dark:text-white">{tr(activeReportModal.score)}</p>
              </div>

              <div className="rounded-2xl border border-lavender-200/80 p-4 dark:border-white/10">
                <p className="text-xs font-bold uppercase text-muted">{tr("Clinical Recommendations")}</p>
                <p className="mt-1 text-sm leading-6 text-ink dark:text-white/80">
                  {tr(activeReportModal.recommendations) || tr("Consult with a doctor or certified healthcare specialist for clinical assessment.")}
                </p>
              </div>

              <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-500/20 dark:bg-amber-500/10">
                <div className="flex items-center gap-2 text-amber-800 dark:text-amber-200">
                  <ShieldAlert className="h-4 w-4" />
                  <p className="text-xs font-black">{tr("Educational Screening Notice")}</p>
                </div>
                <p className="mt-1 text-xs text-amber-900/80 dark:text-amber-200/80">{tr("This report is an AI-assisted screening assessment. It does not replace clinical consultation, lab testing, or medical diagnosis.")}</p>
              </div>
            </div>

            <div className="mt-6 flex items-center justify-end gap-3">
              <Button variant="secondary" onClick={() => setActiveReportModal(null)}>{tr("Close")}</Button>
              <Button onClick={() => {
                handleDownloadReport(activeReportModal);
                setActiveReportModal(null);
              }}>
                <Download className="mr-1.5 h-4 w-4" />{" "}{tr("Print / Save PDF")}</Button>
            </div>
          </div>
        </div>
      )}
    </Page>
  );
}
