import type { ReactNode } from "react";
import { MessagesNav } from "@/components/messages/messages-nav";

export default function MessagesLayout({ children }: { children: ReactNode }) {
  return (
    <div className="space-y-6">
      <MessagesNav />
      {children}
    </div>
  );
}
