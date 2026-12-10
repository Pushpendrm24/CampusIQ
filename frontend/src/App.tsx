import { Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Compass } from "lucide-react";
import { Layout } from "./components/Layout";
import { useAuth } from "./lib/auth";
import { ConfirmProvider, ModeProvider, SettingsProvider, ToastProvider } from "./lib/contexts";
import { Dashboard } from "./pages/Dashboard";
import { Courses } from "./pages/Courses";
import { CourseDetail } from "./pages/CourseDetail";
import { Professors } from "./pages/Professors";
import { ProfessorDetail } from "./pages/ProfessorDetail";
import { CompareProfessors } from "./pages/CompareProfessors";
import { AcademicTools } from "./pages/AcademicTools";
import { StudentTools } from "./pages/StudentTools";
import { FileTools } from "./pages/FileTools";
import { Productivity } from "./pages/Productivity";
import { DataManagement } from "./pages/DataManagement";
import { Settings } from "./pages/Settings";
import { AdminLogin } from "./pages/AdminLogin";
import { AccountAccess } from "./pages/AccountAccess";
import { PersonalDashboard } from "./pages/PersonalDashboard";
import { AccountSettings } from "./pages/AccountSettings";
import { Card } from "./components/ui";

function NotFound() {
  return (
    <Card className="flex flex-col items-center gap-3 px-6 py-16 text-center">
      <span className="flex h-11 w-11 items-center justify-center rounded-full bg-electric/10 text-sky">
        <Compass size={20} />
      </span>
      <div>
        <h1 className="text-lg font-semibold text-ink">This page does not exist</h1>
        <p className="mt-1 text-sm text-muted">
          The address may be mistyped, or the page may have moved.
        </p>
      </div>
      <Link
        to="/"
        className="rounded-lg bg-electric px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-500"
      >
        Back to dashboard
      </Link>
    </Card>
  );
}

function RequireAdmin({ children }: { children: React.ReactNode }) {
  const { authenticated, loading } = useAuth();
  const location = useLocation();
  if (loading) {
    return <div className="mx-auto max-w-3xl py-16 text-center text-sm text-muted">Checking admin session…</div>;
  }
  if (!authenticated) {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  return children;
}

function LegacyDataRoute() {
  const location = useLocation();
  return (
    <RequireAdmin>
      <Navigate to={`/admin${location.search}`} replace />
    </RequireAdmin>
  );
}

function HomeRoute() {
  const { account, authenticated } = useAuth();
  if (authenticated) return <Dashboard />;
  return account ? <PersonalDashboard /> : <Dashboard />;
}

function RequireAccount({ children }: { children: React.ReactNode }) {
  const { account, loading } = useAuth();
  const location = useLocation();
  if (loading) return <div className="mx-auto max-w-3xl py-16 text-center text-sm text-muted">Loading account…</div>;
  if (!account) return <Navigate to="/account" replace state={{ from: location.pathname }} />;
  return children;
}

export function App() {
  return (
    <ToastProvider>
      <ModeProvider>
        <SettingsProvider>
          <ConfirmProvider>
            <Routes>
              <Route path="/login" element={<AdminLogin />} />
              <Route path="/account" element={<AccountAccess />} />
              <Route path="/account/verify" element={<AccountAccess />} />
              <Route element={<Layout />}>
                <Route index element={<HomeRoute />} />
                <Route path="home" element={<RequireAccount><PersonalDashboard /></RequireAccount>} />
                <Route path="preferences" element={<RequireAccount><AccountSettings /></RequireAccount>} />
                <Route path="courses" element={<Courses />} />
                <Route path="courses/:courseId" element={<CourseDetail />} />
                <Route path="professors" element={<Professors />} />
                <Route path="professors/compare" element={<CompareProfessors />} />
                <Route path="professors/:professorId" element={<ProfessorDetail />} />
                <Route path="tools/academic" element={<AcademicTools />} />
                <Route path="tools/student" element={<StudentTools />} />
                <Route path="tools/files" element={<FileTools />} />
                <Route path="productivity" element={<Productivity />} />
                <Route path="data" element={<LegacyDataRoute />} />
                <Route path="admin" element={<RequireAdmin><DataManagement /></RequireAdmin>} />
                <Route path="settings" element={<RequireAdmin><Settings /></RequireAdmin>} />
                <Route path="*" element={<NotFound />} />
              </Route>
            </Routes>
          </ConfirmProvider>
        </SettingsProvider>
      </ModeProvider>
    </ToastProvider>
  );
}
