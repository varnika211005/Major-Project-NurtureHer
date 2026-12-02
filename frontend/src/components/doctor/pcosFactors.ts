export type PcosFactor = { feature: string; value: number; shap_value: number };

const YES_NO_FEATURES = new Set(["Weight gain", "Hair growth", "Skin darkening", "Hair loss", "Pimples"]);

export function formatFactorValue(feature: string, value: number): string {
  if (YES_NO_FEATURES.has(feature)) return value >= 1 ? "Yes" : "No";
  if (feature === "Cycle") return `Category ${value}`;
  if (feature === "Period duration") return `${value} days`;
  if (feature === "BMI") return value.toFixed(1);
  return String(value);
}
