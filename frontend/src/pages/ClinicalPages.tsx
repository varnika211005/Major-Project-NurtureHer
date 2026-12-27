import { msg, tr } from "@/i18n/tr";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  AlertTriangle,
  Calculator,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Download,
  HeartPulse,
  Info,
  PhoneCall,
  ShieldAlert,
  X,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useForm } from "react-hook-form";
import { api, CyclePrediction, PCOSPrediction, PPDAssessment } from "@/lib/api";
import { formatDate } from "@/lib/locale";
import {
  clamp,
  CYCLE_LENGTH_MAX,
  CYCLE_LENGTH_MIN,
  cycleLayout,
  cycleSummary,
  dayNumberToDate,
  dayNumberToIso,
  DEFAULT_CYCLE_LENGTH,
  parseIsoDay,
  phaseSegments,
  PERIOD_LENGTH_MAX,
  PERIOD_LENGTH_MIN,
  readPeriodLength,
  storePeriodLength,
  todayDayNumber,
  type CyclePhase,
} from "@/lib/cycle";
import { cn } from "@/lib/utils";
import { generatePrintableReportWindow } from "@/lib/reportPdf";
import { CycleCalendar, CycleLegend } from "@/components/cycle/CycleCalendar";
import { CELL_CLASS } from "@/components/cycle/styles";
import { CycleWheel } from "@/components/cycle/CycleWheel";
import { FormField, TextAreaField } from "@/components/common/FormField";
import { IconNote, StatTile } from "@/components/common/InfoBlocks";
import { DataTable, SectionHeader } from "@/components/common/Premium";
import { Page } from "@/components/common/Page";
import { PcosScreenings } from "@/components/pcos/PcosScreenings";
import { printPcosSummary, riskTier, TIER_BADGE } from "@/components/pcos/pcos-history";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { useLanguage } from "@/context/useLanguage";
import { useAuth } from "@/context/useAuth";
import { PCOSForm, pcosBlankDefaults, pcosSchema } from "./clinical-schemas";

