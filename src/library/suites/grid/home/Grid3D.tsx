import React, { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Search, Loader2, Settings, PanelsTopLeft } from 'lucide-react';
import { AnimatePresence, animate, motion, useMotionValue, type AnimationPlaybackControls } from 'framer-motion';
import { resolveSearchSource, useSearchNavigationStore } from '../../../../stores/useSearchNavigationStore';
import { useShallow } from 'zustand/react/shallow';
import { SongResult, LocalSong, LocalPlaylist, LocalLibraryGroup, Theme, type StatusMessage } from '../../../../types';
import LocalGrid3DView from './LocalGrid3DView';
import NavidromeGrid3DView from './NavidromeGrid3DView';
import { useGrid3DTabKeys } from './useGrid3DTabKeys';
import { SlidingHomeTabs } from './SlidingHomeTabs';
import './Grid3D.css';
import DesktopGrid3DSurface from './DesktopGrid3DSurface';
import OnlineProviderAccountlessPanel from '../account/OnlineProviderAccountlessPanel';
import HomeLoginPanel from '../../../../components/login/HomeLoginPanel';
import SwitcherPill from '../../../../components/login/SwitcherPill';
import ExploreSurface from '../../../../components/app/home/explore/ExploreSurface';
import { createOnlineGridViewCollection } from '../../../../components/app/home/gridViewCollectionAdapters';
import { hasExploreWallEntries } from '../../../../components/app/lattice/exploreWall';
import { PlaybackHistoryHomeButton } from '../../../../components/playback-history/playbackHistoryHomeEntry';
import type { ProviderCollection, ProviderUser } from '../../../../types/onlineMusic';
import { useThemeSettingsStore } from '../../../../stores/useThemeSettingsStore';
import type { LatticeSource } from '../../../../stores/useAppViewStore';
import { useExploreFeedStore } from '../../../../stores/useExploreFeedStore';
import { countRender } from '../../../../dev/renderCount';
import type { LibraryAccountController } from '../../../core/account/account.contract';
import type { LibraryDirectoryBatchController } from '../../../core/directory/directory.contract';
import type { LibraryLocalCatalogSnapshot } from '../../../core/home/home.contract';
import type { LibraryHomeResources } from '../../../core/home/homeModel.contract';
import type { LibraryHomeExtraTab, LibraryDeclaredActions } from '../../../core/suite/suite.contract';
import type { LibraryHomeCard, LibraryHomeListState } from '../../../core/home/homeModel.contract';
import { useLibraryHomeSources } from '../../../core/home/useLibraryHomeSources';
import { useLibraryHomeOnline } from '../../../core/home/online/useLibraryHomeOnline';
import { useLibraryHomeActions } from '../../../core/home/useLibraryHomeActions';
import { useLibraryHomeDirectory } from '../../../core/home/useLibraryHomeDirectory';
import { useLibraryHomeListRegistration, useLibraryHomeTabsRegistration } from '../../../core/home/useLibraryHomeSurfaceRegistration';
import { cycleIndex } from '../../../core/home/homeSources';
import { useUpdateIndicator } from '../../../../hooks/useUpdateIndicator';
import {
    capturedPressClickDisposition,
    DEFLATE_SPRING,
    fitScaleForAvailableWidth,
    isPointerReleased,
    navTrayCombinedTransform,
    navTrayPressScaleTarget,
    SCALE_SPRING,
    shouldCapturePointerOnPress,
    type CapturedPressClick,
} from '../../../../components/shared/liquidDropletModel';
import { useReducedMotionFor } from '../../../../hooks/useReducedMotionFor';

// src/library/suites/grid/home/Grid3D.tsx
// Glassmorphic interactive desktop home view replacing the legacy 3D carousel.
// Supports cover sliding with auto-fading header controls and delegates GridView opening upward.

interface Grid3DProps {
    /** 在线账户 controller（宿主创建，见 LibraryHomeSurfaceProps）：登录按钮与右下角的切换器读它，换平台、登录、退出都在登录窗口里。 */
    account: LibraryAccountController;
    onPlaySong: (song: SongResult, playlistCtx?: SongResult[], isFmCall?: boolean) => void;
    onBackToPlayer: () => void;
    onRefreshUser: () => void;
    user: ProviderUser | null;
    playlists: ProviderCollection[];
    cloudPlaylist?: ProviderCollection | null;
    currentTrack?: SongResult | null;
    localSongs: LocalSong[];
    localLibraryCatalog: LibraryLocalCatalogSnapshot;
    localPlaylists: LocalPlaylist[];
    onRefreshLocalSongs: () => Promise<void> | void;
    localMusicState: {
        activeRow: 0 | 1 | 2 | 3;
        selectedGroup: LocalLibraryGroup | null;
        detailStack: LocalLibraryGroup[];
        detailOriginView: 'home' | 'player' | null;
        focusedFolderIndex: number;
        focusedAlbumIndex: number;
        focusedArtistIndex: number;
        focusedPlaylistIndex: number;
    };
    setLocalMusicState: React.Dispatch<React.SetStateAction<{
        activeRow: 0 | 1 | 2 | 3;
        selectedGroup: LocalLibraryGroup | null;
        detailStack: LocalLibraryGroup[];
        detailOriginView: 'home' | 'player' | null;
        focusedFolderIndex: number;
        focusedAlbumIndex: number;
        focusedArtistIndex: number;
        focusedPlaylistIndex: number;
    }>>;
    navidromeFocusedAlbumIndex?: number;
    setNavidromeFocusedAlbumIndex?: (index: number) => void;
    onSearchCommitted: (query: string, sourceTab: any, replace?: boolean) => void;
    theme: Theme;
    onOpenSettings?: (initialTab?: 'help' | 'options') => void;
    /** `source`: what the wall shows; the play queue when left out. */
    onOpenLattice?: (source?: LatticeSource) => void;
    navidromeEnabled?: boolean;
    onPlayAll?: (songs: SongResult[]) => void;
    onAddAllToQueue?: (songs: SongResult[]) => void;
    onStatusMessage?: (message: StatusMessage) => void;
    onOpenGridView?: (collection: any) => void;
    stageEnabled?: boolean;
    stageIsActive?: boolean;
    onOpenStagePlayer?: () => void;
    isInteractive?: boolean;
    /** 本地目录的批量动作控制器（宿主创建，见 LibraryHomeSurfaceProps）。 */
    directoryActions?: LibraryDirectoryBatchController;
    /** 首页资源（在线收藏专辑、电台 feed；宿主创建，见 library/app/useLibraryHomeResources）。 */
    homeResources: LibraryHomeResources;
    extraTabs?: readonly LibraryHomeExtraTab[];
    onNativeTabSelected?: () => void;
    /** 网格 suite 在 entry 里声明的首页动作（宿主经 registry 传入）：GridMap 的目录 surface 只发布声明 ∩ core 判定。 */
    declaredActions?: LibraryDeclaredActions;
}

