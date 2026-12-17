import { signOut } from "@/auth";
import { DashboardNav } from "./nav";

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col md:flex-row">
      <aside className="border-b border-imm-neutral-mid bg-white p-3 md:w-56 md:shrink-0 md:border-b-0 md:border-r md:p-4">
        <DashboardNav />
        <form
          className="mt-2 md:mt-6"
          action={async () => {
            "use server";
            await signOut({ redirectTo: "/login" });
          }}
        >
          <button className="px-3 py-2 text-sm text-imm-blue-mid hover:underline">Esci</button>
        </form>
      </aside>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
