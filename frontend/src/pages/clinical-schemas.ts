import { msg } from "@/i18n/msg";
import { z } from "zod";

function blankToUndefined(value: unknown): unknown {
  if (value === "" || value === null || value === undefined) return undefined;
  if (typeof value === "number" && Number.isNaN(value)) return undefined;
  if (typeof value === "string") {
    if (value.trim() === "") return undefined;
    const parsed = Number(value);
    return Number.isNaN(parsed) ? value : parsed;
  }
  return value;
}

export const pcosSchema = z.object({
  age: z.preprocess(
    blankToUndefined,
    z.number({ required_error: msg("Age is required."), invalid_type_error: msg("Age is required.") })
      .min(10, msg("Age must be at least 10."))
      .max(60, msg("Age must be 60 or below.")),
  ),
  bmi: z.preprocess(
    blankToUndefined,
    z.number({ required_error: msg("BMI is required."), invalid_type_error: msg("BMI is required.") })
      .positive(msg("BMI must be greater than 0."))
      .max(80, msg("BMI must be 80 or below.")),
  ),
  cycle: z.preprocess(
    blankToUndefined,
    z.custom<2 | 4>(
      (value): value is 2 | 4 => value === 2 || value === 4,
      msg("Please select a cycle category."),
    ),
  ),
  // Sent to the API as `cycle_length`, but it means PERIOD DURATION (days of bleeding):
  // the PCOS model's training column "Cycle length(days)" records 0-12 bleeding days,
  // not the 21-35 day gap between periods.
  cycleLength: z.preprocess(
    blankToUndefined,
    z.number({ required_error: msg("Period duration is required."), invalid_type_error: msg("Period duration is required.") })
      .min(1, msg("Period duration must be at least 1 day."))
      .max(15, msg("Period duration must be 15 days or below. Enter the days of bleeding, not the gap between periods.")),
  ),
  weightGain: z.boolean().default(false),
  hairGrowth: z.boolean().default(false),
  skinDarkening: z.boolean().default(false),
  hairLoss: z.boolean().default(false),
  pimples: z.boolean().default(false),
});

export type PCOSForm = z.infer<typeof pcosSchema>;

export const pcosBlankDefaults = {
  age: undefined as unknown as number,
  bmi: undefined as unknown as number,
  cycle: undefined as unknown as 2 | 4,
  cycleLength: undefined as unknown as number,
  weightGain: false,
  hairGrowth: false,
  skinDarkening: false,
  hairLoss: false,
  pimples: false,
};
