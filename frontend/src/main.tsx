import { MotionConfig } from "framer-motion";
import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import App from "@/App";
import { AuthProvider } from "@/context/AuthContext";
import { LanguageProvider } from "@/context/LanguageContext";
import { ThemeProvider } from "@/context/ThemeContext";
import { LANGUAGE_STORAGE_KEY } from "@/context/language-context";
import { SUPPORTED_LANGUAGES } from "@/i18n";
import { loadUiLanguage } from "@/i18n/tr";
import "@/index.css";
import "@/pwa";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      refetchOnWindowFocus: false,
    },
  },
});

async function start() {
  // Load the saved language's phrases first, so the page does not open in English and then switch.
  const saved = SUPPORTED_LANGUAGES.find((item) => item.code === localStorage.getItem(LANGUAGE_STORAGE_KEY));
  if (saved) await loadUiLanguage(saved.code).catch(() => undefined);

  ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AuthProvider>
          <LanguageProvider>
            <BrowserRouter>
              {/* framer-motion follows the system's reduced-motion setting everywhere. */}
              <MotionConfig reducedMotion="user">
                <App />
              </MotionConfig>
            </BrowserRouter>
          </LanguageProvider>
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>
  </React.StrictMode>,
  );
}

void start();
