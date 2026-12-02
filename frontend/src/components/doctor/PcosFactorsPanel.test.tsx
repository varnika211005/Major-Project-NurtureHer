import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PcosFactorsPanel } from "./PcosFactorsPanel";
import { formatFactorValue } from "./pcosFactors";

describe("PcosFactorsPanel", () => {
  it("lists factors with direction and percentage-point contribution", () => {
    render(
      <PcosFactorsPanel
        factors={[
          { feature: "Hair growth", value: 1, shap_value: 0.143 },
          { feature: "BMI", value: 31.04, shap_value: 0.05 },
          { feature: "Cycle", value: 2, shap_value: -0.08 },
        ]}
      />,
    );
    const panel = screen.getByRole("region", { name: "Top contributing factors" });
    const items = within(panel).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("Hair growth: Yes");
    expect(items[0]).toHaveTextContent("raises risk +14 pts");
    expect(items[1]).toHaveTextContent("BMI: 31.0");
    expect(items[2]).toHaveTextContent("Cycle: Category 2");
    expect(items[2]).toHaveTextContent("lowers risk −8 pts");
  });

  it("explains when factors are unavailable", () => {
    const { container, rerender } = render(<PcosFactorsPanel factors={null} />);
    expect(within(container).getByText(/Contributing factors unavailable/)).toBeInTheDocument();
    rerender(<PcosFactorsPanel factors={[]} />);
    expect(within(container).queryByRole("region", { name: "Top contributing factors" })).not.toBeInTheDocument();
    expect(within(container).getByText(/Contributing factors unavailable/)).toBeInTheDocument();
  });

  it("formats each feature type", () => {
    expect(formatFactorValue("Pimples", 0)).toBe("No");
    expect(formatFactorValue("Period duration", 6)).toBe("6 days");
    expect(formatFactorValue("Age", 29)).toBe("29");
  });
});
