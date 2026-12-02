import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { History, ListPlus, Music2, Play, Trash2 } from 'lucide-react';
import type { SongResult } from '../../types';
import type { RecentPlay } from '../app/home/explore/recentPlays';
import { forgetPlays } from '../app/home/explore/recentPlays';
import { groupPlaysByDay, type HistoryDay } from '../app/scratchpad/historyDays';
import { scratchpadCoverUrl } from '../app/scratchpad/scratchpadCover';
import { scratchpadSourceLabel } from '../app/scratchpad/scratchpadModel';
import { historyScopes, useScratchpadHistory } from '../app/scratchpad/useScratchpadHistory';
import type { ScratchpadPlayback } from '../app/scratchpad/ScratchpadHost';
import { getSongArtistLabel } from '../../services/onlineMusic/songMetadata';
import { usePlaybackStore } from '../../stores/usePlaybackStore';
import { setStatusMessage } from '../../stores/useStatusMessageStore';
import { getPlaybackSongKey } from '../../utils/appPlaybackGuards';
import { Button, Tabs } from '../modal/settings/kit';
import { EmptyState } from '../panelTab/shell/EmptyState';
import StudioWindow from '../shared/StudioWindow';
import { historyDayLabel, historyTimeLabel } from './playbackHistoryModel';
import { LIQUID_GLASS_PAGE_ENTER_CLASS, LIQUID_GLASS_TOUCH_CLASS, liquidGlassClass } from '../app/liquidGlass/liquidGlass';
import { ListeningRecommendationsView } from './ListeningRecommendationsView';
import { ListeningStatsView } from './ListeningStatsView';
import { useListeningRecords } from './useListeningRecords';

// src/components/playback-history/PlaybackHistoryPage.tsx
// 全局「最近播放」页：一扇工作窗（StudioWindow），三个页签——最近 7 天放过的歌（一天一组，新的在前，
// 和速记簿「播放历史」页读的是同一份记录）、听歌统计（最近 30 天的收听算出来的总数、常听歌手与歌曲、
// 每日收听）、为你推荐（「最近常听」自动歌单与按收听记录算的同歌手、同日共听推荐）。点一行插进队列播放，
// 悬停出加入队列与从历史删除；顶上能清空全部（点两下确认，和速记簿的清空一样）。

/** 清空的第二下要在这么久之内点，过了就复原（和速记簿的清空一样）。 */
const CLEAR_CONFIRM_MS = 3000;

type PlaybackHistoryPageProps = {
    /** 速记簿那套播放动作：入队、插进队列播放（App 交进来，共用同一套入队规则）。 */
    playback: ScratchpadPlayback;
    isDaylight: boolean;
    onClose: () => void;
};

type HistoryRowProps = {
    play: RecentPlay;
    isPlaying: boolean;
    timeLabel: string;
    sourceLabel: string;
    labels: { play: string; enqueue: string; deleteFromHistory: string };
    playback: ScratchpadPlayback;
    onDelete: (song: SongResult) => void;
};

