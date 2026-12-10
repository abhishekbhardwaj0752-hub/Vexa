import React, { useEffect, useState } from "react";

interface AppSplashLoaderProps {
  ready: boolean;
}

export function VexaMonogramLogo({
  size = "lg",
  className = "",
}: {
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const dimensions =
    size === "sm"
      ? "w-7 h-7 rounded-lg"
      : size === "md"
        ? "w-11 h-11 rounded-xl"
        : "w-20 h-20 rounded-2xl";

  const svgSize = size === "sm" ? "w-4 h-4" : size === "md" ? "w-6 h-6" : "w-11 h-11";

  return (
    <div
      className={`relative inline-flex items-center justify-center bg-[#090b12] border border-white/15 shadow-[0_0_36px_rgba(56,189,248,0.18)] shrink-0 ${dimensions} ${className}`}
    >
      <svg
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={svgSize}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="vexaGeometricGrad" x1="8" y1="8" x2="56" y2="56" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#f8fafc" />
            <stop offset="55%" stopColor="#38bdf8" />
            <stop offset="100%" stopColor="#6366f1" />
          </linearGradient>
        </defs>
        <path
          d="M12 14L32 52L52 14H41.5L32 33.5L22.5 14H12Z"
          fill="url(#vexaGeometricGrad)"
        />
        <path
          d="M25 14L32 27.5L39 14H25Z"
          fill="#38bdf8"
          fillOpacity="0.35"
        />
      </svg>
    </div>
  );
}

export const AppSplashLoader: React.FC<AppSplashLoaderProps> = ({ ready }) => {
  const [dismissed, setDismissed] = useState(false);
  const [fading, setFading] = useState(false);

  useEffect(() => {
    // Sub-second instantaneous launch: fade immediately once auth state resolves or within 220ms max
    const triggerFade = () => {
      setFading(true);
      window.setTimeout(() => setDismissed(true), 180);
    };

    if (ready) {
      const t1 = window.setTimeout(triggerFade, 40);
      return () => window.clearTimeout(t1);
    }

    const fallbackTimer = window.setTimeout(triggerFade, 220);
    return () => window.clearTimeout(fallbackTimer);
  }, [ready]);

  if (dismissed) return null;

  return (
    <div
      aria-hidden="true"
      className={`fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#050508] text-white select-none transition-opacity duration-200 ease-out ${
        fading ? "opacity-0 pointer-events-none" : "opacity-100"
      }`}
    >
      {/* Subtle High-End Ambient Glow */}
      <div className="pointer-events-none absolute w-72 h-72 rounded-full bg-sky-500/10 blur-3xl" />

      <div className="relative flex flex-col items-center gap-4">
        <VexaMonogramLogo size="lg" />
        <span className="font-display text-xl font-bold tracking-[0.28em] text-white/95">
          VEXA
        </span>
      </div>
    </div>
  );
};
