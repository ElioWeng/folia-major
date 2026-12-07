import { Globe, KeyRound, Music, Sparkles } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

// src/components/modal/newFeaturesRelease.ts

type NewFeatureCard = {
    id: string;
    icon: LucideIcon;
};

type ReleaseHistoryEntry = {
    /** Shown as the section heading (v0.7.27). */
    version: string;
    i18nKey: string;
    /** 重大更新：介绍上方显示「<代号> Update · 重大更新」标签；代号不翻译，文案在 help.majorUpdateLabel。
     *  servicePack：同一重大更新的热修复版，标签改成「<代号> Update SP<n> · 重大更新」，文案在 help.servicePackLabel。 */
    majorUpdate?: { codename: string; servicePack?: number };
    features: NewFeatureCard[];
};

// Historical rows all share the default icon; only the current release picks its own icons.
const historyFeatures = (ids: string[]): NewFeatureCard[] => ids.map(id => ({ id, icon: Sparkles }));

// The full release history, newest first; the dialog lists every entry, all expanded.
// A new release PREPENDS one entry here — never replace the list — and the dialog's subtitle
// (USER_GUIDE_AUTO_OPEN_VERSION) moves to the new version. Localized text lives under each
// entry's i18nKey in every locale; versions without notes (0.7.6, 0.7.11, 0.7.14) have no entry.
export const RELEASE_HISTORY: ReleaseHistoryEntry[] = [
    {
        version: '0.7.27',
        i18nKey: 'releaseNotes.v0_7_27',
        features: [
            { id: 'soloist', icon: KeyRound },
            { id: 'amUpdate', icon: Music },
            { id: 'fnConnect', icon: Globe },
            { id: 'moreDetails', icon: Sparkles },
        ],
    },
    {
        version: '0.7.26',
        i18nKey: 'releaseNotes.v0_7_26',
        majorUpdate: { codename: 'Fawkes' },
        features: historyFeatures(['scratchpad', 'nebbiaScenes', 'newPlatforms', 'crossPlatform', 'playerCapsule', 'recommendations', 'moreDetails']),
    },
    {
        version: '0.7.25',
        i18nKey: 'releaseNotes.v0_7_25',
        majorUpdate: { codename: 'Rainy', servicePack: 1 },
        features: historyFeatures(['nebbia', 'machi', 'subtitleRows', 'remoteQueue', 'moreDetails']),
    },
    {
        version: '0.7.24',
        i18nKey: 'releaseNotes.v0_7_24',
        majorUpdate: { codename: 'Rainy' },
        features: historyFeatures(['nebbia', 'machi', 'subtitleRows', 'remoteQueue', 'moreDetails']),
    },
    {
        version: '0.7.23',
        i18nKey: 'releaseNotes.v0_7_23',
        features: historyFeatures(['hifi', 'smartBalance', 'lyricFilter', 'temperaInk', 'vietnamese', 'moreDetails']),
    },
    {
        version: '0.7.22',
        i18nKey: 'releaseNotes.v0_7_22',
        majorUpdate: { codename: 'Sparkle' },
        features: historyFeatures(['qishui', 'hanabi', 'randomStyles', 'globalShortcuts', 'aiProviders', 'moreDetails']),
    },
    {
        version: '0.7.21',
        i18nKey: 'releaseNotes.v0_7_21',
        majorUpdate: { codename: 'Sabbat-of-the-witch' },
        features: historyFeatures(['newPlatforms', 'loginWindow', 'explore', 'smartBeat', 'qqMusic', 'moreDetails']),
    },
    {
        version: '0.7.20',
        i18nKey: 'releaseNotes.v0_7_20',
        features: historyFeatures(['qqMusic', 'autoSkip', 'videoExport', 'automixIntelMac', 'modHomePages', 'stabilityFixes']),
    },
    {
        version: '0.7.19',
        i18nKey: 'releaseNotes.v0_7_19',
        features: historyFeatures(['artistPoster', 'albumPoster', 'playbackFailure', 'lyricSegmenter', 'offlineStartup', 'stabilityFixes']),
    },
    {
        version: '0.7.18',
        i18nKey: 'releaseNotes.v0_7_18',
        features: historyFeatures(['queueIsland', 'wallTools', 'visualizerPerf', 'localPlayback', 'qqDeviceLimit', 'aiKeySecure']),
    },
    {
        version: '0.7.17',
        i18nKey: 'releaseNotes.v0_7_17',
        majorUpdate: { codename: 'Spica' },
        features: historyFeatures(['bravais', 'chooseLibrary', 'wallLook', 'pureMusic', 'navidromePreset', 'qqPlaylists']),
    },
    {
        version: '0.7.16',
        i18nKey: 'releaseNotes.v0_7_16',
        features: historyFeatures(['amllSource', 'amllSearch', 'gridTabKeys', 'searchLinks']),
    },
    {
        version: '0.7.15',
        i18nKey: 'releaseNotes.v0_7_15',
        features: historyFeatures(['localLyrics', 'mp3Tags', 'qrLogin', 'injectedShortcuts', 'collectionNav', 'appleSiliconTranscode']),
    },
    {
        version: '0.7.13',
        i18nKey: 'releaseNotes.v0_7_13',
        features: historyFeatures(['bodian', 'providerLogin', 'queueKeepOpen', 'flacCompatibility', 'segmentationImport', 'lumiereTrails']),
    },
    {
        version: '0.7.12',
        i18nKey: 'releaseNotes.v0_7_12',
        features: historyFeatures(['playbackFade', 'dualSubtitles', 'closeToTray', 'artistTopQueue', 'aiProviderSetup', 'startupView']),
    },
    {
        version: '0.7.10',
        i18nKey: 'releaseNotes.v0_7_10',
        features: historyFeatures(['lumiere', 'gridTransitions', 'fullscreenButton']),
    },
    {
        version: '0.7.9',
        i18nKey: 'releaseNotes.v0_7_9',
        features: historyFeatures(['lyricFiles', 'videoLayer', 'modPlatform', 'settingsSearch', 'linuxFixes']),
    },
    {
        version: '0.7.8',
        i18nKey: 'releaseNotes.v0_7_8',
        features: historyFeatures(['ponderTutorials', 'collectionOpenMorph', 'motionControls', 'wallpaperMultiMonitor', 'qqPrivatePlaylists']),
    },
    {
        version: '0.7.7',
        i18nKey: 'releaseNotes.v0_7_7',
        features: historyFeatures(['qqPlaybackReliability', 'localLibraryCovers', 'embeddedLyricTracks', 'latticeArtworkEfficiency']),
    },
    {
        version: '0.7.5',
        i18nKey: 'releaseNotes.v0_7_5',
        features: historyFeatures(['playbackEntryChoice', 'commandPaletteGridActions', 'localFolderRecovery', 'neteaseScrobble', 'desktopReliability', 'visualizerRefinements']),
    },
    {
        version: '0.7.4',
        i18nKey: 'releaseNotes.v0_7_4',
        features: historyFeatures(['latticeQueueCollage', 'macWallpaperMode', 'transcodeFallback', 'localFolderAutoScan', 'lyricFilterPersistence', 'monetAudioVisibility']),
    },
    {
        version: '0.7.3',
        i18nKey: 'releaseNotes.v0_7_3',
        features: historyFeatures(['commandPaletteUpgrade', 'interactionControls', 'lyricSegmentation', 'customPlayerControls', 'temperaImagePool', 'launchAutoplay']),
    },
    {
        version: '0.7.2',
        i18nKey: 'releaseNotes.v0_7_2',
        features: historyFeatures(['smartStaffCredits', 'sectionedSettings', 'temperaWholeLines', 'independentAutomixVisuals']),
    },
    {
        version: '0.7.1',
        i18nKey: 'releaseNotes.v0_7_1',
        majorUpdate: { codename: 'Pleiades' },
        features: historyFeatures(['pleiadesAutomix', 'modsPlatform', 'windowsWallpaper', 'sleepTimer', 'nowPlayingCard', 'seamlessHandover']),
    },
    {
        version: '0.7.0',
        i18nKey: 'releaseNotes.v0_7_0',
        features: historyFeatures(['temperaVisualExpansion', 'commandPaletteWorkflows', 'awlrcLyrics', 'desktopWindowTools']),
    },
];
