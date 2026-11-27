import type { Metadata } from "next";
import "./globals.css";
import { AppShell } from "@/components/Navbar";

export const metadata: Metadata = {
  title: "ClipForge — AI Viral Video Clipping Studio",
  description: "Convert long-form videos & YouTube links into captioned 9:16 viral shorts.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#09090d] text-zinc-100 antialiased">
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
