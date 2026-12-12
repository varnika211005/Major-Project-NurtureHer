import { AnimatePresence } from "framer-motion";
import { lazy, Suspense } from "react";
import { Route, Routes, useLocation, Navigate } from "react-router-dom";
import { LoadingSkeleton } from "@/components/common/States";
import { RequireRole } from "@/components/auth/RequireRole";
import { useAuth } from "@/context/useAuth";
import { AuthPage } from "@/pages/AuthPages";
import { AppShell } from "@/layout/AppShell";

const Dashboard = lazy(() => import("@/pages/Dashboard").then((m) => ({ default: m.Dashboard })));
const DoctorDashboard = lazy(() => import("@/pages/DoctorDashboard").then((m) => ({ default: m.DoctorDashboard })));
const AdminDashboard = lazy(() => import("@/pages/AdminDashboard").then((m) => ({ default: m.AdminDashboard })));
const ReportsZone = lazy(() => import("@/pages/ReportsZone").then((m) => ({ default: m.ReportsZone })));
const MessagesPage = lazy(() => import("@/pages/MessagesPage").then((m) => ({ default: m.MessagesPage })));
const NutritionPage = lazy(() => import("@/pages/NutritionPage").then((m) => ({ default: m.NutritionPage })));
const CareCircleQR = lazy(() => import("@/pages/CareCircleQR").then((m) => ({ default: m.CareCircleQRPage })));
const CaregiverPage = lazy(() => import("@/pages/CaregiverPage").then((m) => ({ default: m.CaregiverPage })));
const HerReachPage = lazy(() => import("@/pages/HerReach").then((m) => ({ default: m.HerReachPage })));

const Coach = lazy(() => import("@/pages/Coach").then((m) => ({ default: m.Coach })));
const PCOSPage = lazy(() => import("@/pages/ClinicalPages").then((m) => ({ default: m.PCOSPage })));
const PPDPage = lazy(() => import("@/pages/ClinicalPages").then((m) => ({ default: m.PPDPage })));
const CyclePage = lazy(() => import("@/pages/ClinicalPages").then((m) => ({ default: m.CyclePage })));
const EmergencyPage = lazy(() => import("@/pages/ClinicalPages").then((m) => ({ default: m.EmergencyPage })));
const ChatHistoryPage = lazy(() => import("@/pages/SupportPages").then((m) => ({ default: m.ChatHistoryPage })));
const JournalPage = lazy(() => import("@/pages/SupportPages").then((m) => ({ default: m.JournalPage })));
const ProfilePage = lazy(() => import("@/pages/SupportPages").then((m) => ({ default: m.ProfilePage })));
const SettingsPage = lazy(() => import("@/pages/SupportPages").then((m) => ({ default: m.SettingsPage })));
const LogoutPage = lazy(() => import("@/pages/SupportPages").then((m) => ({ default: m.LogoutPage })));
const NotFoundPage = lazy(() => import("@/pages/SupportPages").then((m) => ({ default: m.NotFoundPage })));
const LandingPage = lazy(() => import("@/pages/landing/LandingPage"));
// The one-click demo page (and its VITE_DEMO_* credentials) exists only in dev builds:
// `import.meta.env.DEV` is false in `vite build`, so the import is dropped from production bundles.
const DemoPage = import.meta.env.DEV ? lazy(() => import("@/pages/DemoPage").then((m) => ({ default: m.DemoPage }))) : null;
const DistrictAnalyticsPage = lazy(() => import("@/pages/DistrictAnalyticsPage").then((m) => ({ default: m.DistrictAnalyticsPage })));
const EducationLibraryPage = lazy(() => import("@/pages/EducationLibraryPage").then((m) => ({ default: m.EducationLibraryPage })));

