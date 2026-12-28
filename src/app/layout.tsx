import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Unyx — Productivity Workspace",
  description: "A personal workspace for planning, tasks, calendars, notes, research, and voice assistance.",
};

export const viewport: Viewport = {
  themeColor: "#eef2f6",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-full text-zinc-900 antialiased">{children}</body>
    </html>
  );
}
