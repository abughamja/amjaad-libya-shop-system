import React, { useState, useEffect } from "react";
import { Link, useLocation } from "wouter";
import {
  LayoutDashboard,
  Package,
  ShoppingCart,
  ShoppingBag,
  Users,
  Truck,
  Wallet,
  Settings,
  LogOut,
  BarChart3,
  Moon,
  Sun,
  LockKeyhole,
  BadgeDollarSign,
  Menu,
  X,
  Building2,
  ChevronDown,
  ChevronLeft,
  ClipboardList,
  Boxes,
} from "lucide-react";

import { useAuth, useIsAdmin } from "@/lib/auth";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

type NavItem = {
  name: string;
  href: string;
  icon: React.ElementType;
};

type NavGroup = {
  name: string;
  icon: React.ElementType;
  children: NavItem[];
};

type NavEntry = NavItem | (NavGroup & { group: true });

const adminNav: NavEntry[] = [
  { name: "لوحة التحكم", href: "/dashboard", icon: LayoutDashboard },
  { name: "المبيعات", href: "/sales", icon: ShoppingCart },
  {
    group: true,
    name: "المخزون",
    icon: Package,
    children: [
      { name: "المنتجات والمخزون", href: "/inventory", icon: Package },
      { name: "جرد المخزون", href: "/stocktaking", icon: Boxes },
    ],
  },
  { name: "العملاء", href: "/customers", icon: Users },

  {
    group: true,
    name: "المشتريات",
    icon: ShoppingBag,
    children: [
      { name: "المشتريات", href: "/purchases", icon: ShoppingBag },
      { name: "المطلوبات", href: "/requisitions", icon: ClipboardList },
      { name: "الموردون", href: "/suppliers", icon: Truck },
    ],
  },
  {
    group: true,
    name: "المالية",
    icon: Wallet,
    children: [
      { name: "المالية", href: "/finance", icon: Wallet },
      { name: "الرواتب", href: "/salaries", icon: BadgeDollarSign },
      { name: "تسوية الكاشير", href: "/register", icon: LockKeyhole },
      { name: "التقارير", href: "/reports", icon: BarChart3 },
    ],
  },
  {
    group: true,
    name: "الإعدادات",
    icon: Settings,
    children: [
      { name: "المستخدمون", href: "/users", icon: Users },
      { name: "إعدادات الشركة", href: "/settings", icon: Building2 },
    ],
  },
];

const salesNav: NavEntry[] = [
  { name: "لوحة التحكم", href: "/dashboard", icon: LayoutDashboard },
  { name: "المبيعات", href: "/sales", icon: ShoppingCart },
  { name: "العملاء", href: "/customers", icon: Users },
  { name: "المالية", href: "/finance", icon: Wallet },
];

function isGroup(entry: NavEntry): entry is NavGroup & { group: true } {
  return "group" in entry && entry.group === true;
}

function groupContainsLocation(group: NavGroup, location: string) {
  return group.children.some((c) => location === c.href);
}

