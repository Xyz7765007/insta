import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Scout — influencer signal console",
  description: "Find and rank influencers by fit, deterministically.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