export const Grid3D: React.FC<Grid3DProps> = (props) => {
    countRender('Grid3D');
    const {
        onPlaySong,
        onBackToPlayer,
        user,
        playlists,
        cloudPlaylist = null,
        currentTrack,
        localSongs,
        localLibraryCatalog,
        localPlaylists,
        localMusicState,
        setLocalMusicState,
        navidromeFocusedAlbumIndex = 0,
        setNavidromeFocusedAlbumIndex,
        onSearchCommitted,
        theme,
        onOpenSettings,
        onOpenLattice,
        navidromeEnabled = false,
        onOpenGridView,
        stageEnabled = false,
        stageIsActive = false,
        onOpenStagePlayer,
        account,
        isInteractive = true,
        directoryActions,
        homeResources,
        declaredActions,
    } = props;

    const { t, i18n } = useTranslation();
    const {
        isDaylight,
    } = useThemeSettingsStore(useShallow(state => ({
        isDaylight: state.isDaylight,
    })));
    const {
        searchQuery,
        setSearchQuery,
        isSearching,
        submitSearch,
    } = useSearchNavigationStore(useShallow(state => ({
        searchQuery: state.searchQuery,
        setSearchQuery: state.setSearchQuery,
        isSearching: state.isSearching,
        submitSearch: state.submitSearch,
    })));

    // 来源、页签与在线列表都来自 Library Core 的首页模型（core/home/homeSources、homeCards 与首页资源）；
    // 这里只剩展示：布局、登录入口、更新徽标、扫描进度胶囊。
    const homeSources = useLibraryHomeSources({
        account,
        user,
        playlists,
        cloudPlaylist,
        navidromeEnabled,
    });
    const { tab: homeViewTab, setTab: setHomeViewTab, isOnlineTab, online, tabs: homeTabs } = homeSources;
    const activeProviderId = online.providerId;
    const activeProviderLabel = online.providerLabel;
    const activeUser = online.user;
    const activeAccountView = online.accountView;
    const activeProviderNeedsRelogin = online.needsRelogin;
    const onlineList = useLibraryHomeOnline(homeResources, homeSources);
    const homeActions = homeResources.actions;
    const { snapshot: homeActionState, scanPercent: scanProgressPercent } = useLibraryHomeActions(homeActions);
    const scanProgress = homeActionState.scan;
    // 当前列表的目录会话 key 与隐藏作用域只在首页模型里算一次（core/home/homeSources），交给三个列表视图。
    const { directoryKey, hiddenScope } = useLibraryHomeDirectory({
        tab: homeViewTab,
        providerId: activeProviderId,
        localRow: localMusicState.activeRow,
    });
    // 在线列表只在账户已就绪时显示（无账户 / 解析中 / 未登录各有面板）。探索页签没有卡片列表：它是平台自己的推荐页。
    const showOnlineList = isOnlineTab
        && homeViewTab !== 'explore'
        && activeAccountView !== 'accountless'
        && activeAccountView !== 'resolving'
        && activeAccountView !== 'guest';
    // On the explore tab the wall (队列拼贴) shows the page's entries, not the play queue: it is
    // offered there once the page has an entry to show, with or without a song on the player.
    const opensExploreWall = homeViewTab === 'explore' && online.canUseExplore;
    const hasExploreWall = useExploreFeedStore(state => opensExploreWall && hasExploreWallEntries(state.feed));

    const [focusedIndex, setFocusedIndex] = useState(0);
    const gridRootRef = useRef<HTMLDivElement>(null);
    // 顶部整排自适应缩放兜底：自然宽不超过可用宽时倍率恒 1、保持
    // 放大效果；超出（Stage / Navidrome 页签 / extraTabs 叠加、
    // 375px 屏加 Lattice）时等比缩小到刚好入屏，见底槽处注释与
    // 模型 fitScaleForAvailableWidth。transform 不改布局高，缩小后
    // 上下留白可接受，不另加纵向负 margin 免得倍率变化时整排跳动。
    const navTrayWrapRef = useRef<HTMLDivElement>(null);
    const navTrayRef = useRef<HTMLDivElement>(null);
    // 倍率只存 ref、直写底槽 DOM 的 transform，不走 useState：
    // 父容器 ResizeObserver 在窗口拖动时逐帧触发，走 state 会让
    // 整个 Grid3D 逐帧重渲染；直写 DOM 只动底槽一个样式。
    const navTrayScaleRef = useRef(1);
    // 整排按压放大：按压/拖动顶部导航（底槽内任意处，含页签、
    // extraTabs / Stage / Lattice / 最近播放与底槽留白）时整个
    // 底槽连同所有页签一起放大到 1.06（模型 NAV_TRAY_PRESS_SCALE，
    // 中心锚定不跳位），松手沿用 DEFLATE_SPRING 柔和缩回；轻点
    // 慢滑同样先放大、松手缩回、滑动继续。键盘/外部切换没有指针
    // 按压、不放大；reduced-motion 不放大。倍率走 MotionValue +
    // 直写底槽 DOM transform（与自适应缩小相乘合成一条，见模型
    // navTrayCombinedTransform），不逐帧 setState 重渲染整页。
    // 鼠标/笔按下捕获到按下按钮保贴边 click 不丢（触摸隐式捕获
    // 不动），窗外松手靠回窗 move 的 buttons 判定收尾，细节见
    // handleNavTrayPointerDown。
    const navTrayCalm = useReducedMotionFor('uiMicroMotion');
    const navTrayPressScale = useMotionValue(1);
    const navTrayPressPointerRef = useRef<number | null>(null);
    const navTrayPressControlsRef = useRef<AnimationPlaybackControls | null>(null);
    const detachNavTrayPressRef = useRef<(() => void) | null>(null);
    // 鼠标/笔按下捕获到按下按钮时记下的命中矩形守卫（判定见模型
    // capturedPressClickDisposition）：放大后贴边按下松手 click
    // 照回按钮，拖远松手的 click 挡掉保拖离取消。触摸隐式捕获不
    // 记守卫。按住期间 until 为 Infinity、任何 click 都不清守卫；
    // 原指针松手后守卫只活短窗口，紧跟的 click 判定完即清。
    const navTrayCapturedPressRef = useRef<(CapturedPressClick & { button: HTMLButtonElement }) | null>(null);
    const writeNavTrayTransform = useCallback(() => {
        const tray = navTrayRef.current;
        if (!tray) return;
        tray.style.transform = navTrayCombinedTransform(navTrayScaleRef.current, navTrayPressScale.get());
    }, [navTrayPressScale]);
    const animateNavTrayPress = useCallback((pressed: boolean) => {
        navTrayPressControlsRef.current?.stop();
        navTrayPressControlsRef.current = null;
        if (navTrayCalm) {
            navTrayPressScale.set(1);
            writeNavTrayTransform();
            return;
        }
        // 放大走膨胀弹簧（带一点果冻过冲）、缩回走柔和收缩弹簧，
        // 与水滴同一套节奏；打断时 MotionValue 带当前速度接管，
        // 快速连点不跳位。目标倍率判定在模型（pressed/calm）。
        // restDelta/restSpeed 收紧：整排倍率全程只走 0.06，弹簧
        // 默认 0.01 的停稳阈值会让它停在约 1.01 不清 transform。
        navTrayPressControlsRef.current = animate(
            navTrayPressScale,
            navTrayPressScaleTarget(pressed, navTrayCalm),
            {
                ...(pressed ? SCALE_SPRING : DEFLATE_SPRING),
                restDelta: 0.0005,
                restSpeed: 0.001,
                onUpdate: writeNavTrayTransform,
                onComplete: writeNavTrayTransform,
            },
        );
    }, [navTrayCalm, navTrayPressScale, writeNavTrayTransform]);
    // calm 中途打开：立刻收掉放大与跟踪，不留放大残影。
    useEffect(() => {
        if (!navTrayCalm) return;
        navTrayPressPointerRef.current = null;
        navTrayCapturedPressRef.current = null;
        detachNavTrayPressRef.current?.();
        detachNavTrayPressRef.current = null;
        animateNavTrayPress(false);
    }, [animateNavTrayPress, navTrayCalm]);
    // 卸载收尾：停动画、解 window 监听，不泄漏。
    useEffect(() => () => {
        navTrayPressControlsRef.current?.stop();
        navTrayPressControlsRef.current = null;
        detachNavTrayPressRef.current?.();
        detachNavTrayPressRef.current = null;
        navTrayPressPointerRef.current = null;
        navTrayCapturedPressRef.current = null;
    }, []);
    const handleNavTrayPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
        if (navTrayCalm) return;
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        // 已有按压跟踪时第二根手指不接管（与页签 session 同规矩）；
        // 同 pointerId 再次按下说明上次松手事件丢了，换掉旧跟踪。
        if (navTrayPressPointerRef.current !== null
            && navTrayPressPointerRef.current !== event.pointerId) return;
        navTrayPressPointerRef.current = event.pointerId;
        detachNavTrayPressRef.current?.();
        navTrayCapturedPressRef.current = null;
        // 鼠标/笔按下即把指针捕获到按下按钮本身：整排中心锚定放
        // 大后偏离中心的按钮内侧边缘移开，贴边按下、指针不动，
        // 松手时指针已在放大后的按钮外，不捕获 click 就落到共同
        // 祖先丢掉（判定见模型 shouldCapturePointerOnPress）。触
        // 摸已被浏览器隐式捕获到落点、click 本就回落点，不转移捕
        // 获免得 lostpointercapture 冒泡误杀页签拖动。进入页签拖
        // 动后容器照常接管捕获，拖动逻辑不变。按下的是底槽留白/
        // disabled 页签外层（closest 不到按钮）不捕获。捕获成功
        // 才记命中矩形守卫：矩形是按下瞬间（放大还没启动）的按
        // 钮边框，上下各扩 10px 含伪元素热区（before:-inset-y-2
        // 的 8px）与轻点抖动，左右各扩 2px 容抖动；拖出矩形松手
        // 的 click 由 handleNavTrayClickCapture 挡掉，保拖离取消。
        if (event.button === 0 && shouldCapturePointerOnPress(event.pointerType)) {
            const pressedButton = event.target instanceof Element
                ? event.target.closest<HTMLButtonElement>('button')
                : null;
            if (pressedButton && !pressedButton.disabled) {
                try {
                    pressedButton.setPointerCapture(event.pointerId);
                    if (pressedButton.hasPointerCapture(event.pointerId)) {
                        const rect = pressedButton.getBoundingClientRect();
                        navTrayCapturedPressRef.current = {
                            button: pressedButton,
                            left: rect.left - 2,
                            top: rect.top - 10,
                            right: rect.right + 2,
                            bottom: rect.bottom + 10,
                            until: Number.POSITIVE_INFINITY,
                        };
                    }
                } catch {
                    // 捕获失败（指针已失效等）不致命：window 兜底
                    // 监听还在，整排必缩回，click 走无捕获的自然
                    // 落点。
                }
            }
        }
        // 松手/取消/失焦在 window 上兜底：拖出底槽松手、竖滑被
        // 浏览器接管（pointercancel）、窗口失焦都柔和缩回，不卡
        // 在放大态。页签自身的拖动捕获不影响 window 收到 up。
        // 鼠标/笔在窗外松手时 pointerup 不送达（按下底槽留白没
        // 捕获、或捕获失败时）：回窗悬停 move 的主键位为 0，靠
        // isPointerReleased 判定已松开并收尾缩回（与页签 session
        // 同一思路），不让整排卡在 1.06；触摸 move 不套此判定。
        const release = (pointerId: number, expectClick: boolean) => {
            if (navTrayPressPointerRef.current !== pointerId) return;
            navTrayPressPointerRef.current = null;
            detachNavTrayPressRef.current?.();
            detachNavTrayPressRef.current = null;
            // 真松手（pointerup）后面紧跟 click：守卫再活 500ms
            // 判定这一下；取消/失焦/窗外松手判定后面没有 click，
            // 守卫直接清掉，不误挡紧接着的真实点按。
            if (expectClick && navTrayCapturedPressRef.current) {
                navTrayCapturedPressRef.current.until = performance.now() + 500;
            } else {
                navTrayCapturedPressRef.current = null;
            }
            animateNavTrayPress(false);
        };
        const onUp = (upEvent: PointerEvent) => release(upEvent.pointerId, true);
        const onCancel = (cancelEvent: PointerEvent) => release(cancelEvent.pointerId, false);
        const onMove = (moveEvent: PointerEvent) => {
            if (moveEvent.pointerId !== navTrayPressPointerRef.current) return;
            if (isPointerReleased(moveEvent.pointerType, moveEvent.buttons)) {
                release(moveEvent.pointerId, false);
            }
        };
        const onBlur = () => {
            const pointerId = navTrayPressPointerRef.current;
            if (pointerId !== null) release(pointerId, false);
        };
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onCancel);
        window.addEventListener('pointermove', onMove);
        window.addEventListener('blur', onBlur);
        detachNavTrayPressRef.current = () => {
            window.removeEventListener('pointerup', onUp);
            window.removeEventListener('pointercancel', onCancel);
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('blur', onBlur);
        };
        animateNavTrayPress(true);
    };
    // 捕获 click 守卫（判定见模型 capturedPressClickDisposition）：
    // 按下捕获保证贴边按下的 click 回按钮，但拖远松手的 click 也
    // 会回按钮，松手点拖出按下命中矩形的这一下在捕获阶段挡掉，
    // 恢复拖离取消；矩形内的贴边 click、键盘 click（detail 为
    // 0）、守卫窗口外的真实点按照常放行。按住期间（until 为
    // Infinity）到达的键盘/第二指针 click 不是原指针松手的那下，
    // 放行且不清守卫，免得原指针随后拖离松手没守卫可挡；只有
    // 原指针松手后有限窗口内的 click 才消费守卫，判定完即清，
    // 不留到下一次点按。
    const handleNavTrayClickCapture = (event: React.MouseEvent<HTMLDivElement>) => {
        const record = navTrayCapturedPressRef.current;
        if (!record) return;
        const clickedButton = event.target instanceof Element
            ? event.target.closest('button')
            : null;
        const disposition = capturedPressClickDisposition(
            record,
            performance.now(),
            event.clientX,
            event.clientY,
            event.detail,
            clickedButton === record.button,
        );
        if (disposition === 'keep-guard') return;
        navTrayCapturedPressRef.current = null;
        if (disposition === 'suppress-and-consume') {
            event.preventDefault();
            event.stopPropagation();
        }
    };
    const measureNavTrayScale = useCallback(() => {
        const wrap = navTrayWrapRef.current;
        const tray = navTrayRef.current;
        if (!wrap || !tray) return;
        // 自然宽用 offsetWidth（transform 缩放不影响它，shrink-0
        // 保证溢出时也不被 flex 压窄）；可用宽用父容器 clientWidth
        // （移动端 -mx-4 已对称扩进头部 p-4、父宽约等于屏宽，
        // lg 起 lg:-mx-20 覆盖扩进两侧空档，见底槽处注释），
        // 两侧各留约 4px 余量。
        const naturalWidth = tray.offsetWidth;
        const availableWidth = wrap.clientWidth - 8;
        if (naturalWidth <= 0 || availableWidth <= 0) return;
        const nextScale = fitScaleForAvailableWidth(naturalWidth, availableWidth);
        // 只在变化超过 0.001 时直写（ref 记上次倍率），防测量
        // 抖动反复写样式；直写的是自适应缩小 × 按压放大的合成
        // transform（按压中尺寸变化也不丢放大），合成约 1 时
        // 清掉、保持原样。React style 里不放 transform（只留
        // transformOrigin），重渲染不会覆盖这里直写的值。
        if (Math.abs(nextScale - navTrayScaleRef.current) > 0.001) {
            navTrayScaleRef.current = nextScale;
            writeNavTrayTransform();
        }
    }, [writeNavTrayTransform]);
    // 每次渲染后在 layout effect 里测量：按钮增减（Lattice /
    // Stage / extraTabs 出现消失、页签集合变化）都经 React
    // 渲染，渲染后测到的就是新自然宽，首帧也不闪一帧未缩小
    // 的整排。不观察底槽本身的 ResizeObserver：Lattice 标签
    // 悬停/聚焦展开是纯 CSS（group-hover/group-focus-visible
    // 改 max-width），展开的瞬时宽若进测量会被算成溢出、触发
    // 整排缩小，标签还没展开整排先缩一圈；纯 CSS 展开不触发
    // 渲染、也就不触发这里的测量，展开后略超可用宽可接受
    // （标签 max-w-24 收过展开量，见 Lattice 按钮处）。
    useLayoutEffect(() => {
        measureNavTrayScale();
    });
    useLayoutEffect(() => {
        if (typeof ResizeObserver === 'undefined') return;
        // 只观察父容器 wrap：管窗口尺寸/断点变化改可用宽，
        // 这类变化不一定伴随 React 渲染。底槽本身不观察，
        // 原因见上（悬停展开瞬时宽不能算溢出）。
        const observer = new ResizeObserver(measureNavTrayScale);
        if (navTrayWrapRef.current) observer.observe(navTrayWrapRef.current);
        return () => observer.disconnect();
    }, [measureNavTrayScale]);
    const searchInputRef = useRef<HTMLInputElement>(null);
    const [scanDetailsExpanded, setScanDetailsExpanded] = useState(false);

    const showUpdateIndicator = useUpdateIndicator();

    // Reset focused index when switching tabs.
    useEffect(() => {
        setFocusedIndex(0);
    }, [homeViewTab]);

    useEffect(() => {
        setFocusedIndex(0);
    }, [activeProviderId, activeUser?.id]);

    // Delegate GridView opening to the app-level host so Grid3D remains only the home surface.
    // If Personal FM is clicked, it plays Personal FM directly instead of opening GridView.
    const handleSelectCollectionCard = (card: LibraryHomeCard) => {
        void homeActions.openOnlineCard(card, activeProviderId, collection => onOpenGridView?.(collection));
    };

    // 首页模型交给 core 的首页 surface 句柄：页签条，以及在线页签的列表（本地与 Navidrome 由各自的视图注册）。
    useLibraryHomeTabsRegistration({
        getState: () => ({ active: homeViewTab, tabs: homeTabs }),
        setTab: tab => {
            const target = homeTabs.find(candidate => candidate.key === tab);
            if (!target || target.disabledReason) return false;
            props.onNativeTabSelected?.();
            setHomeViewTab(tab);
            return true;
        },
    });
    useLibraryHomeListRegistration({
        enabled: showOnlineList,
        getState: (): LibraryHomeListState => ({
            tab: homeViewTab,
            directoryKey,
            hiddenScope,
            sections: [],
            items: onlineList.items,
            isLoading: onlineList.isLoading,
            actions: [],
            batchSelectionType: null,
        }),
        setSection: () => false,
        runAction: () => false,
    });

    // Search committed callback
    const handleSearch = async (e?: React.FormEvent) => {
        e?.preventDefault();
        const query = searchQuery.trim();
        if (!query) return;

        const searchSource = isOnlineTab ? activeProviderId : resolveSearchSource(homeViewTab);
        const didSearch = await submitSearch({
            query,
            sourceTab: searchSource,
            deps: {
                localSongs,
                localLibraryCatalog,
                t: (key, fallback) => t(key, fallback ?? ''),
            },
        });

        if (didSearch) {
            onSearchCommitted(query, searchSource);
        }
    };

    const isSearchingActive = isSearching;

    // Background style mappings
    const mainBg = isDaylight ? 'bg-white/40' : 'bg-black/20';
    const inputBg = isDaylight ? 'bg-black/5 focus:bg-black/10' : 'bg-white/5 focus:bg-white/10';
    // 页签条底槽液态玻璃：全透明（渐变底色 alpha 近 0，只在左上
    // 留一层镜面高光斜扫、其余近乎无色）、不挂 backdrop blur
    // 雾面、不停稳变白；0.5px 发丝描边 + 上高光/下紫光/左右红青
    // 色散细边（全是 inset 0.5px 线，不加粗）定形，透出底下
    // 背景，透明水滴在上面滑。文字对比靠字 alpha + 槽上继承的
    // text-shadow（渲染处），不靠底色、不把底槽加黑/加灰。
    const navPillBg = isDaylight
        ? 'bg-[linear-gradient(120deg,rgba(255,255,255,0.08),rgba(255,255,255,0.01)_42%,rgba(255,255,255,0.04)_78%,rgba(255,255,255,0.005))] border-[0.5px] border-black/[0.10] shadow-[inset_0_0.5px_0_rgba(255,255,255,0.55),inset_0_-0.5px_0_rgba(120,90,255,0.12),inset_0.5px_0_0_rgba(255,64,96,0.10),inset_-0.5px_0_0_rgba(64,200,255,0.12)]'
        : 'bg-[linear-gradient(120deg,rgba(255,255,255,0.05),rgba(255,255,255,0.005)_42%,rgba(255,255,255,0.025)_78%,rgba(255,255,255,0.002))] border-[0.5px] border-white/[0.18] shadow-[inset_0_0.5px_0_rgba(255,255,255,0.28),inset_0_-0.5px_0_rgba(120,90,255,0.18),inset_0.5px_0_0_rgba(255,64,96,0.14),inset_-0.5px_0_0_rgba(64,200,255,0.16)]';
    // 「最近播放」与底槽同一套全透明：底色 alpha 近 0（日光 0.03、
    // 深色 0.015，hover 才略亮一档），只留 0.5px 发丝描边/高光线。
    // 不能用 lg-chip：它的底色是主题底色 45% 混色，深色下比槽还黑。
    const navRecentPillBg = isDaylight
        ? 'bg-white/[0.03] border-[0.5px] border-black/[0.10] hover:bg-white/[0.08] shadow-[inset_0_0.5px_0_rgba(255,255,255,0.45)]'
        : 'bg-white/[0.015] border-[0.5px] border-white/[0.18] hover:bg-white/[0.05] shadow-[inset_0_0.5px_0_rgba(255,255,255,0.22)]';
    const navPillInactiveText = isDaylight ? 'text-black/70 hover:text-black' : 'text-white/75 hover:text-white';
    // 按钮视觉高度移动端约 32px、md 起约 36px：伪元素把纵向热区上下各
    // 扩 8px（约 48/52px），只扩热区不扩视觉；横向不扩，免得抢邻居的点按。
    const navPillHitArea = "before:absolute before:-inset-y-2 before:inset-x-0 before:content-['']";

    const bottomPadding = currentTrack ? 'pb-28 md:pb-32' : '';

    const focusActiveSlider = () => {
        requestAnimationFrame(() => {
            gridRootRef.current
                ?.querySelector<HTMLElement>('[data-grid3d-slider]')
                ?.focus({ preventScroll: true });
        });
    };

    // Tab / Shift+Tab 在可用页签之间循环，切完把焦点交回海报轨道，和点胶囊一样。
    // Tab / Shift+Tab includes contributed pages; opening one hands keyboard focus to its own navigation.
    // Its host disables this native surface while the page is open, so subsequent Tab stays inside the page.
    const navigationTabs = [
        ...homeTabs.map(tab => ({ id: tab.key, enabled: !tab.disabledReason, select: () => {
            setHomeViewTab(tab.key);
            focusActiveSlider();
        } })),
        ...(props.extraTabs ?? []).map(tab => ({ ...tab, enabled: true })),
    ];
    useGrid3DTabKeys({
        isActive: isInteractive,
        onCycleTab: delta => {
            const next = cycleIndex(navigationTabs, navigationTabs.findIndex(tab => tab.id === homeViewTab), delta, tab => tab.enabled);
            if (next < 0 || navigationTabs[next].id === homeViewTab) return;
            navigationTabs[next].select();
        },
    });

    return (
        <div
            ref={gridRootRef}
            data-ponder-page-scope="grid-page"
            className={`relative w-full h-full flex flex-col font-sans overflow-hidden ${mainBg} pointer-events-auto backdrop-blur-sm ${bottomPadding}`}
        >

            {/* Main Header Container (Fades out when sliding/interacting) */}
            <div className="transition-opacity duration-300 ease-in-out z-20 opacity-100 select-none">
                {/* 三栏只在 lg 起：768–1023px 宽时中间那颗页签胶囊（五个页签 +
                    「最近播放」约 450px）比它那一栏 1fr 宽，会漫到右边的搜索框上
                    把它盖住；这个宽度段先用两排的手机布局（搜索在第一排右边，
                    页签整排在第二排），到 lg 再三栏并排。 */}
                <div className="grid3d-header grid grid-cols-2 lg:grid-cols-3 items-center w-full max-w-7xl mx-auto p-4 lg:p-8 gap-y-4 lg:gap-y-0">
                    {/* Left title and settings */}
                    <div className="flex items-center justify-start order-1 lg:order-none">
                        <h1 className="text-2xl font-bold tracking-tight opacity-90 flex items-center gap-3">
                            Folia
                        </h1>
                        <button
                            onClick={() => onOpenSettings?.('help')}
                            className={`relative flex items-center gap-1.5 p-2 rounded-full hover:bg-white/10 transition-all ml-4 ${showUpdateIndicator
                                    ? 'opacity-90 hover:opacity-100'
                                    : 'opacity-40 hover:opacity-100'
                                }`}
                            title={t('ui.options')}
                        >
                            <Settings size={20} style={{ color: 'var(--text-primary)' }} />
                            {showUpdateIndicator && (
                                <span className="text-[10px] font-medium text-zinc-800 dark:text-zinc-200 opacity-80 whitespace-nowrap bg-zinc-200/50 dark:bg-white/10 px-2 py-0.5 rounded-md">
                                    {t('options.updateAvailable')}
                                </span>
                            )}
                        </button>
                        {scanProgress?.active && (
                            <div
                                className="relative ml-3"
                                onMouseEnter={() => setScanDetailsExpanded(true)}
                                onMouseLeave={() => setScanDetailsExpanded(false)}
                            >
                                <button
                                    onClick={() => setScanDetailsExpanded(prev => !prev)}
                                    className="relative rounded-full p-px transition-all"
                                    style={{
                                        background: `conic-gradient(from -90deg, ${isDaylight ? (theme?.accentColor || 'rgba(17,24,39,0.92)') : 'rgba(255,255,255,0.98)'} 0deg ${scanProgressPercent * 3.6}deg, ${isDaylight ? 'rgba(24,24,27,0.16)' : 'rgba(255,255,255,0.14)'} ${scanProgressPercent * 3.6}deg 360deg)`,
                                        borderRadius: '999px'
                                    }}
                                    title={t('options.scanProgress')}
                                >
                                    <div
                                        className={`relative flex items-center justify-center min-w-[56px] h-7 px-2.5 rounded-full backdrop-blur-md ${isDaylight ? 'bg-white/95 text-zinc-900 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]' : 'bg-zinc-950/92 text-zinc-100'
                                            }`}
                                    >
                                        <span className="relative z-10 text-[10px] font-semibold tabular-nums leading-none">
                                            {scanProgressPercent}%
                                        </span>
                                    </div>
                                </button>
                                <AnimatePresence>
                                    {scanDetailsExpanded && (
                                        <motion.div
                                            initial={{ opacity: 0, y: -6 }}
                                            animate={{ opacity: 1, y: 0 }}
                                            exit={{ opacity: 0, y: -6 }}
                                            className={`absolute left-0 top-full mt-2 w-72 p-4 rounded-2xl border backdrop-blur-xl shadow-xl ${isDaylight ? 'bg-white/85 border-black/10 text-zinc-800' : 'bg-black/60 border-white/10 text-zinc-100'
                                                }`}
                                        >
                                            <div className="text-sm font-semibold truncate">
                                                {t('options.scanningFolder', { folderName: scanProgress.folderName })}
                                            </div>
                                            <div className={`text-xs mt-1 ${isDaylight ? 'text-zinc-600' : 'text-zinc-300/70'}`}>
                                                {t('options.scanProgressDesc')}
                                            </div>
                                            <div className="mt-3 flex items-center justify-between text-xs font-mono">
                                                <span>{t('ui.progress')}</span>
                                                <span>{Math.min(scanProgress.completedSongs, scanProgress.totalSongs)} / {scanProgress.totalSongs}</span>
                                            </div>
                                            <div className={`mt-2 w-full h-2 rounded-full overflow-hidden ${isDaylight ? 'bg-black/10' : 'bg-white/10'}`}>
                                                <div
                                                    className="h-full rounded-full transition-[width] duration-300 ease-out"
                                                    style={{
                                                        width: `${scanProgress.totalSongs > 0 ? (scanProgress.completedSongs / scanProgress.totalSongs) * 100 : 0}%`,
                                                        backgroundColor: theme?.accentColor || 'var(--text-primary)'
                                                    }}
                                                />
                                            </div>
                                        </motion.div>
                                    )}
                                </AnimatePresence>
                            </div>
                        )}
                    </div>

                    {/* Center Tab Switcher */}
                    {/* 测量父容器对称负边距扩宽、居中不变：移动端整排
                        在头部 p-4 内，-mx-4 把父容器扩进两侧内边距、
                        父宽约等于屏宽，可用宽约屏宽-8（390px 屏约
                        382px，基线与加 Lattice 都不缩，估算见下）；
                        不扩的话可用宽只有 350px，加 Lattice 整排缩到
                        约 0.921、把放大抵消掉。lg 三栏时中心列被
                        max-w-7xl 封顶约 405px、窄于桌面自然宽约
                        448px，整排本就居中漫进两侧空档（标题/搜索
                        内容之外）；lg:-mx-20 在 lg 起覆盖 -mx-4（是
                        替换、不是与 -mx-4 相加成 -mx-24），把父容器
                        对称扩进空档（1024px 宽时约 480px、封顶宽约
                        565px），常见桌面宽不被误缩，只有自然宽再涨
                        （extraTabs 等）才缩。扩出的透明父容器
                        pointer-events-none、底槽自己 auto，不挡两侧
                        标题/搜索的点按（底槽命中区随 transform 走、
                        就是视觉大小）。 */}
                    <div ref={navTrayWrapRef} className="flex justify-center order-3 lg:order-none col-span-2 lg:col-span-1 -mx-4 lg:-mx-20 pointer-events-none">
                        {/* text-shadow 写在槽上靠继承兜住非页签按钮（extraTabs / Stage /
                            Lattice / 最近播放）的文字对比；页签标签有自己的阴影，不受影响。
                            顶部列表整体放大：底槽 p-1，按钮 text-sm/md:text-base
                            py-1.5。移动端横向内边距用 px-2.5 而非 px-3.5：390px 屏估算
                            5 个二字页签（字 28 + 内边距 20 = 48/个）+ 最近播放（字 56 +
                            图标 16 + 间隔 6 + 内边距 20 + 边框 1）+ 底槽 p-1 与边框 9
                            ≈ 348px；Lattice 图标按钮出现时（播歌/探索）再加约 32px
                            （图标 16 + px-2 内边距 16）≈ 380px。测量父容器 -mx-4
                            扩进头部 p-4 后父宽约等于屏宽、两侧留 4px 余量后可用宽
                            约屏宽-8：390px 屏可用约 382px，基线 348px 与加 Lattice
                            380px 都不缩、保持放大；375px 屏可用约 367px，基线不缩、
                            加 Lattice 约缩到 0.966。Stage 约 +48px、Navidrome 页签
                            约 +88px、extraTabs 等再叠加的组合靠整排自适应缩放兜底
                            等比缩入屏（measureNavTrayScale：自然宽 ≤ 可用宽时
                            scale=1，超出按可用宽/自然宽等比缩小、origin center
                            居中入屏）。px-3 基线约 372px、加 Lattice 约 408px，
                            px-3.5 基线已约 396px（超 390px 屏可用 382px），都比
                            px-2.5 更早触发缩小，故不用。md 起 px-4，
                            桌面自然宽约 448px，lg 测量父容器扩进两侧空档（见上），
                            常见桌面宽 scale=1。水滴测量/拖动坐标按实测祖先缩放比
                            换算（pressPillHeightFor / pointerLayoutX），缩小后
                            屏幕溢出仍约 6px、手指落点不变。 */}
                        <div
                            ref={navTrayRef}
                            onPointerDown={handleNavTrayPointerDown}
                            onClickCapture={handleNavTrayClickCapture}
                            className={`relative z-20 overflow-visible shrink-0 pointer-events-auto ${navPillBg} p-1 rounded-full`}
                            style={{
                                textShadow: isDaylight ? '0 1px 2px rgba(255, 255, 255, 0.55)' : '0 1px 3px rgba(0, 0, 0, 0.5)',
                                // transform 不写在这里：自适应缩小 ×
                                // 按压放大合成倍率由
                                // writeNavTrayTransform 直写底槽 DOM
                                // style.transform（不走 useState 逐帧
                                // 重渲染整页），React style 只留
                                // transformOrigin（center，整排放大
                                // 中心锚定不跳位），免得重渲染覆盖
                                // 直写值。
                                transformOrigin: 'center',
                            }}
                        >
                            <div className="inline-flex items-center gap-0">
                                {/* 一级页签滑动选择（拖动胶囊跟随、松手吸附）；下面的
                                    extraTabs / Stage / Lattice / 最近播放不是页签，保持原按钮。 */}
                                <SlidingHomeTabs
                                    tabs={homeTabs}
                                    activeKey={homeViewTab}
                                    isDaylight={isDaylight}
                                    onSelect={(key, source) => {
                                        setHomeViewTab(key);
                                        if (source === 'pointer') focusActiveSlider();
                                    }}
                                />
                                {props.extraTabs?.map(tab => (
                                    <button key={tab.id} type="button" onClick={tab.select}
                                        className={`relative inline-flex items-center justify-center px-2.5 md:px-4 py-1.5 rounded-full text-sm md:text-base font-medium whitespace-nowrap ${navPillHitArea} ${navPillInactiveText}`}>
                                        {tab.label}
                                    </button>
                                ))}
                                {stageEnabled && (
                                    <button
                                        onClick={() => onOpenStagePlayer?.()}
                                        data-stage-active={stageIsActive ? 'true' : 'false'}
                                        className={`relative inline-flex items-center justify-center px-2.5 md:px-4 py-1.5 rounded-full text-sm md:text-base font-medium transition-colors duration-300 whitespace-nowrap ${navPillHitArea} ${navPillInactiveText}`}
                                    >
                                        <span className="relative z-10">{t('home.stage')}</span>
                                    </button>
                                )}
                                {/* 播放队列的海报视图和 Stage 一样属于「去哪儿」，所以它在这一排，
                                    而不是标题旁的工具图标。没有在播歌曲时队列也是空的，直接不出现。
                                    平时只占一个图标的宽度，指针悬停或键盘聚焦时才展开文字——这一排
                                    已经有五个内容 tab，多一个常驻文字就把胶囊撑得太长。点击始终直达。
                                    在「探索」页签上它打开的是同一面墙，铺的是探索页的条目（探索拼贴）：
                                    探索页有条目可铺时出现，不看有没有在播歌曲。 */}
                                {onOpenLattice && (opensExploreWall ? hasExploreWall : currentTrack) && (
                                    <button
                                        onClick={() => onOpenLattice(opensExploreWall ? 'explore' : 'queue')}
                                        data-testid="home-lattice-pill"
                                        title={t(opensExploreWall ? 'home.latticeExplore' : 'home.lattice')}
                                        aria-label={t(opensExploreWall ? 'home.latticeExplore' : 'home.lattice')}
                                        className={`group relative inline-flex items-center justify-center px-2 md:px-3.5 py-1.5 rounded-full text-sm md:text-base font-medium transition-colors duration-300 whitespace-nowrap ${navPillHitArea} ${navPillInactiveText}`}
                                    >
                                        <PanelsTopLeft size={16} className="relative z-10 shrink-0" />
                                        {/* 展开上限 max-w-24（96px）：中文「队列拼贴 /
                                            探索拼贴」四字 md 起 16px 字号约 64px，
                                            完整显示还有余量；比先前上限少展开
                                            16px，悬停展开整排略超可用宽的量更小
                                            （展开不进自适应缩放测量，见
                                            measureNavTrayScale 处注释）。 */}
                                        <span
                                            aria-hidden="true"
                                            className="relative z-10 max-w-0 overflow-hidden opacity-0 transition-all duration-300 ease-out group-hover:ml-1.5 group-hover:max-w-24 group-hover:opacity-100 group-focus-visible:ml-1.5 group-focus-visible:max-w-24 group-focus-visible:opacity-100"
                                        >
                                            {t(opensExploreWall ? 'home.latticeExplore' : 'home.latticeLabel')}
                                        </span>
                                    </button>
                                )}
                                {/* 最近播放：与命令台同一面板的可见入口（点开就是最近播放 / 听歌统计 / 为你推荐三页签），
                                    不是新页签；胶囊与底槽同一套透明玻璃（navRecentPillBg，不用 lg-chip 的主题底色混色）。 */}
                                <PlaybackHistoryHomeButton
                                    className={`relative inline-flex items-center justify-center gap-1.5 px-2.5 md:px-4 py-1.5 rounded-full text-sm md:text-base font-medium transition-colors duration-300 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset ${isDaylight ? 'focus-visible:ring-black/40' : 'focus-visible:ring-white/70'} ${navPillHitArea} ${navPillInactiveText} ${navRecentPillBg}`}
                                />
                            </div>
                        </div>
                    </div>

                    {/* Right Search Bar */}
                    <div className="flex justify-end order-2 lg:order-none">
                        {/* 聚焦展开宽分档：lg 窄段（1024–1279px）只展开到
                            w-60、xl 起才 w-72。1024px 时头部内容宽 960px、
                            三栏各 320px，底槽居中自然宽约 448px、右缘约
                            736px（自适应缩放兜底时视觉宽封顶可用宽约
                            472px、右缘约 748px）；搜索右缘贴内容右缘
                            992px，展开 w-60（240px）左缘 752px，在底槽
                            右缘之外；若 lg 就展开 w-72（288px）左缘
                            704px，会被底槽（z-20）盖住左段。xl（1280px）
                            内容宽 1216px、底槽右缘约 864px（缩放封顶约
                            919px），搜索展开 w-72 左缘 960px，仍在其外。 */}
                        <form onSubmit={handleSearch} className="relative w-full lg:w-56 transition-all focus-within:lg:w-60 focus-within:xl:w-72">
                            {isSearchingActive ? (
                                <Loader2 className="absolute left-3 top-1/2 w-4 h-4 animate-spin opacity-40 -mt-2" />
                            ) : (
                                <Search
                                    className="absolute left-3 top-1/2 -translate-y-1/2 opacity-40 w-4 h-4 cursor-pointer hover:opacity-100 transition-opacity"
                                    onClick={() => handleSearch()}
                                />
                            )}
                            <input
                                ref={searchInputRef}
                                type="text"
                                placeholder={homeViewTab === 'local' ? t('home.searchLocal') : homeViewTab === 'navidrome' ? t('home.searchNavidrome') : t('home.searchDatabase')}
                                value={searchQuery}
                                onChange={e => setSearchQuery(e.target.value)}
                                className={`w-full ${inputBg} border border-white/10 rounded-full py-2 pl-10 pr-4 text-sm focus:outline-none focus:border-white/20 transition-all placeholder:text-current placeholder:opacity-40 select-text`}
                                style={{ color: 'var(--text-primary)' }}
                            />
                        </form>
                    </div>
                </div>
            </div>

            {/* Desktop Canvas Surface */}
            <div className="flex-1 min-h-0 flex flex-col items-center justify-center relative">
                {isOnlineTab && activeAccountView === 'accountless' ? (
                    <OnlineProviderAccountlessPanel
                        providerLabel={activeProviderLabel}
                        isDaylight={isDaylight}
                        onSearch={() => searchInputRef.current?.focus()}
                    />
                ) : isOnlineTab && activeAccountView === 'resolving' ? (
                    <div className="flex flex-1 w-full items-center justify-center" aria-busy="true">
                        <Loader2 className="animate-spin opacity-30" size={28} />
                    </div>
                ) : isOnlineTab && activeAccountView === 'guest' ? (
                    // One button: it opens the sign-in window, where the platform is chosen.
                    <HomeLoginPanel account={account} />
                ) : homeViewTab === 'explore' ? (
                    online.canUseExplore && (
                        <ExploreSurface
                            // Another platform or account starts from its own: how far a section was opened is not carried over.
                            key={`${activeProviderId}:${activeUser?.id ?? ''}`}
                            providerId={activeProviderId}
                            accountId={String(activeUser?.id ?? '')}
                            scope={`${activeUser?.id ?? ''}:${i18n.language}`}
                            onPlaySong={(song, queue) => onPlaySong(song, queue, false)}
                            onOpenCollection={collection => onOpenGridView?.(createOnlineGridViewCollection(collection, activeProviderId))}
                        />
                    )
                ) : showOnlineList ? (
                    <DesktopGrid3DSurface
                        focusMemoryScope={JSON.stringify(['online', activeProviderId, activeUser?.id ?? null, homeViewTab])}
                        title={onlineList.title}
                        mapButtonLabel={t('home.allAlbums')}
                        items={onlineList.items}
                        focusedIndex={focusedIndex}
                        onFocusedIndexChange={setFocusedIndex}
                        onSelect={item => handleSelectCollectionCard(item as LibraryHomeCard)}
                        isLoading={onlineList.isLoading}
                        emptyMessage={onlineList.emptyMessage}
                        theme={theme}
                        isDaylight={isDaylight}
                        isInteractive={isInteractive}
                        hasFloatingPlayer={Boolean(currentTrack)}
                        playlistVisibilityScope={hiddenScope}
                        directoryKey={directoryKey}
                        declaredHomeActions={declaredActions}
                    />
                ) : homeViewTab === 'local' ? (
                    <div className="w-full h-full flex-1">
                        <LocalGrid3DView
                            localSongs={localSongs}
                            localPlaylists={localPlaylists}
                            localLibraryCatalog={localLibraryCatalog}
                            activeRow={localMusicState.activeRow}
                            setActiveRow={(row) => setLocalMusicState(prev => ({ ...prev, activeRow: row }))}
                            focusedFolderIndex={localMusicState.focusedFolderIndex}
                            setFocusedFolderIndex={(index) => setLocalMusicState(prev => ({ ...prev, focusedFolderIndex: index }))}
                            focusedAlbumIndex={localMusicState.focusedAlbumIndex}
                            setFocusedAlbumIndex={(index) => setLocalMusicState(prev => ({ ...prev, focusedAlbumIndex: index }))}
                            focusedArtistIndex={localMusicState.focusedArtistIndex}
                            setFocusedArtistIndex={(index) => setLocalMusicState(prev => ({ ...prev, focusedArtistIndex: index }))}
                            focusedPlaylistIndex={localMusicState.focusedPlaylistIndex}
                            setFocusedPlaylistIndex={(index) => setLocalMusicState(prev => ({ ...prev, focusedPlaylistIndex: index }))}
                            homeActions={homeActions}
                            directoryTreesResource={homeResources.localDirectoryTrees}
                            directoryKey={directoryKey}
                            theme={theme}
                            isDaylight={isDaylight}
                            isInteractive={isInteractive}
                            hasFloatingPlayer={Boolean(currentTrack)}
                            onOpenGridView={onOpenGridView}
                            directoryActions={directoryActions}
                            declaredHomeActions={declaredActions}
                        />
                    </div>
                ) : (
                    <div className="w-full h-full flex-1">
                        <NavidromeGrid3DView
                            theme={theme}
                            isDaylight={isDaylight}
                            isInteractive={isInteractive}
                            focusedAlbumIndex={navidromeFocusedAlbumIndex}
                            setFocusedAlbumIndex={setNavidromeFocusedAlbumIndex ?? (() => { })}
                            hasFloatingPlayer={Boolean(currentTrack)}
                            homeActions={homeActions}
                            overview={homeResources.navidromeOverview}
                            directoryKey={directoryKey}
                            declaredHomeActions={declaredActions}
                            onOpenSettings={() => onOpenSettings?.('help')}
                            onOpenGridView={onOpenGridView}
                        />
                    </div>
                )}
            </div>

            {/* The active account and the way back to the player; the sign-in window opens from it. */}
            <SwitcherPill account={account} onBackToPlayer={onBackToPlayer} />

        </div>
    );
};

export default Grid3D;