function NavLinks({
  nav,
  location,
  onClick,
}: {
  nav: NavEntry[];
  location: string;
  onClick?: () => void;
}) {
  const [openGroups, setOpenGroups] = useState<string[]>(() =>
    nav
      .filter(
        (e) => isGroup(e) && groupContainsLocation(e as NavGroup, location),
      )
      .map((e) => e.name),
  );

  useEffect(() => {
    nav.forEach((e) => {
      if (isGroup(e) && groupContainsLocation(e as NavGroup, location)) {
        setOpenGroups((prev) =>
          prev.includes(e.name) ? prev : [...prev, e.name],
        );
      }
    });
  }, [location, nav]);

  const toggleGroup = (name: string) => {
    setOpenGroups((prev) =>
      prev.includes(name) ? prev.filter((n) => n !== name) : [...prev, name],
    );
  };

  return (
    <div className="space-y-0.5">
      {nav.map((entry) => {
        if (isGroup(entry)) {
          const isOpen = openGroups.includes(entry.name);
          const hasActive = groupContainsLocation(entry, location);
          return (
            <div key={entry.name}>
              <button
                onClick={() => toggleGroup(entry.name)}
                className={cn(
                  "flex items-center gap-3 w-full px-3 py-2.5 rounded-md text-sm font-medium transition-colors",
                  hasActive
                    ? "bg-primary/10 text-primary"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <entry.icon
                  className={cn(
                    "h-5 w-5 shrink-0",
                    hasActive ? "text-primary" : "text-muted-foreground",
                  )}
                />
                <span className="flex-1 text-right">{entry.name}</span>
                <ChevronDown
                  className={cn(
                    "h-4 w-4 shrink-0 transition-transform duration-200",
                    isOpen ? "rotate-180" : "",
                  )}
                />
              </button>

              {isOpen && (
                <div className="mt-0.5 mb-1 mr-4 border-r border-border/60 pr-2 space-y-0.5">
                  {entry.children.map((child) => {
                    const isActive = location === child.href;
                    return (
                      <Link
                        key={child.href}
                        href={"#" + child.href}
                        onClick={onClick}
                        className={cn(
                          "flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition-colors",
                          isActive
                            ? "bg-primary/10 text-primary"
                            : "text-muted-foreground hover:bg-muted hover:text-foreground",
                        )}
                      >
                        <child.icon
                          className={cn(
                            "h-4 w-4 shrink-0",
                            isActive ? "text-primary" : "text-muted-foreground",
                          )}
                        />
                        <span>{child.name}</span>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          );
        }

        const isActive = location === entry.href;
        return (
          <Link
            key={entry.href}
            href={"#" + entry.href}
            onClick={onClick}
            className={cn(
              "flex items-center gap-3 px-3 py-2.5 rounded-md text-sm font-medium transition-colors",
              isActive
                ? "bg-primary/10 text-primary"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <entry.icon
              className={cn(
                "h-5 w-5 shrink-0",
                isActive ? "text-primary" : "text-muted-foreground",
              )}
            />
            <span>{entry.name}</span>
          </Link>
        );
      })}
    </div>
  );
}

const hrefToPermission: Record<string, string | string[]> = {
  "/dashboard": "dashboard",
  "/sales": "sales",
  "/inventory": "inventory",
  "/stocktaking": ["stocktaking", "inventory"],
  "/customers": "customers",

  "/purchases": "purchases",
  "/requisitions": "requisitions",
  "/suppliers": "suppliers",
  "/finance": "finance",
  "/salaries": "salaries",
  "/register": "register",
  "/reports": "reports",
  "/users": "users",
  "/settings": "settings",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  const [location] = useLocation();
  const { logout, user } = useAuth();
  const isAdmin = useIsAdmin();
  const { theme, toggleTheme } = useTheme();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const userPerms = Array.isArray(user?.permissions)
    ? user.permissions
    : (typeof user?.permissions === "string" ? JSON.parse(user.permissions || "[]") : []);

  const hasPerm = (href: string) => {
    if (isAdmin) return true;
    const required = hrefToPermission[href];
    if (!required) return true;
    if (Array.isArray(required)) {
      return required.some((p) => userPerms.includes(p));
    }
    return userPerms.includes(required);
  };

  const navigation = adminNav
    .map((entry) => {
      if (isGroup(entry)) {
        const allowedChildren = entry.children.filter((c) => hasPerm(c.href));
        if (allowedChildren.length === 0) return null;
        return { ...entry, children: allowedChildren };
      }
      return hasPerm(entry.href) ? entry : null;
    })
    .filter(Boolean) as NavEntry[];

  useEffect(() => {
    setDrawerOpen(false);
  }, [location]);

  useEffect(() => {
    if (drawerOpen) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [drawerOpen]);

  const flatNav = navigation.flatMap((e) => (isGroup(e) ? e.children : [e]));

  return (
    <div className="flex h-screen bg-background">
      {/* ── Desktop Sidebar ── */}
      <aside className="hidden md:flex w-64 bg-card border-l flex-col shadow-sm shrink-0">
        <div className="h-16 flex items-center justify-between px-4 border-b">
          <div className="flex items-center gap-2 text-primary">
            <ShoppingCart className="h-6 w-6 shrink-0" />
            <span className="text-xl font-bold">نظام المبيعات</span>
          </div>
          <button
            onClick={toggleTheme}
            className="p-1.5 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground transition-colors shrink-0"
            title={theme === "dark" ? "الوضع النهاري" : "الوضع الليلي"}
          >
            {theme === "dark" ? (
              <Sun className="h-4 w-4" />
            ) : (
              <Moon className="h-4 w-4" />
            )}
          </button>
        </div>

        <nav className="flex-1 py-4 px-3 overflow-y-auto">
          <NavLinks nav={navigation} location={location} />
        </nav>

        <div className="p-4 border-t space-y-2">
          {user && (
            <div className="px-3 py-2 rounded-md bg-muted/50 border">
              <p className="text-xs text-muted-foreground">المستخدم</p>
              <p className="text-sm font-semibold text-foreground">
                {user.username}
              </p>
              <p className="text-xs mt-0.5">
                <span
                  className={cn(
                    "px-1.5 py-0.5 rounded-full text-[11px] font-medium",
                    isAdmin
                      ? "bg-primary/10 text-primary"
                      : "bg-amber-500/10 text-amber-600 dark:text-amber-400",
                  )}
                >
                  {isAdmin ? "مدير" : "موظف مبيعات"}
                </span>
              </p>
            </div>
          )}
          <button
            onClick={logout}
            className="flex items-center gap-3 w-full px-3 py-2.5 text-sm font-medium text-destructive rounded-md hover:bg-destructive/10 transition-colors"
          >
            <LogOut className="h-5 w-5" />
            تسجيل الخروج
          </button>
        </div>
      </aside>

      {/* ── Mobile Drawer Overlay ── */}
      {drawerOpen && (
        <div
          className="md:hidden fixed inset-0 z-40 bg-black/50 backdrop-blur-sm"
          onClick={() => setDrawerOpen(false)}
        />
      )}

      {/* ── Mobile Drawer ── */}
      <div
        className={cn(
          "md:hidden fixed top-0 right-0 h-full w-72 max-w-[85vw] z-50 bg-card shadow-2xl flex flex-col transition-transform duration-300 ease-in-out",
          drawerOpen ? "translate-x-0" : "translate-x-full",
        )}
      >
        <div className="h-16 flex items-center justify-between px-4 border-b">
          <div className="flex items-center gap-2 text-primary">
            <ShoppingCart className="h-5 w-5 shrink-0" />
            <span className="text-lg font-bold">نظام المبيعات</span>
          </div>
          <button
            onClick={() => setDrawerOpen(false)}
            className="p-2 rounded-md text-muted-foreground hover:bg-muted transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 py-4 px-3 overflow-y-auto">
          <NavLinks
            nav={navigation}
            location={location}
            onClick={() => setDrawerOpen(false)}
          />
        </nav>

        <div className="p-4 border-t space-y-2">
          {user && (
            <div className="px-3 py-2 rounded-md bg-muted/50 border">
              <p className="text-xs text-muted-foreground">المستخدم</p>
              <p className="text-sm font-semibold">{user.username}</p>
              <span
                className={cn(
                  "px-1.5 py-0.5 rounded-full text-[11px] font-medium",
                  isAdmin
                    ? "bg-primary/10 text-primary"
                    : "bg-amber-500/10 text-amber-600",
                )}
              >
                {isAdmin ? "مدير" : "موظف مبيعات"}
              </span>
            </div>
          )}
          <div className="flex gap-2">
            <button
              onClick={toggleTheme}
              className="flex-1 flex items-center justify-center gap-2 px-3 py-2.5 text-sm text-muted-foreground rounded-md hover:bg-muted transition-colors border"
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
              {theme === "dark" ? "نهاري" : "ليلي"}
            </button>
            <button
              onClick={logout}
              className="flex-1 flex items-center justify-center gap-2 px-3 py-2.5 text-sm font-medium text-destructive rounded-md hover:bg-destructive/10 transition-colors border border-destructive/20"
            >
              <LogOut className="h-4 w-4" />
              خروج
            </button>
          </div>
        </div>
      </div>

      {/* ── Main Content ── */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Mobile Top Bar */}
        <header className="md:hidden h-14 bg-card border-b flex items-center justify-between px-4 shrink-0 shadow-sm">
          <button
            onClick={() => setDrawerOpen(true)}
            className="p-2 rounded-md text-muted-foreground hover:bg-muted transition-colors"
          >
            <Menu className="h-5 w-5" />
          </button>
          <div className="flex items-center gap-2 text-primary">
            <ShoppingCart className="h-5 w-5" />
            <span className="text-base font-bold">نظام المبيعات</span>
          </div>
          <div className="w-9" />
        </header>

        {/* Page Content */}
        <main
          className={cn(
            "flex-1 overflow-auto",
            location === "/sales" && "overflow-hidden flex flex-col",
          )}
        >
          <div
            className={cn(
              "p-4 md:p-8 pb-24 md:pb-8",
              location === "/sales" &&
                "p-2 md:p-3 pb-20 md:pb-3 max-w-none flex-1 flex flex-col min-h-0",
            )}
          >
            <div
              className={cn(
                "max-w-6xl mx-auto",
                location === "/sales" &&
                  "max-w-none flex-1 flex flex-col min-h-0 w-full",
              )}
            >
              {children}
            </div>
          </div>
        </main>

        {/* ── Mobile Bottom Navigation ── */}
        <nav className="md:hidden fixed bottom-0 right-0 left-0 z-30 bg-card border-t shadow-lg">
          <div className="flex items-center justify-around px-1 py-1">
            {flatNav.slice(0, 4).map((item) => {
              const isActive = location === item.href;
              return (
                <Link
                  key={item.href}
                  href={"#" + item.href}
                  className={cn(
                    "flex flex-col items-center gap-0.5 px-2 py-2 rounded-lg min-w-[56px] transition-colors",
                    isActive ? "text-primary" : "text-muted-foreground",
                  )}
                >
                  <item.icon
                    className={cn("h-5 w-5", isActive && "text-primary")}
                  />
                  <span className="text-[10px] font-medium leading-tight text-center">
                    {item.name}
                  </span>
                </Link>
              );
            })}
            <button
              onClick={() => setDrawerOpen(true)}
              className="flex flex-col items-center gap-0.5 px-2 py-2 rounded-lg min-w-[56px] text-muted-foreground transition-colors hover:text-foreground"
            >
              <Menu className="h-5 w-5" />
              <span className="text-[10px] font-medium">المزيد</span>
            </button>
          </div>
        </nav>
      </div>
    </div>
  );
}
