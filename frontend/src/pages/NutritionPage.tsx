import { msg, tr } from "@/i18n/tr";
import { useTr } from "@/i18n/useTr";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Apple,
  BookOpen,
  Check,
  ClipboardList,
  Droplets,
  Heart,
  Plus,
  Save,
  ShieldCheck,
  Sparkles,
  Utensils,
  X,
} from "lucide-react";
import { api, CareCircleConnectionItem, CaregiverNutritionData, DoctorNutritionData, HealthMythItem, NutritionGuidelineCategory, NutritionCarePlan, NutritionDraftPayload, NutritionMeal, NutritionPreferences, NutritionSuggestion } from "@/lib/api";
import { formatDate, formatDateTime } from "@/lib/locale";
import { useAuth } from "@/context/useAuth";
import { useLanguage } from "@/context/useLanguage";
import { Page } from "@/components/common/Page";
import { EmptyState, LoadingSkeleton } from "@/components/common/States";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";

type MotherHydration = { cups: number; target_cups: number; percent: number };
type MealEditor = {
  name: string;
  meal_type: string;
  ingredients: string;
  serving_size: string;
  preparation_instructions: string;
  preparation_minutes: string;
  substitutions: string;
  nutrition_facts: string;
  nutrition_source: string;
};

const EMPTY_MEAL: MealEditor = {
  name: "",
  meal_type: "breakfast",
  ingredients: "",
  serving_size: "",
  preparation_instructions: "",
  preparation_minutes: "",
  substitutions: "",
  nutrition_facts: "",
  nutrition_source: "",
};

const EMPTY_PREFERENCES: NutritionPreferences = {
  dietary_preferences: [],
  dietary_restrictions: [],
  allergies: [],
  breastfeeding: null,
};

function splitLines(value: string) {
  return value.split(/\r?\n/).map((part) => part.trim()).filter(Boolean);
}

function splitCommaList(value: string) {
  return value.split(",").map((part) => part.trim()).filter(Boolean);
}

function listText(values: string[]) {
  return values.join(", ");
}

function sourceLabel(source: NutritionCarePlan["source"]) {
  if (source === "doctor_reviewed") return tr("Doctor-reviewed");
  if (source === "ai_generated") return tr("AI-generated suggestion — not doctor-reviewed");
  if (source === "doctor_authored") return tr("Doctor-authored draft — not active");
  return tr("General educational guidance");
}

function RecommendationBadge({ kind }: { kind: "doctor" | "ai" }) {
  useTr();
  if (kind === "doctor") {
    return (
      <span
        className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-800 dark:border-emerald-700/40 dark:bg-emerald-950/40 dark:text-emerald-200"
        title={tr("Reviewed or authored by a clinician")}
      >
        <ShieldCheck className="h-3.5 w-3.5" />{tr("Doctor Recommended")}</span>
    );
  }
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-primary/25 bg-primary/10 px-2.5 py-1 text-[11px] font-bold text-primary dark:border-primary/40 dark:bg-primary/20 dark:text-lavender-100"
      title={tr("Chosen from our food list to match what you have recorded")}
    >
      <Sparkles className="h-3.5 w-3.5" />{tr("Suggested for you")}</span>
  );
}

function formatContextTag(tag: string) {
  const normalized = tag.trim().toLowerCase();
  const labels: Record<string, string> = {
    pcos: msg("PCOS friendly"),
    ppd: msg("Mood & recovery"),
    general: msg("General"),
    pregnancy: msg("Pregnancy"),
    postpartum: msg("Postpartum"),
    pcos_screening: msg("PCOS screening"),
    ppd_screening: msg("PPD screening"),
    breastfeeding: msg("Breastfeeding"),
    trimester_1: msg("1st Trimester"),
    trimester_2: msg("2nd Trimester"),
    trimester_3: msg("3rd Trimester"),
  };
  return tr(labels[normalized] ?? tag.replace(/_/g, " "));
}

export function NutritionPage() {
  const { user } = useAuth();
  const { t } = useLanguage();

  if (user?.role === "caregiver") return <CaregiverNutritionPage />;
  if (user?.role === "doctor" || user?.role === "admin") return <DoctorNutritionPage />;
  if (user?.role === "mother") return <MotherNutritionPage />;

  return (
    <Page title={t.nutrition.title} subtitle={t.nutrition.subtitle}>
      <EmptyState title={tr("Nutrition unavailable")} text={tr("This account role cannot access nutrition information.")} />
    </Page>
  );
}

