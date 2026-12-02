import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { BarChart3 } from 'lucide-react';
import type { ListeningRecord } from '../app/home/explore/recentPlays';
import type { ScratchpadPlayback } from '../app/scratchpad/ScratchpadHost';
import { getPlaybackSongKey } from '../../utils/appPlaybackGuards';
import { EmptyState } from '../panelTab/shell/EmptyState';
import { ListeningSongRow } from './ListeningSongRow';
import { computeListeningStats } from './listeningStats';

// src/components/playback-history/ListeningStatsView.tsx
// 「听歌统计」页签：最近 30 天的收听算出来的统计——放过的歌、收听次数、常听歌手数、
// 按已知时长估算的听歌时长、常听歌手、常听歌曲、最近 7 天的每日收听。数字全是算出来的，
// 没有收听时只显示空态，不编数字。

type ListeningStatsViewProps = {
    records: readonly ListeningRecord[];
    playback: ScratchpadPlayback;
};

const DailyBars: React.FC<{ daily: { start: number; listenings: number }[]; language: string }> = ({ daily, language }) => {
    const { t } = useTranslation();
    const max = Math.max(1, ...daily.map(entry => entry.listenings));
    const weekday = new Intl.DateTimeFormat(language, { weekday: 'short' });
    return (
        <div>
            <h3 className="px-3 pb-2 pt-4 text-[13px] font-semibold leading-5 text-[color:var(--st-t2)] sm:px-6">{t('listeningStats.dailyTitle')}</h3>
            <div className="flex items-end gap-2 px-3 sm:px-6" role="img" aria-label={t('listeningStats.dailyTitle')}>
                {daily.map(entry => (
                    <div key={entry.start} className="flex min-w-0 flex-1 flex-col items-center gap-1">
                        <span className="tabular-nums text-xs leading-[17px] text-[color:var(--st-t3)]">{entry.listenings}</span>
                        <div
                            className="w-full max-w-8 rounded-t-sm bg-[var(--st-accent)]"
                            style={{ height: `${Math.max(entry.listenings > 0 ? 6 : 2, Math.round((entry.listenings / max) * 72))}px`, opacity: entry.listenings > 0 ? 1 : 0.25 }}
                        />
                        <span className="truncate text-xs leading-[17px] text-[color:var(--st-t3)]">{weekday.format(entry.start)}</span>
                    </div>
                ))}
            </div>
        </div>
    );
};

export const ListeningStatsView: React.FC<ListeningStatsViewProps> = ({ records, playback }) => {
    const { t, i18n } = useTranslation();
    const stats = useMemo(() => computeListeningStats(records, Date.now()), [records]);
    if (stats.totalListenings === 0) {
        return <EmptyState icon={<BarChart3 size={28} />}>{t('listeningStats.empty')}</EmptyState>;
    }
    const minutes = Math.round(stats.listeningMs / 60000);
    // 没有已知时长的歌时听歌时长算不出来：卡片不写“约 0 分钟”，下面那行说明也不藏起来。
    const hasKnownDuration = stats.songsWithDuration > 0;
    const overviews = [
        { label: t('listeningStats.songsPlayed'), value: String(stats.songsPlayed) },
        { label: t('listeningStats.listenings'), value: String(stats.totalListenings) },
        { label: t('listeningStats.artists'), value: String(stats.artistCount) },
        { label: t('listeningStats.listeningTime'), value: hasKnownDuration ? t('listeningStats.listeningMinutes', { count: minutes }) : '—' },
    ];
    return (
        <div className="pb-10">
            <div className="grid grid-cols-2 gap-2 px-4 pt-4 sm:grid-cols-4 sm:px-6">
                {overviews.map(entry => (
                    <div key={entry.label} className="rounded-lg bg-[var(--st-fill)] px-3 py-2">
                        <div className="tabular-nums text-lg font-semibold leading-7">{entry.value}</div>
                        <div className="truncate text-xs leading-[17px] text-[color:var(--st-t3)]">{entry.label}</div>
                    </div>
                ))}
            </div>
            {hasKnownDuration ? (
                <p className="px-4 pt-2 text-xs leading-[17px] text-[color:var(--st-t3)] sm:px-6">
                    {t('listeningStats.listeningMinutesNote', { count: stats.songsWithDuration })}
                </p>
            ) : (
                <p className="px-4 pt-2 text-xs leading-[17px] text-[color:var(--st-t3)] sm:px-6">
                    {t('listeningStats.listeningMinutesUnknown')}
                </p>
            )}
            <DailyBars daily={stats.daily} language={i18n.language} />
            {stats.topArtists.length > 0 && (
                <section aria-label={t('listeningStats.topArtists')}>
                    <h3 className="px-3 pb-1 pt-4 text-[13px] font-semibold leading-5 text-[color:var(--st-t2)] sm:px-6">{t('listeningStats.topArtists')}</h3>
                    <div className="flex flex-col gap-0.5 px-4 sm:px-6">
                        {stats.topArtists.map((artist, index) => (
                            <div key={artist.name} className="flex items-baseline gap-3 px-3 py-1">
                                <span className="w-4 shrink-0 tabular-nums text-xs leading-[17px] text-[color:var(--st-t3)]">{index + 1}</span>
                                <span className="min-w-0 flex-1 truncate text-[13px] leading-[19px]">{artist.name}</span>
                                <span className="shrink-0 text-xs leading-[17px] text-[color:var(--st-t3)]">
                                    {t('listeningStats.artistSongs', { count: artist.songs })} · {t('listeningStats.listenCount', { count: artist.listenings })}
                                </span>
                            </div>
                        ))}
                    </div>
                </section>
            )}
            {stats.topSongs.length > 0 && (
                <section aria-label={t('listeningStats.topSongs')}>
                    <h3 className="px-3 pb-1 pt-4 text-[13px] font-semibold leading-5 text-[color:var(--st-t2)] sm:px-6">{t('listeningStats.topSongs')}</h3>
                    <div className="flex flex-col gap-0.5 px-4 sm:px-6">
                        {stats.topSongs.map(entry => (
                            <ListeningSongRow
                                key={getPlaybackSongKey(entry.song)}
                                song={entry.song}
                                detail=""
                                badge={t('listeningStats.listenCount', { count: entry.listenings })}
                                onPlay={playback.playNow}
                            />
                        ))}
                    </div>
                </section>
            )}
        </div>
    );
};