export default function App() {
  const location = useLocation();
  const { user, loading } = useAuth();

  if (loading) return <LoadingSkeleton />;
  if (!user)
    return (
      <Suspense fallback={<LoadingSkeleton />}>
        <Routes location={location} key={location.pathname}>
          {/* Public landing page is the homepage for visitors */}
          <Route path="/login" element={<AuthPage initialMode="login" />} />
          <Route path="/register" element={<AuthPage initialMode="register" />} />
          <Route path="/internal/admin/login" element={<AuthPage initialMode="login" adminOnly />} />
          <Route path="/admin" element={<Navigate to="/internal/admin/login" replace />} />
          {DemoPage && <Route path="/demo" element={<DemoPage />} />}
          <Route path="/library" element={<EducationLibraryPage />} />
          <Route path="/offline-library" element={<EducationLibraryPage />} />
          <Route path="*" element={<LandingPage />} />
        </Routes>
      </Suspense>
    );

  // Smart role-based home landing
  const getHomeElement = () => {
    if (user.role === "doctor") return <DoctorDashboard />;
    if (user.role === "admin") return <AdminDashboard />;
    if (user.role === "caregiver") return <CaregiverPage />;
    // Mothers land on the merged dashboard at its own address, so the sidebar highlights it.
    if (user.role === "mother") return <Navigate to="/dashboard" replace />;
    return <Dashboard />;
  };

  return (
    <AppShell>
      <AnimatePresence mode="wait">
        <Suspense fallback={<LoadingSkeleton />}>
          <Routes location={location} key={location.pathname}>
            {/* Dynamic Role Landing */}
            <Route path="/" element={getHomeElement()} />

            {/* Role Dedicated Portals */}
            <Route
              path="/doctor"
              element={
                <RequireRole roles={["doctor", "admin"]}>
                  <DoctorDashboard />
                </RequireRole>
              }
            />
            <Route
              path="/admin"
              element={
                <RequireRole roles={["admin"]}>
                  <AdminDashboard />
                </RequireRole>
              }
            />

            {/* Core Health & Care Tools */}
            <Route
              path="/dashboard"
              element={
                <RequireRole roles={["mother"]}>
                  <Dashboard />
                </RequireRole>
              }
            />
            {/* Health Insights now lives on the dashboard (C1). */}
            <Route path="/insights" element={<Navigate to="/dashboard" replace />} />
            <Route
              path="/coach"
              element={
                user.role === "caregiver" ? (
                  <Navigate to="/caregiver?tab=coach" replace />
                ) : user.role === "doctor" ? (
                  <Navigate to="/doctor?tab=assistant" replace />
                ) : (
                  <Coach />
                )
              }
            />
            <Route path="/chat-history" element={<ChatHistoryPage />} />
            <Route
              path="/cycle"
              element={
                <RequireRole roles={["mother"]}>
                  <CyclePage />
                </RequireRole>
              }
            />
            <Route
              path="/pcos"
              element={
                <RequireRole roles={["mother"]}>
                  <PCOSPage />
                </RequireRole>
              }
            />
            <Route
              path="/ppd"
              element={
                <RequireRole roles={["mother"]}>
                  <PPDPage />
                </RequireRole>
              }
            />
            <Route
              path="/journal"
              element={
                <RequireRole roles={["mother"]}>
                  <JournalPage />
                </RequireRole>
              }
            />
            <Route path="/nutrition" element={<NutritionPage />} />
            <Route
              path="/messages"
              element={
                <RequireRole roles={["doctor"]}>
                  <MessagesPage />
                </RequireRole>
              }
            />
            <Route
              path="/carecircle"
              element={
                <RequireRole roles={["mother"]}>
                  <CareCircleQR />
                </RequireRole>
              }
            />
            <Route
              path="/caregiver"
              element={
                <RequireRole roles={["caregiver"]}>
                  <CaregiverPage />
                </RequireRole>
              }
            />
            <Route path="/herreach" element={<HerReachPage />} />
            <Route path="/library" element={<EducationLibraryPage />} />
            <Route
              path="/offline-library"
              element={user.role === "doctor" ? <Navigate to="/library" replace /> : <EducationLibraryPage />}
            />
            <Route path="/emergency" element={<EmergencyPage />} />
            <Route path="/reports" element={<ReportsZone />} />
            <Route
              path="/district-analytics"
              element={
                <RequireRole roles={["doctor", "admin"]}>
                  <DistrictAnalyticsPage />
                </RequireRole>
              }
            />

            {/* Account & Settings */}
            <Route path="/profile" element={<ProfilePage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/logout" element={<LogoutPage />} />
            {/* Auth entry points redirect home once signed in */}
            <Route path="/login" element={<Navigate to="/" replace />} />
            <Route path="/register" element={<Navigate to="/" replace />} />
            <Route path="/internal/admin/login" element={<Navigate to="/" replace />} />
            <Route path="/demo" element={<Navigate to="/" replace />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </Suspense>
      </AnimatePresence>
    </AppShell>
  );
}
