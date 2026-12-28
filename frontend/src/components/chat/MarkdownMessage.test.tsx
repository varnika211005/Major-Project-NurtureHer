import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MarkdownMessage } from "./MarkdownMessage";

describe("MarkdownMessage", () => {
  it("renders headings, emphasis and lists instead of raw Markdown symbols", () => {
    const reply = "### Rest tips\n\n**Sleep** when the baby sleeps and *drink* water.\n\n- Short naps\n- Light meals\n\n1. First\n2. Second";
    const { container } = render(<MarkdownMessage content={reply} />);
    expect(screen.getByRole("heading", { name: "Rest tips" })).toBeInTheDocument();
    expect(container.querySelector("strong")).toHaveTextContent("Sleep");
    expect(container.querySelector("em")).toHaveTextContent("drink");
    expect(container.querySelectorAll("ul > li")).toHaveLength(2);
    expect(container.querySelectorAll("ol > li")).toHaveLength(2);
    expect(container.textContent).not.toMatch(/###|\*\*/);
  });

  it("keeps single line breaks inside a paragraph", () => {
    const { container } = render(<MarkdownMessage content={"Line one\nLine two"} />);
    expect(container.querySelector("p")).toHaveClass("whitespace-pre-line");
    expect(container.querySelector("p")?.textContent).toBe("Line one\nLine two");
  });

  it("does not render raw HTML or javascript links", () => {
    const { container } = render(
      <MarkdownMessage content={'<img src=x onerror="alert(1)"><b>bold</b> [click](javascript:alert(1))'} />,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("b")).toBeNull();
    const link = container.querySelector("a");
    expect(link?.getAttribute("href") ?? "").not.toMatch(/^javascript:/i);
  });
});
