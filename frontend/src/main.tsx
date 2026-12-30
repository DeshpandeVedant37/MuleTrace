import { StrictMode, lazy, Suspense, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { MotionConfig } from "framer-motion";
import { BrowserRouter, Link, Route, Routes } from "react-router-dom";
import "./styles.css";
import { SessionProvider, useSession } from "./lib/session";
import { Empty, Skeleton, ToastProvider } from "./components/ui";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Workbench } from "./components/Workbench";
import Shell from "./components/Shell";
import Login from "./pages/Login";

const Overview = lazy(() => import("./pages/Overview")), Alerts = lazy(() => import("./pages/Alerts")), Network = lazy(() => import("./pages/Network"));
const Transactions = lazy(() => import("./pages/Transactions")), Trails = lazy(() => import("./pages/Trails")), Accounts = lazy(() => import("./pages/Accounts"));
const Account = lazy(() => import("./pages/Account")), Investigations = lazy(() => import("./pages/Investigations")), Investigation = lazy(() => import("./pages/Investigation"));
const Reports = lazy(() => import("./pages/Reports")), Settings = lazy(() => import("./pages/Settings"));

const page = (el: ReactNode) => <ErrorBoundary><Suspense fallback={<div className="space-y-4" role="status" aria-label="Loading page"><Skeleton className="h-8 w-80" /><Skeleton className="h-72" /></div>}>{el}</Suspense></ErrorBoundary>;

function App() {
  const { user, ready } = useSession();
  if (!ready) return null;
  if (!user) return <Login />;
  return (
    <Workbench><Routes><Route element={<Shell />}>
      <Route index element={page(<Overview />)} /><Route path="alerts" element={page(<Alerts />)} /><Route path="network" element={page(<Network />)} />
      <Route path="transactions" element={page(<Transactions />)} /><Route path="trails" element={page(<Trails />)} /><Route path="accounts" element={page(<Accounts />)} /><Route path="accounts/:id" element={page(<Account />)} />
      <Route path="investigations" element={page(<Investigations />)} /><Route path="investigations/:id" element={page(<Investigation />)} /><Route path="reports" element={page(<Reports />)} /><Route path="settings" element={page(<Settings />)} />
      <Route path="*" element={<Empty title="There is no page at this address" action={<Link className="btn btn-plain" to="/">Go to Overview</Link>} />} />
    </Route></Routes></Workbench>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><MotionConfig reducedMotion="user"><BrowserRouter><SessionProvider><ToastProvider><App /></ToastProvider></SessionProvider></BrowserRouter></MotionConfig></StrictMode>);
