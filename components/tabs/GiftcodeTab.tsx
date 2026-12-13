'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';

export interface YarCodeEntry {
    code: string;
    addedAt?: string | null;
    expiresAt?: string | null;
    expiredAt?: string | null;
    verifiedAt?: string | null;
    tags?: string[];
}

interface CodesApiResponse {
    ok: boolean;
    updatedAt: string | null;
    active: YarCodeEntry[];
    expired: YarCodeEntry[];
    source?: string;
    fetchedAt?: string;
    error?: string;
}

interface StoredState {
    usedCodes: string[];
    hiddenExpiredCodes: string[];
    lastSeenUpdatedAt: string | null;
    knownCodes: string[];
    lastVisitAt: number;
}

type FilterMode = 'all' | 'unused' | 'used' | 'expired';

interface Props {
    userId?: string;
}

const DEFAULT_STATE: StoredState = {
    usedCodes: [],
    hiddenExpiredCodes: [],
    lastSeenUpdatedAt: null,
    knownCodes: [],
    lastVisitAt: 0,
};

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const RECENT_NEW_WINDOW_MS = 72 * HOUR_MS; // fallback cho lần ghé đầu: mã thêm trong 3 ngày gần nhất

function formatShortDayMonthVi(iso?: string | null): string {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    return `${dd}-${mm}`;
}

function formatFullDateTimeVi(iso?: string | null): string {
    if (!iso) return 'Chưa rõ';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return 'Chưa rõ';
    return d.toLocaleString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
    });
}

function getExpiryCountdown(expiresAt?: string | null, now = Date.now()) {
    if (!expiresAt) return null;
    const ms = Date.parse(expiresAt);
    if (isNaN(ms)) return null;
    const remaining = ms - now;
    if (remaining <= 0) return { label: 'Hết hạn', level: 'urgent' as const, fullDate: formatFullDateTimeVi(expiresAt) };

    let label = '';
    if (remaining <= HOUR_MS) {
        label = `${Math.max(1, Math.ceil(remaining / 60000))} phút`;
    } else if (remaining <= DAY_MS) {
        label = `${Math.ceil(remaining / HOUR_MS)} giờ`;
    } else {
        label = `${Math.ceil(remaining / DAY_MS)} ngày`;
    }
    const level: 'urgent' | 'soon' | 'later' =
        remaining <= DAY_MS ? 'urgent' : remaining <= 3 * DAY_MS ? 'soon' : 'later';
    return { label, level, fullDate: formatFullDateTimeVi(expiresAt) };
}

function parsePastedCodes(text: string): string[] {
    const tokens = String(text || '')
        .toUpperCase()
        .split(/[\s,;|\n\r\t]+/)
        .map((t) => t.replace(/[^A-Z0-9_-]/g, '').trim())
        .filter((t) => t.length >= 4 && t.length <= 32);
    return Array.from(new Set(tokens));
}

