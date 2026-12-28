import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { afterEach, describe, expect, it } from "vitest";
import { loadUiLanguage, setUiLanguage, tr } from "./tr";
import hi from "./ui/hi";
import kn from "./ui/kn";
import ml from "./ui/ml";
import ta from "./ui/ta";
import te from "./ui/te";

const SRC = path.resolve(__dirname, "..");

/** Every English phrase that is a literal in a tr("…") or msg("…") call, also inside `a ? "x" : "y"` and `a || "x"`. */
function phrasesInSource(): string[] {
  const phrases = new Set<string>();
  const add = (text: string, isValue: boolean) => {
    if (!isValue || /^[A-Za-z][A-Za-z ]+$/.test(text)) phrases.add(text);
  };
  const collect = (node: ts.Node, isValue: boolean): void => {
    if (ts.isStringLiteralLike(node)) add(node.text, isValue);
    else if (ts.isParenthesizedExpression(node)) collect(node.expression, isValue);
    else if (ts.isConditionalExpression(node)) [node.whenTrue, node.whenFalse].forEach((part) => collect(part, isValue));
    else if (
      ts.isBinaryExpression(node) &&
      [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(node.operatorToken.kind)
    )
      [node.left, node.right].forEach((part) => collect(part, isValue));
  };
  for (const file of readdirSync(SRC, { recursive: true, encoding: "utf8" })) {
    if (!/\.tsx?$/.test(file) || /\.test\.tsx?$/.test(file)) continue;
    const source = ts.createSourceFile(file, readFileSync(path.join(SRC, file), "utf8"), ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && /^(tr|msg)$/.test(node.expression.getText(source))) {
        // Words passed as values count too: tr("{0} risk", up ? "raises" : "lowers").
        node.arguments.forEach((argument, index) => collect(argument, index > 0));
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return [...phrases].filter((phrase) => /[A-Za-z]/.test(phrase));
}

const placeholders = (text: string) => new Set(text.match(/\{\d+\}/g) ?? []);

describe("phrase dictionaries", () => {
  const phrases = phrasesInSource();

  it.each(Object.entries({ hi, kn, ta, te, ml }))("%s has every phrase used in the app", (_, dictionary) => {
    expect(phrases.length).toBeGreaterThan(1000);
    expect(phrases.filter((phrase) => !dictionary[phrase])).toEqual([]);
    // A translation may leave a value out ("record"/"records"), but it cannot use one that does not exist.
    const unknownValues = Object.entries(dictionary).filter(([english, translated]) =>
      [...placeholders(translated)].some((value) => !placeholders(english).has(value)),
    );
    expect(unknownValues).toEqual([]);
  });
});

describe("tr", () => {
  afterEach(() => setUiLanguage("en"));

  it("translates phrases, values and text made of several known sentences", async () => {
    await loadUiLanguage("hi");
    setUiLanguage("hi");
    expect(tr("Age")).toBe(hi["Age"]);
    expect(tr("breakfast")).toBe(hi["Breakfast"]);
    expect(tr("Patient: {0}", "Asha")).toBe(hi["Patient: {0}"].replace("{0}", "Asha"));
    expect(tr("User not found")).toBe(hi["User not found"]);
    expect(tr("Serve together. Rinse rice and dal.")).toBe(`${hi["Serve together."]} ${hi["Rinse rice and dal."]}`);
  });

  it("leaves unknown text and English unchanged", async () => {
    await loadUiLanguage("hi");
    expect(tr("Age")).toBe("Age");
    setUiLanguage("hi");
    expect(tr("Something typed by a user")).toBe("Something typed by a user");
    expect(tr(null)).toBe("");
  });
});
