import type { Metadata } from "next";
import "./globals.css";

// System fonts only: works offline at the booth (no Google Fonts fetch).
export const metadata: Metadata = {
  title: "One-switch talker",
  description: "One-switch AAC with adaptive menus and LLM replies",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
