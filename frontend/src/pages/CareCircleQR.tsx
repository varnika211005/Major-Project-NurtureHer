import { tr } from "@/i18n/tr";
import { Check, Copy, Download, KeyRound, Lock, QrCode, RefreshCw, ShieldCheck, Trash2, UserCheck, Users, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, CareCircleRequestItem, CareCircleScopes } from "@/lib/api";
import { renderCareCircleQr } from "@/lib/careCircleQr";
import { formatDate } from "@/lib/locale";
import { useAuth } from "@/context/useAuth";
import { useLanguage } from "@/context/useLanguage";
import { Page } from "@/components/common/Page";
import { SectionHeader } from "@/components/common/Premium";
import { EmptyState, LoadingSkeleton } from "@/components/common/States";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

type ScopeKey = "share_emergency" | "share_risk_category" | "share_wellness_summary" | "share_nutrition" | "share_chat_history";

const NO_SCOPES_SELECTED: Record<ScopeKey, boolean> = {
  share_emergency: false,
  share_risk_category: false,
  share_wellness_summary: false,
  share_nutrition: false,
  share_chat_history: false,
};

const SCOPE_OPTIONS: { key: ScopeKey; title: string; text: string }[] = [
  { key: "share_emergency", get title() { return tr("Emergency Details & Blood Group"); }, get text() { return tr("Emergency contacts and SOS escalation info"); } },
  { key: "share_risk_category", get title() { return tr("Screening Risk Category"); }, get text() { return tr("Broad category (Low, Moderate, High) without raw symptom details"); } },
  { key: "share_wellness_summary", get title() { return tr("High-Level Wellness & Energy Trends"); }, get text() { return tr("Recent mood and fatigue indicators to help caregivers assist with daily care"); } },
  { key: "share_nutrition", get title() { return tr("Nutrition Preferences & Plans"); }, get text() { return tr("Dietary preferences, restrictions, allergies, and active nutrition plans"); } },
  { key: "share_chat_history", get title() { return tr("Conversation History"); }, get text() { return tr("Chat messages with the AI coach, shared only when you explicitly allow it"); } },
];

/** Every scope stored on a connection, so an edit to one scope sends the others back unchanged. */
function storedScopes(access: CareCircleRequestItem): CareCircleScopes {
  return {
    share_emergency: access.share_emergency,
    share_risk_category: access.share_risk_category,
    share_wellness_summary: access.share_wellness_summary,
    share_nutrition: access.share_nutrition,
    share_chat_history: Boolean(access.share_chat_history),
    share_doctor_notes: Boolean(access.share_doctor_notes),
  };
}

const isActiveConnection = (access: CareCircleRequestItem) => access.status === "approved" && !access.revoked_at;

function ScopeCheckbox({ checked, mixed, disabled, describedBy, onChange }: {
  checked: boolean;
  mixed: boolean;
  disabled: boolean;
  describedBy?: string;
  onChange: (value: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = mixed;
  }, [mixed]);
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      disabled={disabled}
      aria-describedby={describedBy}
      onChange={(e) => onChange(e.target.checked)}
      className="h-5 w-5 accent-primary disabled:opacity-60"
    />
  );
}

