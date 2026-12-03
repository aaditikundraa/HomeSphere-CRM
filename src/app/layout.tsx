import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "One HomeSphere CRM",
  description: "Integrated marketing, sales and service automation for HomeSphere smart homes — CRM class prototype.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
