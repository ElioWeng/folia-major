import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Search } from 'lucide-react';
import type { OnlineProviderId, ProviderAccountSummary } from '../../../types/onlineMusic';
import { omni } from '../../../services/onlineMusic/omni';
import { providerDisplayName } from '../../../i18n/providerName';
import { Tooltip } from '../../modal/settings/kit';
import { useSettingsKitTheme } from '../../modal/settings/kit/kitTheme';
import { LiquidDroplet } from '../../shared/LiquidDroplet';
import { AccountPicture, PlatformMark, platformMarkOf } from '../PlatformMark';
import { rowFallbackNoteKey, rowStatus, type RowStatus } from '../platformRows';
import { filterRows } from './loginView';
import { measureRowBox as measureRow, usePlatformRowDroplet } from './usePlatformRowDroplet';

// src/components/login/window/PlatformColumn.tsx
// 登录窗口里平台的那一列：每个平台一行（记号、名字和它下面的登录状态、已登录的头像），各行平分列的高，
// 选中的行左边有一道平台的颜色。一块高亮跟着指针和方向键在行
// 之间滑。点一行或者在高亮的行上按回车才是选中；方向键只移动高亮，不开始登录。够不着的平台是灰的，
// 不能选，悬停时说原因。从 12 个平台起上面有搜索框。窗口窄的时候它横在窗口上面，成一排：横排是与首页顶部页签同款的液态玻璃——透明底槽里一颗全透明
// 水滴落在高亮的平台上，轻点慢滑过去、按住横拖跟手吸附（控制器在 usePlatformRowDroplet.ts），竖列保持原高亮块。

/** 从这么多个平台起有搜索框。 */
const SEARCH_FROM = 12;

/**
 * 竖着的那一列里一行的高：平台们平分列的高，每行在 46 到 68 之间。平台少时行到 68 就不再长，下面留空；
 * 多到挤不下 46 就滚。
 */
const ROW_SIZE = 'min-h-[46px] max-h-[68px] flex-[1_1_0]';

type Box = { x: number; y: number; w: number; h: number };

/** 量出来的数差不到 0.01px 算没变：除掉缩放的那一下有浮点误差。 */
const sameBox = (a: Box | null, b: Box | null): boolean => (
    a === b || (a !== null && b !== null && [a.x - b.x, a.y - b.y, a.w - b.w, a.h - b.h].every(d => Math.abs(d) < 0.01))
);

/** 竖着的一行名字下面那一句：登录着的是谁，或者这个平台此刻的状态。粘贴链接的行已绑定时说已绑定，不再说无需登录；掩码太长不放这一行，只在右边的那一幅里露。 */
const RowNote: React.FC<{ row: ProviderAccountSummary; status: RowStatus; bound?: boolean }> = ({ row, status, bound = false }) => {
    const { t } = useTranslation();
    if (status === 'signed-in') {
        return (
            <span className="flex min-w-0 items-center gap-1.5 text-[11.5px] leading-4 text-[color:var(--st-t3)]">
                <i aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--st-ok)]" />
                <span className="truncate">{row.user?.nickname || t('login.rowSignedIn')}</span>
            </span>
        );
    }
    if (status === 'link-paste' && bound) {
        return (
            <span className="flex min-w-0 items-center gap-1.5 text-[11.5px] leading-4 text-[color:var(--st-t3)]">
                <i aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--st-ok)]" />
                <span className="truncate">{t('login.rowLinkPasteBound')}</span>
            </span>
        );
    }
    const noteKey = rowFallbackNoteKey(row, status);
    const text = t(noteKey);
    return (
        <span className={`truncate text-[11.5px] leading-4 ${status === 'ran-out' || noteKey === 'login.rowSignInFailed' ? 'text-[color:var(--st-warn)]' : 'text-[color:var(--st-t3)]'}`}>{text}</span>
    );
};

type PlatformColumnProps = {
    /** 排好顺序的平台。 */
    rows: ProviderAccountSummary[];
    chosenId: OnlineProviderId | null;
    onChoose: (provider: ProviderAccountSummary) => void;
    /** 'row'：横着一排，左右滚。 */
    lie: 'column' | 'row';
};