export default function GiftcodeTab({ userId }: Props) {
    const storageKey = `thanhlong_wwm_giftcodes_v1_${userId || 'guest'}`;

    const [activeList, setActiveList] = useState<YarCodeEntry[]>([]);
    const [expiredList, setExpiredList] = useState<YarCodeEntry[]>([]);
    const [updatedAt, setUpdatedAt] = useState<string | null>(null);
    const [loading, setLoading] = useState<boolean>(true);
    const [refreshing, setRefreshing] = useState<boolean>(false);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);

    const [usedSet, setUsedSet] = useState<Set<string>>(new Set());
    const [hiddenExpiredSet, setHiddenExpiredSet] = useState<Set<string>>(new Set());
    const [newSinceVisitSet, setNewSinceVisitSet] = useState<Set<string>>(new Set());
    const [hasBaselineVisit, setHasBaselineVisit] = useState<boolean>(false);

    const [filter, setFilter] = useState<FilterMode>('all');
    const [search, setSearch] = useState<string>('');
    const [carouselIdx, setCarouselIdx] = useState<number>(0);
    const [lastQuickCopiedCode, setLastQuickCopiedCode] = useState<string | null>(null);
    const [copiedCode, setCopiedCode] = useState<string | null>(null);
    const [cooldownSec, setCooldownSec] = useState<number>(0);
    const [nowMs, setNowMs] = useState<number>(0);
    const [showCompare, setShowCompare] = useState<boolean>(false);
    const [compareText, setCompareText] = useState<string>('');
    const [showGuide, setShowGuide] = useState<boolean>(false);
    const [expiredLimit, setExpiredLimit] = useState<number>(60);
    const [toast, setToast] = useState<string | null>(null);

    const showToast = useCallback((msg: string) => {
        setToast(msg);
        window.setTimeout(() => {
            setToast((cur) => (cur === msg ? null : cur));
        }, 2800);
    }, []);

    const saveLocalState = useCallback(
        (nextUsed: Set<string>, nextHidden: Set<string>, opts?: { knownCodes?: string[]; lastSeenUpdatedAt?: string | null }) => {
            if (typeof window === 'undefined') return;
            try {
                const raw = window.localStorage.getItem(storageKey);
                const prev: Partial<StoredState> = raw ? JSON.parse(raw) : {};
                const payload: StoredState = {
                    usedCodes: Array.from(nextUsed),
                    hiddenExpiredCodes: Array.from(nextHidden),
                    lastSeenUpdatedAt: opts?.lastSeenUpdatedAt !== undefined ? opts.lastSeenUpdatedAt : (prev.lastSeenUpdatedAt ?? null),
                    knownCodes: opts?.knownCodes ?? prev.knownCodes ?? [],
                    lastVisitAt: Date.now(),
                };
                window.localStorage.setItem(storageKey, JSON.stringify(payload));
            } catch {
                // ignore quota errors
            }
        },
        [storageKey]
    );

    const fetchCodes = useCallback(
        async (force = false) => {
            if (force) setRefreshing(true);
            else setLoading(true);
            setErrorMsg(null);
            try {
                let prevStored: Partial<StoredState> = {};
                if (typeof window !== 'undefined') {
                    try {
                        const raw = window.localStorage.getItem(storageKey);
                        if (raw) {
                            prevStored = { ...DEFAULT_STATE, ...JSON.parse(raw) };
                            setUsedSet(new Set((prevStored.usedCodes || []).map((c) => c.toUpperCase())));
                            setHiddenExpiredSet(new Set((prevStored.hiddenExpiredCodes || []).map((c) => c.toUpperCase())));
                        } else {
                            setUsedSet(new Set());
                            setHiddenExpiredSet(new Set());
                        }
                    } catch {
                        // ignore corrupted cache
                    }
                }

                const res = await fetch(force ? '/api/giftcodes?refresh=1' : '/api/giftcodes');
                const data: CodesApiResponse = await res.json();
                if (!res.ok || !data.ok) {
                    throw new Error(data.error || 'Không thể tải danh sách Giftcode.');
                }

                const active: YarCodeEntry[] = (Array.isArray(data.active) ? data.active : [])
                    .slice()
                    .sort((a, b) => (Date.parse(b.addedAt || '') || 0) - (Date.parse(a.addedAt || '') || 0));
                const expired: YarCodeEntry[] = (Array.isArray(data.expired) ? data.expired : [])
                    .slice()
                    .sort((a, b) => (Date.parse(b.expiredAt || b.addedAt || '') || 0) - (Date.parse(a.expiredAt || a.addedAt || '') || 0));

                const currentNow = Date.now();
                setNowMs(currentNow);
                setActiveList(active);
                setExpiredList(expired);
                setUpdatedAt(data.updatedAt || data.fetchedAt || null);

                if (typeof window !== 'undefined') {
                    try {
                        const prevKnown = new Set((prevStored.knownCodes || []).map((c) => c.toUpperCase()));
                        const hadPrev = prevKnown.size > 0;
                        setHasBaselineVisit(hadPrev);

                        if (hadPrev) {
                            const newlyAdded = new Set(
                                active.map((e) => e.code.toUpperCase()).filter((c) => !prevKnown.has(c))
                            );
                            setNewSinceVisitSet(newlyAdded);
                        } else {
                            // Lần đầu ghé: gom các mã mới được thêm trong 72h gần nhất làm nhóm "Mã mới"
                            const recent = new Set(
                                active
                                    .filter((e) => {
                                        const t = Date.parse(e.addedAt || '');
                                        return !isNaN(t) && currentNow - t <= RECENT_NEW_WINDOW_MS;
                                    })
                                    .map((e) => e.code.toUpperCase())
                            );
                            setNewSinceVisitSet(recent);
                        }

                        const mergedKnown = Array.from(
                            new Set([...prevKnown, ...active.map((e) => e.code.toUpperCase())])
                        );
                        window.localStorage.setItem(
                            storageKey,
                            JSON.stringify({
                                usedCodes: prevStored.usedCodes || [],
                                hiddenExpiredCodes: prevStored.hiddenExpiredCodes || [],
                                lastSeenUpdatedAt: data.updatedAt || prevStored.lastSeenUpdatedAt || null,
                                knownCodes: mergedKnown,
                                lastVisitAt: currentNow,
                            })
                        );
                    } catch {
                        // ignore
                    }
                }
            } catch (err: unknown) {
                setErrorMsg(err instanceof Error ? err.message : 'Lỗi kết nối nguồn Giftcode.');
            } finally {
                setLoading(false);
                setRefreshing(false);
            }
        },
        [storageKey]
    );

    useEffect(() => {
        const timer = window.setTimeout(() => {
            void fetchCodes(false);
        }, 0);
        return () => window.clearTimeout(timer);
    }, [fetchCodes]);

    // Update clock every 60s so day/hour countdown stays accurate
    useEffect(() => {
        const id = window.setInterval(() => setNowMs(Date.now()), 60000);
        return () => window.clearInterval(id);
    }, []);

    // 3-second WWM game cooldown timer
    useEffect(() => {
        if (cooldownSec <= 0) return;
        const id = window.setTimeout(() => setCooldownSec((s) => Math.max(0, s - 1)), 1000);
        return () => window.clearTimeout(id);
    }, [cooldownSec]);

    const unusedActiveCodes = useMemo(
        () =>
            activeList.filter((entry) => {
                const c = entry.code.toUpperCase();
                return !usedSet.has(c) && !hiddenExpiredSet.has(c);
            }),
        [activeList, usedSet, hiddenExpiredSet]
    );

    const usedActiveCodes = useMemo(
        () => activeList.filter((entry) => usedSet.has(entry.code.toUpperCase())),
        [activeList, usedSet]
    );

    const safeCarouselIdx = unusedActiveCodes.length > 0 ? carouselIdx % unusedActiveCodes.length : 0;
    const currentQuickEntry = unusedActiveCodes[safeCarouselIdx] || null;
    const currentQuickCodeUpper = currentQuickEntry?.code.toUpperCase() || null;

    const copyText = useCallback(async (text: string) => {
        try {
            await navigator.clipboard.writeText(text);
            return true;
        } catch {
            return false;
        }
    }, []);

    const handleCopySingle = async (code: string, markUsed = false) => {
        const upper = code.toUpperCase();
        await copyText(upper);
        setCopiedCode(upper);
        setCooldownSec(3);
        window.setTimeout(() => {
            setCopiedCode((cur) => (cur === upper ? null : cur));
        }, 1800);

        if (markUsed && !usedSet.has(upper)) {
            const nextUsed = new Set(usedSet);
            nextUsed.add(upper);
            setUsedSet(nextUsed);
            setLastQuickCopiedCode(upper);
            saveLocalState(nextUsed, hiddenExpiredSet);
        }
    };

    const handleQuickCopyAndNext = async () => {
        if (!currentQuickEntry) return;
        const upper = currentQuickEntry.code.toUpperCase();
        await copyText(upper);
        setCopiedCode(upper);
        setCooldownSec(3);
        setLastQuickCopiedCode(upper);
        const nextUsed = new Set(usedSet);
        nextUsed.add(upper);
        setUsedSet(nextUsed);
        saveLocalState(nextUsed, hiddenExpiredSet);
        showToast(`Đã sao chép "${upper}" và chuyển sang mã tiếp theo!`);
    };

    const handleReportPrevExpired = () => {
        const target = lastQuickCopiedCode || currentQuickCodeUpper;
        if (!target) return;
        const nextHidden = new Set(hiddenExpiredSet);
        nextHidden.add(target);
        setHiddenExpiredSet(nextHidden);
        saveLocalState(usedSet, nextHidden);
        if (lastQuickCopiedCode === target) setLastQuickCopiedCode(null);
        showToast(`Đã đánh dấu ẩn tạm mã "${target}" (hết hạn).`);
    };

    const handleToggleUsed = (code: string) => {
        const upper = code.toUpperCase();
        const nextUsed = new Set(usedSet);
        if (nextUsed.has(upper)) nextUsed.delete(upper);
        else nextUsed.add(upper);
        setUsedSet(nextUsed);
        saveLocalState(nextUsed, hiddenExpiredSet);
    };

    const handleCopyAllUnused = async () => {
        if (unusedActiveCodes.length === 0) {
            showToast('Không còn mã nào chưa nhập!');
            return;
        }
        const ok = await copyText(unusedActiveCodes.map((e) => e.code.toUpperCase()).join('\n'));
        if (ok) showToast(`Đã copy ${unusedActiveCodes.length} mã chưa dùng!`);
    };

    const handleMarkAllUsed = () => {
        if (unusedActiveCodes.length === 0) return;
        if (!window.confirm(`Đánh dấu toàn bộ ${unusedActiveCodes.length} mã chưa nhập là Đã dùng?`)) return;
        const nextUsed = new Set(usedSet);
        activeList.forEach((e) => nextUsed.add(e.code.toUpperCase()));
        setUsedSet(nextUsed);
        saveLocalState(nextUsed, hiddenExpiredSet);
        showToast('Đã đánh dấu toàn bộ mã hiện tại là Đã dùng.');
    };

    const handleResetStatuses = () => {
        if (!window.confirm('Xóa toàn bộ trạng thái Đã dùng / Ẩn tạm trên thiết bị này?')) return;
        const empty = new Set<string>();
        setUsedSet(empty);
        setHiddenExpiredSet(empty);
        setCarouselIdx(0);
        setLastQuickCopiedCode(null);
        saveLocalState(empty, empty);
        showToast('Đã đặt lại toàn bộ trạng thái Giftcode.');
    };

    const { newGroupEntries, regularGroupEntries, expiredFiltered } = useMemo(() => {
        const q = search.trim().toLowerCase();
        const matchesQuery = (entry: YarCodeEntry) => {
            if (!q) return true;
            const c = entry.code.toLowerCase();
            const tags = (entry.tags || []).join(' ').toLowerCase();
            return c.includes(q) || tags.includes(q);
        };

        if (filter === 'expired') {
            return {
                newGroupEntries: [] as YarCodeEntry[],
                regularGroupEntries: [] as YarCodeEntry[],
                expiredFiltered: expiredList.filter(matchesQuery),
            };
        }

        let base = activeList.filter((e) => !hiddenExpiredSet.has(e.code.toUpperCase()));
        if (filter === 'unused') base = base.filter((e) => !usedSet.has(e.code.toUpperCase()));
        else if (filter === 'used') base = base.filter((e) => usedSet.has(e.code.toUpperCase()));

        base = base.filter(matchesQuery);

        const isNewSectionVisible = filter === 'all' || filter === 'unused';
        const newEntries: YarCodeEntry[] = [];
        const regularEntries: YarCodeEntry[] = [];

        base.forEach((entry) => {
            const upper = entry.code.toUpperCase();
            if (isNewSectionVisible && !usedSet.has(upper) && newSinceVisitSet.has(upper)) {
                newEntries.push(entry);
            } else {
                regularEntries.push(entry);
            }
        });

        return {
            newGroupEntries: newEntries,
            regularGroupEntries: regularEntries,
            expiredFiltered: [] as YarCodeEntry[],
        };
    }, [filter, search, activeList, expiredList, usedSet, hiddenExpiredSet, newSinceVisitSet]);

    const visibleExpiredEntries = useMemo(
        () => expiredFiltered.slice(0, expiredLimit),
        [expiredFiltered, expiredLimit]
    );

    const compareResult = useMemo(() => {
        const pasted = parsePastedCodes(compareText);
        if (pasted.length === 0) return null;
        const activeUpper = new Set(activeList.map((e) => e.code.toUpperCase()));
        const expiredUpper = new Set(expiredList.map((e) => e.code.toUpperCase()));
        const pastedSet = new Set(pasted);

        const matchedActive = pasted.filter((c) => activeUpper.has(c));
        const matchedExpired = pasted.filter((c) => expiredUpper.has(c));
        const unknown = pasted.filter((c) => !activeUpper.has(c) && !expiredUpper.has(c));
        const missingFromPasted = activeList
            .map((e) => e.code.toUpperCase())
            .filter((c) => !pastedSet.has(c));

        return { pasted, matchedActive, matchedExpired, unknown, missingFromPasted };
    }, [compareText, activeList, expiredList]);

    const handleMarkComparedUsed = () => {
        if (!compareResult || compareResult.matchedActive.length === 0) return;
        const nextUsed = new Set(usedSet);
        compareResult.matchedActive.forEach((c) => nextUsed.add(c));
        setUsedSet(nextUsed);
        saveLocalState(nextUsed, hiddenExpiredSet);
        showToast(`Đã đánh dấu ${compareResult.matchedActive.length} mã trùng khớp là Đã dùng!`);
    };

    const totalActive = activeList.length;
    const totalUsed = usedActiveCodes.length;
    const progressPct = totalActive > 0 ? Math.round((totalUsed / totalActive) * 100) : 0;

    const renderCompactCard = (entry: YarCodeEntry, options?: { isExpiredView?: boolean; isNewHighlight?: boolean }) => {
        const upper = entry.code.toUpperCase();
        const isExpiredView = Boolean(options?.isExpiredView);
        const isUsed = usedSet.has(upper);
        const isCopied = copiedCode === upper;
        const isCurrentHero = !isExpiredView && currentQuickCodeUpper === upper;
        const countdown = !isExpiredView ? getExpiryCountdown(entry.expiresAt, nowMs) : null;
        const dateChip = isExpiredView
            ? formatShortDayMonthVi(entry.expiredAt || entry.addedAt)
            : formatShortDayMonthVi(entry.addedAt);
        const addedTooltip = formatFullDateTimeVi(entry.addedAt);

        return (
            <div
                key={`${filter}_${options?.isNewHighlight ? 'new' : 'reg'}_${upper}`}
                className={`relative flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 transition-all ${
                    isExpiredView
                        ? 'bg-zinc-950/70 border-zinc-800/80 opacity-75'
                        : isCurrentHero
                            ? 'bg-emerald-950/25 border-emerald-500/50 shadow-[0_0_12px_rgba(16,185,129,0.12)]'
                            : isUsed
                                ? 'bg-zinc-900/40 border-zinc-800/70 opacity-65'
                                : options?.isNewHighlight
                                    ? 'bg-zinc-900/85 border-cyan-500/30 hover:border-cyan-400/55'
                                    : 'bg-zinc-900/80 border-zinc-800 hover:border-amber-500/40'
                }`}
            >
                {isCurrentHero && (
                    <span
                        aria-hidden="true"
                        className="absolute left-0 top-1.5 bottom-1.5 w-1 rounded-r bg-emerald-400"
                    />
                )}

                {/* Code pill */}
                <button
                    type="button"
                    onClick={() => handleCopySingle(upper, !isExpiredView)}
                    title={isExpiredView ? 'Bấm để copy mã' : 'Bấm để sao chép & đánh dấu Đã dùng'}
                    className={`min-w-0 flex-1 text-left px-2.5 py-1.5 rounded-lg bg-zinc-950/90 border border-zinc-800/90 font-mono text-xs sm:text-[13px] font-black tracking-wider truncate cursor-pointer transition-colors ${
                        isCopied
                            ? 'text-emerald-300 border-emerald-500/50'
                            : isUsed && !isExpiredView
                                ? 'line-through text-zinc-500'
                                : 'text-zinc-100 hover:text-amber-300'
                    }`}
                >
                    {isCopied ? '✓ ĐÃ COPY!' : upper}
                </button>

                {/* Copy + Used toggle (Crisp SVG icons matching yar.gg clarity) */}
                <div className="flex items-center gap-1.5 shrink-0">
                    <button
                        type="button"
                        onClick={() => handleCopySingle(upper, !isExpiredView)}
                        title="Sao chép mã"
                        aria-label={`Sao chép mã ${upper}`}
                        className={`w-9 h-9 rounded-xl border-[1.5px] flex items-center justify-center cursor-pointer transition-colors ${
                            isCopied
                                ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                                : 'bg-[#122026] hover:bg-teal-500/20 border-teal-400/75 text-teal-300'
                        }`}
                    >
                        {isCopied ? (
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className="w-[18px] h-[18px]" aria-hidden="true">
                                <path d="M5 13l4 4L19 7" />
                            </svg>
                        ) : (
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-[18px] h-[18px]" aria-hidden="true">
                                <rect x="9" y="9" width="11" height="11" rx="2.5" />
                                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                            </svg>
                        )}
                    </button>

                    {!isExpiredView && (
                        <button
                            type="button"
                            onClick={() => handleToggleUsed(upper)}
                            title={isUsed ? 'Bỏ đánh dấu Đã dùng' : 'Đánh dấu Đã dùng'}
                            aria-label={isUsed ? `Bỏ đánh dấu đã dùng ${upper}` : `Đánh dấu đã dùng ${upper}`}
                            className={`w-9 h-9 rounded-xl border-[1.5px] flex items-center justify-center cursor-pointer transition-colors ${
                                isUsed
                                    ? 'bg-violet-500/25 border-violet-400 text-violet-200'
                                    : 'bg-[#171625] hover:bg-violet-500/15 border-violet-400/75 text-violet-300'
                            }`}
                        >
                            {isUsed ? (
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" className="w-[18px] h-[18px]" aria-hidden="true">
                                    <rect x="4" y="4" width="16" height="16" rx="4" fill="currentColor" fillOpacity="0.2" strokeWidth="2.2" />
                                    <path d="M8.5 12.3l2.4 2.5 4.8-5.3" strokeWidth="2.4" />
                                </svg>
                            ) : (
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="w-[18px] h-[18px]" aria-hidden="true">
                                    <rect x="5" y="5" width="14" height="14" rx="3.5" />
                                </svg>
                            )}
                        </button>
                    )}
                </div>

                {/* Time badges: Countdown (expiresAt) + DD-MM (addedAt) */}
                <div className="flex items-center gap-1 shrink-0 text-[11px] font-bold">
                    {countdown && (
                        <span
                            title={`Hết hạn sau ${countdown.label} (${countdown.fullDate})`}
                            className={`px-2 py-1 rounded-lg border whitespace-nowrap ${
                                countdown.level === 'urgent'
                                    ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                                    : countdown.level === 'soon'
                                        ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                                        : 'bg-zinc-950 border-zinc-700/80 text-zinc-300'
                            }`}
                        >
                            {countdown.label}
                        </span>
                    )}
                    {dateChip && (
                        <span
                            title={
                                isExpiredView
                                    ? `Thêm ngày ${addedTooltip} • Đánh dấu hết hạn: ${formatFullDateTimeVi(entry.expiredAt)}`
                                    : `Thêm lên hệ thống lúc: ${addedTooltip}`
                            }
                            className={`px-2 py-1 rounded-lg border font-mono whitespace-nowrap ${
                                isExpiredView
                                    ? 'bg-rose-950/30 border-rose-500/25 text-rose-300/90'
                                    : 'bg-zinc-950 border-zinc-800 text-zinc-400'
                            }`}
                        >
                            {dateChip}
                        </span>
                    )}
                </div>
            </div>
        );
    };

    return (
        <section className="space-y-4 animate-in fade-in duration-300 pb-12">
            {/* TOP PROGRESS BAR + COMPACT TOOLBAR */}
            <div className="rounded-2xl bg-[#0b1019] border border-zinc-800/90 px-4 py-3.5 shadow-xl space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                        <span className="text-lg">🎁</span>
                        <h2 className="text-base sm:text-lg font-black text-amber-300">
                            Tàng Bảo Các · Thanh Long
                        </h2>
                        <span className="hidden sm:inline-block text-[11px] text-zinc-500">
                            (Cập nhật {formatFullDateTimeVi(updatedAt)})
                        </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <button
                            type="button"
                            onClick={() => fetchCodes(true)}
                            disabled={refreshing}
                            className="px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 font-bold cursor-pointer disabled:opacity-50"
                        >
                            {refreshing ? '⏳ Đang tải...' : '🔄 Làm Mới'}
                        </button>
                        <button
                            type="button"
                            onClick={handleCopyAllUnused}
                            className="px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 font-bold cursor-pointer"
                        >
                            📋 Copy chưa dùng ({unusedActiveCodes.length})
                        </button>
                        <button
                            type="button"
                            onClick={() => setShowCompare((v) => !v)}
                            className={`px-2.5 py-1.5 rounded-lg border font-bold cursor-pointer ${
                                showCompare
                                    ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                                    : 'bg-zinc-900 hover:bg-zinc-800 border-zinc-700 text-zinc-200'
                            }`}
                        >
                            ⚖️ Đối chiếu
                        </button>
                        <button
                            type="button"
                            onClick={() => setShowGuide((v) => !v)}
                            className={`px-2.5 py-1.5 rounded-lg border font-bold cursor-pointer ${
                                showGuide
                                    ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                                    : 'bg-zinc-900 hover:bg-zinc-800 border-zinc-700 text-zinc-200'
                            }`}
                        >
                            📖 Cách nhập & Lỗi
                        </button>
                        <button
                            type="button"
                            onClick={handleMarkAllUsed}
                            className="px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-300 font-bold cursor-pointer"
                        >
                            ✓ Dùng hết
                        </button>
                        <button
                            type="button"
                            onClick={handleResetStatuses}
                            className="px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-rose-950/50 border border-zinc-700 hover:border-rose-500/40 text-zinc-400 hover:text-rose-300 font-bold cursor-pointer"
                        >
                            ↺ Reset
                        </button>
                    </div>
                </div>

                {/* Progress row mirroring codes.yar.gg */}
                <div className="flex items-center gap-3 text-xs">
                    <span className="font-bold text-zinc-200 shrink-0">
                        Đã dùng <span className="text-cyan-300 font-black">{totalUsed}/{totalActive}</span>
                    </span>
                    <div className="flex-1 h-1.5 rounded-full bg-zinc-900 border border-zinc-800 overflow-hidden">
                        <div
                            className="h-full bg-gradient-to-r from-cyan-400 to-emerald-400 transition-all duration-300"
                            style={{ width: `${progressPct}%` }}
                        />
                    </div>
                    <span className="font-bold text-zinc-300 shrink-0">Còn {unusedActiveCodes.length}</span>
                </div>
            </div>

            {toast && (
                <div className="rounded-xl bg-emerald-500/15 border border-emerald-500/40 px-4 py-2 text-xs font-bold text-emerald-200">
                    ✅ {toast}
                </div>
            )}

            {errorMsg && (
                <div className="rounded-xl bg-rose-500/15 border border-rose-500/40 px-4 py-2.5 text-xs font-bold text-rose-200 flex items-center justify-between gap-3">
                    <span>⚠️ {errorMsg}</span>
                    <button
                        type="button"
                        onClick={() => fetchCodes(true)}
                        className="px-3 py-1 rounded-lg bg-rose-500/25 border border-rose-400/40 text-xs font-black cursor-pointer"
                    >
                        Thử lại
                    </button>
                </div>
            )}

            {/* BIG HERO CAROUSEL BOX (CLICK ANYWHERE TO COPY & ADVANCE) */}
            <div className="rounded-2xl bg-[#0e151f] border border-zinc-800 p-4 space-y-3 shadow-lg">
                <div className="flex items-center justify-between text-xs text-zinc-400">
                    <span className="font-bold">
                        {unusedActiveCodes.length > 0 ? `Mã ${safeCarouselIdx + 1}/${unusedActiveCodes.length}` : 'Hoàn tất'}
                    </span>
                    <div className="flex items-center gap-2">
                        {currentQuickEntry?.expiresAt && (
                            <span className="text-[11px] text-amber-300/90 font-semibold">
                                Hết hạn sau {getExpiryCountdown(currentQuickEntry.expiresAt, nowMs)?.label} · Thêm {formatShortDayMonthVi(currentQuickEntry.addedAt)}
                            </span>
                        )}
                        {cooldownSec > 0 && (
                            <span className="px-2 py-0.5 rounded-full bg-cyan-500/20 border border-cyan-400/40 text-cyan-200 text-[10px] font-mono animate-pulse">
                                ⏳ Chờ {cooldownSec}s
                            </span>
                        )}
                    </div>
                </div>

                {loading ? (
                    <div className="h-32 rounded-xl bg-zinc-950/70 border border-zinc-800 flex items-center justify-center text-sm text-zinc-400">
                        Đang đồng bộ danh sách mã mới nhất...
                    </div>
                ) : currentQuickEntry ? (
                    <button
                        type="button"
                        onClick={handleQuickCopyAndNext}
                        className="w-full py-9 px-4 rounded-xl bg-gradient-to-b from-[#13202a] to-[#0f1922] hover:from-[#172834] hover:to-[#12202b] border border-cyan-500/25 hover:border-cyan-400/50 transition-all cursor-pointer text-center group"
                    >
                        <div className="text-3xl sm:text-4xl font-black tracking-widest font-mono text-white group-hover:text-amber-300 transition-colors">
                            {currentQuickEntry.code}
                        </div>
                        <div className="text-xs text-zinc-400 mt-2">
                            {copiedCode === currentQuickEntry.code.toUpperCase()
                                ? '✓ Đã sao chép! Đang chuyển sang mã tiếp theo...'
                                : 'Nhấp vào đây để sao chép mã này và chuyển sang mã tiếp theo'}
                        </div>
                    </button>
                ) : (
                    <div className="py-8 rounded-xl bg-emerald-950/20 border border-emerald-500/30 text-center text-sm font-bold text-emerald-300">
                        🎉 Đã nhập hết toàn bộ {totalActive} mã đang hoạt động!
                    </div>
                )}

                {/* Prev / Mark previous expired / Next bar */}
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        onClick={() => setCarouselIdx((i) => (unusedActiveCodes.length ? (i - 1 + unusedActiveCodes.length) % unusedActiveCodes.length : 0))}
                        disabled={unusedActiveCodes.length <= 1}
                        className="w-10 h-9 rounded-lg bg-zinc-950 hover:bg-zinc-900 border border-zinc-800 text-zinc-300 font-bold cursor-pointer disabled:opacity-40"
                    >
                        ‹
                    </button>
                    <button
                        type="button"
                        onClick={handleReportPrevExpired}
                        disabled={!lastQuickCopiedCode && !currentQuickCodeUpper}
                        className="flex-1 h-9 rounded-lg bg-zinc-950 hover:bg-rose-950/40 border border-zinc-800 hover:border-rose-500/40 text-xs font-bold text-rose-400/90 cursor-pointer disabled:opacity-40 transition-colors"
                    >
                        {lastQuickCopiedCode
                            ? `Mã trước (${lastQuickCopiedCode}) đã hết hạn`
                            : 'Mã này đã hết hạn (Ẩn tạm)'}
                    </button>
                    <button
                        type="button"
                        onClick={() => setCarouselIdx((i) => i + 1)}
                        disabled={unusedActiveCodes.length <= 1}
                        className="w-10 h-9 rounded-lg bg-zinc-950 hover:bg-zinc-900 border border-zinc-800 text-zinc-300 font-bold cursor-pointer disabled:opacity-40"
                    >
                        ›
                    </button>
                </div>
            </div>

            {/* COMPARE LIST DRAWER */}
            {showCompare && (
                <div className="rounded-2xl bg-zinc-900/80 border border-cyan-500/35 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-3">
                        <div>
                            <h3 className="text-sm font-black text-cyan-300">⚖️ Đối Chiếu Danh Sách Code</h3>
                            <p className="text-xs text-zinc-400">
                                Dán list code bạn đang theo dõi (cách nhau bằng dòng mới, dấu cách hoặc dấu phẩy) để xem mã nào mới, trùng hoặc hết hạn.
                            </p>
                        </div>
                        <button type="button" onClick={() => setShowCompare(false)} className="text-xs text-zinc-400 hover:text-white cursor-pointer">
                            ✕ Đóng
                        </button>
                    </div>
                    <textarea
                        rows={4}
                        value={compareText}
                        onChange={(e) => setCompareText(e.target.value)}
                        placeholder="Ví dụ: YM4HTEP6H8&#10;WEJQM7HX8P..."
                        className="w-full rounded-xl bg-zinc-950 border border-zinc-800 p-3 text-xs font-mono text-zinc-100 focus:outline-none focus:border-cyan-500/60"
                    />
                    {compareResult && (
                        <div className="space-y-3">
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                                <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25">
                                    <div className="text-zinc-400 text-[10px] uppercase font-bold">Trùng mã đang sống</div>
                                    <div className="text-base font-black text-emerald-300">{compareResult.matchedActive.length}</div>
                                </div>
                                <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25">
                                    <div className="text-zinc-400 text-[10px] uppercase font-bold">Mã còn thiếu</div>
                                    <div className="text-base font-black text-amber-300">{compareResult.missingFromPasted.length}</div>
                                </div>
                                <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/25">
                                    <div className="text-zinc-400 text-[10px] uppercase font-bold">Đã hết hạn</div>
                                    <div className="text-base font-black text-rose-300">{compareResult.matchedExpired.length}</div>
                                </div>
                                <div className="p-2.5 rounded-xl bg-zinc-950 border border-zinc-800">
                                    <div className="text-zinc-400 text-[10px] uppercase font-bold">Ngoài danh sách</div>
                                    <div className="text-base font-black text-zinc-300">{compareResult.unknown.length}</div>
                                </div>
                            </div>
                            <div className="flex flex-wrap gap-2">
                                {compareResult.matchedActive.length > 0 && (
                                    <button
                                        type="button"
                                        onClick={handleMarkComparedUsed}
                                        className="px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-xs font-bold text-emerald-200 cursor-pointer"
                                    >
                                        ✅ Đánh dấu {compareResult.matchedActive.length} mã trùng là Đã dùng
                                    </button>
                                )}
                                {compareResult.missingFromPasted.length > 0 && (
                                    <button
                                        type="button"
                                        onClick={async () => {
                                            await copyText(compareResult.missingFromPasted.join('\n'));
                                            showToast(`Đã copy ${compareResult.missingFromPasted.length} mã còn thiếu!`);
                                        }}
                                        className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-xs font-bold text-amber-200 cursor-pointer"
                                    >
                                        📋 Copy {compareResult.missingFromPasted.length} mã còn thiếu
                                    </button>
                                )}
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* GUIDE & ERROR EXPLANATIONS */}
            {showGuide && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                    <div className="rounded-2xl bg-zinc-900/75 border border-zinc-800 p-4 space-y-2 text-xs">
                        <h3 className="text-sm font-black text-amber-300">📜 Cách Nhập Code Where Winds Meet</h3>
                        <ol className="list-decimal list-inside space-y-1 text-zinc-300">
                            <li>Đạt tối thiểu <b>Cấp 5</b> mới mở khóa đổi code.</li>
                            <li>Mở <b>Cài đặt (Settings)</b> → chọn tab <b>Other (Khác)</b> → <b>Exchange Code</b>.</li>
                            <li>Dán mã và xác nhận, sau đó nhận quà trong <b>Hộp Thư (Mail)</b>.</li>
                        </ol>
                        <p className="text-[11px] text-cyan-300/90">
                            💡 Mẹo iOS: Vào Cài đặt iPhone/iPad → Where Winds Meet → bật <b>Paste from Other Apps = Allow</b>.
                        </p>
                    </div>
                    <div className="rounded-2xl bg-zinc-900/75 border border-zinc-800 p-4 space-y-1.5 text-xs text-zinc-300">
                        <h3 className="text-sm font-black text-rose-300">❓ 4 Thông Báo Lỗi Hay Gặp</h3>
                        <div><b className="text-amber-300">Already used Redeem Code of the same type:</b> Acc bạn đã nhận mã này rồi.</div>
                        <div><b className="text-cyan-300">Operated too frequently:</b> Cooldown <b>3 giây</b> giữa 2 lần nhập, đợi 3s bấm lại.</div>
                        <div><b className="text-rose-300">Redeem code has expired:</b> Mã đã hết hạn dùng.</div>
                        <div><b className="text-rose-300">Attempts used up:</b> Mã giới hạn lượt đã hết lượt toàn server.</div>
                    </div>
                </div>
            )}

            {/* SEARCH + 4 FILTER BUTTONS MIRRORING SCREENSHOT */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Tìm mã hoặc tag (vd: december)..."
                    className="w-full sm:w-72 rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2 text-xs text-zinc-100 focus:outline-none focus:border-cyan-500/50"
                />

                <div className="inline-flex flex-wrap rounded-xl bg-zinc-950 border border-zinc-800 p-1 gap-1">
                    {[
                        { key: 'all', label: 'Tất cả' },
                        { key: 'unused', label: 'Chưa dùng' },
                        { key: 'used', label: 'Đã dùng' },
                        { key: 'expired', label: 'Hết hạn' },
                    ].map((tab) => (
                        <button
                            key={tab.key}
                            type="button"
                            onClick={() => setFilter(tab.key as FilterMode)}
                            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                                filter === tab.key
                                    ? 'bg-zinc-100 text-zinc-950 shadow'
                                    : 'text-zinc-400 hover:text-zinc-100'
                            }`}
                        >
                            {tab.label}
                        </button>
                    ))}
                </div>
            </div>

            {/* SECTIONS */}
            {loading ? (
                <div className="rounded-2xl bg-zinc-900/40 border border-zinc-800 p-8 text-center text-sm text-zinc-400">
                    Đang tải dữ liệu Giftcode...
                </div>
            ) : filter === 'expired' ? (
                <div className="space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-zinc-200">Đã xác nhận hết hạn ({expiredFiltered.length})</span>
                        <span className="text-zinc-500">Kho lưu trữ tham khảo</span>
                    </div>
                    {visibleExpiredEntries.length === 0 ? (
                        <div className="rounded-2xl bg-zinc-900/40 border border-zinc-800 p-8 text-center text-sm text-zinc-400">
                            Không có mã hết hạn nào khớp tìm kiếm.
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                            {visibleExpiredEntries.map((entry) => renderCompactCard(entry, { isExpiredView: true }))}
                        </div>
                    )}
                    {expiredFiltered.length > expiredLimit && (
                        <div className="flex justify-center pt-2">
                            <button
                                type="button"
                                onClick={() => setExpiredLimit((n) => n + 60)}
                                className="px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-bold text-zinc-200 cursor-pointer"
                            >
                                Xem thêm ({expiredFiltered.length - expiredLimit} mã cũ)
                            </button>
                        </div>
                    )}
                </div>
            ) : (
                <div className="space-y-5">
                    {newGroupEntries.length > 0 && (
                        <div className="space-y-2">
                            <div className="flex items-center justify-between text-xs">
                                <span className="font-bold text-zinc-100">Mã mới ({newGroupEntries.length})</span>
                                <span className="text-zinc-400">
                                    {hasBaselineVisit ? 'Đã thêm từ lần truy cập trước' : 'Mới cập nhật trong 72 giờ qua'}
                                </span>
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                                {newGroupEntries.map((entry) => renderCompactCard(entry, { isNewHighlight: true }))}
                            </div>
                        </div>
                    )}

                    <div className="space-y-2">
                        <div className="flex items-center justify-between text-xs">
                            <span className="font-bold text-zinc-100">
                                {filter === 'used' ? `Mã đã dùng (${regularGroupEntries.length})` : `Mã đang hoạt động (${regularGroupEntries.length})`}
                            </span>
                            <span className="text-zinc-400">Mã đã dùng được gạch ngang đánh dấu</span>
                        </div>
                        {regularGroupEntries.length === 0 && newGroupEntries.length === 0 ? (
                            <div className="rounded-2xl bg-zinc-900/40 border border-zinc-800 p-8 text-center text-sm text-zinc-400">
                                Không có mã nào khớp bộ lọc hiện tại.
                            </div>
                        ) : regularGroupEntries.length === 0 ? (
                            <div className="rounded-xl bg-zinc-900/30 border border-zinc-800/70 p-4 text-center text-xs text-zinc-500">
                                Tất cả mã khớp đều đang nằm ở mục Mã mới phía trên.
                            </div>
                        ) : (
                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                                {regularGroupEntries.map((entry) => renderCompactCard(entry))}
                            </div>
                        )}
                    </div>
                </div>
            )}

            <div className="text-center text-[11px] text-zinc-500 pt-2">
                Dữ liệu thời gian hết hạn &amp; ngày thêm đồng bộ trực tiếp từ{' '}
                <a
                    href="https://codes.yar.gg/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-amber-400/90 hover:text-amber-300 underline"
                >
                    codes.yar.gg ↗
                </a>
                .
            </div>
        </section>
    );
}