export function CareCircleQRPage() {
  const { user } = useAuth();
  const [token, setToken] = useState("");
  const [qrPayload, setQrPayload] = useState("");
  const [qrImageDataUrl, setQrImageDataUrl] = useState("");
  const [qrError, setQrError] = useState("");
  const [requests, setRequests] = useState<CareCircleRequestItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [manualTokenInput, setManualTokenInput] = useState("");
  const [requestRole, setRequestRole] = useState("Caregiver");
  const [requestStatusMsg, setRequestStatusMsg] = useState("");
  const [activeTab, setActiveTab] = useState<"my-qr" | "requests" | "simulate-scan">("my-qr");

  const { t } = useLanguage();
  // Sharing scopes. They are saved on the mother's approved connections (the same CareCircleAccess
  // rows the caregiver permission checks read) and loaded from them when the page opens. With no
  // approved connection yet nothing is saved, so every scope starts off, matching the backend
  // default, and the choices are applied when she approves a request.
  const [draftScopes, setDraftScopes] = useState(NO_SCOPES_SELECTED);
  const [scopeStatus, setScopeStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");

  useEffect(() => {
    if (!qrPayload) {
      setQrImageDataUrl("");
      return;
    }

    let active = true;
    void renderCareCircleQr(qrPayload)
      .then((dataUrl) => {
        if (active) {
          setQrImageDataUrl(dataUrl);
          setQrError("");
        }
      })
      .catch(() => {
        if (active) {
          setQrImageDataUrl("");
          setQrError(tr("The QR code could not be generated locally. Please try again."));
        }
      });
    return () => {
      active = false;
    };
  }, [qrPayload]);

  async function loadQRAndRequests() {
    setLoading(true);
    setQrError("");
    try {
      const [qrRes, reqRes] = await Promise.all([
        api.getCareCircleQR(),
        api.careCircleRequests().catch(() => []),
      ]);
      setToken(qrRes.token);
      setQrPayload(window.location.origin + qrRes.qr_payload);
      setRequests(reqRes);
    } catch {
      setToken("");
      setQrPayload("");
      setQrError(tr("Could not load your secure QR code. Please sign in and try again."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadQRAndRequests();
  }, []);

  async function handleRotateQR() {
    setGenerating(true);
    try {
      const res = await api.generateCareCircleQR();
      setToken(res.token);
      setQrPayload(window.location.origin + res.qr_payload);
      setQrError("");
      await loadQRAndRequests();
    } catch {
      setQrError(tr("The QR code could not be refreshed. Your current code has not been replaced."));
    } finally {
      setGenerating(false);
    }
  }

  const activeConnections = requests.filter(isActiveConnection);
  const scopeState = (key: ScopeKey) => {
    if (activeConnections.length === 0) return { checked: draftScopes[key], mixed: false };
    const on = activeConnections.filter((access) => access[key]).length;
    return { checked: on === activeConnections.length, mixed: on > 0 && on < activeConnections.length };
  };
  const panelScopes = Object.fromEntries(SCOPE_OPTIONS.map(({ key }) => [key, scopeState(key).checked])) as Record<ScopeKey, boolean>;

  async function handleScopeChange(key: ScopeKey, value: boolean) {
    if (activeConnections.length === 0) {
      setDraftScopes((current) => ({ ...current, [key]: value }));
      return;
    }
    const previous = requests;
    const targets = activeConnections;
    setRequests((current) => current.map((access) => (isActiveConnection(access) ? { ...access, [key]: value } : access)));
    setScopeStatus("saving");
    try {
      // The existing consent endpoint; only approved connections are updated, so pending,
      // rejected and revoked requests are never re-approved.
      await Promise.all(targets.map((access) => api.respondCareCircleRequest(access.id, "approve", { ...storedScopes(access), [key]: value })));
      setRequests(await api.careCircleRequests());
      setScopeStatus("saved");
    } catch {
      setRequests(previous);
      setScopeStatus("error");
      try {
        setRequests(await api.careCircleRequests());
      } catch {
        /* keep the previous values on screen */
      }
    }
  }

  async function handleRespondRequest(requestId: string, action: "approve" | "reject") {
    try {
      await api.respondCareCircleRequest(requestId, action, panelScopes);
      await loadQRAndRequests();
    } catch (err) {
      alert(tr("Could not process request: ") + (err instanceof Error ? tr(err.message) : tr("Unknown error")));
    }
  }

  async function handleRevoke(requestId: string) {
    if (!confirm(tr("Are you sure you want to revoke access? The user will immediately lose access to your shared health summaries."))) {
      return;
    }
    try {
      await api.revokeCareCircleAccess(requestId);
      await loadQRAndRequests();
    } catch (err) {
      alert(tr("Could not revoke: ") + (err instanceof Error ? tr(err.message) : tr("Unknown error")));
    }
  }

  async function handleSimulateScan() {
    if (!manualTokenInput.trim()) return;
    setRequestStatusMsg("");
    try {
      const res = await api.requestCareCircleAccess(manualTokenInput.trim(), requestRole);
      setRequestStatusMsg(tr("✅ Access requested successfully! Status: ") + res.status);
      setManualTokenInput("");
      await loadQRAndRequests();
    } catch (err) {
      setRequestStatusMsg(tr("❌ Failed: ") + (err instanceof Error ? tr(err.message) : tr("Invalid token")));
    }
  }

  function copyLink() {
    navigator.clipboard.writeText(qrPayload);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  function printQRCard() {
    if (!qrImageDataUrl) return;
    const printWin = window.open("", "_blank", "width=600,height=700");
    if (!printWin) return;
    printWin.document.write(`
      <html>
        <head>
          <title>CareCircle QR Card - ${user?.name}</title>
          <style>
            body { font-family: sans-serif; text-align: center; padding: 40px; }
            .card { border: 2px solid #633B73; border-radius: 20px; padding: 30px; max-width: 400px; margin: 0 auto; background: #FFFCFA; }
            h1 { color: #633B73; margin-bottom: 5px; font-size: 20px; }
            p { color: #766B7B; font-size: 12px; }
            .qr-box { background: white; padding: 20px; border-radius: 14px; border: 1px solid #EDE4F3; display: inline-block; margin: 20px 0; }
            .notice { font-size: 10px; color: #854D0E; background: #FEF3C7; padding: 10px; border-radius: 8px; margin-top: 15px; }
          </style>
        </head>
        <body>
          <div class="card">
            <h1>CareCircle TrustVault QR</h1>
            <p>Scan to request consent-governed health access for <strong>${user?.name}</strong></p>
            <div class="qr-box">
              <img src="${qrImageDataUrl}" alt="CareCircle QR" />
            </div>
            <div class="notice">
              <strong>🔒 Privacy Assured:</strong> No health or personal data is encoded in this QR code. Scanning submits a tokenized request requiring explicit mother consent.
            </div>
          </div>
          <script>window.print();</script>
        </body>
      </html>
    `);
    printWin.document.close();
  }

  return (
    <Page
      title={tr("CareCircle QR TrustVault")}
      subtitle={tr("Zero-knowledge, consent-governed healthcare access sharing for family and health workers")}
    >
      {/* Navigation Tabs */}
      <div className="mb-6 flex flex-wrap gap-2 border-b border-lavender-200 pb-3 dark:border-white/10">
        <button
          type="button"
          onClick={() => setActiveTab("my-qr")}
          className={`flex items-center gap-2 rounded-2xl px-5 py-2.5 text-sm font-black transition ${
            activeTab === "my-qr"
              ? "bg-primary text-white shadow-glow"
              : "bg-white text-ink hover:bg-lavender-50 dark:bg-white/10 dark:text-white"
          }`}
        >
          <QrCode className="h-4 w-4" />{" "}{tr("My Personal QR Code")}</button>
        <button
          type="button"
          onClick={() => setActiveTab("requests")}
          className={`flex items-center gap-2 rounded-2xl px-5 py-2.5 text-sm font-black transition ${
            activeTab === "requests"
              ? "bg-primary text-white shadow-glow"
              : "bg-white text-ink hover:bg-lavender-50 dark:bg-white/10 dark:text-white"
          }`}
        >
          <Users className="h-4 w-4" />{" "}{tr("Access Requests & Active Circles ({0})", requests.length)}</button>
        <button
          type="button"
          onClick={() => setActiveTab("simulate-scan")}
          className={`flex items-center gap-2 rounded-2xl px-5 py-2.5 text-sm font-black transition ${
            activeTab === "simulate-scan"
              ? "bg-primary text-white shadow-glow"
              : "bg-white text-ink hover:bg-lavender-50 dark:bg-white/10 dark:text-white"
          }`}
        >
          <KeyRound className="h-4 w-4" />{" "}{tr("Scan QR / Request Access")}</button>
      </div>

      {loading ? (
        <LoadingSkeleton />
      ) : (
        <>
          {/* TAB 1: MY QR CODE */}
          {activeTab === "my-qr" && (
            <div className="grid gap-6 xl:grid-cols-[400px_minmax(0,1fr)]">
              {/* QR Display Card */}
              <Card className="text-center p-7">
                <Badge className="mb-2">{tr("ACTIVE ACCESS TOKEN")}</Badge>
                <h2 className="text-lg font-black text-ink dark:text-white">{tr("Your Personal CareCircle QR")}</h2>
                <p className="mt-1 text-xs text-muted">{tr("Share with your spouse, family member, or trusted caregiver")}</p>

                {/* QR Code Container */}
                <div className="mx-auto my-6 flex h-60 w-60 items-center justify-center rounded-3xl border-2 border-dashed border-lavender-300 bg-white p-4 shadow-soft dark:border-white/20 dark:bg-white">
                  {qrImageDataUrl ? (
                    <img src={qrImageDataUrl} alt={tr("CareCircle QR Code")} className="h-full w-full rounded-2xl" />
                  ) : (
                    <p className="px-4 text-xs text-muted">{qrError || tr("Preparing secure QR code locally…")}</p>
                  )}
                </div>
                {qrError && <p role="alert" className="mb-3 text-xs font-semibold text-rose-600">{qrError}</p>}

                <div className="flex items-center justify-center gap-2">
                  <Button variant="secondary" className="text-xs" onClick={copyLink}>
                    {copied ? <Check className="mr-1.5 h-3.5 w-3.5 text-emerald-600" /> : <Copy className="mr-1.5 h-3.5 w-3.5" />}
                    {copied ? tr("Link Copied") : tr("Copy Secure Link")}
                  </Button>
                  <Button variant="secondary" className="text-xs" disabled={!qrImageDataUrl} onClick={printQRCard}>
                    <Download className="mr-1.5 h-3.5 w-3.5" />{" "}{tr("Print / Save")}</Button>
                  <Button className="text-xs" disabled={generating} onClick={handleRotateQR} title={tr("Rotate token")}>
                    <RefreshCw className={`h-3.5 w-3.5 ${generating ? "animate-spin" : ""}`} />
                  </Button>
                </div>
              </Card>

              {/* Privacy Principles and Granular Consent Config */}
              <div className="space-y-6">
                <Card>
                  <SectionHeader
                    title={tr("TrustVault Privacy & Security Principles")}
                    subtitle={tr("Engineered for data minimization, maternal dignity, and consent")}
                  />
                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="rounded-2xl border border-lavender-200/80 bg-lavender-50/70 p-4 dark:border-white/10 dark:bg-white/5">
                      <div className="flex items-center gap-2 text-primary font-black text-sm">
                        <Lock className="h-4 w-4" />
                        <span>{tr("Zero Medical Data in QR")}</span>
                      </div>
                      <p className="mt-2 text-xs leading-5 text-muted dark:text-white/60">{tr("The QR code contains only an opaque, expiring access-request token. No symptoms, names, or diagnoses are encoded.")}</p>
                    </div>

                    <div className="rounded-2xl border border-lavender-200/80 bg-lavender-50/70 p-4 dark:border-white/10 dark:bg-white/5">
                      <div className="flex items-center gap-2 text-emerald-600 font-black text-sm">
                        <UserCheck className="h-4 w-4" />
                        <span>{tr("Explicit Maternal Approval")}</span>
                      </div>
                      <p className="mt-2 text-xs leading-5 text-muted dark:text-white/60">{tr("Scanning does NOT reveal data immediately. It submits a pending request that appears on your dashboard, requiring your explicit consent.")}</p>
                    </div>

                    <div className="rounded-2xl border border-lavender-200/80 bg-lavender-50/70 p-4 dark:border-white/10 dark:bg-white/5">
                      <div className="flex items-center gap-2 text-amber-600 font-black text-sm">
                        <ShieldCheck className="h-4 w-4" />
                        <span>{tr("Instant Revocation")}</span>
                      </div>
                      <p className="mt-2 text-xs leading-5 text-muted dark:text-white/60">{tr("You can revoke caregiver or healthcare-worker access at any time with one tap. Access is terminated immediately across all sessions.")}</p>
                    </div>

                    <div className="rounded-2xl border border-lavender-200/80 bg-lavender-50/70 p-4 dark:border-white/10 dark:bg-white/5">
                      <div className="flex items-center gap-2 text-indigo-600 font-black text-sm">
                        <RefreshCw className="h-4 w-4" />
                        <span>{tr("Auto-Expiring Tokens")}</span>
                      </div>
                      <p className="mt-2 text-xs leading-5 text-muted dark:text-white/60">{tr("QR tokens expire automatically after 30 days or whenever rotated, preventing stale physical prints from being exploited.")}</p>
                    </div>
                  </div>
                </Card>

                {/* Sharing scopes: saved on approved connections and loaded on open */}
                <Card>
                  <SectionHeader title={tr("Configured Information Scope")} subtitle={t.careCircle.scopesSubtitle} />
                  {activeConnections.length === 0 ? (
                    <p className="-mt-1 mb-3 text-xs font-semibold text-muted">{t.careCircle.scopesNoneApproved}</p>
                  ) : null}
                  <div className="space-y-3" data-testid="carecircle-scopes">
                    {SCOPE_OPTIONS.map((option) => {
                      const state = scopeState(option.key);
                      const mixedId = `scope-mixed-${option.key}`;
                      return (
                        <label
                          key={option.key}
                          className="flex items-center justify-between gap-3 rounded-2xl border border-lavender-200 bg-lavender-50/70 p-4 dark:border-white/10 dark:bg-white/5"
                        >
                          <div>
                            <p className="text-sm font-black text-ink dark:text-white">{tr(option.title)}</p>
                            <p className="text-xs text-muted">{tr(option.text)}</p>
                            {state.mixed ? (
                              <p id={mixedId} className="mt-1 text-[11px] font-bold text-primary">
                                {t.careCircle.scopeMixed}
                              </p>
                            ) : null}
                          </div>
                          <ScopeCheckbox
                            checked={state.checked}
                            mixed={state.mixed}
                            disabled={scopeStatus === "saving"}
                            describedBy={state.mixed ? mixedId : undefined}
                            onChange={(value) => void handleScopeChange(option.key, value)}
                          />
                        </label>
                      );
                    })}
                  </div>
                  <p
                    role="status"
                    className={`mt-3 min-h-[1rem] text-xs font-bold ${scopeStatus === "error" ? "text-danger" : "text-muted"}`}
                  >
                    {scopeStatus === "saving"
                      ? t.careCircle.scopesSaving
                      : scopeStatus === "saved"
                        ? t.careCircle.scopesSaved
                        : scopeStatus === "error"
                          ? t.careCircle.scopesSaveError
                          : ""}
                  </p>
                </Card>
              </div>
            </div>
          )}

          {/* TAB 2: ACCESS REQUESTS */}
          {activeTab === "requests" && (
            <Card>
              <SectionHeader
                title={tr("Incoming Access Requests & Active Circles")}
                subtitle={tr("Review, approve, reject, or revoke caregiver and health worker connections")}
              />

              {requests.length === 0 ? (
                <EmptyState
                  title={tr("No Access Requests Yet")}
                  text={tr("When a family caregiver or doctor scans your CareCircle QR code, their connection request will appear here for your approval.")}
                />
              ) : (
                <div className="space-y-4">
                  {requests.map((req) => (
                    <div
                      key={req.id}
                      className="flex flex-col justify-between gap-4 rounded-2xl border border-lavender-200 bg-lavender-50/70 p-5 dark:border-white/10 dark:bg-white/5 sm:flex-row sm:items-center"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-black text-ink dark:text-white">{req.requester_name}</span>
                          <Badge>{tr(req.relationship_label)}</Badge>
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-xs font-bold capitalize ${
                              req.status === "approved"
                                ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200"
                                : req.status === "pending"
                                ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
                                : "bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-200"
                            }`}
                          >
                            {tr(req.status)}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-muted">{tr("{0} · Requested on {1}", req.requester_email, formatDate(req.requested_at))}</p>
                      </div>

                      <div className="flex items-center gap-2">
                        {req.status === "pending" && (
                          <>
                            <Button
                              className="h-9 px-4 text-xs bg-emerald-600 hover:bg-emerald-700"
                              onClick={() => void handleRespondRequest(req.id, "approve")}
                            >
                              <Check className="mr-1 h-3.5 w-3.5" />{" "}{tr("Approve Access")}</Button>
                            <Button
                              variant="secondary"
                              className="h-9 px-4 text-xs text-rose-600 hover:bg-rose-50"
                              onClick={() => void handleRespondRequest(req.id, "reject")}
                            >
                              <X className="mr-1 h-3.5 w-3.5" />{" "}{tr("Reject")}</Button>
                          </>
                        )}

                        {req.status === "approved" && (
                          <Button
                            variant="secondary"
                            className="h-9 px-4 text-xs text-rose-600 border-rose-200 hover:bg-rose-50"
                            onClick={() => void handleRevoke(req.id)}
                          >
                            <Trash2 className="mr-1.5 h-3.5 w-3.5" />{" "}{tr("Revoke Access")}</Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}

          {/* TAB 3: SIMULATE SCAN */}
          {activeTab === "simulate-scan" && (
            <Card className="max-w-xl mx-auto p-7">
              <SectionHeader
                title={tr("Scan QR / Enter Access Token")}
                subtitle={tr("Use this simulation interface if scanning from another device or testing connection workflows")}
              />

              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-black uppercase tracking-wider text-muted">{tr("Your Relationship")}</label>
                  <select
                    value={requestRole}
                    onChange={(e) => setRequestRole(e.target.value)}
                    className="mt-1.5 h-11 w-full rounded-2xl border border-lavender-200 bg-white/90 px-4 text-sm font-semibold text-ink outline-none dark:border-white/10 dark:bg-white/10 dark:text-white"
                  >
                    <option value="Husband">{tr("Husband")}</option>
                    <option value="Family Caregiver">{tr("Family Caregiver")}</option>
                    <option value="Mother / Mother-in-Law">{tr("Mother / Mother-in-Law")}</option>
                    <option value="Consulting Doctor">{tr("Consulting Doctor")}</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-black uppercase tracking-wider text-muted">{tr("QR Access Token")}</label>
                  <Input
                    placeholder={tr("Paste or enter token...")}
                    value={manualTokenInput}
                    onChange={(e) => setManualTokenInput(e.target.value)}
                    className="mt-1.5"
                  />
                  <button
                    type="button"
                    onClick={() => setManualTokenInput(token)}
                    className="mt-1 text-xs font-bold text-primary hover:underline"
                  >{tr("Fill current mother's token for demo testing")}</button>
                </div>

                {requestStatusMsg && (
                  <p className="rounded-xl bg-lavender-100 p-3 text-xs font-bold text-ink dark:bg-white/10 dark:text-white">
                    {requestStatusMsg}
                  </p>
                )}

                <Button className="w-full" onClick={() => void handleSimulateScan()}>{tr("Submit Access Request")}</Button>
              </div>
            </Card>
          )}
        </>
      )}
    </Page>
  );
}