export function PCOSPage() {
  const { t } = useLanguage();
  const { user } = useAuth();
  const [result, setResult] = useState<PCOSPrediction | null>(null);
  const [lastFormValues, setLastFormValues] = useState<PCOSForm | null>(null);
  const [history, setHistory] = useState<PCOSPrediction[]>([]);
  const formRef = useRef<HTMLFormElement>(null);
  const [error, setError] = useState("");
  const [showBmiCalc, setShowBmiCalc] = useState(false);
  const [calcWeightKg, setCalcWeightKg] = useState("");
  const [calcHeightCm, setCalcHeightCm] = useState("");
  const cycleSelectId = useId();
  const bmiCalcWeightId = useId();
  const bmiCalcHeightId = useId();
  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<PCOSForm>({
    resolver: zodResolver(pcosSchema),
    defaultValues: { ...pcosBlankDefaults },
  });

  const bmiValue = watch("bmi");
  const parsedWeight = Number.parseFloat(calcWeightKg);
  const parsedHeightCm = Number.parseFloat(calcHeightCm);
  const calculatedBmi =
    Number.isFinite(parsedWeight) &&
    parsedWeight > 0 &&
    Number.isFinite(parsedHeightCm) &&
    parsedHeightCm > 40
      ? Number((parsedWeight / (parsedHeightCm / 100) ** 2).toFixed(1))
      : null;

  useEffect(() => {
    api.pcosHistory().then(setHistory).catch(() => undefined);
  }, []);

  async function submit(values: PCOSForm) {
    setError("");
    setLastFormValues(values);
    try {
      const prediction = await api.predictPCOS({
  age: values.age,
  bmi: values.bmi,
  cycle: values.cycle,
  cycle_length: values.cycleLength,
  weight_gain: values.weightGain,
  hair_growth: values.hairGrowth,
  skin_darkening: values.skinDarkening,
  hair_loss: values.hairLoss,
  pimples: values.pimples,
});
      setResult(prediction);
      setHistory((items) => [prediction, ...items]);
      // Reset to the blank defaults (single call, no delays). NOTE: this must
      // stay argument-free: reset(values) wipes RHF's field registry without
      // writing to the DOM, leaving stale values visible (and submittable).
      // reset() restores the native form defaults (empty inputs, placeholder
      // option, unchecked boxes) and RHF state together.
      reset();
      setShowBmiCalc(false);
      setCalcWeightKg("");
      setCalcHeightCm("");
    } catch (reason) {
      setError(reason instanceof Error ? tr(reason.message) : tr("Prediction failed"));
    }
  }

  const handleDownloadReport = () => {
    if (result) printPcosSummary(result, t.pcosHistory, user?.name ?? "");
  };

  function retake() {
    formRef.current?.scrollIntoView?.({ block: "start" });
    formRef.current?.querySelector("input")?.focus({ preventScroll: true });
  }

  const fields: [string, "age" | "bmi" | "cycleLength"][] = [
  [t.pcos.age, "age"],
  [t.pcos.bmi, "bmi"],
  [t.pcos.cycleLength, "cycleLength"],
];

  const checkboxes: [string, keyof PCOSForm][] = [
  [t.pcos.weightGain, "weightGain"],
  [t.pcos.hairGrowth, "hairGrowth"],
  [t.pcos.skinDarkening, "skinDarkening"],
  [tr("Hair loss"), "hairLoss"],
  [tr("Pimples / acne"), "pimples"],
];

  return (
    <Page title={t.pcos.title} subtitle={t.pcos.subtitle}>
      {/* Medical Disclaimer Banner */}
      <div className="mb-6 flex items-start gap-3 rounded-2xl border border-lavender-200 bg-lavender-50/70 p-4 text-xs leading-relaxed text-lavender-900 shadow-sm">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
        <div>
          <span className="font-bold">{tr("Medical Disclaimer:")}</span>{" "}{tr("This PCOS screening estimate uses the nine model inputs (age, BMI, cycle category, period duration, weight gain, hair growth, skin darkening, hair loss, and pimples). It is a model-based screening estimate, not a medical diagnosis. Always review findings with a certified gynecologist.")}</div>
      </div>

      <div className="grid gap-6 xl:grid-cols-[440px_minmax(0,1fr)]">
        <Card className="p-6">
          <form ref={formRef} className="scroll-mt-28" onSubmit={handleSubmit(submit)}>
            <SectionHeader title={t.pcos.formTitle} subtitle={t.pcos.formSubtitle} />
            <div className="mt-4 space-y-3.5">
              {fields.map(([label, name]) => (
                <div key={name} className="space-y-2">
                  <FormField
                    label={label}
                    type="number"
                    // step="any" is required: without it, browsers (and jsdom)
                    // natively reject decimal entries such as BMI 24.5 and the
                    // form never submits.
                    step="any"
                    onClick={
                      name === "bmi"
                        ? () => {
                            if (bmiValue === undefined || bmiValue === null || Number.isNaN(bmiValue)) {
                              setShowBmiCalc(true);
                            }
                          }
                        : undefined
                    }
                    trailingAction={
                      name === "bmi" ? (
                        <button
                          type="button"
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            setShowBmiCalc((open) => !open);
                          }}
                          aria-label={tr("Open BMI calculator")}
                          title={tr("Calculate BMI from weight & height")}
                          className="inline-flex items-center gap-1 rounded-lg bg-lavender-100/90 px-2 py-1 text-[11px] font-bold text-primary hover:bg-lavender-200/80 dark:bg-white/10"
                        >
                          <Calculator className="h-3.5 w-3.5" />
                          <span>{tr("Calc")}</span>
                        </button>
                      ) : undefined
                    }
                    error={tr(errors[name]?.message)}
                    hint={name === "cycleLength" ? t.pcos.periodDurationHint : undefined}
                    {...register(name)}
                  />

                  {name === "bmi" && showBmiCalc ? (
                    <div
                      role="region"
                      aria-label={tr("BMI Calculator")}
                      className="rounded-2xl border border-primary/25 bg-lavender-50/90 p-3.5 shadow-soft dark:border-primary/30 dark:bg-white/5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs font-black text-ink dark:text-white">
                          <Calculator className="h-3.5 w-3.5 text-primary" />
                          <span>{tr("Quick BMI Calculator")}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowBmiCalc(false)}
                          aria-label={tr("Close BMI calculator")}
                          className="rounded-lg p-1 text-muted hover:text-ink dark:hover:text-white"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <p className="mt-1 text-[11px] text-muted">{tr("Not sure of your BMI? Enter your weight and height to auto-fill it.")}</p>
                      <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                        <div>
                          <label htmlFor={bmiCalcWeightId} className="block text-[11px] font-bold text-muted">{tr("Weight (kg)")}</label>
                          <input
                            id={bmiCalcWeightId}
                            type="number"
                            step="any"
                            min={20}
                            max={300}
                            value={calcWeightKg}
                            onChange={(event) => setCalcWeightKg(event.target.value)}
                            placeholder="e.g. 62"
                            className="mt-1 h-9 w-full rounded-xl border border-lavender-200 bg-surface px-2.5 text-xs font-semibold text-ink outline-none focus:border-primary"
                          />
                        </div>
                        <div>
                          <label htmlFor={bmiCalcHeightId} className="block text-[11px] font-bold text-muted">{tr("Height (cm)")}</label>
                          <input
                            id={bmiCalcHeightId}
                            type="number"
                            step="any"
                            min={80}
                            max={250}
                            value={calcHeightCm}
                            onChange={(event) => setCalcHeightCm(event.target.value)}
                            placeholder="e.g. 165"
                            className="mt-1 h-9 w-full rounded-xl border border-lavender-200 bg-surface px-2.5 text-xs font-semibold text-ink outline-none focus:border-primary"
                          />
                        </div>
                      </div>
                      <div className="mt-3 flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-ink dark:text-white">
                          {calculatedBmi !== null ? tr("Calculated: {0} kg/m²", calculatedBmi) : tr("Enter valid weight & height")}
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          disabled={calculatedBmi === null}
                          onClick={() => {
                            if (calculatedBmi !== null) {
                              setValue("bmi", calculatedBmi, { shouldValidate: true, shouldDirty: true });
                              setShowBmiCalc(false);
                            }
                          }}
                        >{tr("Apply BMI")}</Button>
                      </div>
                    </div>
                  ) : null}
                </div>
              ))}

              <div className="space-y-2">
                <label
                  htmlFor={cycleSelectId}
                  className="text-sm font-semibold text-ink"
                >
                  {t.pcos.cycleCategory}
                </label>
                <select
                  id={cycleSelectId}
                  className="w-full rounded-xl border border-lavender-100 bg-surface p-3 text-sm text-ink"
                  defaultValue=""
                  {...register("cycle")}
                >
                  <option value="" disabled>{tr("Select a category")}</option>
                  <option value={2}>{tr("Category 2 — Regular cycle (every 21–35 days)")}</option>
                  <option value={4}>{tr("Category 4 — Irregular / infrequent cycle (>35 days or missed)")}</option>
                </select>
                <p className="rounded-xl border border-lavender-100 bg-lavender-50/50 px-3 py-2 text-[11px] leading-relaxed text-muted">
                  <strong className="text-ink">{tr("Category 2 (Regular):")}</strong>{" "}{tr("Predictable periods every 21–35 days.")}{" "}<strong className="text-ink">{tr("Category 4 (Irregular):")}</strong>{" "}{tr("Infrequent, delayed, or skipped cycles (>35 days apart).")}</p>
                {errors.cycle?.message ? (
                  <p className="text-xs font-bold text-danger">{tr(errors.cycle.message)}</p>
                ) : null}
              </div>

              <div className="space-y-2 pt-2">
                <p className="text-xs font-bold uppercase tracking-wider text-muted">{tr("Phenotypic & Symptom Indicators")}</p>
                {checkboxes.map(([label, name]) => (
                  <label
                    key={name}
                    className="flex cursor-pointer items-center justify-between gap-4 rounded-2xl border border-lavender-100 bg-lavender-50/40 p-3 text-xs font-bold text-ink transition hover:bg-lavender-100/50"
                  >
                    <span>{label}</span>
                    <input
                      type="checkbox"
                      className="h-4 w-4 shrink-0 accent-primary"
                      {...register(name)}
                    />
                  </label>
                ))}
              </div>

              {error ? <p className="text-xs font-bold text-danger">{error}</p> : null}
              <Button className="w-full mt-2" disabled={isSubmitting}>
                {isSubmitting ? t.pcos.running : t.pcos.runPrediction}
              </Button>
            </div>
          </form>
        </Card>

        <div className="space-y-6">
          <PCOSResult result={result} formValues={lastFormValues} onDownloadReport={handleDownloadReport} />

          <PcosScreenings history={history} onRetake={retake} />
        </div>
      </div>
    </Page>
  );
}

