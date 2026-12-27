import { useContext } from "react";
import { LanguageContext } from "@/context/language-context";

/** For components that call tr() but not useLanguage(): re-renders them when the language changes. */
export function useTr(): void {
  useContext(LanguageContext);
}
