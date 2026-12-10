import {
  BookOpen,
  Calculator,
  CalendarDays,
  Files,
  GraduationCap,
  LayoutDashboard,
  ListChecks,
  Settings as SettingsIcon,
  Users,
  ShieldCheck,
} from "lucide-react";
import type { ReactNode } from "react";

export interface NavItem {
  label: string;
  path: string;
  icon: ReactNode;
  description: string;
}

export interface NavSection {
  id: string;
  title: string;
  items: NavItem[];
}

export const NAV_SECTIONS: NavSection[] = [
  {
    id: "home",
    title: "Navigation",
    items: [
      {
        label: "Home",
        path: "/",
        icon: <LayoutDashboard size={17} />,
        description: "Academic intelligence overview",
      },
      {
        label: "Course Intelligence",
        path: "/courses",
        icon: <BookOpen size={17} />,
        description: "Course search and grade history",
      },
      {
        label: "Professor Intelligence",
        path: "/professors",
        icon: <Users size={17} />,
        description: "Teaching records and comparisons",
      },
      {
        label: "Calendar & Planner",
        path: "/productivity?tab=planner",
        icon: <CalendarDays size={17} />,
        description: "Personal day planner · manual entries only",
      },
    ],
  },
  {
    id: "resources",
    title: "Tools & resources",
    items: [
      {
        label: "Public Tools",
        path: "/tools/academic",
        icon: <Calculator size={17} />,
        description: "Academic calculators and utilities",
      },
      {
        label: "Student Tools",
        path: "/tools/student",
        icon: <GraduationCap size={17} />,
        description: "Planner, timetable, attendance and records",
      },
      {
        label: "File Tools",
        path: "/tools/files",
        icon: <Files size={17} />,
        description: "Temporary PDF and image processing",
      },
      {
        label: "Import Templates",
        path: "/admin?tab=import",
        icon: <Files size={17} />,
        description: "Owner-only CSV and Excel import formats",
      },
    ],
  },
  {
    id: "productivity",
    title: "Productivity",
    items: [
      {
        label: "Personal Workspace",
        path: "/productivity",
        icon: <ListChecks size={17} />,
        description: "Tasks, notes, focus timer and study log",
      },
    ],
  },
  {
    id: "admin",
    title: "Administration",
    items: [
      {
        label: "Admin",
        path: "/admin",
        icon: <ShieldCheck size={17} />,
        description: "Manage academic records and imports",
      },
      {
        label: "Settings",
        path: "/settings",
        icon: <SettingsIcon size={17} />,
        description: "Profile, appearance, grade scale and privacy",
      },
    ],
  },
];

export const ALL_NAV_ITEMS = NAV_SECTIONS.flatMap((section) => section.items);

export function navLabel(pathname: string): string {
  if (pathname === "/") return "Home";
  if (pathname.startsWith("/courses/")) return "Course detail";
  if (pathname === "/courses") return "Course Intelligence";
  if (pathname === "/professors/compare") return "Compare professors";
  if (pathname.startsWith("/professors/")) return "Professor detail";
  if (pathname === "/professors") return "Professor Intelligence";
  const match = ALL_NAV_ITEMS.find((item) => pathname.startsWith(item.path) && item.path !== "/");
  return match?.label ?? "CampusIQ";
}