function PCOSResult({
  result,
  formValues,
  onDownloadReport,
}: {
  result: PCOSPrediction | null;
  formValues: PCOSForm | null;
  onDownloadReport: () => void;
}) {
  const { t } = useLanguage();
  if (!result) {
    return (
      <Card className="p-6">
        <SectionHeader title={t.pcos.resultTitle} subtitle={t.pcos.resultSubtitle} />
        <IconNote icon={HeartPulse} title={t.pcos.noPredictionYet} text={t.pcos.disclaimer} />
      </Card>
    );
  }

  const tier = riskTier(result.risk_level);

  return (
    <Card className="overflow-hidden p-6">
      <div className="flex flex-col gap-6 md:flex-row md:items-start md:justify-between">
        <div className="flex items-center gap-5">
          <div className="rounded-3xl border border-lavender-200 bg-lavender-50/70 p-4 text-center">
            <HeartPulse className="mx-auto mb-2 h-8 w-8 text-primary" />
            <Badge className={TIER_BADGE[tier]}>{t.pcosHistory.risk[tier]}</Badge>
          </div>
          <div>
            <Badge variant="outline" className="border-emerald-300 text-emerald-700 dark:text-emerald-300">{tr("Model-based screening estimate")}</Badge>
            <h3 className="mt-2 text-xl font-black text-ink">{t.pcos.recommendationSummary}</h3>
            <p className="mt-1 text-xs leading-relaxed text-muted">{t.pcosHistory.meaning[tier]} {t.pcosHistory.next[tier]}</p>
          </div>
        </div>

        <Button variant="secondary" size="sm" onClick={onDownloadReport} className="shrink-0 gap-1.5 self-start">
          <Download className="h-3.5 w-3.5" />{" "}{tr("Download Report PDF")}</Button>
      </div>

      {/* Submitted inputs for this result (echo of what was sent, not model explanations) */}
      {formValues && (
          <div className="mt-6 border-t border-lavender-100 pt-5">
          <h4 className="text-xs font-black uppercase tracking-wider text-muted">{tr("Submitted inputs for this result")}</h4>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-lavender-100 bg-lavender-50/40 p-3 text-xs">
              <span className="text-muted">{tr("Age:")}</span>
              <p className="font-bold text-ink">{formValues.age}</p>
            </div>
            <div className="rounded-xl border border-lavender-100 bg-lavender-50/40 p-3 text-xs">
              <span className="text-muted">{tr("BMI:")}</span>
              <p className="font-bold text-ink">{formValues.bmi}</p>
            </div>
            <div className="rounded-xl border border-lavender-100 bg-lavender-50/40 p-3 text-xs">
              <span className="text-muted">{tr("Cycle category:")}</span>
              <p className="font-bold text-ink">{tr("Category {0}", formValues.cycle)}</p>
            </div>
            <div className="rounded-xl border border-lavender-100 bg-lavender-50/40 p-3 text-xs">
              <span className="text-muted">{tr("Period duration:")}</span>
              <p className="font-bold text-ink">{tr("{0} days", formValues.cycleLength)}</p>
            </div>
            <div className="rounded-xl border border-lavender-100 bg-lavender-50/40 p-3 text-xs">
              <span className="text-muted">{tr("Symptoms noted:")}</span>
              <p className="font-bold text-ink">
                {[
                  formValues.weightGain && tr("weight gain"),
                  formValues.hairGrowth && tr("hair growth"),
                  formValues.skinDarkening && tr("skin darkening"),
                  formValues.hairLoss && tr("hair loss"),
                  formValues.pimples && tr("pimples"),
                ]
                  .filter(Boolean)
                  .join(", ") || tr("None")}
              </p>
            </div>
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-muted">{tr("This is a screening estimate based on the inputs above, not a medical diagnosis.")}</p>
        </div>
      )}
    </Card>
  );
}

