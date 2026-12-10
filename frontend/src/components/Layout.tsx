import { useCallback, useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  Beaker,
  CalendarDays,
  ChevronsLeft,
  ChevronsRight,
  CircleUserRound,
  LogOut,
  Menu,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import { useMode, useSettings } from "../lib/contexts";
import { useAuth } from "../lib/auth";
import { cx } from "../lib/utils";
import { NAV_SECTIONS, navLabel } from "./navigation";
import { GlobalSearch } from "./GlobalSearch";
import { Button, IconButton } from "./ui";

function Sidebar({
  collapsed,
  mobileOpen,
  onClose,
  onToggle,
  isAdmin,
  accountName,
  profileName,
  onSearch,
  onSettings,
  onSignOut,
  onLogin,
  onSignUp,
}: {
  collapsed: boolean;
  mobileOpen: boolean;
  onClose: () => void;
  onToggle: () => void;
  isAdmin: boolean;
  accountName: string | null;
  profileName: string | null;
  onSearch: () => void;
  onSettings: () => void;
  onSignOut: () => void;
  onLogin: () => void;
  onSignUp: () => void;
}) {
  const displayName = isAdmin ? profileName || "CampusIQ owner" : accountName || "Guest";
  const initials = displayName.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("");
  return (
    <>
      {mobileOpen ? (
        <button
          aria-label="Close navigation"
          onClick={onClose}
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm lg:hidden"
        />
      ) : null}
      <aside
        className={cx(
          "campus-sidebar fixed inset-y-0 left-0 z-50 flex flex-col transition-[width,transform] duration-200 ease-out lg:sticky lg:top-0 lg:z-30 lg:h-screen lg:translate-x-0",
          collapsed ? "w-[min(84vw,280px)] lg:w-[76px]" : "w-[min(84vw,280px)] lg:w-[264px]",
          mobileOpen ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <div className={cx("flex h-[54px] shrink-0 items-center", collapsed ? "lg:justify-center lg:px-2" : "px-4")}>
          <NavLink to="/" onClick={onClose} className="flex min-w-0 items-center gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[9px] border border-white/10 bg-white/[0.09] text-[10px] font-bold tracking-tight text-white">
              CI
            </span>
            <span className={cx("min-w-0 leading-tight", collapsed && "lg:hidden")}>
              <span className="block text-[13px] font-semibold tracking-tight text-[#f5f5f7]">CampusIQ</span>
              <span className="block text-[9px] text-[#929292]">Academic Intelligence · IIT Kanpur</span>
            </span>
          </NavLink>
          <div className="ml-auto flex items-center gap-1">
            <IconButton label="Close navigation" className="campus-sidebar-icon lg:hidden" onClick={onClose}>
              <X size={16} />
            </IconButton>
            <IconButton
              label={collapsed ? "Expand sidebar and show labels" : "Collapse sidebar"}
              className="campus-sidebar-icon hidden lg:inline-flex"
              onClick={onToggle}
            >
              {collapsed ? <ChevronsRight size={16} /> : <ChevronsLeft size={16} />}
            </IconButton>
          </div>
        </div>

        <div className={cx("shrink-0 px-3 pb-3", collapsed && "lg:px-3")}>
          <button
            onClick={onSearch}
            aria-label="Search CampusIQ"
            className={cx(
              "campus-search flex h-9 w-full items-center gap-2.5 rounded-[10px] px-3 text-left text-[12px] text-[#c6c6c6] transition-[background,box-shadow,color] duration-150 hover:bg-[#484848] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]/80",
              collapsed && "lg:justify-center lg:px-0",
            )}
          >
            <Search size={16} className="shrink-0 text-[#b6b6b6]" />
            <span className={cx("min-w-0 flex-1 truncate", collapsed && "lg:hidden")}>Search</span>
            <span className={cx("text-[10px] text-[#a3a3a3]", collapsed && "lg:hidden")}>⌘ K</span>
          </button>
        </div>

        <nav className="campus-sidebar-scroll min-h-0 flex-1 space-y-[18px] overflow-y-auto px-2.5 pb-3">
          {NAV_SECTIONS.map((section) => {
            const items = section.items.filter((item) =>
              isAdmin || !item.path.startsWith("/admin") && !["/data", "/settings"].includes(item.path),
            );
            if (!items.length) return null;
            return (
            <div key={section.id} className={section.id === "admin" ? "border-t border-white/[0.08] pt-3" : undefined}>
              <div
                className={cx(
                  "mb-1.5 px-2 text-[10px] font-semibold tracking-[0.025em] text-[#929292]",
                  collapsed && "lg:hidden",
                )}
              >
                {section.title}
              </div>
              {collapsed ? <div className="mb-1.5 hidden lg:block" /> : null}
              <div className="space-y-0.5">
                {items.map((item) => (
                  <NavLink
                    key={item.path}
                    to={item.path}
                    end={item.path === "/"}
                    onClick={onClose}
                    title={collapsed ? item.label : undefined}
                    className={({ isActive }) =>
                      cx(
                        "campus-nav-row group flex h-[35px] items-center gap-2.5 rounded-[8px] px-2.5 text-[12.5px] font-medium transition-[background,color] duration-150",
                        collapsed && "lg:justify-center lg:px-0",
                        isActive ? "campus-nav-active text-white" : "text-[#c2c2c2] hover:bg-white/[0.055] hover:text-white",
                      )
                    }
                  >
                    <span className="campus-nav-icon shrink-0 text-[#0a84ff]">{item.icon}</span>
                    <span className={cx("min-w-0 flex-1 truncate", collapsed && "lg:hidden")}>{item.label}</span>
                  </NavLink>
                ))}
              </div>
            </div>
            );
          })}
        </nav>

        <div className={cx("shrink-0 border-t border-white/[0.08] p-2.5", collapsed && "lg:px-1.5")}>
          <div
            className={cx("mb-2 flex items-center gap-2 px-1.5", collapsed && "lg:justify-center lg:px-0")}
            title="Owner controlled · Public read-only · Admin writes"
          >
            <ShieldCheck size={13} className="shrink-0 text-[#8fbe9e]" />
            <p className={cx("truncate text-[10px] text-[#999]", collapsed && "lg:hidden")}>
              <span className="font-medium text-[#d0d0d0]">Owner controlled</span>
              <span className="px-1 text-[#676767]">·</span>Public read-only · Admin writes
            </p>
          </div>
          <div className={cx("flex min-h-10 items-center gap-2 rounded-[9px] px-1.5 transition-colors hover:bg-white/[0.055]", collapsed && "lg:justify-center lg:px-0")}>
            <button
              onClick={onSettings}
              title={`${displayName} · ${isAdmin ? "Settings" : accountName ? "Preferences" : "Sign in"}`}
              className="flex min-w-0 flex-1 items-center gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]/80"
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#3d3d3d] text-[10px] font-semibold text-white ring-1 ring-inset ring-white/10">
                {initials || <CircleUserRound size={15} />}
              </span>
              <span className={cx("min-w-0 leading-tight", collapsed && "lg:hidden")}>
                <span className="block truncate text-[11px] font-medium text-[#f0f0f0]">{displayName}</span>
                <span className="block truncate text-[9px] text-[#929292]">{isAdmin ? "Administrator" : accountName ? "Personal workspace" : "Public access"}</span>
              </span>
            </button>
            <div className="flex shrink-0 items-center gap-0.5">
              {accountName || isAdmin ? (
                <IconButton label="Sign out" className="campus-sidebar-icon h-7 w-7" onClick={onSignOut}>
                  <LogOut size={14} />
                </IconButton>
              ) : (
                <>
                  <button onClick={onLogin} className={cx("rounded-md px-1.5 py-1 text-[10px] text-[#bdbdbd] transition-colors hover:bg-white/[0.08] hover:text-white", collapsed && "lg:hidden")}>Log in</button>
                  <button onClick={onSignUp} className={cx("rounded-md px-1.5 py-1 text-[10px] text-[#0a84ff] transition-colors hover:bg-[#0a84ff]/10", collapsed && "lg:hidden")}>Sign up</button>
                </>
              )}
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}

function DemoBanner({ isAdmin }: { isAdmin: boolean }) {
  const { setMode } = useMode();
  const navigate = useNavigate();
  return (
    <div className="mb-5 flex flex-wrap items-center gap-3 rounded-xl border border-amber-500/25 bg-amber-500/[0.07] px-4 py-3">
      <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-500/15 text-amber-300">
        <Beaker size={15} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[12px] font-semibold text-amber-200">Demo sandbox active</p>
        <p className="text-[11px] leading-4 text-amber-100/70">
          You are viewing invented illustrative records for interface testing. Nothing here is a
          real IITK record or verified rating.
        </p>
      </div>
      <div className="flex items-center gap-2">
        {isAdmin ? (
          <Button size="sm" variant="ghost" onClick={() => navigate("/admin?tab=demo")}>
            Manage demo
          </Button>
        ) : null}
        <Button size="sm" variant="secondary" onClick={() => setMode("real")}>
          Switch to real data
        </Button>
      </div>
    </div>
  );
}

export function Layout() {
  const location = useLocation();
  const navigate = useNavigate();
  const { mode, setMode } = useMode();
  const { settings } = useSettings();
  const { authenticated, account, logout, accountLogout } = useAuth();
  const [collapsed, setCollapsed] = useState(() => {
    const stored = window.localStorage.getItem("campiq.sidebar");
    return stored === "collapsed";
  });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  }, [location.pathname]);

  const toggleCollapsed = useCallback(() => {
    setCollapsed((previous) => {
      const next = !previous;
      window.localStorage.setItem("campiq.sidebar", next ? "collapsed" : "expanded");
      return next;
    });
  }, []);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen((open) => !open);
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, []);

  const profile = settings?.profile;
  return (
    <div className="flex min-h-screen">
      <Sidebar
        collapsed={collapsed}
        mobileOpen={mobileOpen}
        onClose={() => setMobileOpen(false)}
        onToggle={toggleCollapsed}
        isAdmin={authenticated}
        accountName={account?.name ?? null}
        profileName={profile?.name ?? null}
        onSearch={() => setSearchOpen(true)}
        onSettings={() => navigate(authenticated ? "/settings" : account ? "/preferences" : "/account")}
        onSignOut={() => void (authenticated ? logout() : accountLogout()).then(() => navigate("/"))}
        onLogin={() => navigate("/account")}
        onSignUp={() => navigate("/account")}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 px-3 pt-3 sm:px-5">
          <div className="glass-panel flex h-14 items-center gap-2 rounded-2xl px-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_16px_44px_-30px_rgba(0,0,0,0.9)] sm:px-4">
            <IconButton label="Open navigation" className="lg:hidden" onClick={() => setMobileOpen(true)}>
              <Menu size={18} />
            </IconButton>
            <div className="hidden min-w-0 sm:block">
              <p className="text-[9px] font-semibold uppercase tracking-[0.16em] text-sky/80">Academic intelligence</p>
              <p className="truncate text-[13px] font-medium text-ink">{navLabel(location.pathname)}</p>
            </div>

            <IconButton label="Search CampusIQ" className="ml-auto lg:hidden" onClick={() => setSearchOpen(true)}>
              <Search size={17} />
            </IconButton>

            <div className="ml-auto flex items-center gap-1 sm:ml-3">
              <IconButton
                label="Open personal planner"
                onClick={() => navigate("/productivity?tab=planner")}
                className="glass-control hidden sm:inline-flex"
              >
                <CalendarDays size={16} />
              </IconButton>
              {authenticated ? (
                <div className="hidden items-center rounded-lg border border-line bg-midnight/40 p-0.5 md:flex">
                  <button
                    onClick={() => setMode("real")}
                    className={cx(
                      "rounded-[7px] px-2.5 py-1.5 text-[10.5px] font-medium transition-colors",
                      mode === "real" ? "bg-elevated text-ink" : "text-muted hover:text-ink",
                    )}
                  >
                    Real data
                  </button>
                  <button
                    onClick={() => setMode("demo")}
                    className={cx(
                      "flex items-center gap-1 rounded-[7px] px-2.5 py-1.5 text-[10.5px] font-medium transition-colors",
                      mode === "demo" ? "bg-amber-500/15 text-amber-300" : "text-muted hover:text-ink",
                    )}
                  >
                    <Beaker size={11} />
                    Demo
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {mode === "demo" ? <DemoBanner isAdmin={authenticated} /> : null}
          <Outlet />
        </main>

        <footer className="mx-auto flex w-full max-w-[1440px] flex-wrap items-center justify-between gap-2 border-t border-line/50 px-4 py-5 text-[10.5px] text-muted/70 sm:px-6 lg:px-8">
          <span>
            CampusIQ {settings?.app.version ? `v${settings.app.version}` : ""} · Academic Intelligence for IIT Kanpur.
          </span>
          <span className="flex items-center gap-3">
            <span className="flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              {authenticated ? "Admin session active" : account ? "Personal workspace" : "Public browsing"}
            </span>
            <span>AGP ≠ teaching quality</span>
          </span>
        </footer>
      </div>

      <GlobalSearch open={searchOpen} onClose={() => setSearchOpen(false)} />
    </div>
  );
}