function MotherNutritionPage() {
  const { t } = useLanguage();
  const [data, setData] = useState<Awaited<ReturnType<typeof api.myNutrition>> | null>(null);
  const [hydration, setHydration] = useState<MotherHydration | null>(null);
  const [myths, setMyths] = useState<Awaited<ReturnType<typeof api.healthMyths>>>([]);
  const [loading, setLoading] = useState(true);
  const [savingPreferences, setSavingPreferences] = useState(false);
  const [updatingWater, setUpdatingWater] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showPreferences, setShowPreferences] = useState(false);
  const [preferences, setPreferences] = useState<NutritionPreferences>(EMPTY_PREFERENCES);
  const [activeTab, setActiveTab] = useState<"today" | "hydration" | "myths">("today");
  const [selectedEducation, setSelectedEducation] = useState<HealthMythItem | null>(null);

  async function loadNutrition() {
    setLoading(true);
    setError("");
    try {
      const [nutrition, water, healthMyths] = await Promise.all([
        api.myNutrition(),
        api.hydration(),
        api.healthMyths(),
      ]);
      setData(nutrition);
      setHydration(water);
      setMyths(healthMyths);
      setPreferences(nutrition.preferences);
    } catch (reason) {
      setError(reason instanceof Error ? tr(reason.message) : tr("Nutrition information could not be loaded."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadNutrition();
  }, []);

  async function savePreferences(event: FormEvent) {
    event.preventDefault();
    setSavingPreferences(true);
    setNotice("");
    setError("");
    try {
      const saved = await api.updateNutritionPreferences(preferences);
      setPreferences(saved);
      await loadNutrition();
      setNotice(tr("Your nutrition preferences were saved."));
    } catch (reason) {
      setError(reason instanceof Error ? tr(reason.message) : tr("Preferences could not be saved."));
    } finally {
      setSavingPreferences(false);
    }
  }

  async function updateSuggestion(suggestion: NutritionSuggestion, completed: boolean, saved: boolean) {
    setError("");
    try {
      const result = await api.updateNutritionInteraction(suggestion.key, completed, saved);
      setData((current) => current ? {
        ...current,
        interactions: { ...current.interactions, [result.recommendation_key]: { completed: result.completed, saved: result.saved } },
      } : current);
    } catch (reason) {
      setError(reason instanceof Error ? tr(reason.message) : tr("Your nutrition action could not be saved."));
    }
  }

  async function addWater() {
    if (!hydration) return;
    setUpdatingWater(true);
    setError("");
    try {
      setHydration(await api.updateHydration(hydration.cups + 1, hydration.target_cups));
    } catch (reason) {
      setError(reason instanceof Error ? tr(reason.message) : tr("Hydration could not be saved."));
    } finally {
      setUpdatingWater(false);
    }
  }

  async function resetWater() {
    if (!hydration) return;
    setUpdatingWater(true);
    setError("");
    try {
      setHydration(await api.updateHydration(0, hydration.target_cups));
    } catch (reason) {
      setError(reason instanceof Error ? tr(reason.message) : tr("Hydration could not be reset."));
    } finally {
      setUpdatingWater(false);
    }
  }

  if (loading) return <LoadingSkeleton />;

  const contextLabels = data ? [
    ...(data.context.pregnancy_stage ? [tr("Recorded stage: {0}", data.context.pregnancy_stage)] : []),
    ...(data.context.postpartum ? [tr("Postpartum recovery context recorded")] : []),
    ...(data.context.breastfeeding === true ? [tr("Breastfeeding recorded")] : []),
    ...(data.context.pcos_screening_recorded ? [tr("PCOS screening recorded")] : []),
    ...(data.context.ppd_screening_recorded ? [tr("PPD screening recorded")] : []),
  ] : [];

  return (
    <Page title={t.nutrition.title} subtitle={tr("Simple food and drink ideas for today, informed only by information you have recorded.")}>
      {error && <p role="alert" className="mb-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-800 dark:bg-rose-950/30 dark:text-rose-200">{error}</p>}
      {notice && <p role="status" className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200">{notice}</p>}
      <div className="mb-5 flex flex-wrap gap-2 border-b border-lavender-200 pb-3 dark:border-white/10">
        {([
          ["today", tr("Today's food ideas")],
          ["hydration", tr("Hydration")],
          ["myths", tr("Nutrition education")],
        ] as const).map(([tab, label]) => (
          <button key={tab} type="button" onClick={() => setActiveTab(tab)} className={`rounded-2xl px-4 py-2.5 text-sm font-black ${activeTab === tab ? "bg-primary text-white shadow-glow" : "bg-white text-ink dark:bg-white/10 dark:text-white"}`}>
            {label}
          </button>
        ))}
      </div>

      {activeTab === "today" && data && (
        <div className="space-y-5">
          <Card className="border-lavender-200 bg-lavender-50/70 dark:border-white/10 dark:bg-white/5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-black text-ink dark:text-white">{tr("Your recorded nutrition context")}</h2>
                <div className="mt-2 flex flex-wrap gap-2">
                  {contextLabels.length ? contextLabels.map((label) => <Badge key={label}>{label}</Badge>) : <span className="text-sm text-muted">{tr("No pregnancy, postpartum, or screening context is recorded. These are general ideas.")}</span>}
                </div>
              </div>
              <Button type="button" variant="secondary" onClick={() => setShowPreferences((visible) => !visible)}>
                {showPreferences ? tr("Close preferences") : tr("Dietary preferences")}
              </Button>
            </div>
            {data.context.ppd_screening_recorded && (
              <p className="mt-3 text-xs text-muted">{tr("Food ideas are not treatment for postpartum depression; continue to use professional mental-health support when needed.")}</p>
            )}
            <ul className="mt-3 space-y-1 text-xs leading-5 text-muted">{data.context_guidance.map((item) => <li key={item}>• {tr(item)}</li>)}</ul>
            {showPreferences && (
              <form className="mt-4 grid gap-3 border-t border-lavender-200 pt-4 dark:border-white/10 md:grid-cols-2" onSubmit={(event) => void savePreferences(event)}>
                <label className="text-xs font-bold text-muted">{tr("Food preferences (comma-separated)")}<Input className="mt-1" value={listText(preferences.dietary_preferences)} onChange={(event) => setPreferences({ ...preferences, dietary_preferences: splitCommaList(event.target.value) })} /></label>
                <label className="text-xs font-bold text-muted">{tr("Dietary restrictions")}<Input className="mt-1" value={listText(preferences.dietary_restrictions)} onChange={(event) => setPreferences({ ...preferences, dietary_restrictions: splitCommaList(event.target.value) })} /></label>
                <label className="text-xs font-bold text-muted">{tr("Allergies")}<Input className="mt-1" value={listText(preferences.allergies)} onChange={(event) => setPreferences({ ...preferences, allergies: splitCommaList(event.target.value) })} /></label>
                <label className="text-xs font-bold text-muted">{tr("Breastfeeding status")}<select className="mt-1 h-11 w-full rounded-2xl border border-lavender-200 bg-white px-3 text-sm text-ink dark:border-white/10 dark:bg-[#271b30] dark:text-white" value={preferences.breastfeeding === null ? "" : String(preferences.breastfeeding)} onChange={(event) => setPreferences({ ...preferences, breastfeeding: event.target.value === "" ? null : event.target.value === "true" })}>
                    <option value="">{tr(("Not recorded"))}</option><option value="true">{tr("Yes")}</option><option value="false">{tr("No")}</option>
                  </select>
                </label>
                <Button className="md:col-span-2 md:justify-self-start" type="submit" disabled={savingPreferences}><Save className="mr-2 h-4 w-4" />{savingPreferences ? tr("Saving…") : tr("Save preferences")}</Button>
              </form>
            )}
          </Card>

          {data.active_plan && (
            <Card className="border-emerald-200 bg-emerald-50/40 dark:border-emerald-900/30 dark:bg-emerald-950/10">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-black text-ink dark:text-white">{tr("Your active nutrition plan: {0}", data.active_plan.title)}</h2>
                <div className="flex flex-wrap items-center gap-2">
                  <RecommendationBadge
                    kind={
                      data.active_plan.source === "doctor_reviewed" || data.active_plan.source === "doctor_authored"
                        ? "doctor"
                        : "ai"
                    }
                  />
                  <Badge>{tr(sourceLabel(data.active_plan.source))}</Badge>
                </div>
              </div>
              <p className="mt-1 text-xs text-muted">{tr("Version {0}{1}", data.active_plan.version, data.active_plan.reviewed_at ? tr(" · Reviewed {0}", formatDate(data.active_plan.reviewed_at)) : "")}</p>
              <div className="mt-4 grid gap-3 md:grid-cols-2">
                {data.active_plan.meals.map((meal, index) => (
                  <MealCard
                    key={`${meal.name}-${index}`}
                    meal={meal}
                    simple
                    recommendationBadge={
                      data.active_plan?.source === "doctor_reviewed" || data.active_plan?.source === "doctor_authored"
                        ? "doctor"
                        : "ai"
                    }
                  />
                ))}
              </div>
              {data.active_plan.preparation_guidance && <p className="mt-3 text-sm text-muted">{tr(data.active_plan.preparation_guidance)}</p>}
              {data.active_plan.clinician_note && <p className="mt-3 rounded-xl bg-white/70 p-3 text-sm text-ink dark:bg-white/5 dark:text-white">{data.active_plan.clinician_note}</p>}
            </Card>
          )}

          <section>
            <div className="mb-3 flex items-center gap-2"><Utensils className="h-5 w-5 text-primary" /><h2 className="text-lg font-black text-ink dark:text-white">{tr("Today’s food and drink ideas")}</h2></div>
            {data.suggestions.length ? (
              <div className="grid gap-4 md:grid-cols-2">
                {data.suggestions.map((suggestion) => {
                  const interaction = data.interactions[suggestion.key] ?? { completed: false, saved: false };
                  return (
                    <Card key={suggestion.key}>
                      <div className="flex items-start gap-3">
                        <span className="rounded-xl bg-lavender-100 p-2 text-primary dark:bg-white/10"><Apple className="h-5 w-5" /></span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge className="capitalize">{tr(suggestion.meal_type)}</Badge>
                              {suggestion.contexts.slice(0, 2).map((ctx) => (
                                <Badge key={ctx} variant="outline">{formatContextTag(ctx)}</Badge>
                              ))}
                              {interaction.completed && <Badge>{tr("Completed")}</Badge>}
                            </div>
                            <RecommendationBadge kind="ai" />
                          </div>
                          <h3 className="mt-2 font-black text-ink dark:text-white">{tr(suggestion.name)}</h3>
                          <p className="mt-1 text-sm text-muted">{tr(suggestion.reason)}</p>
                          <p className="mt-2 text-xs font-semibold text-primary">{tr("Suggested portion: {0}", suggestion.portion)}</p>
                          <details className="mt-3 text-xs text-muted">
                            <summary className="cursor-pointer font-bold">{tr("View simple preparation")}</summary>
                            <p className="mt-2">{tr("Ingredients: {0}", suggestion.ingredients.map((item) => tr(item)).join(", "))}</p>
                            <ol className="mt-1 list-inside list-decimal">{suggestion.preparation_instructions.map((step) => <li key={step}>{tr(step)}</li>)}</ol>
                            <p className="mt-1">{tr("Substitutions: {0}", suggestion.substitutions.join(" "))}</p>
                          </details>
                          <div className="mt-4 flex flex-wrap gap-2">
                            <Button type="button" size="sm" variant={interaction.completed ? "secondary" : "primary"} onClick={() => void updateSuggestion(suggestion, !interaction.completed, interaction.saved)}>
                              <Check className="mr-1 h-4 w-4" />{interaction.completed ? tr("Undo completed") : tr("Mark completed")}
                            </Button>
                            <Button type="button" size="sm" variant="secondary" onClick={() => void updateSuggestion(suggestion, interaction.completed, !interaction.saved)}>
                              <Heart className={`mr-1 h-4 w-4 ${interaction.saved ? "fill-current" : ""}`} />{interaction.saved ? tr("Saved") : tr("Save idea")}
                            </Button>
                          </div>
                        </div>
                      </div>
                    </Card>
                  );
                })}
              </div>
            ) : <EmptyState title={tr("No suggestions match these restrictions")} text={tr("Review your saved allergies and restrictions, or ask a qualified dietitian for suitable options.")} />}
          </section>
          <p className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs leading-5 text-amber-900 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-100">{tr(data.disclaimer)}</p>
        </div>
      )}

      {activeTab === "hydration" && hydration && (
        <Card className="mx-auto max-w-2xl text-center">
          <Droplets className="mx-auto h-10 w-10 text-sky-600" />
          <h2 className="mt-3 text-xl font-black text-ink dark:text-white">{tr("Your hydration log")}</h2>
          <p className="mt-1 text-sm text-muted">{tr("Track what you drink; follow any fluid guidance from your clinician.")}</p>
          <div className="my-5 flex justify-between text-sm font-bold"><span>{tr("{0} / {1} cups logged", hydration.cups, hydration.target_cups)}</span><span>{hydration.percent}%</span></div>
          <Progress value={hydration.percent} className="h-3" />
          <div className="mt-5 flex justify-center gap-3">
            <Button type="button" disabled={updatingWater} onClick={() => void addWater()}><Plus className="mr-2 h-4 w-4" />{tr("Log a cup")}</Button>
            <Button type="button" variant="secondary" disabled={updatingWater} onClick={() => void resetWater()}>{tr("Reset today")}</Button>
          </div>
        </Card>
      )}

      {activeTab === "myths" && (
        <div className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            {myths.map((myth) => (
              <Card
                key={myth.id}
                className="flex flex-col justify-between transition hover:border-primary/40 hover:shadow-card"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <Badge>{tr(myth.category)}</Badge>
                    <BookOpen className="h-4 w-4 text-primary" />
                  </div>
                  <h3 className="mt-2 font-black text-ink dark:text-white">{tr(myth.myth)}</h3>
                  <p className="mt-2 line-clamp-3 text-sm text-muted">{tr(myth.fact)}</p>
                </div>
                <div className="mt-4 flex items-center justify-between gap-2 border-t border-lavender-100 pt-3 dark:border-white/10">
                  <span className="text-[11px] font-bold text-muted">{tr(myth.verification_source)}</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => setSelectedEducation(myth)}
                  >{tr("Read article")}</Button>
                </div>
              </Card>
            ))}
          </div>

          {selectedEducation ? (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="nutrition-education-title"
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
              onClick={() => setSelectedEducation(null)}
            >
              <div
                className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-lavender-200 bg-white p-6 shadow-2xl dark:border-white/15 dark:bg-[#1e1526]"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Badge>{tr(selectedEducation.category)}</Badge>
                    <span className="text-xs font-bold text-primary">{tr("Evidence-Based Guidance")}</span>
                  </div>
                  <button
                    type="button"
                    aria-label={tr("Close article")}
                    onClick={() => setSelectedEducation(null)}
                    className="rounded-xl p-1.5 text-muted hover:bg-lavender-100 hover:text-ink dark:hover:bg-white/10 dark:hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <h2
                  id="nutrition-education-title"
                  className="mt-3 text-xl font-black leading-snug text-ink dark:text-white"
                >
                  {tr(selectedEducation.myth)}
                </h2>

                <div className="mt-4 space-y-4 text-sm leading-relaxed text-ink/90 dark:text-white/85">
                  <div className="rounded-2xl border border-lavender-200 bg-lavender-50/60 p-4 dark:border-white/10 dark:bg-white/5">
                    <p className="text-xs font-black uppercase tracking-wider text-primary">{tr("Clinical Evidence & Facts")}</p>
                    <p className="mt-1.5">{tr(selectedEducation.fact)}</p>
                  </div>

                  <div>
                    <p className="text-xs font-black uppercase tracking-wider text-muted">{tr("Practical Everyday Takeaways")}</p>
                    <ul className="mt-2 list-inside list-disc space-y-1.5 text-muted dark:text-white/75">
                      <li>{tr("Discuss dietary changes, iron or folate supplements, and fluid goals with your obstetrician or dietitian.")}</li>
                      <li>{tr("Pair balanced complex carbohydrates, protein, healthy fats, and micronutrient-rich foods rather than relying on restrictive trends.")}</li>
                      <li>{tr("Stop and check with a clinician before taking herbal remedies or unverified traditional supplements during pregnancy or lactation.")}</li>
                    </ul>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-lavender-100 pt-4 dark:border-white/10">
                    <p className="text-xs font-bold text-primary">{tr("Verified Source: {0}", selectedEducation.verification_source)}</p>
                    <Button type="button" size="sm" onClick={() => setSelectedEducation(null)}>{tr("Close article")}</Button>
                  </div>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      )}
    </Page>
  );
}

function MealCard({
  meal,
  simple = false,
  recommendationBadge,
}: {
  meal: NutritionMeal;
  simple?: boolean;
  recommendationBadge?: "doctor" | "ai";
}) {
  useTr();
  return (
    <Card className="border-lavender-200/70 dark:border-white/10">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2"><Badge className="capitalize">{tr(meal.meal_type)}</Badge><h3 className="font-black text-ink dark:text-white">{tr(meal.name)}</h3></div>
        {recommendationBadge ? <RecommendationBadge kind={recommendationBadge} /> : null}
      </div>
      {meal.serving_size && <p className="mt-2 text-xs font-semibold text-primary">{tr("Serving: {0}", meal.serving_size)}</p>}
      <p className="mt-3 text-xs font-black uppercase text-muted">{tr("Ingredients")}</p>
      <ul className="mt-1 list-inside list-disc text-sm text-muted">{meal.ingredients.map((ingredient) => <li key={ingredient}>{tr(ingredient)}</li>)}</ul>
      {!simple && (
        <>
          <p className="mt-3 text-xs font-black uppercase text-muted">{tr("Preparation")}</p>
          <ol className="mt-1 list-inside list-decimal text-sm text-muted">{meal.preparation_instructions.map((step) => <li key={step}>{tr(step)}</li>)}</ol>
          {meal.preparation_minutes !== null && <p className="mt-2 text-xs text-muted">{tr("Approx. {0} minutes", meal.preparation_minutes)}</p>}
          {meal.substitutions.length > 0 && <p className="mt-2 text-xs text-muted">{tr("Possible substitutions: {0}", meal.substitutions.map((item) => tr(item)).join("; "))}</p>}
        </>
      )}
      {meal.nutrition_facts.length > 0 && <div className="mt-3 rounded-xl bg-lavender-50 p-3 text-xs text-ink dark:bg-white/5 dark:text-white"><p className="font-bold">{tr("Clinician-entered nutrition information")}</p><p>{meal.nutrition_facts.join("; ")}</p><p className="mt-1 text-muted">{tr("Recorded source (not independently verified): {0}", meal.nutrition_source)}</p></div>}
      {meal.nutrition_facts.length === 0 && <p className="mt-3 text-[11px] text-muted">{tr("No verified nutrient values provided.")}</p>}
    </Card>
  );
}

function CaregiverNutritionPage() {
  const { t } = useLanguage();
  const [connections, setConnections] = useState<CareCircleConnectionItem[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [data, setData] = useState<CaregiverNutritionData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    void api.careCircleConnections().then((items) => {
      setConnections(items);
      const permitted = items.find((item) => item.permissions.nutrition);
      setSelectedId(permitted?.access_id ?? items[0]?.access_id ?? "");
    }).catch((reason: unknown) => {
      setError(reason instanceof Error ? tr(reason.message) : tr("Connections could not be loaded."));
    }).finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const connection = connections.find((item) => item.access_id === selectedId);
    setData(null);
    if (!connection || !connection.permissions.nutrition) {
      setError(connection ? tr("Nutrition sharing is not enabled for this connection. Ask the mother to update her CareCircle sharing permissions.") : "");
      return;
    }
    setLoading(true);
    setError("");
    void api.caregiverNutrition(connection.access_id).then(setData).catch((reason: unknown) => {
      setError(reason instanceof Error ? tr(reason.message) : tr("Authorized nutrition information could not be loaded."));
    }).finally(() => setLoading(false));
  }, [connections, selectedId]);

  if (loading && !connections.length) return <LoadingSkeleton />;
  return (
    <Page title={t.nutrition.title} subtitle={tr("Detailed meal-preparation support for a mother who has explicitly enabled nutrition sharing.")}>
      {error && <p role="alert" className="mb-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-100">{error}</p>}
      {connections.length > 0 && (
        <label className="mb-5 block max-w-xl text-sm font-bold text-muted">{tr("Mother connection")}<select className="mt-1 h-11 w-full rounded-2xl border border-lavender-200 bg-white px-3 text-ink dark:border-white/10 dark:bg-[#271b30] dark:text-white" value={selectedId} onChange={(event) => setSelectedId(event.target.value)}>
            {connections.map((connection) => <option key={connection.access_id} value={connection.access_id}>{connection.mother_name}{connection.permissions.nutrition ? "" : tr(" — nutrition not shared")}</option>)}
          </select>
        </label>
      )}
      {!connections.length && !loading && <EmptyState title={tr("No CareCircle connection")} text={tr("Connect using the mother's CareCircle QR. Her approval and nutrition-sharing permission are required.")} />}
      {loading && connections.length > 0 && <LoadingSkeleton />}
      {data && !loading && (
        <div className="space-y-5">
          <Card>
            <div className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-emerald-600" /><h2 className="font-black text-ink dark:text-white">{tr("Authorized support for {0}", data.mother_name)}</h2></div>
            <div className="mt-3 flex flex-wrap gap-2">
              {data.context.pregnancy_stage && <Badge>{tr("Recorded stage: {0}", data.context.pregnancy_stage)}</Badge>}
              {data.context.postpartum && <Badge>{tr("Postpartum context")}</Badge>}
              {data.context.breastfeeding === true && <Badge>{tr("Breastfeeding recorded")}</Badge>}
              {data.preferences.dietary_preferences.map((item) => <Badge key={item}>{item}</Badge>)}
              {data.preferences.dietary_restrictions.map((item) => <Badge key={item}>{tr("Restriction: {0}", item)}</Badge>)}
              {data.preferences.allergies.map((item) => <Badge key={item}>{tr("Allergy: {0}", item)}</Badge>)}
            </div>
            <ul className="mt-3 space-y-1 text-xs leading-5 text-muted">{data.context_guidance.map((item) => <li key={item}>• {tr(item)}</li>)}</ul>
          </Card>
          {data.active_plan ? (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-black text-ink dark:text-white">{tr("Active plan · {0}", data.active_plan.title)}</h2><Badge>{tr(sourceLabel(data.active_plan.source))}</Badge></div>
              <div className="grid gap-4 lg:grid-cols-2">{data.active_plan.meals.map((meal, index) => <MealCard key={`${meal.name}-${index}`} meal={meal} />)}</div>
              {data.active_plan.preparation_guidance && <Card><h3 className="font-black text-ink dark:text-white">{tr("Practical support")}</h3><p className="mt-2 text-sm leading-6 text-muted">{tr(data.active_plan.preparation_guidance)}</p></Card>}
              {data.active_plan.clinician_note && <Card><h3 className="font-black text-ink dark:text-white">{tr("Clinician note")}</h3><p className="mt-2 text-sm leading-6 text-muted">{data.active_plan.clinician_note}</p></Card>}
            </section>
          ) : (
            <Card><div className="flex items-center gap-2"><ClipboardList className="h-5 w-5 text-primary" /><h2 className="font-black text-ink dark:text-white">{tr("General meal ideas")}</h2></div><p className="mt-2 text-sm text-muted">{tr("No active patient-specific plan is available. These are general suggestions only; do not treat them as a clinician-reviewed plan.")}</p><div className="mt-4 grid gap-4 lg:grid-cols-2">{data.general_suggestions.map((suggestion) => <Card key={suggestion.key}><Badge className="capitalize">{tr(suggestion.meal_type)}</Badge><h3 className="mt-2 font-black text-ink dark:text-white">{tr(suggestion.name)}</h3><p className="mt-2 text-sm text-muted">{tr("Ingredients: {0}", suggestion.ingredients.map((item) => tr(item)).join(", "))}</p><ol className="mt-2 list-inside list-decimal text-sm text-muted">{suggestion.preparation_instructions.map((step) => <li key={step}>{tr(step)}</li>)}</ol><p className="mt-2 text-xs text-muted">{tr(suggestion.portion)}</p></Card>)}</div></Card>
          )}
          <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-100">{tr("{0} No verified nutrient values are available unless a source is explicitly shown.", data.disclaimer)}</p>
        </div>
      )}
    </Page>
  );
}

function DoctorNutritionPage() {
  const { t } = useLanguage();
  const [patients, setPatients] = useState<{ id: string; name: string; assigned: boolean }[]>([]);
  const [guideline, setGuideline] = useState<NutritionGuidelineCategory>("pregnancy");
  const [assignNote, setAssignNote] = useState("");
  const [assigning, setAssigning] = useState(false);
  const [patientId, setPatientId] = useState("");
  const [data, setData] = useState<DoctorNutritionData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [contexts, setContexts] = useState<string[]>([]);
  const [guidance, setGuidance] = useState("");
  const [clinicianNote, setClinicianNote] = useState("");
  const [meals, setMeals] = useState<MealEditor[]>([{ ...EMPTY_MEAL }]);

  async function loadPatients() {
    setLoading(true);
    setError("");
    try {
      const items = await api.doctorNutritionPatients();
      setPatients(items);
      setPatientId((current) => items.some((item) => item.id === current) ? current : items[0]?.id ?? "");
    } catch (reason) {
      setError(reason instanceof Error ? tr(reason.message) : tr("Authorized patient list could not be loaded."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void loadPatients(); }, []);

  async function loadPatientNutrition(id: string) {
    if (!id) {
      setData(null);
      return;
    }
    setLoading(true);
    setError("");
    try {
      setData(await api.doctorPatientNutrition(id));
    } catch (reason) {
      setData(null);
      setError(reason instanceof Error ? tr(reason.message) : tr("Patient nutrition data could not be loaded."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void loadPatientNutrition(patientId); }, [patientId]);

  function startDraft(plan?: NutritionCarePlan) {
    setEditingPlanId(plan?.id ?? null);
    setTitle(plan?.title ?? "");
    setContexts(plan?.applicable_context ?? []);
    setGuidance(plan?.preparation_guidance ?? "");
    setClinicianNote(plan?.clinician_note ?? "");
    setMeals(plan?.meals.length ? plan.meals.map((meal) => ({
      name: meal.name,
      meal_type: meal.meal_type,
      ingredients: meal.ingredients.join("\n"),
      serving_size: meal.serving_size ?? "",
      preparation_instructions: meal.preparation_instructions.join("\n"),
      preparation_minutes: meal.preparation_minutes === null ? "" : String(meal.preparation_minutes),
      substitutions: meal.substitutions.join("\n"),
      nutrition_facts: meal.nutrition_facts.join("\n"),
      nutrition_source: meal.nutrition_source ?? "",
    })) : [{ ...EMPTY_MEAL }]);
    document.getElementById("nutrition-plan-editor")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function serializeMeals(): NutritionMeal[] | null {
    const serialized = meals.map((meal) => ({
      name: meal.name.trim(),
      meal_type: meal.meal_type.trim(),
      ingredients: splitLines(meal.ingredients),
      serving_size: meal.serving_size.trim() || null,
      preparation_instructions: splitLines(meal.preparation_instructions),
      preparation_minutes: meal.preparation_minutes.trim() ? Number(meal.preparation_minutes) : null,
      substitutions: splitLines(meal.substitutions),
      nutrition_facts: splitLines(meal.nutrition_facts),
      nutrition_source: meal.nutrition_source.trim() || null,
    }));
    if (serialized.some((meal) => !meal.name || meal.ingredients.length === 0 || meal.preparation_instructions.length === 0)) {
      setError(tr("Each meal needs a name, ingredients, and preparation instructions."));
      return null;
    }
    if (serialized.some((meal) => meal.nutrition_facts.length > 0 && !meal.nutrition_source)) {
      setError(tr("Add a reliable source for any nutrition facts, or remove those values."));
      return null;
    }
    return serialized;
  }

  async function saveDraft(event: FormEvent) {
    event.preventDefault();
    if (!patientId || !title.trim()) return;
    const mealList = serializeMeals();
    if (!mealList) return;
    setSaving(true);
    setError("");
    setNotice("");
    const payload: NutritionDraftPayload = {
      title: title.trim(),
      applicable_context: contexts,
      meals: mealList,
      preparation_guidance: guidance.trim() || null,
      clinician_note: clinicianNote.trim() || null,
    };
    try {
      if (editingPlanId) await api.updateDoctorNutritionDraft(patientId, editingPlanId, payload);
      else await api.createDoctorNutritionDraft(patientId, payload);
      setNotice(tr("Draft saved. It is not active or doctor-reviewed until you publish it."));
      setEditingPlanId(null);
      await loadPatientNutrition(patientId);
    } catch (reason) {
      setError(reason instanceof Error ? tr(reason.message) : tr("Draft could not be saved."));
    } finally {
      setSaving(false);
    }
  }

  async function publish(planId: string) {
    if (!patientId || !window.confirm(tr("Publish this plan as doctor-reviewed and make it the patient's active nutrition plan?"))) return;
    setError("");
    try {
      await api.publishDoctorNutritionPlan(patientId, planId);
      setNotice(tr("Plan published as doctor-reviewed."));
      await loadPatientNutrition(patientId);
    } catch (reason) {
      setError(reason instanceof Error ? tr(reason.message) : tr("Plan could not be published."));
    }
  }

  async function assignGuideline(event: FormEvent) {
    event.preventDefault();
    if (!patientId || !window.confirm(t.nutrition.assignConfirm)) return;
    setAssigning(true);
    setError("");
    setNotice("");
    try {
      await api.assignStandardNutrition(patientId, guideline, assignNote.trim() || null);
      setNotice(t.nutrition.assignSuccess);
      setAssignNote("");
      await loadPatientNutrition(patientId);
    } catch (reason) {
      setError(reason instanceof Error ? tr(reason.message) : tr("Guideline could not be assigned."));
    } finally {
      setAssigning(false);
    }
  }

  async function discontinue(planId: string) {
    if (!patientId || !window.confirm(tr("Discontinue this active nutrition plan?"))) return;
    setError("");
    try {
      await api.discontinueDoctorNutritionPlan(patientId, planId);
      setNotice(tr("Plan discontinued."));
      await loadPatientNutrition(patientId);
    } catch (reason) {
      setError(reason instanceof Error ? tr(reason.message) : tr("Plan could not be discontinued."));
    }
  }

  const selectedPatient = useMemo(() => data?.patient, [data]);
  if (loading && !data && !patients.length) return <LoadingSkeleton />;

  return (
    <Page title={t.nutrition.title} subtitle={tr("Clinical nutrition review and patient-specific care planning for explicitly authorized patients.")}>
      {error && <p role="alert" className="mb-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-800 dark:bg-rose-950/30 dark:text-rose-200">{error}</p>}
      {notice && <p role="status" className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200">{notice}</p>}
      {patients.length > 0 && <label className="mb-5 block max-w-xl text-sm font-bold text-muted">{tr("Authorized patient")}<select className="mt-1 h-11 w-full rounded-2xl border border-lavender-200 bg-white px-3 text-ink dark:border-white/10 dark:bg-[#271b30] dark:text-white" value={patientId} onChange={(event) => { setPatientId(event.target.value); setEditingPlanId(null); }}><option value="">{tr("Select patient")}</option>{patients.map((patient) => <option key={patient.id} value={patient.id}>{patient.assigned ? `${patient.name} · ${t.nutrition.assignedPatient}` : patient.name}</option>)}</select>
      </label>}
      {loading && patients.length > 0 && <LoadingSkeleton />}
      {!loading && !patients.length && <EmptyState title={tr("No authorized nutrition patients")} text={tr("Your assigned patients, and mothers who share nutrition with you through CareCircle, are listed here.")} />}
      {data && !loading && selectedPatient && (
        <div className="space-y-5">
          <Card>
            <div className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-primary" /><h2 className="font-black text-ink dark:text-white">{tr("Nutrition context · {0}", selectedPatient.name)}</h2></div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <ContextItem label={tr("Age")} value={tr(selectedPatient.age === null ? tr("Not recorded") : String(selectedPatient.age))} />
              <ContextItem label={tr("Pregnancy stage")} value={tr(selectedPatient.pregnancy_stage || tr("Not recorded"))} />
              <ContextItem label={tr("Postpartum")} value={tr(selectedPatient.postpartum ? tr("Recorded") : tr("Not recorded"))} />
              <ContextItem label={tr("Breastfeeding")} value={tr(selectedPatient.breastfeeding === null ? tr("Not recorded") : selectedPatient.breastfeeding ? tr("Yes") : tr("No"))} />
              <ContextItem label={tr(("PCOS screening"))} value={tr(selectedPatient.pcos_screening ?? tr("Not recorded"))} />
              <ContextItem label={tr(("PPD screening"))} value={tr(selectedPatient.ppd_screening ?? tr("Not recorded"))} />
            </div>
            <p className="mt-3 text-xs text-muted">{tr("These are recorded screening/context fields, not diagnoses. Patient allergies and restrictions are included below.")}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {selectedPatient.dietary_preferences.map((item) => <Badge key={item}>{item}</Badge>)}
              {selectedPatient.dietary_restrictions.map((item) => <Badge key={item}>{tr("Restriction: {0}", item)}</Badge>)}
              {selectedPatient.allergies.map((item) => <Badge key={item}>{tr("Allergy: {0}", item)}</Badge>)}
              {!selectedPatient.dietary_preferences.length && !selectedPatient.dietary_restrictions.length && !selectedPatient.allergies.length && <span className="text-sm text-muted">{tr("Dietary preferences, restrictions, and allergies not recorded.")}</span>}
            </div>
          </Card>

          <Card>
            <h2 className="text-lg font-black text-ink dark:text-white">{t.nutrition.assignTitle}</h2>
            {data.can_assign ? (
              <form className="mt-3 grid gap-3 md:grid-cols-2" onSubmit={(event) => void assignGuideline(event)}>
                <p className="text-xs text-muted md:col-span-2">{t.nutrition.assignDesc}</p>
                <label className="text-xs font-bold text-muted">{t.nutrition.guidelineLabel}
                  <select className="mt-1 h-11 w-full rounded-2xl border border-lavender-200 bg-white px-3 text-ink dark:border-white/10 dark:bg-[#271b30] dark:text-white" value={guideline} onChange={(event) => setGuideline(event.target.value as NutritionGuidelineCategory)}>
                    <option value="pregnancy">{t.nutrition.guidelinePregnancy}</option>
                    <option value="postpartum">{t.nutrition.guidelinePostpartum}</option>
                    <option value="pcos">{t.nutrition.guidelinePcos}</option>
                  </select>
                </label>
                <label className="text-xs font-bold text-muted md:col-span-2">{t.nutrition.notesLabel}<textarea className="mt-1 min-h-20 w-full rounded-2xl border border-lavender-200 bg-white p-3 text-sm text-ink dark:border-white/10 dark:bg-white/5 dark:text-white" value={assignNote} maxLength={5000} onChange={(event) => setAssignNote(event.target.value)} /></label>
                <Button type="submit" disabled={assigning} className="md:justify-self-start"><Utensils className="mr-2 h-4 w-4" />{assigning ? t.nutrition.assigning : t.nutrition.assignBtn}</Button>
              </form>
            ) : <p className="mt-2 text-sm text-muted">{t.nutrition.onlyAssignedDoctor}</p>}
          </Card>

          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-black text-ink dark:text-white">{tr("Nutrition plan history")}</h2>{data.can_assign && <Button type="button" onClick={() => startDraft()}><Plus className="mr-2 h-4 w-4" />{tr("Create draft")}</Button>}</div>
            {data.plans.length ? data.plans.map((plan) => (
              <Card key={plan.id}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div><div className="flex flex-wrap items-center gap-2"><h3 className="font-black text-ink dark:text-white">{tr(plan.title)}</h3><Badge>{tr(plan.status)}</Badge><Badge>{tr(sourceLabel(plan.source))}</Badge></div><p className="mt-1 text-xs text-muted">{tr("Version {0}{1}", plan.version, plan.reviewed_at ? tr(" · Reviewed {0}", formatDateTime(plan.reviewed_at)) : "")}</p></div>
                  {data.can_assign && <div className="flex flex-wrap gap-2">
                    {plan.status === "draft" && <><Button type="button" size="sm" variant="secondary" onClick={() => startDraft(plan)}>{tr("Edit draft")}</Button><Button type="button" size="sm" onClick={() => void publish(plan.id)}>{tr("Review & publish")}</Button></>}
                    {plan.status === "active" && <Button type="button" size="sm" variant="secondary" onClick={() => void discontinue(plan.id)}>{tr("Discontinue")}</Button>}
                  </div>}
                </div>
                {plan.meals.map((meal, index) => <details key={`${meal.name}-${index}`} className="mt-3 rounded-xl bg-lavender-50 p-3 dark:bg-white/5"><summary className="cursor-pointer text-sm font-bold text-ink dark:text-white">{tr(meal.meal_type)}: {tr(meal.name)}</summary><div className="mt-3"><MealCard meal={meal} /></div></details>)}
              </Card>
            )) : <EmptyState title={tr("No nutrition plans yet")} text={tr("Create a draft, review its content, and explicitly publish it before it becomes active for the mother.")} />}
          </section>

          {data.can_assign && <form id="nutrition-plan-editor" className="space-y-4" onSubmit={(event) => void saveDraft(event)}>
            <Card>
              <h2 className="text-lg font-black text-ink dark:text-white">{editingPlanId ? tr("Edit nutrition draft") : tr("Create nutrition draft")}</h2>
              <p className="mt-1 text-xs text-muted">{tr("Saving creates a draft only. Publishing requires explicit confirmation and archives the previous active plan.")}</p>
              <div className="mt-4 grid gap-3 md:grid-cols-2">
                <label className="text-xs font-bold text-muted md:col-span-2">{tr("Plan title")}<Input className="mt-1" value={title} onChange={(event) => setTitle(event.target.value)} required maxLength={255} /></label>
                <div className="md:col-span-2"><p className="text-xs font-bold text-muted">{tr("Applicable recorded context")}</p><div className="mt-2 flex flex-wrap gap-3">{["pregnancy", "postpartum", "breastfeeding", "PCOS screening", "PPD screening"].map((item) => <label key={item} className="flex items-center gap-2 text-sm text-ink dark:text-white"><input type="checkbox" checked={contexts.includes(item)} onChange={(event) => setContexts(event.target.checked ? [...contexts, item] : contexts.filter((value) => value !== item))} />{tr(item)}</label>)}</div></div>
                {meals.map((meal, index) => (
                  <div key={index} className="grid gap-3 rounded-2xl border border-lavender-200 p-4 dark:border-white/10 md:col-span-2 md:grid-cols-2">
                    <div className="flex items-center justify-between md:col-span-2"><h3 className="font-black text-ink dark:text-white">{tr("Meal {0}", index + 1)}</h3>{meals.length > 1 && <Button type="button" size="sm" variant="secondary" onClick={() => setMeals(meals.filter((_, i) => i !== index))}>{tr("Remove meal")}</Button>}</div>
                    <label className="text-xs font-bold text-muted">{tr("Meal name")}<Input className="mt-1" value={meal.name} onChange={(event) => setMeals(meals.map((item, i) => i === index ? { ...item, name: event.target.value } : item))} /></label>
                    <label className="text-xs font-bold text-muted">{tr("Meal type")}<select className="mt-1 h-11 w-full rounded-2xl border border-lavender-200 bg-white px-3 text-ink dark:border-white/10 dark:bg-[#271b30] dark:text-white" value={meal.meal_type} onChange={(event) => setMeals(meals.map((item, i) => i === index ? { ...item, meal_type: event.target.value } : item))}>{["breakfast", "lunch", "dinner", "snack", "drink"].map((option) => <option key={option} value={option}>{tr(option)}</option>)}</select></label>
                    <label className="text-xs font-bold text-muted">{tr("Ingredients (one per line)")}<textarea className="mt-1 min-h-24 w-full rounded-2xl border border-lavender-200 bg-white p-3 text-sm text-ink dark:border-white/10 dark:bg-white/5 dark:text-white" value={meal.ingredients} onChange={(event) => setMeals(meals.map((item, i) => i === index ? { ...item, ingredients: event.target.value } : item))} /></label>
                    <label className="text-xs font-bold text-muted">{tr("Preparation instructions (one per line)")}<textarea className="mt-1 min-h-24 w-full rounded-2xl border border-lavender-200 bg-white p-3 text-sm text-ink dark:border-white/10 dark:bg-white/5 dark:text-white" value={meal.preparation_instructions} onChange={(event) => setMeals(meals.map((item, i) => i === index ? { ...item, preparation_instructions: event.target.value } : item))} /></label>
                    <label className="text-xs font-bold text-muted">{tr("Serving size")}<Input className="mt-1" value={meal.serving_size} onChange={(event) => setMeals(meals.map((item, i) => i === index ? { ...item, serving_size: event.target.value } : item))} /></label>
                    <label className="text-xs font-bold text-muted">{tr("Preparation time (minutes)")}<Input type="number" min={0} max={1440} className="mt-1" value={meal.preparation_minutes} onChange={(event) => setMeals(meals.map((item, i) => i === index ? { ...item, preparation_minutes: event.target.value } : item))} /></label>
                    <label className="text-xs font-bold text-muted">{tr("Substitutions (one per line)")}<textarea className="mt-1 min-h-20 w-full rounded-2xl border border-lavender-200 bg-white p-3 text-sm text-ink dark:border-white/10 dark:bg-white/5 dark:text-white" value={meal.substitutions} onChange={(event) => setMeals(meals.map((item, i) => i === index ? { ...item, substitutions: event.target.value } : item))} /></label>
                    <label className="text-xs font-bold text-muted">{tr("Nutritional facts (only if verified; one per line)")}<textarea className="mt-1 min-h-20 w-full rounded-2xl border border-lavender-200 bg-white p-3 text-sm text-ink dark:border-white/10 dark:bg-white/5 dark:text-white" value={meal.nutrition_facts} onChange={(event) => setMeals(meals.map((item, i) => i === index ? { ...item, nutrition_facts: event.target.value } : item))} /></label>
                    <label className="text-xs font-bold text-muted md:col-span-2">{tr("Nutrition fact source (required when facts are entered)")}<Input className="mt-1" value={meal.nutrition_source} onChange={(event) => setMeals(meals.map((item, i) => i === index ? { ...item, nutrition_source: event.target.value } : item))} /></label>
                  </div>
                ))}
                <Button type="button" variant="secondary" className="md:col-span-2 md:justify-self-start" onClick={() => setMeals([...meals, { ...EMPTY_MEAL }])}><Plus className="mr-2 h-4 w-4" />{tr("Add meal")}</Button>
                <label className="text-xs font-bold text-muted md:col-span-2">{tr("Practical preparation/support guidance")}<textarea className="mt-1 min-h-20 w-full rounded-2xl border border-lavender-200 bg-white p-3 text-sm text-ink dark:border-white/10 dark:bg-white/5 dark:text-white" value={guidance} onChange={(event) => setGuidance(event.target.value)} /></label>
                <label className="text-xs font-bold text-muted md:col-span-2">{tr("Clinician note")}<textarea className="mt-1 min-h-20 w-full rounded-2xl border border-lavender-200 bg-white p-3 text-sm text-ink dark:border-white/10 dark:bg-white/5 dark:text-white" value={clinicianNote} onChange={(event) => setClinicianNote(event.target.value)} /></label>
                <Button type="submit" disabled={saving || !patientId} className="md:justify-self-start"><Save className="mr-2 h-4 w-4" />{saving ? tr("Saving…") : tr("Save draft")}</Button>
              </div>
            </Card>
          </form>}
          <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-100">{tr(data.disclaimer)}</p>
        </div>
      )}
    </Page>
  );
}

function ContextItem({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl bg-lavender-50 p-3 dark:bg-white/5"><p className="text-[11px] font-bold uppercase text-muted">{label}</p><p className="mt-1 text-sm font-black text-ink dark:text-white">{value}</p></div>;
}
