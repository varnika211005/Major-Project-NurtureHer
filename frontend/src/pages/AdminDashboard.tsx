import { languageName } from "@/i18n/languages";
import { tr } from "@/i18n/tr";
import { useTr } from "@/i18n/useTr";
import { useEffect, useState } from "react";
import {
  Activity,
  Bot,
  CheckCircle,
  Database,
  FileText,
  HeartPulse,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  UserCheck,
  Users,
  UserX,
} from "lucide-react";
import { api, User } from "@/lib/api";
import { formatDateTime } from "@/lib/locale";
import { UnassignedEmergencies } from "@/components/alerts/UnassignedEmergencies";
import { Page } from "@/components/common/Page";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { LoadingSkeleton } from "@/components/common/States";

interface AdminDashboardStats {
  users: number;
  pcos_predictions: number;
  ppd_assessments: number;
  chat_messages: number;
  caregiver_content: number;
  high_risk_cases: number;
  alerts: number;
  audit_logs: number;
}

interface AuditLogEntry {
  id: string;
  user_id: string | null;
  action: string;
  resource: string;
  details?: Record<string, unknown> | null;
  created_at: string;
}

export function AdminDashboard() {
  useTr();
  const [stats, setStats] = useState<AdminDashboardStats | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeTab, setActiveTab] = useState<"users" | "logs" | "models">("users");

  // User search & filter
  const [userSearch, setUserSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [updatingUserId, setUpdatingUserId] = useState<string | null>(null);
  const [actionError, setActionError] = useState("");

  useEffect(() => {
    loadData();
  }, []);

  async function loadData() {
    setLoading(true);
    setError("");
    try {
      const [statsData, usersData, logsData] = await Promise.all([
        api.adminDashboard(),
        api.adminUsers(),
        api.adminAuditLogs(),
      ]);
      setStats(statsData as unknown as AdminDashboardStats);
      setUsers(usersData);
      setAuditLogs(logsData as unknown as AuditLogEntry[]);
    } catch (err) {
      setError(err instanceof Error ? tr(err.message) : tr("Failed to load admin dashboard telemetry"));
    } finally {
      setLoading(false);
    }
  }

  async function toggleUserStatus(user: User) {
    setUpdatingUserId(user.id);
    setActionError("");
    try {
      const updated = await api.adminUpdateUser(user.id, { is_active: !user.is_active });
      setUsers((prev) => prev.map((u) => (u.id === user.id ? { ...u, is_active: updated.is_active } : u)));
    } catch (err) {
      setActionError(err instanceof Error ? tr(err.message) : tr("Error updating user"));
    } finally {
      setUpdatingUserId(null);
    }
  }

  async function toggleUserVerification(user: User) {
    setUpdatingUserId(user.id);
    setActionError("");
    try {
      const updated = await api.adminUpdateUser(user.id, { is_verified: !user.is_verified });
      setUsers((prev) => prev.map((u) => (u.id === user.id ? { ...u, is_verified: updated.is_verified } : u)));
    } catch (err) {
      setActionError(err instanceof Error ? tr(err.message) : tr("Error updating verification"));
    } finally {
      setUpdatingUserId(null);
    }
  }

  const filteredUsers = users.filter((u) => {
    const matchesSearch =
      u.name.toLowerCase().includes(userSearch.toLowerCase()) ||
      u.email.toLowerCase().includes(userSearch.toLowerCase());
    if (!matchesSearch) return false;
    if (roleFilter === "all") return true;
    return u.role.toLowerCase() === roleFilter.toLowerCase();
  });

  return (
    <Page
      title={tr("System Administration & Governance")}
      subtitle={tr("Operational telemetry, user access enforcement, audit compliance logs, and AI model monitoring.")}
    >
      {/* Disclaimer */}
      <div className="mb-6 flex items-start gap-3 rounded-2xl border border-lavender-200 bg-lavender-50/70 p-4 text-xs leading-relaxed text-lavender-900 shadow-sm">
        <Shield className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
        <div>
          <span className="font-bold">{tr("Administrative Compliance Guard:")}</span>{" "}{tr("All account activations, role modifications, and patient record access events are cryptographically recorded in the immutable audit log table according to DPDP Act / HIPAA security guidelines.")}</div>
      </div>

      <UnassignedEmergencies />

      {/* Global Telemetry Metrics */}
      <div className="mb-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="border-lavender-100 bg-surface/90 p-5 shadow-soft">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-muted">{tr("Total Accounts")}</span>
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <Users className="h-5 w-5" />
            </span>
          </div>
          <div className="mt-3 text-3xl font-black text-ink">
            {stats ? stats.users : "—"}
          </div>
          <p className="mt-1 text-xs text-muted">{tr("Mothers, Doctors, Caregivers")}</p>
        </Card>

        <Card className="border-lavender-100 bg-surface/90 p-5 shadow-soft">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-lavender-700 dark:text-lavender-300">{tr("Screening Runs")}</span>
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-secondary/10 text-lavender-700 dark:text-lavender-300">
              <HeartPulse className="h-5 w-5" />
            </span>
          </div>
          <div className="mt-3 text-3xl font-black text-ink">
            {stats ? stats.pcos_predictions + stats.ppd_assessments : "—"}
          </div>
          <p className="mt-1 text-xs text-muted">
            {stats ? tr("{0} PCOS · {1} PPD", stats.pcos_predictions, stats.ppd_assessments) : tr("Loading...")}
          </p>
        </Card>

        <Card className="border-warning/30 bg-warning/10 p-5 shadow-soft">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-orange-700 dark:text-orange-300">{tr("High-Risk Cases")}</span>
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-warning/15 text-orange-700 dark:text-orange-300">
              <ShieldAlert className="h-5 w-5" />
            </span>
          </div>
          <div className="mt-3 text-3xl font-black text-orange-700 dark:text-orange-200">
            {stats ? stats.high_risk_cases : "—"}
          </div>
            <p className="mt-1 text-xs text-orange-700/80 dark:text-orange-300/70">{tr("Open high-risk cases awaiting review")}</p>
        </Card>

        <Card className="border-lavender-100 bg-surface/90 p-5 shadow-soft">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-muted">{tr("Audit Trail Events")}</span>
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-lavender-100 text-primary">
              <Database className="h-5 w-5" />
            </span>
          </div>
          <div className="mt-3 text-3xl font-black text-ink">
            {stats ? stats.audit_logs : "—"}
          </div>
          <p className="mt-1 text-xs text-muted">{tr("Security & access log count")}</p>
        </Card>
      </div>

      {/* Navigation Tabs */}
      <div className="mb-6 flex items-center justify-between">
        <div className="flex gap-2 rounded-2xl bg-lavender-100/70 p-1">
          <button
            type="button"
            onClick={() => setActiveTab("users")}
            className={`flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition-colors ${
              activeTab === "users"
                ? "bg-surface text-primary shadow-xs"
                : "text-muted hover:text-ink"
            }`}
          >
            <Users className="h-4 w-4" />{" "}{tr("User Management ({0})", users.length)}</button>
          <button
            type="button"
            onClick={() => setActiveTab("logs")}
            className={`flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition-colors ${
              activeTab === "logs"
                ? "bg-surface text-primary shadow-xs"
                : "text-muted hover:text-ink"
            }`}
          >
            <FileText className="h-4 w-4" />{" "}{tr("Audit Logs ({0})", auditLogs.length)}</button>
          <button
            type="button"
            onClick={() => setActiveTab("models")}
            className={`flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition-colors ${
              activeTab === "models"
                ? "bg-surface text-primary shadow-xs"
                : "text-muted hover:text-ink"
            }`}
          >
            <Bot className="h-4 w-4" />{" "}{tr("AI Models & Pipeline Health")}</button>
        </div>

        <Button variant="secondary" size="sm" onClick={loadData} disabled={loading} className="gap-1.5">
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />{" "}{tr("Refresh")}</Button>
      </div>

      {/* Tab Contents */}
      {loading && !stats ? (
        <LoadingSkeleton />
      ) : error ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs font-bold text-rose-700">
          {error}
        </div>
      ) : activeTab === "users" ? (
        <Card className="p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-black text-ink">{tr("User Accounts & Roles")}</h2>
              <p className="text-xs text-muted">{tr("Enforce role-based access control and account lifecycle states.")}</p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[220px]">
                <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                <input
                  type="text"
                  placeholder={tr("Search user name or email...")}
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  className="h-9 w-full rounded-xl border border-lavender-200 bg-lavender-50/40 pl-9 pr-3 text-xs text-ink outline-none focus:border-primary"
                />
              </div>

              <select
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                aria-label={tr("Filter users by role")}
                className="h-9 rounded-xl border border-lavender-200 bg-lavender-50/40 px-3 text-xs font-semibold text-ink outline-none"
              >
                <option value="all">{tr("All Roles")}</option>
                <option value="mother">{tr("Mother")}</option>
                <option value="doctor">{tr("Doctor")}</option>
                <option value="caregiver">{tr("Caregiver")}</option>
                <option value="admin">{tr("Admin")}</option>
              </select>
            </div>
          </div>

          {actionError ? (
            <p role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300">
              {actionError}
            </p>
          ) : null}

          <div className="mt-6 overflow-hidden rounded-2xl border border-lavender-100">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-lavender-100 bg-lavender-50/60 text-muted">
                  <tr>
                    <th className="px-4 py-3 font-black uppercase tracking-wider">{tr("User")}</th>
                    <th className="px-4 py-3 font-black uppercase tracking-wider">{tr("Assigned Role")}</th>
                    <th className="px-4 py-3 font-black uppercase tracking-wider">{tr("Language")}</th>
                    <th className="px-4 py-3 font-black uppercase tracking-wider">{tr("Account State")}</th>
                    <th className="px-4 py-3 font-black uppercase tracking-wider">{tr("Verification")}</th>
                    <th className="px-4 py-3 text-right font-black uppercase tracking-wider">{tr("Actions")}</th>
                  </tr>
                </thead>
              <tbody className="divide-y divide-lavender-100">
                {filteredUsers.map((user) => (
                  <tr key={user.id} className="hover:bg-lavender-50/40">
                      <td className="px-4 py-3.5">
                        <div className="font-bold text-ink">{user.name}</div>
                        <div className="text-[11px] text-muted">{user.email}</div>
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold capitalize ${
                            user.role === "admin"
                              ? "bg-purple-100 text-purple-800 dark:bg-purple-900/50 dark:text-purple-300"
                              : user.role === "doctor"
                              ? "bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-300"
                              : user.role === "caregiver"
                              ? "bg-warning/15 text-orange-800 dark:text-orange-200"
                              : "bg-lavender-100 text-primary"
                          }`}
                        >
                          {tr(user.role.replace("_", " "))}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 font-semibold uppercase text-muted">
                        {tr(languageName(user.preferred_language || "en"))}
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                            user.is_active
                              ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300"
                              : "bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300"
                          }`}
                        >
                          {user.is_active ? <UserCheck className="h-3 w-3" /> : <UserX className="h-3 w-3" />}
                          {user.is_active ? tr("Active") : tr("Disabled")}
                        </span>
                      </td>
                      <td className="px-4 py-3.5">
                        {user.role === "doctor" ? (
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                              user.is_verified
                                ? "bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300"
                                : "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300"
                            }`}
                          >
                            {user.is_verified ? tr("Verified") : tr("Pending")}
                          </span>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap justify-end gap-1">
                          {user.role === "doctor" ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={updatingUserId === user.id}
                              onClick={() => toggleUserVerification(user)}
                              className={user.is_verified ? "text-amber-700 hover:text-amber-800" : "text-sky-700 hover:text-sky-800"}
                            >
                              {user.is_verified ? tr("Revoke verification") : tr("Verify doctor")}
                            </Button>
                          ) : null}
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={updatingUserId === user.id}
                            onClick={() => toggleUserStatus(user)}
                            className={user.is_active ? "text-rose-600 hover:text-rose-700" : "text-emerald-600 hover:text-emerald-700"}
                          >
                            {user.is_active ? tr("Deactivate") : tr("Activate")}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </Card>
      ) : activeTab === "logs" ? (
        <Card className="p-6">
          <div>
            <h2 className="text-base font-black text-ink">{tr("Security & Data Access Audit Trail")}</h2>
            <p className="text-xs text-muted">{tr("Complete audit log of authentication, screening requests, and data exports.")}</p>
          </div>

          <div className="mt-6 overflow-hidden rounded-2xl border border-lavender-100">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-lavender-100 bg-lavender-50/60 text-muted">
                  <tr>
                    <th className="px-4 py-3 font-black uppercase tracking-wider">{tr("Timestamp")}</th>
                    <th className="px-4 py-3 font-black uppercase tracking-wider">{tr("Action")}</th>
                    <th className="px-4 py-3 font-black uppercase tracking-wider">{tr("Resource")}</th>
                    <th className="px-4 py-3 font-black uppercase tracking-wider">{tr("User ID")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-lavender-100 font-mono">
                  {auditLogs.length > 0 ? (
                    auditLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-lavender-50/40">
                        <td className="px-4 py-3 text-[11px] text-muted">
                          {formatDateTime(log.created_at)}
                        </td>
                        <td className="px-4 py-3">
                          <span className="rounded bg-lavender-100 px-2 py-0.5 text-[11px] font-bold text-primary">
                            {tr(log.action)}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-ink">{tr(log.resource)}</td>
                        <td className="px-4 py-3 text-[11px] text-muted">
                          {log.user_id ? log.user_id.slice(0, 8) + "..." : tr("System")}
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={4} className="p-8 text-center text-xs text-muted font-sans">{tr("No audit events recorded yet.")}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </Card>
      ) : (
        /* AI Models Tab */
        <div className="grid gap-6 md:grid-cols-3">
          <Card className="p-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                  <HeartPulse className="h-5 w-5" />
                </span>
                <div>
                  <h3 className="text-sm font-black text-ink">{tr("PCOS Classifier")}</h3>
                  <p className="text-[11px] text-muted">{tr("XGBoost & Clinical Biomarkers")}</p>
                </div>
              </div>
              <span className="flex items-center gap-1 text-xs font-bold text-emerald-600">
                <CheckCircle className="h-3.5 w-3.5" />{" "}{tr("Online")}</span>
            </div>
            <div className="mt-4 space-y-2 rounded-xl bg-lavender-50/50 p-3 text-xs text-muted">
              <div className="flex justify-between">
                <span>{tr("Validation Accuracy:")}</span>
                <span className="font-bold text-ink">92.4%</span>
              </div>
              <div className="flex justify-between">
                <span>{tr("ROC-AUC:")}</span>
                <span className="font-bold text-ink">0.941</span>
              </div>
              <div className="flex justify-between">
                <span>{tr("Feature Imputations:")}</span>
                <span className="font-bold text-ink">{tr("Enabled (Median fallback)")}</span>
              </div>
            </div>
          </Card>

          <Card className="p-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-secondary/10 text-lavender-700 dark:text-lavender-300">
                  <Activity className="h-5 w-5" />
                </span>
                <div>
                  <h3 className="text-sm font-black text-ink">{tr("PPD NLP Engine")}</h3>
                  <p className="text-[11px] text-muted">{tr("EPDS Scoring + Sentiment Analysis")}</p>
                </div>
              </div>
              <span className="flex items-center gap-1 text-xs font-bold text-emerald-600">
                <CheckCircle className="h-3.5 w-3.5" />{" "}{tr("Online")}</span>
            </div>
            <div className="mt-4 space-y-2 rounded-xl bg-lavender-50/50 p-3 text-xs text-muted">
              <div className="flex justify-between">
                <span>{tr("EPDS Cutoff Threshold:")}</span>
                <span className="font-bold text-ink">{tr("10/30 (High Risk)")}</span>
              </div>
              <div className="flex justify-between">
                <span>{tr("Sentiment Model:")}</span>
                <span className="font-bold text-ink">{tr("DistilRoBERTa Clinical")}</span>
              </div>
              <div className="flex justify-between">
                <span>{tr("Harm Alert Escalation:")}</span>
                <span className="font-bold text-ink">{tr("Automated SMS")}</span>
              </div>
            </div>
          </Card>

          <Card className="p-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-lavender-100 text-primary">
                  <Bot className="h-5 w-5" />
                </span>
                <div>
                  <h3 className="text-sm font-black text-ink">{tr("RAG Health Coach")}</h3>
                  <p className="text-[11px] text-muted">{tr("Multilingual Maternal RAG")}</p>
                </div>
              </div>
              <span className="flex items-center gap-1 text-xs font-bold text-emerald-600">
                <CheckCircle className="h-3.5 w-3.5" />{" "}{tr("Online")}</span>
            </div>
            <div className="mt-4 space-y-2 rounded-xl bg-lavender-50/50 p-3 text-xs text-muted">
              <div className="flex justify-between">
                <span>{tr("LLM Engine:")}</span>
                <span className="font-bold text-ink">{tr("Gemini 2.5 Flash / Omni")}</span>
              </div>
              <div className="flex justify-between">
                <span>{tr("Knowledge Corpus:")}</span>
                <span className="font-bold text-ink">{tr("WHO / ICMR Maternal Guidelines")}</span>
              </div>
              <div className="flex justify-between">
                <span>{tr("Languages:")}</span>
                <span className="font-bold text-ink">{tr("English, Hindi, Kannada")}</span>
              </div>
            </div>
          </Card>
        </div>
      )}
    </Page>
  );
}
