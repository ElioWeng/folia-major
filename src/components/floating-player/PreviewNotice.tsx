import React from 'react';
import { useTranslation } from 'react-i18next';
import { Timer } from 'lucide-react';

// src/components/floating-player/PreviewNotice.tsx
// The persistent preview mark on the player bar: the song on display is only a trial clip, and
// the next track plays when it ends. Unlike previewNotice.ts (a toast told once per start of a
// song), this stays on screen for as long as the clip is the song on display, so a listener who
// missed the toast still knows why the track changes by itself. It only ever renders when the
// caller says the current audio is a preview; it decides nothing itself.

/** The full line, for a row of its own under a title or above a progress bar. */
export const PreviewNotice: React.FC<{ className?: string }> = ({ className = '' }) => {
    const { t } = useTranslation();
    return (
        <span className={`flex items-center justify-center gap-1 text-[11px] leading-4 opacity-70 select-none ${className}`}>
            <Timer size={12} aria-hidden />
            <span className="truncate">{t('player.previewAutoAdvance')}</span>
        </span>
    );
};

/** The short chip, for the one-line title row of the collapsed compact capsule. */
export const PreviewBadge: React.FC = () => {
    const { t } = useTranslation();
    return (
        <span className="shrink-0 rounded-full bg-current/10 px-1.5 py-px text-[10px] font-semibold leading-4 select-none">
            {t('player.previewBadge')}
        </span>
    );
};
