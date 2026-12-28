import { languageName } from "@/i18n/languages";
import { tr } from "@/i18n/tr";
import { useTr } from "@/i18n/useTr";
import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import {
  HeartHandshake,
  Mail,
  Phone,
  User,
  ShieldCheck,
  AlertCircle,
  CheckCircle2,
  Edit3,
  Save,
  X,
  ArrowRight,
  Link2,
} from "lucide-react";
import { api, Profile } from "@/lib/api";
import { Page } from "@/components/common/Page";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LoadingSkeleton } from "@/components/common/States";
import { useAuth } from "@/context/useAuth";

export function CaregiverProfile() {
  useTr();
  const { user } = useAuth();
  const navigate = useNavigate();

  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [editMode, setEditMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [saveError, setSaveError] = useState("");

  // Editable registration details
  const [name, setName] = useState(user?.name || "");
  const [phone, setPhone] = useState(user?.phone || "");
  const [relationshipLabel, setRelationshipLabel] = useState(user?.relationship_label || "Caregiver");

  useEffect(() => {
    let mounted = true;
    setLoading(true);

    api.profile()
      .then((p) => {
        if (!mounted) return;
        setProfile(p);
        if (p.name) setName(p.name);
        if (p.phone) setPhone(p.phone);
        if (p.relationship_label) setRelationshipLabel(p.relationship_label);
      })
      .catch((err) => {
        // Gracefully fall back to authenticated user session data
        console.warn("Could not fetch remote profile details, falling back to session data:", err);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [user]);

  async function handleSaveContactDetails(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;

    setSaving(true);
    setSaveSuccess(false);
    setSaveError("");

    try {
      const updated = await api.updateProfile({
        name: name.trim() || undefined,
        phone: phone.trim() || null,
        relationship_label: relationshipLabel.trim() || null,
      });

      setProfile(updated);
      if (updated.name) setName(updated.name);
      if (updated.phone) setPhone(updated.phone);
      if (updated.relationship_label) setRelationshipLabel(updated.relationship_label);
      setSaveSuccess(true);
      setEditMode(false);
    } catch (err) {
      setSaveError(err instanceof Error ? tr(err.message) : tr("Failed to update profile details"));
    } finally {
      setSaving(false);
    }
  }

  // Derive display values safely from profile or cached session user
  const displayName = name || profile?.name || user?.name || tr("Caregiver");
  const displayEmail = profile?.email || user?.email || tr("Not provided");
  const displayPhone = phone || profile?.phone || user?.phone || tr("Not provided");
  const caregiverId = profile?.caregiver_id || profile?.custom_id || user?.custom_id || tr("CRG-Pending");
  const preferredLanguage = user?.preferred_language || profile?.preferred_language || "English";
  const displayRelationship = tr(relationshipLabel || profile?.relationship_label || user?.relationship_label || "Caregiver");

  // Mother Connection details
  const linkedMother = profile?.linked_mother || (user?.assigned_mother_id ? { id: "", name: "", custom_id: user.assigned_mother_id } : null);
  const connectionStatus = profile?.caregiver_status || (linkedMother ? "pending" : "not_linked");
  const isApproved = connectionStatus === "approved" || connectionStatus === "active";
  const isPending = connectionStatus === "pending";
  const isRevoked = connectionStatus === "revoked";
  const isUnlinked = !linkedMother || connectionStatus === "not_linked";

  return (
    <Page title={tr("Profile")} subtitle={tr("Your account information and connection status.")}>
      <div className="relative z-0 space-y-6 pt-1 sm:pt-2">
        {/* Registration Details Card */}
        <Card className="overflow-hidden p-6 shadow-card transition sm:p-8">
          <div className="flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-4">
              <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-primary to-accent text-white shadow-glow">
                <HeartHandshake className="h-8 w-8" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="truncate text-xl font-black text-ink dark:text-white sm:text-2xl">
                    {displayName}
                  </h2>
                  <Badge className="bg-primary/10 text-primary border border-primary/20 dark:bg-primary/20 dark:text-lavender-300">{tr("Caregiver")}</Badge>
                  <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300 gap-1 inline-flex items-center">
                    <ShieldCheck className="h-3 w-3" />{" "}{tr("Verified Account")}</Badge>
                </div>
                <p className="mt-1 text-xs font-semibold text-muted dark:text-white/60">{tr("Caregiver ID:")}{" "}<span className="font-mono font-bold text-primary dark:text-lavender-300">{caregiverId}</span>{" "}{tr("· Language: {0}", languageName(preferredLanguage))}</p>
              </div>
            </div>

            {!editMode ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setEditMode(true);
                  setSaveSuccess(false);
                  setSaveError("");
                }}
                className="gap-1.5 self-start sm:self-center"
              >
                <Edit3 className="h-3.5 w-3.5" />{tr("Edit Contact Details")}</Button>
            ) : (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setEditMode(false);
                  setSaveError("");
                }}
                className="gap-1.5 self-start sm:self-center"
              >
                <X className="h-3.5 w-3.5" />{tr("Cancel")}</Button>
            )}
          </div>

          {saveSuccess && (
            <div className="mt-4 flex items-center gap-2 rounded-xl bg-emerald-50 p-3 text-xs font-bold text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0" />{tr("Contact details updated successfully!")}</div>
          )}

          {saveError && (
            <div className="mt-4 flex items-center gap-2 rounded-xl bg-rose-50 p-3 text-xs font-bold text-rose-700 dark:bg-rose-950/30 dark:text-rose-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              {saveError}
            </div>
          )}

          {loading ? (
            <div className="mt-6">
              <LoadingSkeleton />
            </div>
          ) : editMode ? (
            <form onSubmit={handleSaveContactDetails} className="mt-6 space-y-4 border-t border-lavender-100 pt-6 dark:border-white/10">
              <h3 className="text-xs font-bold uppercase tracking-wider text-muted dark:text-white/60">{tr("Edit Contact Information")}</h3>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-bold text-ink dark:text-white">{tr("Full Name")}</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={tr("e.g. Ramesh Rao")}
                    className="mt-1 w-full rounded-xl border border-lavender-200 bg-white p-2.5 text-xs outline-none focus:border-primary dark:border-white/10 dark:bg-white/10 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-ink dark:text-white">{tr("Contact Phone")}</label>
                  <input
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="e.g. +91 98765 43210"
                    className="mt-1 w-full rounded-xl border border-lavender-200 bg-white p-2.5 text-xs outline-none focus:border-primary dark:border-white/10 dark:bg-white/10 dark:text-white"
                  />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-bold text-ink dark:text-white">{tr("Relationship to Patient")}</label>
                  <select
                    value={relationshipLabel}
                    onChange={(e) => setRelationshipLabel(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-lavender-200 bg-white p-2.5 text-xs outline-none focus:border-primary dark:border-white/10 dark:bg-white/10 dark:text-white"
                  >
                    <option value="Caregiver">{tr("Caregiver")}</option>
                    <option value="Spouse / Partner">{tr("Spouse / Partner")}</option>
                    <option value="Parent">{tr("Parent")}</option>
                    <option value="Sibling">{tr("Sibling")}</option>
                    <option value="Family Member">{tr("Family Member")}</option>
                    <option value="Professional Caregiver">{tr("Professional Caregiver")}</option>
                    <option value="Other">{tr("Other")}</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <Button type="submit" disabled={saving} className="gap-1.5">
                  <Save className="h-3.5 w-3.5" />
                  {saving ? tr("Saving Changes...") : tr("Save Contact Details")}
                </Button>
              </div>
            </form>
          ) : (
            <div className="mt-6 border-t border-lavender-100 pt-6 dark:border-white/10">
              <h3 className="text-xs font-bold uppercase tracking-wider text-muted dark:text-white/60">{tr("Registered Account Details")}</h3>
              <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <div className="rounded-2xl border border-lavender-100 bg-surface/50 p-4 dark:border-white/5 dark:bg-white/5">
                  <div className="flex items-center gap-2 text-muted dark:text-white/60">
                    <User className="h-4 w-4 text-primary" />
                    <span className="text-xs font-semibold">{tr("Full Name")}</span>
                  </div>
                  <p className="mt-1 text-sm font-black text-ink dark:text-white">{displayName}</p>
                </div>

                <div className="rounded-2xl border border-lavender-100 bg-surface/50 p-4 dark:border-white/5 dark:bg-white/5">
                  <div className="flex items-center gap-2 text-muted dark:text-white/60">
                    <Mail className="h-4 w-4 text-primary" />
                    <span className="text-xs font-semibold">{tr("Registered Email")}</span>
                  </div>
                  <p className="mt-1 truncate text-sm font-black text-ink dark:text-white">{displayEmail}</p>
                </div>

                <div className="rounded-2xl border border-lavender-100 bg-surface/50 p-4 dark:border-white/5 dark:bg-white/5">
                  <div className="flex items-center gap-2 text-muted dark:text-white/60">
                    <Phone className="h-4 w-4 text-primary" />
                    <span className="text-xs font-semibold">{tr("Contact Phone")}</span>
                  </div>
                  <p className="mt-1 text-sm font-black text-ink dark:text-white">{displayPhone}</p>
                </div>

                <div className="rounded-2xl border border-lavender-100 bg-surface/50 p-4 dark:border-white/5 dark:bg-white/5">
                  <div className="flex items-center gap-2 text-muted dark:text-white/60">
                    <ShieldCheck className="h-4 w-4 text-primary" />
                    <span className="text-xs font-semibold">{tr("Account Role")}</span>
                  </div>
                  <p className="mt-1 text-sm font-black capitalize text-ink dark:text-white">{tr("Caregiver")}</p>
                </div>

                <div className="rounded-2xl border border-lavender-100 bg-surface/50 p-4 dark:border-white/5 dark:bg-white/5">
                  <div className="flex items-center gap-2 text-muted dark:text-white/60">
                    <User className="h-4 w-4 text-primary" />
                    <span className="text-xs font-semibold">{tr("Caregiver ID")}</span>
                  </div>
                  <p className="mt-1 font-mono text-sm font-black text-primary dark:text-lavender-200">{caregiverId}</p>
                </div>

                <div className="rounded-2xl border border-lavender-100 bg-surface/50 p-4 dark:border-white/5 dark:bg-white/5">
                  <div className="flex items-center gap-2 text-muted dark:text-white/60">
                    <HeartHandshake className="h-4 w-4 text-primary" />
                    <span className="text-xs font-semibold">{tr("Relationship to Patient")}</span>
                  </div>
                  <p className="mt-1 text-sm font-black text-ink dark:text-white">{displayRelationship}</p>
                </div>
              </div>
            </div>
          )}
        </Card>

        {/* Compact Mother Connection Section */}
        <Card className="overflow-hidden p-6 shadow-card sm:p-8">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex items-center gap-2">
                <Link2 className="h-5 w-5 text-primary" />
                <h3 className="text-lg font-black text-ink dark:text-white">{tr("Mother Connection")}</h3>
              </div>
              <p className="mt-1 text-xs text-muted dark:text-white/60">{tr("Maternal profile connection and CareCircle access status")}</p>
            </div>

            {/* Status Badge */}
            <div>
              {isApproved && (
                <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300 gap-1 inline-flex items-center">
                  <CheckCircle2 className="h-3.5 w-3.5" />{" "}{tr("Approved by Patient")}</Badge>
              )}
              {isPending && (
                <Badge className="bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300 gap-1 inline-flex items-center">
                  <AlertCircle className="h-3.5 w-3.5" />{" "}{tr("Pending Patient Consent")}</Badge>
              )}
              {isRevoked && (
                <Badge className="bg-rose-100 text-rose-800 dark:bg-rose-950/40 dark:text-rose-300 gap-1 inline-flex items-center">
                  <AlertCircle className="h-3.5 w-3.5" />{" "}{tr("Consent Revoked")}</Badge>
              )}
              {isUnlinked && (
                <Badge className="bg-lavender-100 text-muted dark:bg-white/10 dark:text-white/70">{tr("Not Linked")}</Badge>
              )}
            </div>
          </div>

          <div className="mt-6 border-t border-lavender-100 pt-6 dark:border-white/10">
            {isApproved && linkedMother && (
              <div className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-2xl border border-emerald-100 bg-emerald-50/50 p-4 dark:border-emerald-900/30 dark:bg-emerald-950/20">
                    <span className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">{tr("Linked Patient")}</span>
                    <p className="mt-1 text-sm font-black text-ink dark:text-white">
                      {linkedMother.name || tr("Authorized Patient")}
                    </p>
                  </div>

                  <div className="rounded-2xl border border-emerald-100 bg-emerald-50/50 p-4 dark:border-emerald-900/30 dark:bg-emerald-950/20">
                    <span className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">{tr("Patient ID")}</span>
                    <p className="mt-1 font-mono text-sm font-black text-primary dark:text-lavender-200">
                      {linkedMother.custom_id || tr("MTH")}
                    </p>
                  </div>

                  <div className="rounded-2xl border border-emerald-100 bg-emerald-50/50 p-4 dark:border-emerald-900/30 dark:bg-emerald-950/20">
                    <span className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">{tr("Relationship")}</span>
                    <p className="mt-1 text-sm font-black text-ink dark:text-white">
                      {displayRelationship}
                    </p>
                  </div>

                  <div className="rounded-2xl border border-emerald-100 bg-emerald-50/50 p-4 dark:border-emerald-900/30 dark:bg-emerald-950/20">
                    <span className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">{tr("CareCircle Access")}</span>
                    <p className="mt-1 text-sm font-black text-emerald-700 dark:text-emerald-300">{tr("Authorized Companion")}</p>
                  </div>
                </div>

                <div className="flex flex-col items-start justify-between gap-3 rounded-2xl bg-lavender-50/60 p-4 text-xs text-muted dark:bg-white/5 dark:text-white/60 sm:flex-row sm:items-center">
                  <p>{tr("You have active CareCircle companion authorization to support this mother's maternal health journey.")}</p>
                  <Button
                    size="sm"
                    onClick={() => navigate("/caregiver")}
                    className="gap-1.5 shrink-0"
                  >{tr("Open Dashboard")}<ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            )}

            {isPending && linkedMother && (
              <div className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="rounded-2xl border border-amber-100 bg-amber-50/50 p-4 dark:border-amber-900/30 dark:bg-amber-950/20">
                    <span className="text-xs font-semibold text-amber-800 dark:text-amber-300">{tr("Requested Patient ID")}</span>
                    <p className="mt-1 font-mono text-sm font-black text-ink dark:text-white">
                      {linkedMother.custom_id || user?.assigned_mother_id || tr("MTH-Pending")}
                      {linkedMother.name ? ` (${linkedMother.name})` : ""}
                    </p>
                  </div>

                  <div className="rounded-2xl border border-amber-100 bg-amber-50/50 p-4 dark:border-amber-900/30 dark:bg-amber-950/20">
                    <span className="text-xs font-semibold text-amber-800 dark:text-amber-300">{tr("Connection Status")}</span>
                    <p className="mt-1 text-sm font-black text-amber-700 dark:text-amber-300">{tr("Awaiting Patient Consent")}</p>
                  </div>
                </div>

                <div className="rounded-2xl bg-amber-50/60 p-4 text-xs text-amber-900 dark:bg-amber-950/20 dark:text-amber-200">
                  <p>{tr("Your connection request has been registered. Once the mother approves your CareCircle companion request in her portal, you will be able to access authorized updates.")}</p>
                </div>
              </div>
            )}

            {isRevoked && (
              <div className="space-y-4">
                <div className="rounded-2xl border border-rose-100 bg-rose-50/50 p-4 dark:border-rose-900/30 dark:bg-rose-950/20">
                  <span className="text-xs font-semibold text-rose-800 dark:text-rose-300">{tr("Consent Status")}</span>
                  <p className="mt-1 text-sm font-black text-rose-700 dark:text-rose-300">{tr("Access Revoked by Patient")}</p>
                  <p className="mt-2 text-xs leading-relaxed text-muted dark:text-white/60">{tr("Access to this mother's health profile was revoked by the patient. If this was unintended, request a new CareCircle QR code or link from the mother.")}</p>
                </div>

                <div className="flex justify-start">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => navigate("/caregiver?tab=connect")}
                    className="gap-1.5"
                  >
                    <Link2 className="h-3.5 w-3.5" />{tr("Connect via CareCircle")}</Button>
                </div>
              </div>
            )}

            {isUnlinked && (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-lavender-200 p-8 text-center dark:border-white/10">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-lavender-100 text-primary dark:bg-white/10 dark:text-lavender-300">
                  <HeartHandshake className="h-6 w-6" />
                </div>
                <h4 className="mt-3 text-sm font-black text-ink dark:text-white">{tr("No Mother Linked Yet")}</h4>
                <p className="mt-1 max-w-md text-xs leading-relaxed text-muted dark:text-white/60">{tr("You are not currently linked to any mother's profile. Connect with an expectant or new mother using her CareCircle QR code or Patient ID to access companion features and provide personalized care support.")}</p>
                <Button
                  size="sm"
                  onClick={() => navigate("/caregiver?tab=connect")}
                  className="mt-4 gap-1.5"
                >
                  <Link2 className="h-3.5 w-3.5" />{tr("Connect via CareCircle")}</Button>
              </div>
            )}
          </div>
        </Card>
      </div>
    </Page>
  );
}
