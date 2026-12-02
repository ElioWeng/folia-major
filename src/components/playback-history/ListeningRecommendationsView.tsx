import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ListPlus, Play, Sparkles } from 'lucide-react';
import type { ListeningRecord } from '../app/home/explore/recentPlays';
import type { ScratchpadPlayback } from '../app/scratchpad/ScratchpadHost';
import { getPlaybackSongKey } from '../../utils/appPlaybackGuards';
import { Button } from '../modal/settings/kit';
import { EmptyState } from '../panelTab/shell/EmptyState';
import { ListeningSongRow } from './ListeningSongRow';
import { computeRecommendations, frequentSongs, type SongRecommendation } from './listeningRecommendations';

// src/components/playback-history/ListeningRecommendationsView.tsx
// 「为你推荐」页签：上面是「最近常听」自动歌单（按最近 30 天收听次数排的歌，可整单播放或入队），
// 下面是智能推荐——同歌手的歌与常在同一天听到的歌，每条理由都指着它从哪首常听的歌算出来。

type ListeningRecommendationsViewProps = {
    records: readonly ListeningRecord[];
    playback: ScratchpadPlayback;
};

const reasonText = (recommendation: SongRecommendation, t: (key: string, options?: Record<string, unknown>) => string): string => {
    const { reason } = recommendation;
    if (reason.kind === 'sameArtist') {
        return t('listeningRecommendations.sameArtistReason', { song: reason.anchorSongName, artist: reason.artist });
    }
    return t('listeningRecommendations.sameDayReason', { song: reason.anchorSongName, count: reason.sharedDays });
};

export const ListeningRecommendationsView: React.FC<ListeningRecommendationsViewProps> = ({ records, playback }) => {
    const { t } = useTranslation();
    const frequent = useMemo(() => frequentSongs(records), [records]);
    const recommendations = useMemo(() => computeRecommendations(records), [records]);
    if (frequent.length === 0) {
        return <EmptyState icon={<Sparkles size={28} />}>{t('listeningRecommendations.empty')}</EmptyState>;
    }
    return (
        <div className="pb-10">
            <section aria-label={t('listeningRecommendations.frequentTitle')}>
                <div className="flex items-baseline gap-2 px-3 pb-1 pt-4 sm:px-6">
                    <h3 className="text-[13px] font-semibold leading-5 text-[color:var(--st-t2)]">{t('listeningRecommendations.frequentTitle')}</h3>
                    <span className="text-xs leading-[17px] text-[color:var(--st-t3)]">{t('listeningRecommendations.frequentHint')}</span>
                </div>
                <div className="flex gap-2 px-4 pb-2 sm:px-6">
                    <Button variant="quiet" icon={Play} onClick={() => playback.replaceQueue(frequent)}>
                        {t('listeningRecommendations.playAll')}
                    </Button>
                    <Button variant="quiet" icon={ListPlus} onClick={() => playback.enqueueAll(frequent)}>
                        {t('listeningRecommendations.enqueueAll')}
                    </Button>
                </div>
                <div className="flex flex-col gap-0.5 px-4 sm:px-6">
                    {frequent.map(song => (
                        <ListeningSongRow
                            key={getPlaybackSongKey(song)}
                            song={song}
                            detail=""
                            onPlay={playback.playNow}
                        />
                    ))}
                </div>
            </section>
            {recommendations.length > 0 ? (
                <section aria-label={t('listeningRecommendations.recommendationsTitle')}>
                    <h3 className="px-3 pb-1 pt-4 text-[13px] font-semibold leading-5 text-[color:var(--st-t2)] sm:px-6">{t('listeningRecommendations.recommendationsTitle')}</h3>
                    <div className="flex flex-col gap-0.5 px-4 sm:px-6">
                        {recommendations.map(recommendation => (
                            <ListeningSongRow
                                key={getPlaybackSongKey(recommendation.song)}
                                song={recommendation.song}
                                detail={reasonText(recommendation, t)}
                                onPlay={playback.playNow}
                            />
                        ))}
                    </div>
                </section>
            ) : (
                <p className="px-4 pt-4 text-xs leading-[17px] text-[color:var(--st-t3)] sm:px-6">
                    {t('listeningRecommendations.recommendationsEmpty')}
                </p>
            )}
        </div>
    );
};
