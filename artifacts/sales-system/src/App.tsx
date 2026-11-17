import { useEffect } from "react";
import { Switch, Route, Router as WouterRouter, useLocation } from "wouter";
import { useHashLocation } from "wouter/use-hash-location";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider, useAuth, useIsAdmin, useHasPermission } from "@/lib/auth";
import { ThemeProvider } from "@/lib/theme";
import NotFound from "@/pages/not-found";
import Layout from "@/components/layout";

import Login from "@/pages/login";
import Dashboard from "@/pages/dashboard";
import Inventory from "@/pages/inventory";
import Sales from "@/pages/sales";
import Purchases from "@/pages/purchases";
import Customers from "@/pages/customers";
import Suppliers from "@/pages/suppliers";
import Finance from "@/pages/finance";
import Reports from "@/pages/reports";
import Users from "@/pages/users";
import Register from "@/pages/register";
import Salaries from "@/pages/salaries";
import CompanySettings from "@/pages/settings";
import Requisitions from "@/pages/requisitions";
import Stocktaking from "@/pages/stocktaking";


const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      staleTime: 1000 * 30,
      retry: 1,
    },
  },
});

const PERMITTED_ROUTE_ORDER: { path: string; permission: string }[] = [
  { path: "/sales", permission: "sales" },
  { path: "/dashboard", permission: "dashboard" },
  { path: "/inventory", permission: "inventory" },
  { path: "/stocktaking", permission: "inventory" },
  { path: "/purchases", permission: "purchases" },
  { path: "/customers", permission: "customers" },
  { path: "/suppliers", permission: "suppliers" },
  { path: "/finance", permission: "finance" },
  { path: "/register", permission: "register" },
  { path: "/reports", permission: "reports" },
  { path: "/salaries", permission: "salaries" },
  { path: "/requisitions", permission: "requisitions" },
  { path: "/settings", permission: "settings" },
  { path: "/users", permission: "users" },
];

function getFirstPermittedRoute(user: any, isAdmin: boolean): string {
  if (!user) return "/login";
  if (isAdmin || user.role === "admin") return "/sales";
  const perms = new Set<string>(user.permissions || []);
  for (const item of PERMITTED_ROUTE_ORDER) {
    if (perms.has(item.permission)) return item.path;
  }
  return "/login";
}

function ProtectedRoute({
  component: Component,
  adminOnly = false,
  permission,
  ...rest
}: any) {
  const { isAuthenticated, user } = useAuth();
  const isAdmin = useIsAdmin();
  const hasPermission = useHasPermission(permission);
  const [location, setLocation] = useLocation();

  const allowed = isAuthenticated && (isAdmin || (!adminOnly && hasPermission));

  useEffect(() => {
    if (!isAuthenticated) {
      setLocation("/login");
    } else if (!allowed) {
      const fallback = getFirstPermittedRoute(user, isAdmin);
      if (fallback !== location) {
        setLocation(fallback);
      }
    }
  }, [isAuthenticated, allowed, user, isAdmin, location]);

  if (!allowed) return null;

  return (
    <Layout>
      <Component {...rest} />
    </Layout>
  );
}

function RootRedirect() {
  const { isAuthenticated, user } = useAuth();
  const isAdmin = useIsAdmin();
  const [, setLocation] = useLocation();

  useEffect(() => {
    if (isAuthenticated) {
      const target = getFirstPermittedRoute(user, isAdmin);
      setLocation(target);
    } else {
      setLocation("/login");
    }
  }, [isAuthenticated, user, isAdmin]);

  return null;
}

function AppRoutes() {
  return (
    <Switch>
      <Route path="/" component={RootRedirect} />
      <Route path="/login" component={Login} />
      <Route
        path="/dashboard"
        component={() => <ProtectedRoute component={Dashboard} permission="dashboard" />}
      />
      <Route
        path="/inventory"
        component={() => <ProtectedRoute component={Inventory} permission="inventory" />}
      />
      <Route
        path="/sales"
        component={() => <ProtectedRoute component={Sales} permission="sales" />}
      />
      <Route
        path="/purchases"
        component={() => <ProtectedRoute component={Purchases} permission="purchases" />}
      />
      <Route
        path="/customers"
        component={() => <ProtectedRoute component={Customers} permission="customers" />}
      />
      <Route
        path="/suppliers"
        component={() => <ProtectedRoute component={Suppliers} permission="suppliers" />}
      />
      <Route
        path="/finance"
        component={() => <ProtectedRoute component={Finance} permission="finance" />}
      />
      <Route
        path="/reports"
        component={() => <ProtectedRoute component={Reports} permission="reports" />}
      />
      <Route
        path="/users"
        component={() => <ProtectedRoute component={Users} permission="users" />}
      />
      <Route
        path="/register"
        component={() => <ProtectedRoute component={Register} permission="register" />}
      />
      <Route
        path="/salaries"
        component={() => <ProtectedRoute component={Salaries} permission="salaries" />}
      />
      <Route
        path="/settings"
        component={() => (
          <ProtectedRoute component={CompanySettings} permission="settings" />
        )}
      />
      <Route
        path="/requisitions"
        component={() => <ProtectedRoute component={Requisitions} permission="requisitions" />}
      />
      <Route
        path="/stocktaking"
        component={() => <ProtectedRoute component={Stocktaking} permission={["stocktaking", "inventory"]} />}
      />
      <Route component={NotFound} />

    </Switch>
  );
}

function PointerEventsWatchdog() {
  useEffect(() => {
    const ensurePointerEvents = () => {
      if (document.body.style.pointerEvents === "none") {
        const hasOpenModal = document.querySelector(
          '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [data-radix-portal] [data-state="open"]'
        );
        if (!hasOpenModal) {
          document.body.style.pointerEvents = "";
        }
      }
    };

    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === "attributes" && m.attributeName === "style") {
          ensurePointerEvents();
        }
      }
    });

    observer.observe(document.body, { attributes: true, attributeFilter: ["style"] });
    window.addEventListener("focus", ensurePointerEvents);
    window.addEventListener("pointerdown", ensurePointerEvents, true);
    window.addEventListener("keydown", ensurePointerEvents, true);

    return () => {
      observer.disconnect();
      window.removeEventListener("focus", ensurePointerEvents);
      window.removeEventListener("pointerdown", ensurePointerEvents, true);
      window.removeEventListener("keydown", ensurePointerEvents, true);
    };
  }, []);

  return null;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <TooltipProvider>
          <PointerEventsWatchdog />
          <WouterRouter hook={useHashLocation}>
            <AuthProvider>
              <AppRoutes />
            </AuthProvider>
          </WouterRouter>
          <Toaster />
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

export default App;
