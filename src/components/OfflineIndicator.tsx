import React from "react";
import { WifiOff } from "lucide-react";
import { useLanguage } from "../context/LanguageContext";
import { useOnlineStatus } from "../hooks/useOnlineStatus";

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  const { t } = useLanguage();

  if (isOnline) return null;

  return (
    <div className="fixed bottom-16 lg:bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-medium text-white shadow-lg">
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>
        {t(
          "Offline Mode — Reconnect to ask live questions.",
          "ऑफ़लाइन मोड — ताज़ा प्रश्न पूछने के लिए इंटरनेट से जुड़ें।"
        )}
      </span>
    </div>
  );
};