export const PlatformColumn: React.FC<PlatformColumnProps> = ({ rows, chosenId, onChoose, lie }) => {
    const { t } = useTranslation();
    const [query, setQuery] = useState('');
    const shown = rows.length >= SEARCH_FROM ? filterRows(rows, query, row => providerDisplayName(t, row)) : rows;
    // 高亮在哪一行：指针或方向键指着的；都没有指着就是选中的那一行。
    const [pointed, setPointed] = useState<OnlineProviderId | null>(null);
    const lit = shown.find(row => row.providerId === pointed) ?? shown.find(row => row.providerId === chosenId) ?? null;
    const listRef = useRef<HTMLDivElement>(null);
    const [box, setBox] = useState<Box | null>(null);
    // 列表的哪一头后面还有行：那一头淡出。
    const [more, setMore] = useState({ before: false, after: false });
    const rowOf = (providerId: OnlineProviderId | null | undefined) => (
        providerId ? listRef.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(providerId)}"]`) ?? null : null
    );
    const troughRef = useRef<HTMLDivElement>(null);
    const { isDaylight } = useSettingsKitTheme();
    // 横排的水滴控制器（竖列时 active 为假、不接管）：水滴落在 lit 上，
    // 拖动吸附选中走 onChoose，off 平台不膨胀不吸附。
    const droplet = usePlatformRowDroplet({
        active: lie === 'row',
        items: shown.map(row => ({ id: row.providerId, disabled: rowStatus(row) === 'off' })),
        litId: lit?.providerId ?? null,
        chosenId,
        onChooseIndex: index => {
            const row = shown.at(index);
            if (row) onChoose(row);
        },
        setPointedId: id => setPointed(id),
        listRef,
        troughRef,
        itemElement: id => rowOf(id),
    });
    // 选中落到 pointed 指着的平台上就清掉 pointed：lit 不变（还是它），
    // 之后选中被外部改掉时水滴不会被过期的 pointed 钉在旧平台上。
    useEffect(() => {
        if (pointed !== null && pointed === chosenId) setPointed(null);
    }, [chosenId, pointed]);

    // 高亮那一块的位置和大小，每次画完从它所在的行量一遍（行的宽度跟着名字、头像和语言变）；数没变就不动。
    useLayoutEffect(() => {
        const list = listRef.current;
        const row = lie === 'column' ? rowOf(lit?.providerId) : null;
        const next = list && row ? measureRow(list, row) : null;
        setBox(current => (sameBox(current, next) ? current : next));
    });

    // 选中的行换了，把它滚进来。指针指着的行不滚：列表不在指针底下自己动，指针移开也不跳回去。
    useLayoutEffect(() => {
        rowOf(chosenId)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }, [chosenId, lie]);

    const readMore = () => {
        const list = listRef.current;
        if (!list) return;
        const [at, room, all] = lie === 'column' ? [list.scrollTop, list.clientHeight, list.scrollHeight] : [list.scrollLeft, list.clientWidth, list.scrollWidth];
        const next = { before: at > 1, after: at + room < all - 1 };
        setMore(current => (current.before === next.before && current.after === next.after ? current : next));
    };
    // 行数变了、横竖换了，和列表自己的大小变了（窗口变宽变窄）的时候都重看一遍。
    useEffect(() => {
        readMore();
        const list = listRef.current;
        if (!list || typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(readMore);
        observer.observe(list);
        return () => observer.disconnect();
    }, [shown.length, lie]);

    // 横着的那一排：竖着滚的滚轮也让它左右走（它没有滚动条）。已经到了那一头就不拦：滚轮照常去滚窗口里的内容。
    useEffect(() => {
        const list = listRef.current;
        if (!list || lie !== 'row') return undefined;
        const onWheel = (event: WheelEvent) => {
            const room = list.scrollWidth - list.clientWidth;
            if (event.deltaX !== 0 || event.deltaY === 0 || room <= 0) return;
            if (event.deltaY < 0 ? list.scrollLeft <= 0 : list.scrollLeft >= room - 1) return;
            list.scrollLeft += event.deltaY;
            event.preventDefault();
        };
        list.addEventListener('wheel', onWheel, { passive: false });
        return () => list.removeEventListener('wheel', onWheel);
    }, [lie]);

    const canChoose = (row: ProviderAccountSummary) => rowStatus(row) !== 'off';
    const handleKeyDown = (event: React.KeyboardEvent) => {
        // 搜索框里左右键、Home、End 和空格是打字用的，不是移动高亮。
        const inField = event.target instanceof HTMLInputElement;
        // 指针 session 在（按住未拖/拖动中）键盘不中途改选：Enter 与
        // 上下键在搜索框里也会改选，一并挡；左右/Home/End/空格只在
        // 非输入框时才是改选键，输入框里是打字、放行。
        const sessionKey = event.key === 'Enter' || event.key === 'ArrowDown' || event.key === 'ArrowUp'
            || (!inField && (event.key === ' ' || event.key === 'ArrowRight' || event.key === 'ArrowLeft' || event.key === 'Home' || event.key === 'End'));
        if (sessionKey && droplet.hasSession()) {
            event.preventDefault();
            return;
        }
        const choosable = shown.filter(canChoose);
        const at = lit ? choosable.findIndex(row => row.providerId === lit.providerId) : -1;
        const to = event.key === 'ArrowDown' || (!inField && event.key === 'ArrowRight') ? at + 1
            : event.key === 'ArrowUp' || (!inField && event.key === 'ArrowLeft') ? at - 1
                : inField ? null : event.key === 'Home' ? 0 : event.key === 'End' ? choosable.length - 1 : null;
        if (to !== null) {
            const next = choosable[Math.max(0, Math.min(choosable.length - 1, to))];
            if (next) {
                droplet.noteLitCause('keyboard');
                setPointed(next.providerId);
                // 键盘移过去的行要看得见。
                rowOf(next.providerId)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            }
            event.preventDefault();
        } else if (event.key === 'Enter' || (!inField && event.key === ' ')) {
            const target = lit ?? shown.find(canChoose);
            if (target && canChoose(target)) onChoose(target);
            event.preventDefault();
        }
    };

    const fade = (more.before || more.after) ? `linear-gradient(${lie === 'column' ? 'to bottom' : 'to right'}, ${more.before ? 'transparent, #000 30px' : '#000'}, ${more.after ? '#000 calc(100% - 30px), transparent' : '#000'})` : undefined;
    const stateText = (status: ReturnType<typeof rowStatus>, messageKey?: string, bound = false): string | null => (
        status === 'signed-in' ? t('login.rowSignedIn') : status === 'ran-out' ? t('login.rowRanOut') : status === 'off' ? t(messageKey ?? 'home.providerNotConfigured') : status === 'link-paste' && bound ? t('login.rowLinkPasteBound') : null
    );

    // 横排底槽与首页顶部页签同款透明玻璃：底色 alpha 近 0、0.5px 发丝
    // 描边、无黑底无雾面，水滴在里面滑；日光/深色按 kit 主题分档。
    const troughBg = isDaylight
        ? 'bg-white/[0.02] border-[0.5px] border-black/[0.08] shadow-[inset_0_0.5px_0_rgba(255,255,255,0.4),inset_0_-0.5px_0_rgba(0,0,0,0.03)]'
        : 'bg-white/[0.01] border-[0.5px] border-white/[0.14] shadow-[inset_0_0.5px_0_rgba(255,255,255,0.18),inset_0_-0.5px_0_rgba(255,255,255,0.04)]';

    const platformItems = shown.map((row, index) => {
        const status = rowStatus(row);
        // 粘贴链接的行现问声明：已绑定就画已绑定；声明是每次画的时候现取的，绑完、退出清除后打开窗口都是新鲜的。
        const bound = status === 'link-paste' && omni.getLinkPastePanel(row.providerId)?.bound !== undefined;
        const state = stateText(status, row.availability.messageKey, bound);
        const name = providerDisplayName(t, row);
        const chosen = row.providerId === chosenId;
        const bright = chosen || row.providerId === lit?.providerId;
        const tall = lie === 'column';
        const item = (
            <div
                id={`login-row-${row.providerId}`}
                data-row={row.providerId}
                data-row-index={tall ? undefined : index}
                role="option"
                // 黄点和头像是画出来的：读屏的人从这一句知道这一行是已登录、登录失效还是不能选。
                aria-label={state ? `${name} · ${state}` : undefined}
                aria-selected={chosen}
                aria-disabled={status === 'off' || undefined}
                onMouseEnter={() => {
                    // 拖动中悬停不改 pointed，免得与手指位置打架；触摸松手
                    // 后兼容 mouseenter 在抑制窗口内也不改，水滴停在吸附
                    // 选中的平台上；off 不高亮。
                    if (status === 'off' || droplet.isDragging() || droplet.shouldSuppressHover()) return;
                    droplet.noteLitCause('hover');
                    setPointed(row.providerId);
                }}
                onClick={event => {
                    if (status === 'off') return;
                    // session 在时第二指点按/键盘 click 与拖后补发 click 不选中。
                    if (!tall && droplet.shouldBlockClick(event)) return;
                    onChoose(row);
                }}
                // 横排 touch-action 写在落点行本身：横滑归水滴拖动、竖滑
                // 仍滚窗口，Safari 对子元素单独判定也不会把横滑接管成滚动。
                style={tall ? undefined : { touchAction: 'pan-y' }}
                // 横排名字色不随 bright 翻 class（lit/chosen 一翻整档跳色、
                // 水滴滑到哪行哪行闪）：行恒基线 t2，强调色由水滴控制器
                // 按覆盖与 chosen 颜色下限直写内容层连续插值
                // （platformRowLabelColor；指向他行时 chosen 只降到
                // 下限、不失去选中标记）。竖列无水滴，保持 bright
                // 翻色 + transition。
                className={`st-t-fast relative flex items-center transition-colors ${tall ? `${ROW_SIZE} w-full gap-3 rounded-lg px-2.5` : 'z-10 h-9 max-w-[168px] shrink-0 rounded-full px-3'} ${status === 'off' ? 'cursor-default opacity-[0.42]' : 'cursor-pointer'} ${tall && bright ? 'text-[color:var(--st-t1)]' : 'text-[color:var(--st-t2)]'}`}
            >
                {/* 选中的那一行左边一道平台的颜色：高亮跟着指针走，这一道留在选中的行上。 */}
                {tall ? (
                    <>
                        <i
                            aria-hidden
                            className={`st-t-fast absolute left-0 top-1/2 h-[38%] w-[3px] -translate-y-1/2 rounded-full transition-opacity ${chosen ? 'opacity-100' : 'opacity-0'}`}
                            style={{ background: platformMarkOf(row.providerId, name).color }}
                        />
                        <PlatformMark providerId={row.providerId} label={name} size={30} ranOut={status === 'ran-out'} />
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="truncate text-[13px] font-medium leading-[18px]">{name}</span>
                            <RowNote row={row} status={status} bound={bound} />
                        </span>
                        {status === 'signed-in' && row.user && <AccountPicture user={row.user} size={24} />}
                    </>
                ) : (
                    // 内容整体（图标+名字+头像）随水滴覆盖放大，transform
                    // 由控制器直写；不作落点，落点统一是行本身。名字
                    // 恒 font-medium 单层（与竖列同档），选中强调只靠
                    // 颜色与放大随覆盖连续变，不切字重闪字。
                    <span
                        ref={element => { droplet.contentRef(index, element); }}
                        className="pointer-events-none flex min-w-0 items-center gap-2"
                    >
                        <PlatformMark providerId={row.providerId} label={name} size={22} ranOut={status === 'ran-out'} />
                        <span className="min-w-0 truncate text-[13px] font-medium">{name}</span>
                        {status === 'signed-in' && row.user && <AccountPicture user={row.user} size={18} />}
                    </span>
                )}
            </div>
        );
        return status === 'off'
            ? <Tooltip key={row.providerId} text={t('home.providerNotConfigured')} className={tall ? `flex ${ROW_SIZE}` : 'shrink-0'}>{item}</Tooltip>
            : <React.Fragment key={row.providerId}>{item}</React.Fragment>;
    });

    return (
        <div className={`flex min-h-0 min-w-0 ${lie === 'column' ? 'h-full w-full flex-col' : 'flex-col'}`}>
            {rows.length >= SEARCH_FROM && (
                <label className="st-t-fast mb-1.5 flex h-8 shrink-0 items-center gap-2 rounded-lg bg-[var(--st-fill)] px-2.5 text-[color:var(--st-t3)] transition-shadow focus-within:shadow-[inset_0_0_0_1.5px_var(--st-line2)]">
                    <Search size={14} className="shrink-0" />
                    <input
                        value={query}
                        onChange={event => { setQuery(event.target.value); droplet.noteLitCause('hover'); setPointed(null); }}
                        onKeyDown={handleKeyDown}
                        placeholder={t('login.searchPlatforms')}
                        aria-label={t('login.searchPlatforms')}
                        className="h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-[13px] text-[color:var(--st-t1)] outline-none placeholder:text-[color:var(--st-t3)]"
                    />
                </label>
            )}
            <div
                ref={listRef}
                role="listbox"
                tabIndex={0}
                aria-label={t('home.onlineProvider')}
                aria-activedescendant={lit ? `login-row-${lit.providerId}` : undefined}
                onKeyDown={handleKeyDown}
                onScroll={readMore}
                onMouseLeave={() => {
                    // 触摸松手后兼容 mouseleave 同在抑制窗口内：不把吸附
                    // 刚指好的 pointed 清掉。
                    if (droplet.shouldSuppressHover()) return;
                    droplet.noteLitCause('hover');
                    setPointed(null);
                }}
                // 横排留白给水滴溢出：膨胀上下各溢出底槽约 12px、
                // 峰值约 13.0px（静止高按放大后内容 + 上下各 7px
                // 边距派生，峰值账见模型 platformDropletVisualHeight，
                // 不超过旧账 13.3px）；上下 py-5 让横滚容器不裁峰
                // 值，负 margin 抵消布局高度、不撑高窗口——上 -mt-4
                // 下 -mb-6 把底槽整体下移 4px，峰值顶端离 Sheet
                // body 滚动口上缘还有约 3.0px（body pt-3 的 12px +
                // 下移 4px - 峰值 13.0px）。左右按新几何重算：水滴
                // 比放大后内容宽松一圈（静止左右各 12px 边距、膨
                // 胀至少 14px），首/末项视觉边溢出底槽最多的是短
                // 名膨胀加速度拉伸（胶囊宽约 70、视觉宽约 111.5，
                // 溢出底槽约 17.2px）与长名同态（胶囊宽约 166、
                // 视觉宽约 205.8，溢出约 16.4px）；左侧 pl-6 配
                // -ml-4 把左裁切边放到离底槽 24px、底槽位置不变
                // （净偏移与旧 pl-5/-ml-3 同为 8px），首项余量约
                // 6.8px（短名）/7.6px（长名）；右侧底槽 mr-6 在
                // 滚动内容里留 24px（pr-2 不算账，右 padding 在
                // 部分浏览器不进 scrollWidth），末项余量同左。
                // 容器 pointer-events-none，留白带不挡上下内容点
                // 按，只有底槽接指针；水滴两层同样 pointer-events
                // -none，宽松一圈不挡相邻平台点击。
                // 横向手势归水滴拖动（底槽/行 touch-action: pan-y），
                // 溢出平台靠拖到边缘自动滚动、滚轮与键盘/选中滚入到达。
                className={`relative min-h-0 rounded-lg outline-none ${lie === 'column' ? 'st-scroll flex flex-1 flex-col overflow-y-auto overscroll-contain' : 'login-row-scroll pointer-events-none z-10 -mb-6 -ml-4 -mt-4 overflow-x-auto overscroll-x-contain py-5 pl-6 pr-2'}`}
                style={fade ? { WebkitMaskImage: fade, maskImage: fade } : undefined}
            >
                {lie === 'column' ? (
                    <>
                        <div
                            aria-hidden
                            className="st-t-move pointer-events-none absolute left-0 top-0 rounded-lg bg-[var(--st-fill2)] transition-[transform,width,opacity]"
                            style={box ? { width: box.w, height: box.h, transform: `translate(${box.x}px, ${box.y}px)`, opacity: 1 } : { opacity: 0 }}
                        />
                        {platformItems}
                    </>
                ) : shown.length > 0 ? (
                    <div
                        ref={troughRef}
                        role="presentation"
                        {...droplet.troughHandlers}
                        className={`pointer-events-auto relative mr-6 flex w-max select-none items-center gap-1 rounded-full p-0.5 [-webkit-touch-callout:none] ${troughBg}`}
                        style={{ touchAction: 'pan-y' }}
                    >
                        <LiquidDroplet isDaylight={isDaylight} {...droplet.droplet} />
                        {platformItems}
                    </div>
                ) : null}
                {shown.length === 0 && (
                    <p className="py-6 text-center text-[13px] text-[color:var(--st-t3)]">{t('login.noPlatformMatch')}</p>
                )}
            </div>
        </div>
    );
};

export default PlatformColumn;
