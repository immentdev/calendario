import Link from "next/link";

/** Logo orizzontale Imment (Risorsa 126): area di rispetto data dal padding del contenitore. */
export function Logo({ className = "h-8" }: { className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- SVG statico: next/image non serve
  return <img src="/brand/logo.svg" alt="Imment" className={`${className} w-auto`} />;
}

export function SiteHeader({ children }: { children?: React.ReactNode }) {
  return (
    <header className="border-b border-imm-neutral-mid bg-white">
      <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-4 py-3">
        <Link href="/" aria-label="Imment Calendario">
          <Logo />
        </Link>
        {children}
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="mt-auto px-4 py-6 text-center text-xs text-imm-blue-mid">
      <span className="payoff">Startup Capital Engine</span> · IMMENT S.r.l.
    </footer>
  );
}
