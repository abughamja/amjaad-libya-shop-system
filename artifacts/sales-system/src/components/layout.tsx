import React, { useState, useEffect, useRef } from "react";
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
  PanelRightClose,
  PanelRightOpen,
  Warehouse,
} from "lucide-react";

import { useAuth, useIsAdmin } from "@/lib/auth";
import { matchJob } from "@/lib/permissions";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { AmjaadBrandMark } from "@/components/amjaad-logo";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

function RailTooltip({
  label,
  children,
}: {
  label: string;
  children: React.ReactElement;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent
        side="left"
        sideOffset={10}
        className="bg-slate-900 dark:bg-slate-800 text-white border border-slate-700/80 shadow-lg px-3 py-1.5 text-xs font-bold rounded-lg"
      >
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

function CollapsedGroupMenu({
  group,
  location,
}: {
  group: NavGroup;
  location: string;
}) {
  const [open, setOpen] = useState(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasActive = groupContainsLocation(group, location);

  const clearCloseTimer = () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const openMenu = () => {
    clearCloseTimer();
    setOpen(true);
  };

  const scheduleClose = () => {
    clearCloseTimer();
    closeTimerRef.current = setTimeout(() => setOpen(false), 140);
  };

  useEffect(() => {
    setOpen(false);
  }, [location]);

  useEffect(() => () => clearCloseTimer(), []);

  return (
    <Popover open={open} onOpenChange={setOpen} modal={false}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={group.name}
          aria-expanded={open}
          aria-haspopup="menu"
          onMouseEnter={openMenu}
          onMouseLeave={scheduleClose}
          onClick={() => {
            clearCloseTimer();
            setOpen((v) => !v);
          }}
          className={cn(
            "relative w-11 h-11 rounded-xl flex items-center justify-center transition-colors shrink-0 cursor-pointer",
            hasActive
              ? "bg-emerald-500 text-slate-950 shadow-sm"
              : open
                ? "bg-white/15 text-white"
                : "text-slate-300 hover:bg-white/10 hover:text-white",
          )}
        >
          <group.icon className="h-5 w-5" />
          <ChevronLeft className="h-2.5 w-2.5 absolute bottom-1 left-1 opacity-75" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="left"
        align="start"
        sideOffset={10}
        onMouseEnter={openMenu}
        onMouseLeave={scheduleClose}
        onOpenAutoFocus={(e) => e.preventDefault()}
        className="w-52 p-2 rounded-xl bg-[#0F2942] dark:bg-[#0B1424] text-slate-100 border border-slate-700/80 shadow-xl"
      >
        <div className="px-2.5 py-1.5 mb-1 border-b border-slate-700/70 flex items-center justify-between gap-2">
          <span className="text-xs font-extrabold text-white">{group.name}</span>
          <span className="text-[10px] font-bold text-slate-400 tabular-nums">
            {group.children.length}
          </span>
        </div>
        <div className="space-y-0.5" role="menu" aria-label={group.name}>
          {group.children.map((child) => {
            const isActive = location === child.href;
            return (
              <Link
                key={child.href}
                href={"#" + child.href}
                role="menuitem"
                onClick={() => setOpen(false)}
                className={cn(
                  "flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-bold transition-colors",
                  isActive
                    ? "bg-emerald-500 text-slate-950 shadow-xs"
                    : "text-slate-200 hover:bg-white/10 hover:text-white",
                )}
              >
                <child.icon className="h-4 w-4 shrink-0" />
                <span>{child.name}</span>
              </Link>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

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
      { name: "المخازن والتحويلات", href: "/warehouses", icon: Warehouse },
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
  "/warehouses": "inventory",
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
  const [sidebarOverride, setSidebarOverride] = useState<boolean | null>(null);
  const isPos = location === "/sales";
  const isCollapsed = sidebarOverride !== null ? sidebarOverride : isPos;

  useEffect(() => {
    setSidebarOverride(null);
  }, [location]);

  const userPerms = Array.isArray(user?.permissions)
    ? user.permissions
    : (typeof user?.permissions === "string" ? JSON.parse(user.permissions || "[]") : []);

  const jobName = matchJob(user?.role ?? "", userPerms)?.name ?? "موظف";

  const canOpen = (p: string) => userPerms.includes(p) || userPerms.includes(`${p}_view`);
  const hasPerm = (href: string) => {
    if (isAdmin) return true;
    const required = hrefToPermission[href];
    if (!required) return true;
    if (Array.isArray(required)) {
      return required.some(canOpen);
    }
    return canOpen(required);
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
      {/* ── Desktop Sidebar (Smart collapsible rail for POS) ── */}
      <aside
        className={cn(
          "hidden md:flex flex-col shrink-0 transition-[width,background-color] duration-200 ease-out border-l",
          isCollapsed
            ? "w-[68px] bg-[#0F2942] dark:bg-[#0B1424] text-slate-100 border-slate-800/80"
            : "w-64 bg-card text-foreground border-border shadow-xs",
        )}
      >
        <div
          className={cn(
            "h-16 flex items-center border-b shrink-0",
            isCollapsed
              ? "justify-center px-2 border-slate-800/80"
              : "justify-between px-4 border-border",
          )}
        >
          {isCollapsed ? (
            <RailTooltip label="توسيع القائمة الجانبية">
              <button
                type="button"
                onClick={() => setSidebarOverride(false)}
                className="p-2 rounded-xl text-emerald-400 hover:bg-white/10 transition-colors cursor-pointer"
                aria-label="توسيع القائمة الجانبية"
              >
                <AmjaadBrandMark className="h-7 w-7" />
              </button>
            </RailTooltip>
          ) : (
            <>
              <div className="flex items-center gap-2.5 text-primary min-w-0">
                <AmjaadBrandMark className="h-8 w-8 shrink-0" />
                <div className="flex flex-col min-w-0">
                  <span className="text-base font-extrabold tracking-tight leading-tight truncate text-foreground">
                    منظومة أمجاد
                  </span>
                  <span className="text-xs text-muted-foreground leading-tight truncate">
                    للمبيعات والمخزون
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={toggleTheme}
                  className="p-1.5 rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground transition-colors cursor-pointer"
                  title={theme === "dark" ? "الوضع النهاري" : "الوضع الليلي"}
                >
                  {theme === "dark" ? (
                    <Sun className="h-4 w-4" />
                  ) : (
                    <Moon className="h-4 w-4" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setSidebarOverride(true)}
                  className="p-1.5 rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground transition-colors cursor-pointer"
                  title="طي القائمة الجانبية"
                >
                  <PanelRightClose className="h-4 w-4" />
                </button>
              </div>
            </>
          )}
        </div>

        <nav
          className={cn(
            "flex-1 py-3 overflow-y-auto",
            isCollapsed ? "px-2 space-y-1.5 flex flex-col items-center" : "px-3",
          )}
        >
          {isCollapsed ? (
            navigation.map((entry) => {
              if (isGroup(entry)) {
                return (
                  <CollapsedGroupMenu
                    key={entry.name}
                    group={entry}
                    location={location}
                  />
                );
              }
              const isActive = location === entry.href;
              return (
                <RailTooltip key={entry.href} label={entry.name}>
                  <Link
                    href={"#" + entry.href}
                    aria-label={entry.name}
                    className={cn(
                      "w-11 h-11 rounded-xl flex items-center justify-center transition-colors shrink-0",
                      isActive
                        ? "bg-emerald-500 text-slate-950 shadow-sm"
                        : "text-slate-300 hover:bg-white/10 hover:text-white",
                    )}
                  >
                    <entry.icon className="h-5 w-5" />
                  </Link>
                </RailTooltip>
              );
            })
          ) : (
            <NavLinks nav={navigation} location={location} />
          )}
        </nav>

        <div
          className={cn(
            "border-t shrink-0",
            isCollapsed
              ? "p-2 border-slate-800/80 flex flex-col items-center gap-1.5"
              : "p-3.5 border-border space-y-2.5",
          )}
        >
          {isCollapsed ? (
            <>
              <RailTooltip label={theme === "dark" ? "الوضع النهاري" : "الوضع الليلي"}>
                <button
                  type="button"
                  onClick={toggleTheme}
                  aria-label={theme === "dark" ? "الوضع النهاري" : "الوضع الليلي"}
                  className="w-11 h-10 rounded-xl flex items-center justify-center text-slate-300 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                >
                  {theme === "dark" ? (
                    <Sun className="h-4 w-4" />
                  ) : (
                    <Moon className="h-4 w-4" />
                  )}
                </button>
              </RailTooltip>
              <RailTooltip label="توسيع القائمة">
                <button
                  type="button"
                  onClick={() => setSidebarOverride(false)}
                  aria-label="توسيع القائمة"
                  className="w-11 h-10 rounded-xl flex items-center justify-center text-slate-300 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                >
                  <PanelRightOpen className="h-4 w-4" />
                </button>
              </RailTooltip>
              <RailTooltip label="تسجيل الخروج">
                <button
                  type="button"
                  onClick={logout}
                  aria-label="تسجيل الخروج"
                  className="w-11 h-10 rounded-xl flex items-center justify-center text-rose-400 hover:bg-rose-500/15 transition-colors cursor-pointer"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </RailTooltip>
            </>
          ) : (
            <>
              {user && (
                <div className="px-3 py-2.5 rounded-lg bg-muted/50 border flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">المستخدم النشط</p>
                    <p className="text-sm font-bold text-foreground truncate">
                      {user.username}
                    </p>
                  </div>
                  <span
                    className={cn(
                      "px-2 py-0.5 rounded-full text-xs font-semibold shrink-0",
                      isAdmin
                        ? "bg-primary/10 text-primary"
                        : "bg-amber-500/10 text-amber-700 dark:text-amber-400",
                    )}
                  >
                    {jobName}
                  </span>
                </div>
              )}
              <button
                onClick={logout}
                className="flex items-center gap-3 w-full px-3 py-2 text-sm font-medium text-destructive rounded-lg hover:bg-destructive/10 transition-colors cursor-pointer"
              >
                <LogOut className="h-4 w-4" />
                تسجيل الخروج
              </button>
            </>
          )}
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
                {jobName}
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
        <main className="flex-1 overflow-auto">
          <div className={cn(isPos ? "p-3 md:p-4 pb-24 md:pb-4 h-full flex flex-col" : "p-4 md:p-8 pb-24 md:pb-8")}>
            <div className={cn("mx-auto w-full", isPos ? "max-w-none flex-1 flex flex-col min-h-0" : "max-w-[1440px]")}>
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