const HistoryRow: React.FC<HistoryRowProps> = memo(({ play, isPlaying, timeLabel, sourceLabel, labels, playback, onDelete }) => {
    const { song } = play;
    const [coverFailed, setCoverFailed] = useState(false);
    const coverUrl = coverFailed ? undefined : scratchpadCoverUrl(song, 40);
    return (
        <div
            role="button"
            tabIndex={0}
            onClick={() => playback.playNow(song)}
            onKeyDown={event => {
                if ((event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget) {
                    event.preventDefault();
                    playback.playNow(song);
                }
            }}
            className={`st-t-fast group relative flex cursor-pointer items-center gap-3 rounded-lg py-1 pl-3 pr-1.5 transition-colors ${liquidGlassClass('row', { press: true })} ${isPlaying ? 'bg-[var(--st-fill)]' : 'hover:bg-[var(--st-fill)] focus-visible:bg-[var(--st-fill)]'}`}
        >
            {isPlaying && <span aria-hidden className="absolute inset-y-2 left-0 w-[3px] rounded-r-sm bg-[var(--st-accent)]" />}
            {coverUrl ? (
                <img
                    src={coverUrl}
                    alt=""
                    onError={() => setCoverFailed(true)}
                    className="h-10 w-10 shrink-0 rounded-md object-cover"
                />
            ) : (
                <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-md bg-[var(--st-fill2)] text-[color:var(--st-t3)]">
                    <Music2 size={18} />
                </span>
            )}
            <div className="min-w-0 flex-1">
                <div className={`truncate text-[13px] leading-[19px] ${isPlaying ? 'font-semibold' : ''}`}>{song.name}</div>
                <div className="truncate text-xs leading-[17px] text-[color:var(--st-t3)]">
                    {getSongArtistLabel(song)}{sourceLabel ? ` · ${sourceLabel}` : ''} · {timeLabel}
                </div>
            </div>
            <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                <button
                    type="button"
                    title={labels.play}
                    aria-label={labels.play}
                    onClick={event => {
                        event.stopPropagation();
                        playback.playNow(song);
                    }}
                    className={`st-t-fast grid h-7 w-7 place-items-center rounded-md text-[color:var(--st-t2)] transition-colors hover:bg-[var(--st-fill2)] hover:text-[color:var(--st-t1)] ${liquidGlassClass('iconButton')} ${LIQUID_GLASS_TOUCH_CLASS}`}
                >
                    <Play size={15} />
                </button>
                <button
                    type="button"
                    title={labels.enqueue}
                    aria-label={labels.enqueue}
                    onClick={event => {
                        event.stopPropagation();
                        playback.enqueue(song);
                    }}
                    className={`st-t-fast grid h-7 w-7 place-items-center rounded-md text-[color:var(--st-t2)] transition-colors hover:bg-[var(--st-fill2)] hover:text-[color:var(--st-t1)] ${liquidGlassClass('iconButton')} ${LIQUID_GLASS_TOUCH_CLASS}`}
                >
                    <ListPlus size={15} />
                </button>
                <button
                    type="button"
                    title={labels.deleteFromHistory}
                    aria-label={labels.deleteFromHistory}
                    onClick={event => {
                        event.stopPropagation();
                        onDelete(song);
                    }}
                    className={`st-t-fast grid h-7 w-7 place-items-center rounded-md text-[color:var(--st-t2)] transition-colors hover:bg-[var(--st-fill2)] hover:text-[color:var(--st-t1)] ${liquidGlassClass('iconButton')} ${LIQUID_GLASS_TOUCH_CLASS}`}
                >
                    <Trash2 size={15} />
                </button>
            </div>
        </div>
    );
});

const HistoryDayGroup: React.FC<{
    day: HistoryDay;
    title: string;
    currentSongKey: string | null;
    language: string;
    labels: HistoryRowProps['labels'];
    playback: ScratchpadPlayback;
    onDelete: (song: SongResult) => void;
}> = ({ day, title, currentSongKey, language, labels, playback, onDelete }) => {
    const { t } = useTranslation();
    return (
        <section aria-label={title}>
            <div className="flex items-baseline gap-2 px-3 pb-1 pt-4">
                <h3 className="text-[13px] font-semibold leading-5 text-[color:var(--st-t2)]">{title}</h3>
                <span className="text-xs leading-[17px] text-[color:var(--st-t3)]">{t('playbackHistory.count', { count: day.plays.length })}</span>
            </div>
            <div className="flex flex-col gap-0.5">
                {day.plays.map(play => (
                    <HistoryRow
                        key={getPlaybackSongKey(play.song)}
                        play={play}
                        isPlaying={currentSongKey !== null && currentSongKey === getPlaybackSongKey(play.song)}
                        timeLabel={historyTimeLabel(play.at, language)}
                        sourceLabel={scratchpadSourceLabel(play.song, t)}
                        labels={labels}
                        playback={playback}
                        onDelete={onDelete}
                    />
                ))}
            </div>
        </section>
    );
};

export const PlaybackHistoryPage: React.FC<PlaybackHistoryPageProps> = ({ playback, isDaylight, onClose }) => {
    const { t, i18n } = useTranslation();
    const plays = useScratchpadHistory();
    // 统计与推荐读的收听记录：和上面这份历史同一批来源（各平台此刻的账户、本地、Navidrome），
    // 但看的是 30 天窗口与按日的收听次数。
    const records = useListeningRecords();
    const currentSong = usePlaybackStore(state => state.currentSong);
    const [confirmingClear, setConfirmingClear] = useState(false);
    const [tab, setTab] = useState<'history' | 'stats' | 'recommendations'>('history');
    const clearTimer = useRef<number | null>(null);

    useEffect(() => () => {
        if (clearTimer.current !== null) window.clearTimeout(clearTimer.current);
    }, []);

    const days = useMemo(() => groupPlaysByDay(plays, Date.now()), [plays]);
    const currentSongKey = currentSong ? getPlaybackSongKey(currentSong) : null;
    const labels = useMemo(() => ({
        play: t('scratchpad.play'),
        enqueue: t('scratchpad.enqueue'),
        deleteFromHistory: t('scratchpad.deleteFromHistory'),
    }), [t]);

    const handleDelete = useCallback((song: SongResult) => {
        const forgotten = forgetPlays(historyScopes(), [getPlaybackSongKey(song)]);
        if (forgotten > 0) {
            setStatusMessage({
                type: 'success',
                text: t('playbackHistory.deleted', { count: forgotten }),
                nonce: Date.now(),
                durationMs: 1600,
            });
        }
    }, [t]);

    const handleClear = useCallback(() => {
        if (!confirmingClear) {
            setConfirmingClear(true);
            clearTimer.current = window.setTimeout(() => setConfirmingClear(false), CLEAR_CONFIRM_MS);
            return;
        }
        if (clearTimer.current !== null) window.clearTimeout(clearTimer.current);
        setConfirmingClear(false);
        const forgotten = forgetPlays(historyScopes(), plays.map(play => getPlaybackSongKey(play.song)));
        if (forgotten > 0) {
            setStatusMessage({
                type: 'success',
                text: t('playbackHistory.deleted', { count: forgotten }),
                nonce: Date.now(),
                durationMs: 1600,
            });
        }
    }, [confirmingClear, plays, t]);

    return (
        <StudioWindow
            title={t('playbackHistory.title')}
            onBack={onClose}
            backLabel={t('ui.back')}
            isDaylight={isDaylight}
            slot={(
                <span className="min-w-0 truncate text-[13px] leading-5 text-[color:var(--st-t3)]">
                    {tab === 'history' ? t('playbackHistory.hint')
                        : tab === 'stats' ? t('listeningStats.hint')
                            : t('listeningRecommendations.hint')}
                    {tab === 'history' && plays.length > 0 && (
                        <span className="ml-2 text-[color:var(--st-t2)]">{t('playbackHistory.count', { count: plays.length })}</span>
                    )}
                </span>
            )}
            actions={plays.length > 0 ? (
                <Button variant="quiet" icon={Trash2} onClick={handleClear}>
                    {confirmingClear ? t('playbackHistory.confirmClear') : t('playbackHistory.clear')}
                </Button>
            ) : undefined}
        >
            <div className="flex h-full flex-col">
                <Tabs
                    tabs={[
                        { id: 'history', label: t('playbackHistory.tabsHistory') },
                        { id: 'stats', label: t('playbackHistory.tabsStats') },
                        { id: 'recommendations', label: t('playbackHistory.tabsRecommendations') },
                    ]}
                    activeId={tab}
                    onSelect={id => {
                        if (id === 'stats' || id === 'recommendations') setTab(id);
                        else setTab('history');
                    }}
                    contents
                    label={t('playbackHistory.title')}
                    className="px-4 sm:px-6"
                />
                {tab === 'history' ? (
                    <div className={`st-scroll min-h-0 flex-1 overflow-y-auto px-4 pb-10 sm:px-6 ${LIQUID_GLASS_PAGE_ENTER_CLASS}`}>
                        {days.length === 0 ? (
                            <EmptyState icon={<History size={28} />}>{t('playbackHistory.empty')}</EmptyState>
                        ) : (
                            days.map(day => (
                                <HistoryDayGroup
                                    key={day.start}
                                    day={day}
                                    title={historyDayLabel(day, t, i18n.language)}
                                    currentSongKey={currentSongKey}
                                    language={i18n.language}
                                    labels={labels}
                                    playback={playback}
                                    onDelete={handleDelete}
                                />
                            ))
                        )}
                    </div>
                ) : tab === 'stats' ? (
                    <div className={`st-scroll min-h-0 flex-1 overflow-y-auto ${LIQUID_GLASS_PAGE_ENTER_CLASS}`}>
                        <ListeningStatsView records={records} playback={playback} />
                    </div>
                ) : (
                    <div className={`st-scroll min-h-0 flex-1 overflow-y-auto ${LIQUID_GLASS_PAGE_ENTER_CLASS}`}>
                        <ListeningRecommendationsView records={records} playback={playback} />
                    </div>
                )}
            </div>
        </StudioWindow>
    );
};

export default PlaybackHistoryPage;