const EPDS_OPTION_LABELS: [number, string][] = [
  [0, msg("Never / Not at all")],
  [1, msg("Hardly ever / Occasionally")],
  [2, msg("Yes, quite often")],
  [3, msg("Yes, most of the time")],
];

export function PPDPage() {
  const { t } = useLanguage();
  const { user } = useAuth();
  // No answer is pre-selected: each EPDS item starts empty and the mother must choose.
  const [answers, setAnswers] = useState<(number | null)[]>(Array(10).fill(null));
  const [currentCard, setCurrentCard] = useState(0);
  const [reviewedCards, setReviewedCards] = useState<boolean[]>(Array(10).fill(false));
  const [showJournalBox, setShowJournalBox] = useState(false);
  const [result, setResult] = useState<PPDAssessment | null>(null);
  const [history, setHistory] = useState<PPDAssessment[]>([]);
  const [journal, setJournal] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    api.ppdHistory().then(setHistory).catch(() => undefined);
  }, []);

  const allAnswered = answers.every((answer) => answer !== null);

  async function submit() {
    setError("");
    if (!allAnswered) {
      setError(t.ppd.answerAllQuestions);
      return;
    }
    try {
      const assessment = await api.assessPPD(answers as number[], journal || null);
      setResult(assessment);
      setHistory((items) => [assessment, ...items]);
    } catch (reason) {
      setError(reason instanceof Error ? tr(reason.message) : tr("Assessment failed"));
    }
  }

  const handleDownloadPPDReport = () => {
    if (!result) return;
    generatePrintableReportWindow({
      patientName: user?.name || tr("Patient"),
      reports: [
        {
          title: tr("Edinburgh Postnatal Depression Scale (EPDS) Screening"),
          type: "PPD",
          date: formatDate(result.created_at),
          risk_level: result.risk_level,
          score: `EPDS Score: ${result.epds_score}/30`,
          sentiment: result.sentiment,
          recommendations:
            result.epds_score >= 10
              ? tr("Score indicates possible depressive symptoms. A clinical consultation with your healthcare provider or counselor is strongly encouraged.")
              : tr("Score within typical range. Continue routine postpartum wellness checkups and self-care."),
        },
      ],
      disclaimer:
        tr("NON-DIAGNOSTIC SCREENING REPORT: The EPDS is an internationally validated screening questionnaire designed to identify women who may be experiencing postpartum depression or anxiety. It does not replace a psychiatric or clinical diagnostic interview. If you or someone you know is in crisis, call emergency services 112 immediately."),
    });
  };

  return (
    <Page title={t.ppd.title} subtitle={t.ppd.subtitle}>
      {/* Medical Disclaimer Banner */}
      <div className="mb-6 flex items-start gap-3 rounded-2xl border border-lavender-200 bg-lavender-50/70 p-4 text-xs leading-relaxed text-lavender-900 shadow-sm">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
        <div>
          <span className="font-bold">{tr("Clinical Care Standard:")}</span>{" "}{tr("The Edinburgh Postnatal Depression Scale (EPDS) is a 10-question screening questionnaire. Scores of 10 or above indicate elevated risk and warrant compassionate follow-up with a maternal mental health professional. Emergency crisis support is always available via 112.")}</div>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_400px]">
        <Card className="p-6">
          <SectionHeader title={t.ppd.formTitle} subtitle={t.ppd.formSubtitle} />

          {/* Flashcard progress header */}
          <div className="mt-5 space-y-3">
            <div className="flex items-center justify-between text-xs font-bold text-muted">
              <span>{tr("Question {0} of {1}", currentCard + 1, t.ppd.epdsQuestions.length)}</span>
              <span>{tr("{0} / 10 answered", reviewedCards.filter(Boolean).length)}</span>
            </div>
            <Progress
              value={((currentCard + 1) / t.ppd.epdsQuestions.length) * 100}
              className="h-2"
            />
            <div className="flex flex-wrap gap-1.5" role="tablist" aria-label={tr("EPDS Questions")}>
              {t.ppd.epdsQuestions.map((_, index) => {
                const active = index === currentCard;
                const answered = reviewedCards[index];
                return (
                  <button
                    key={index}
                    type="button"
                    aria-label={tr("Question {0}", index + 1)}
                    aria-current={active ? "step" : undefined}
                    onClick={() => setCurrentCard(index)}
                    className={`h-7 min-w-[28px] rounded-full px-2 text-xs font-bold transition ${
                      active
                        ? "bg-primary text-white shadow-soft"
                        : answered
                        ? "border border-emerald-300 bg-emerald-50 text-emerald-800"
                        : "border border-lavender-300 bg-surface text-ink/80 hover:border-primary/50 dark:border-white/25 dark:bg-white/10 dark:text-white/85"
                    }`}
                  >
                    {index + 1}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Single interactive flashcard */}
          <div className="mt-5 rounded-3xl border border-lavender-200 bg-lavender-50/50 p-5 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <Badge variant="outline">{tr("Card {0} of {1}", currentCard + 1, t.ppd.epdsQuestions.length)}</Badge>
              <span className="text-[11px] font-bold text-primary">{tr("Score selected: {0}", answers[currentCard] ?? "—")}</span>
            </div>
            <h3 className="mt-3 text-base font-black leading-snug text-ink">
              {currentCard + 1}. {t.ppd.epdsQuestions[currentCard]}
            </h3>

            <div className="mt-4 grid gap-2.5">
              {EPDS_OPTION_LABELS.map(([value, labelText]) => {
                const selected = answers[currentCard] === value;
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      setAnswers((items) =>
                        items.map((item, idx) => (idx === currentCard ? value : item)),
                      );
                      setReviewedCards((flags) =>
                        flags.map((flag, idx) => (idx === currentCard ? true : flag)),
                      );
                    }}
                    className={`flex items-center justify-between rounded-2xl border px-4 py-3 text-left text-xs font-bold transition ${
                      selected
                        ? "border-primary bg-primary text-white shadow-soft"
                        : "border-lavender-300 bg-surface text-ink shadow-2xs hover:border-primary/50 hover:bg-lavender-50 dark:border-white/25 dark:bg-white/10 dark:text-white dark:hover:border-primary/60 dark:hover:bg-white/15"
                    }`}
                  >
                    <span>{value} — {tr(labelText)}</span>
                    {selected ? <span className="text-[11px] font-black uppercase">{tr("Selected")}</span> : null}
                  </button>
                );
              })}
            </div>

            <div className="mt-5 flex items-center justify-between gap-3">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={currentCard === 0}
                onClick={() => setCurrentCard((step) => Math.max(0, step - 1))}
              >
                <ChevronLeft className="mr-1 h-4 w-4" />{" "}{tr("Previous")}</Button>
              {currentCard < t.ppd.epdsQuestions.length - 1 ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={() =>
                    setCurrentCard((step) => Math.min(t.ppd.epdsQuestions.length - 1, step + 1))
                  }
                >{tr("Next")}{" "}<ChevronRight className="ml-1 h-4 w-4" />
                </Button>
              ) : (
                <Badge className="bg-emerald-600 text-white">{tr("Final question")}</Badge>
              )}
            </div>
          </div>

          {(currentCard === t.ppd.epdsQuestions.length - 1 || showJournalBox) ? (
            <div className="mt-5">
              <TextAreaField
                label={t.ppd.optionalJournal}
                value={journal}
                onChange={(event) => setJournal(event.target.value)}
                placeholder={t.ppd.journalPlaceholder}
              />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowJournalBox(true)}
              className="mt-4 text-xs font-bold text-primary hover:underline"
            >{tr("+ Add optional mood reflection note")}</button>
          )}

          {error ? <p className="mt-3 text-xs font-bold text-danger">{error}</p> : null}

          {currentCard === t.ppd.epdsQuestions.length - 1 ? (
            <>
              <Button className="mt-5 w-full" disabled={!allAnswered} onClick={() => void submit()}>
                {t.ppd.submitAssessment}
              </Button>
              {!allAnswered ? (
                <p className="mt-2 text-center text-[11px] font-bold text-muted dark:text-white/70">{t.ppd.answerAllQuestions}</p>
              ) : null}
            </>
          ) : (
            <div className="mt-4 flex items-center justify-between text-[11px] text-muted">
              <span>{tr("Step through all 10 flashcards to submit, or review your answers.")}</span>
              <button
                type="button"
                onClick={() => setCurrentCard(t.ppd.epdsQuestions.length - 1)}
                className="font-bold text-primary hover:underline"
              >{tr("Jump to submit")}</button>
            </div>
          )}
        </Card>

        <div className="space-y-6">
          {result ? (
            <Card className="p-6">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black uppercase tracking-wider text-muted">{tr("Assessment Outcome")}</span>
                <Button variant="secondary" size="sm" onClick={handleDownloadPPDReport} className="gap-1 text-xs">
                  <Download className="h-3 w-3" />{" "}{tr("Report PDF")}</Button>
              </div>

              <div className="mt-4 flex items-center gap-4">
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300">
                  <ShieldAlert className="h-7 w-7" />
                </div>
                <div>
                  <h3 className="text-2xl font-black text-ink">{tr("Score: {0}/30", result.epds_score)}</h3>
                  <p className="text-xs font-bold capitalize text-primary">{tr("Risk Tier: {0}", result.risk_level)}</p>
                </div>
              </div>

              <Progress value={Math.min(100, (result.epds_score * 100) / 30)} className="mt-4" />

              <div className="mt-4 rounded-xl bg-lavender-50/50 p-3 text-xs text-muted">
                <p>
                  <span className="font-bold text-ink">{tr("Sentiment Telemetry:")}</span> {tr(result.sentiment)}
                </p>
                <p className="mt-1">
                  {result.epds_score >= 10
                    ? tr("Care recommendation: We advise sharing this screening summary with your doctor or reaching out to your care circle for continuous emotional support.")
                    : tr("Your answers suggest positive emotional adaptation. Reach out to your care circle whenever needed.")}
                </p>
              </div>
            </Card>
          ) : (
            <Card className="p-6">
              <SectionHeader title={t.ppd.currentResult} />
              <IconNote icon={ShieldAlert} title={t.ppd.noAssessmentYet} text={t.ppd.noAssessmentDesc} />
            </Card>
          )}

          <Card className="p-6">
            <h3 className="mb-4 text-sm font-black text-ink">{tr("Assessment History")}</h3>
            <DataTable
              rows={history.map((item) => ({
                date: formatDate(item.created_at),
                score: `${item.epds_score}/30`,
                risk: item.risk_level,
              }))}
              columns={[msg("date"), msg("score"), msg("risk")]}
            />
          </Card>
        </div>
      </div>
    </Page>
  );
}

function LengthStepper({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  const { t } = useLanguage();
  const labelId = useId();
  return (
    <div>
      <p id={labelId} className="text-sm font-bold text-muted">
        {label}
      </p>
      <div role="group" aria-labelledby={labelId} className="mt-2 flex items-center gap-2">
        <Button
          type="button"
          variant="secondary"
          className="h-11 w-11 rounded-2xl px-0 text-lg"
          aria-label={`${t.cycle.decrease}: ${label}`}
          disabled={value <= min}
          onClick={() => onChange(value - 1)}
        >
          −
        </Button>
        <output aria-live="polite" className="flex h-11 flex-1 items-center justify-center rounded-2xl border border-line bg-surface text-sm font-black text-ink">
          {value} {t.common.days}
        </output>
        <Button
          type="button"
          variant="secondary"
          className="h-11 w-11 rounded-2xl px-0 text-lg"
          aria-label={`${t.cycle.increase}: ${label}`}
          disabled={value >= max}
          onClick={() => onChange(value + 1)}
        >
          +
        </Button>
      </div>
      <p className="mt-1 text-[11px] font-semibold text-muted">
        {min}–{max} {t.common.days}
      </p>
    </div>
  );
}

const PHASE_TIP_KEY: Record<CyclePhase, "tipPeriod" | "tipFollicular" | "tipOvulation" | "tipLuteal"> = {
  period: "tipPeriod",
  follicular: "tipFollicular",
  ovulation: "tipOvulation",
  luteal: "tipLuteal",
};

export function CyclePage() {
  const { t } = useLanguage();
  const [saved, setSaved] = useState<CyclePrediction | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [date, setDate] = useState("");
  const [cycleLength, setCycleLength] = useState(DEFAULT_CYCLE_LENGTH);
  const [periodLength, setPeriodLength] = useState(readPeriodLength);
  const edited = useRef(false);

  useEffect(() => {
    api
      .cyclePrediction()
      .then((prediction) => {
        setSaved(prediction);
        if (prediction && !edited.current) {
          setDate(prediction.last_period_date);
          setCycleLength(clamp(prediction.cycle_length, CYCLE_LENGTH_MIN, CYCLE_LENGTH_MAX));
        }
      })
      .catch(() => undefined);
  }, []);

  const today = todayDayNumber();
  const parsedStart = parseIsoDay(date);
  const startDay = parsedStart !== null && parsedStart <= today ? parsedStart : null;
  const layout = useMemo(() => cycleLayout(periodLength, cycleLength), [periodLength, cycleLength]);
  const summary = startDay !== null ? cycleSummary(startDay, layout, today) : null;
  const dirty = !saved || saved.last_period_date !== date || saved.cycle_length !== cycleLength;

  const shortDate = (dayNumber: number) => formatDate(dayNumberToDate(dayNumber), { day: "numeric", month: "short", timeZone: "UTC" });
  const longDate = (dayNumber: number) =>
    formatDate(dayNumberToDate(dayNumber), { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const inDays = (days: number) => (days <= 0 ? t.common.today : days === 1 ? t.cycle.inOneDay : t.cycle.inDays.replace("{n}", String(days)));

  function change(update: () => void) {
    edited.current = true;
    setNotice("");
    update();
  }

  async function save() {
    if (startDay === null) return;
    setError("");
    setNotice("");
    setSaving(true);
    try {
      await api.createCycle(date, cycleLength);
      setSaved(await api.cyclePrediction());
      setNotice(t.common.saved);
    } catch (reason) {
      setError(reason instanceof Error ? tr(reason.message) : tr("Cycle entry failed"));
    } finally {
      setSaving(false);
    }
  }

  const cycleStart = summary ? today - summary.cycleDay + 1 : null;
  const phaseName: Record<CyclePhase, string> = {
    period: t.cycle.legendPeriod,
    follicular: t.cycle.legendFollicular,
    ovulation: t.cycle.legendOvulation,
    luteal: t.cycle.legendLuteal,
  };

  return (
    <Page title={t.cycle.title} subtitle={t.cycle.subtitle}>
      <div className="space-y-6">
        <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
          <Card className="p-6">
            <SectionHeader title={t.cycle.formTitle} subtitle={t.cycle.formSubtitle} />
            <div className="mt-4 space-y-5">
              <FormField
                label={t.cycle.lastPeriodDate}
                type="date"
                value={date}
                max={dayNumberToIso(today)}
                onChange={(event) => change(() => setDate(event.target.value))}
              />
              <LengthStepper
                label={t.cycle.periodLength}
                value={periodLength}
                min={PERIOD_LENGTH_MIN}
                max={PERIOD_LENGTH_MAX}
                onChange={(value) =>
                  change(() => {
                    const next = clamp(value, PERIOD_LENGTH_MIN, PERIOD_LENGTH_MAX);
                    setPeriodLength(next);
                    storePeriodLength(next);
                  })
                }
              />
              <LengthStepper
                label={t.cycle.cycleLength}
                value={cycleLength}
                min={CYCLE_LENGTH_MIN}
                max={CYCLE_LENGTH_MAX}
                onChange={(value) => change(() => setCycleLength(clamp(value, CYCLE_LENGTH_MIN, CYCLE_LENGTH_MAX)))}
              />
              {error ? <p className="text-xs font-bold text-danger">{error}</p> : null}
              {notice ? (
                <p role="status" className="text-xs font-bold text-success">
                  {notice}
                </p>
              ) : null}
              <Button className="w-full" disabled={startDay === null || !dirty || saving} onClick={() => void save()}>
                {t.cycle.saveCycle}
              </Button>
            </div>
          </Card>

          <Card className="p-6">
            {summary ? (
              <div className="space-y-5">
                <div className="flex flex-col items-center gap-5 sm:flex-row">
                  <CycleWheel layout={layout} cycleDay={summary.cycleDay} topLabel={t.cycle.cycleDay} bottomLabel={`/ ${layout.cycleLength}`} />
                  <div className="min-w-0 text-center sm:text-left">
                    <p className="text-xs font-bold uppercase tracking-wider text-muted">{t.cycle.rightNow}</p>
                    <p className="mt-1 text-2xl font-black text-ink" data-testid="cycle-current-phase">
                      {phaseName[summary.phase]}
                    </p>
                    <p className="mt-1 text-sm text-muted">{t.cycle[PHASE_TIP_KEY[summary.phase]]}</p>
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <StatTile label={t.cycle.nextPeriod} value={longDate(summary.nextPeriod)} note={inDays(summary.daysUntilNextPeriod)} />
                  <StatTile label={t.cycle.nextOvulation} value={longDate(summary.nextOvulation)} note={inDays(summary.nextOvulation - today)} />
                  <StatTile label={t.cycle.fertilityWindow} value={`${shortDate(summary.fertileStart)} – ${shortDate(summary.fertileEnd)}`} />
                </div>
                <p className="flex items-start gap-2 rounded-2xl bg-lavender-50 p-3 text-xs leading-relaxed text-muted">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                  {t.cycle.estimateNote}
                </p>
              </div>
            ) : (
              <IconNote icon={CalendarDays} title={t.cycle.noPrediction} text={t.cycle.noPredictionDesc} />
            )}
          </Card>
        </div>

        {summary && cycleStart !== null ? (
          <Card className="p-6">
            <SectionHeader title={t.cycle.phasesTitle} subtitle={t.cycle.calendarSubtitle} />
            <ul className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {phaseSegments(layout).map((segment) => (
                <li
                  key={segment.phase}
                  className={cn(
                    "rounded-2xl border border-line p-4",
                    summary.phase === segment.phase && "border-primary/60 bg-lavender-50",
                  )}
                >
                  <div className="flex items-center gap-2">
                    <span aria-hidden="true" className={cn("h-3 w-3 rounded-full", CELL_CLASS[segment.phase])} />
                    <span className="text-sm font-black text-ink">{phaseName[segment.phase]}</span>
                  </div>
                  <p className="mt-1 text-xs font-semibold text-muted">
                    {t.cycle.cycleDay} {segment.from}–{segment.to} · {shortDate(cycleStart + segment.from - 1)} – {shortDate(cycleStart + segment.to - 1)}
                  </p>
                  <p className="mt-2 text-xs text-muted">{t.cycle[PHASE_TIP_KEY[segment.phase]]}</p>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}

        <Card className="p-6">
          <SectionHeader title={t.cycle.calendarHeading} subtitle={t.cycle.calendarSubtitle} />
          <div className="mt-4 space-y-4">
            <CycleLegend />
            <CycleCalendar key={startDay ?? "none"} startDay={startDay} layout={layout} />
          </div>
        </Card>
      </div>
    </Page>
  );
}

export function EmergencyPage() {
  const { t } = useLanguage();
  const { user } = useAuth();
  const isMother = user?.role === "mother";
  // Her saved emergency contact; null while loading or when it could not be loaded.
  const [contact, setContact] = useState<string | null>(null);

  useEffect(() => {
    if (!isMother) return;
    let active = true;
    api
      .profile()
      .then((profile) => active && setContact(profile.emergency_contact?.trim() ?? ""))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [isMother]);
  const contactNumber = contact?.match(/\+?\d[\d\s-]{5,}/)?.[0].replace(/[\s-]/g, "");

  return (
    <Page title={t.emergency.title} subtitle={t.emergency.subtitle}>
      {/* Urgent Warning Header */}
      <Card className="overflow-hidden border-rose-200 bg-gradient-to-br from-rose-600 via-rose-700 to-purple-800 p-8 text-white shadow-card">
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/20 backdrop-blur-md">
            <AlertTriangle className="h-6 w-6 text-white" />
          </div>
          <div>
            <span className="text-xs font-black uppercase tracking-wider text-white/75">{tr("Maternal Rapid Response")}</span>
            <h2 className="text-2xl font-black md:text-4xl">{t.emergency.mainHeading}</h2>
          </div>
        </div>

        <p className="mt-4 max-w-3xl text-sm leading-relaxed text-white/90">
          {t.emergency.mainText}
        </p>

        <div className="mt-6 flex flex-wrap gap-3">
          <Button
            variant="secondary"
            className="bg-white text-rose-700 hover:bg-white/90 font-black gap-2"
            onClick={() => window.open("tel:112")}
          >
            <PhoneCall className="h-4 w-4" />{" "}{tr("Dial National Emergency 112")}</Button>
          {contactNumber && (
            <Button
              variant="secondary"
              className="bg-white/20 text-white hover:bg-white/30 font-bold border border-white/30 gap-2"
              onClick={() => window.open(`tel:${contactNumber}`)}
            >
              <PhoneCall className="h-4 w-4" />{" "}{tr("Call my emergency contact")}</Button>
          )}
        </div>
        {contact !== null && !contactNumber && (
          <p className="mt-4 text-xs font-bold text-white">
            {tr("No emergency contact number is saved.")}{" "}
            <Link to="/profile" className="underline">{tr("Add one in your profile")}</Link>
          </p>
        )}
      </Card>

      {/* Helplines Directory */}
      <div className="mt-6 grid gap-4 sm:grid-cols-3">
        <Card className="border-lavender-100 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-black text-ink">{tr("National Emergency")}</h3>
            <Badge className="bg-rose-100 text-rose-700">{tr("24/7 Police & Fire")}</Badge>
          </div>
          <div className="mt-3 text-2xl font-black text-primary">112</div>
          <p className="mt-1 text-xs text-muted">{tr("All-India unified emergency service")}</p>
          <Button size="sm" variant="secondary" className="mt-4 w-full" onClick={() => window.open("tel:112")}>{tr("Call 112")}</Button>
        </Card>

        <Card className="border-lavender-100 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-black text-ink">{tr("Ambulance Service")}</h3>
              <Badge className="bg-warning/15 text-orange-700 dark:text-orange-300">{tr("Medical Transit")}</Badge>
            </div>
            <div className="mt-3 text-2xl font-black text-orange-700 dark:text-orange-300">108 / 102</div>
          <p className="mt-1 text-xs text-muted">{tr("Free maternal & infant ambulance")}</p>
          <Button size="sm" variant="secondary" className="mt-4 w-full" onClick={() => window.open("tel:108")}>{tr("Call 108")}</Button>
        </Card>

        <Card className="border-lavender-100 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-black text-ink">{tr("Maternal Health Helpline")}</h3>
            <Badge className="bg-emerald-100 text-emerald-700">{tr("Tele-triage")}</Badge>
          </div>
          <div className="mt-3 text-2xl font-black text-emerald-600">104</div>
          <p className="mt-1 text-xs text-muted">{tr("State health information & clinical advice")}</p>
          <Button size="sm" variant="secondary" className="mt-4 w-full" onClick={() => window.open("tel:104")}>{tr("Call 104")}</Button>
        </Card>
      </div>
    </Page>
  );
}
