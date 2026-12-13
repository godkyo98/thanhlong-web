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
    knownCodes: string[];
    lastVisitAt: number;
}

type FilterMode = 'unused' | 'new' | 'all' | 'used' | 'expired';

interface Props {
    userId?: string;
}

const DEFAULT_STATE: StoredState = {
    usedCodes: [],
    hiddenExpiredCodes: [],
    knownCodes: [],
    lastVisitAt: 0,
};

function formatDateVi(iso?: string | null): string {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('vi-VN', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
    });
}

function formatDateTimeVi(iso?: string | null): string {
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

    const [filter, setFilter] = useState<FilterMode>('unused');
    const [search, setSearch] = useState<string>('');
    const [carouselIdx, setCarouselIdx] = useState<number>(0);
    const [copiedCode, setCopiedCode] = useState<string | null>(null);
    const [cooldownSec, setCooldownSec] = useState<number>(0);
    const [showCompare, setShowCompare] = useState<boolean>(false);
    const [compareText, setCompareText] = useState<string>('');
    const [showGuide, setShowGuide] = useState<boolean>(false);
    const [expiredLimit, setExpiredLimit] = useState<number>(40);
    const [toast, setToast] = useState<string | null>(null);

    const showToast = useCallback((msg: string) => {
        setToast(msg);
        window.setTimeout(() => {
            setToast((cur) => (cur === msg ? null : cur));
        }, 2800);
    }, []);

    const saveLocalState = useCallback(
        (nextUsed: Set<string>, nextHidden: Set<string>, knownCodes?: string[]) => {
            if (typeof window === 'undefined') return;
            try {
                const raw = window.localStorage.getItem(storageKey);
                const prev: Partial<StoredState> = raw ? JSON.parse(raw) : {};
                const payload: StoredState = {
                    usedCodes: Array.from(nextUsed),
                    hiddenExpiredCodes: Array.from(nextHidden),
                    knownCodes: knownCodes ?? prev.knownCodes ?? [],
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
                const active = Array.isArray(data.active) ? data.active : [];
                const expired = Array.isArray(data.expired) ? data.expired : [];
                setActiveList(active);
                setExpiredList(expired);
                setUpdatedAt(data.updatedAt || data.fetchedAt || null);

                if (typeof window !== 'undefined') {
                    try {
                        const prevKnown = new Set((prevStored.knownCodes || []).map((c) => c.toUpperCase()));
                        if (prevKnown.size > 0) {
                            const newlyAdded = new Set(
                                active
                                    .map((e) => e.code.toUpperCase())
                                    .filter((code) => !prevKnown.has(code))
                            );
                            setNewSinceVisitSet(newlyAdded);
                        } else {
                            setNewSinceVisitSet(new Set());
                        }
                        const mergedKnown = Array.from(new Set([...prevKnown, ...active.map((e) => e.code.toUpperCase())]));
                        window.localStorage.setItem(
                            storageKey,
                            JSON.stringify({
                                usedCodes: prevStored.usedCodes || [],
                                hiddenExpiredCodes: prevStored.hiddenExpiredCodes || [],
                                knownCodes: mergedKnown,
                                lastVisitAt: Date.now(),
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

    const newActiveCodes = useMemo(
        () => activeList.filter((entry) => newSinceVisitSet.has(entry.code.toUpperCase())),
        [activeList, newSinceVisitSet]
    );

    const usedActiveCodes = useMemo(
        () => activeList.filter((entry) => usedSet.has(entry.code.toUpperCase())),
        [activeList, usedSet]
    );

    const safeCarouselIdx = unusedActiveCodes.length > 0 ? carouselIdx % unusedActiveCodes.length : 0;
    const currentQuickEntry = unusedActiveCodes[safeCarouselIdx] || null;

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
            saveLocalState(nextUsed, hiddenExpiredSet);
        }
    };

    const handleQuickCopyAndNext = async () => {
        if (!currentQuickEntry) return;
        const upper = currentQuickEntry.code.toUpperCase();
        await copyText(upper);
        setCopiedCode(upper);
        setCooldownSec(3);
        const nextUsed = new Set(usedSet);
        nextUsed.add(upper);
        setUsedSet(nextUsed);
        saveLocalState(nextUsed, hiddenExpiredSet);
        showToast(`Đã copy "${upper}" & đánh dấu Đã Nhập! (Chờ 3s trước khi dán tiếp trong game)`);
    };

    const handleToggleUsed = (code: string) => {
        const upper = code.toUpperCase();
        const nextUsed = new Set(usedSet);
        if (nextUsed.has(upper)) nextUsed.delete(upper);
        else nextUsed.add(upper);
        setUsedSet(nextUsed);
        saveLocalState(nextUsed, hiddenExpiredSet);
    };

    const handleMarkHiddenExpired = (code: string) => {
        const upper = code.toUpperCase();
        const nextHidden = new Set(hiddenExpiredSet);
        nextHidden.add(upper);
        setHiddenExpiredSet(nextHidden);
        saveLocalState(usedSet, nextHidden);
        showToast(`Đã ẩn tạm "${upper}" khỏi hàng đợi chạy nhanh.`);
    };

    const handleCopyAllUnused = async () => {
        if (unusedActiveCodes.length === 0) {
            showToast('Không còn mã nào chưa nhập!');
            return;
        }
        const ok = await copyText(unusedActiveCodes.map((e) => e.code.toUpperCase()).join('\n'));
        if (ok) showToast(`Đã copy ${unusedActiveCodes.length} mã chưa nhập!`);
    };

    const handleMarkAllUsed = () => {
        if (unusedActiveCodes.length === 0) return;
        if (!window.confirm(`Đánh dấu toàn bộ ${unusedActiveCodes.length} mã đang hoạt động là Đã Nhập?`)) return;
        const nextUsed = new Set(usedSet);
        activeList.forEach((e) => nextUsed.add(e.code.toUpperCase()));
        setUsedSet(nextUsed);
        saveLocalState(nextUsed, hiddenExpiredSet);
        showToast('Đã đánh dấu toàn bộ mã hiện tại là Đã Nhập.');
    };

    const handleResetStatuses = () => {
        if (!window.confirm('Xóa toàn bộ trạng thái Đã Nhập / Ẩn Tạm trên trình duyệt này?')) return;
        const empty = new Set<string>();
        setUsedSet(empty);
        setHiddenExpiredSet(empty);
        setCarouselIdx(0);
        saveLocalState(empty, empty);
        showToast('Đã đặt lại toàn bộ trạng thái Giftcode.');
    };

    const filteredEntries = useMemo(() => {
        let base: YarCodeEntry[] = [];
        if (filter === 'unused') base = unusedActiveCodes;
        else if (filter === 'new') base = newActiveCodes;
        else if (filter === 'used') base = usedActiveCodes;
        else if (filter === 'expired') base = expiredList;
        else base = activeList;

        const q = search.trim().toLowerCase();
        if (!q) return base;
        return base.filter((entry) => {
            const c = entry.code.toLowerCase();
            const tags = (entry.tags || []).join(' ').toLowerCase();
            return c.includes(q) || tags.includes(q);
        });
    }, [filter, unusedActiveCodes, newActiveCodes, usedActiveCodes, expiredList, activeList, search]);

    const visibleEntries = useMemo(
        () => (filter === 'expired' ? filteredEntries.slice(0, expiredLimit) : filteredEntries),
        [filter, filteredEntries, expiredLimit]
    );

    // Compare pasted list against current active & expired codes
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
        showToast(`Đã đánh dấu ${compareResult.matchedActive.length} mã trùng khớp là Đã Nhập!`);
    };

    const totalActive = activeList.length;
    const totalUsed = usedActiveCodes.length;
    const progressPct = totalActive > 0 ? Math.round((totalUsed / totalActive) * 100) : 0;

    return (
        <section className="space-y-6 animate-in fade-in duration-300 pb-12">
            {/* HEADER */}
            <div className="rounded-3xl bg-[#090d16] border border-amber-500/30 p-5 sm:p-6 shadow-2xl space-y-4">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div>
                        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[10px] font-black uppercase tracking-widest mb-2">
                            <span>🎁 TÀNG BẢO CÁC · PHIÊN BẢN THANH LONG</span>
                        </div>
                        <h2 className="text-2xl sm:text-3xl font-black text-transparent bg-clip-text bg-gradient-to-r from-amber-200 via-amber-400 to-rose-400">
                            Kho Giftcode Where Winds Meet
                        </h2>
                        <p className="text-xs text-zinc-400 mt-1">
                            Đồng bộ trực tiếp từ cộng đồng <span className="text-amber-300 font-semibold">codes.yar.gg</span> · Lọc, chạy nhanh từng mã (kèm bộ đếm cooldown 3s), đối chiếu và lưu tiến độ cá nhân ngay trên thiết bị.
                        </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                            type="button"
                            onClick={() => fetchCodes(true)}
                            disabled={refreshing}
                            className="px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-bold text-zinc-200 cursor-pointer transition-all disabled:opacity-50"
                        >
                            {refreshing ? '⏳ Đang tải...' : '🔄 Làm Mới Mã'}
                        </button>
                        <button
                            type="button"
                            onClick={() => setShowCompare((v) => !v)}
                            className={`px-3.5 py-2 rounded-xl border text-xs font-bold cursor-pointer transition-all ${
                                showCompare
                                    ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                                    : 'bg-zinc-900 hover:bg-zinc-800 border-zinc-700 text-zinc-200'
                            }`}
                        >
                            ⚖️ Đối Chiếu List
                        </button>
                        <button
                            type="button"
                            onClick={() => setShowGuide((v) => !v)}
                            className={`px-3.5 py-2 rounded-xl border text-xs font-bold cursor-pointer transition-all ${
                                showGuide
                                    ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                                    : 'bg-zinc-900 hover:bg-zinc-800 border-zinc-700 text-zinc-200'
                            }`}
                        >
                            📖 Cách Nhập & Lỗi Game
                        </button>
                    </div>
                </div>

                {/* PROGRESS & META BAR */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-2 border-t border-zinc-800/80 items-center">
                    <div className="md:col-span-6 space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                            <span className="font-bold text-zinc-300">
                                Tiến độ nhập mã: <span className="text-emerald-400 font-black">{totalUsed}/{totalActive}</span> đã dùng
                                <span className="text-amber-300 font-bold ml-2">({unusedActiveCodes.length} mã còn lại)</span>
                            </span>
                            <span className="text-[11px] font-mono text-zinc-400">{progressPct}%</span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-zinc-900 border border-zinc-800 overflow-hidden">
                            <div
                                className="h-full bg-gradient-to-r from-amber-400 to-emerald-400 transition-all duration-300"
                                style={{ width: `${progressPct}%` }}
                            />
                        </div>
                    </div>

                    <div className="md:col-span-6 flex flex-wrap items-center justify-start md:justify-end gap-2 text-[11px]">
                        <span className="px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-400">
                            Cập nhật: <b className="text-zinc-200">{formatDateTimeVi(updatedAt)}</b>
                        </span>
                        <button
                            type="button"
                            onClick={handleCopyAllUnused}
                            className="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 font-bold cursor-pointer"
                        >
                            📋 Copy {unusedActiveCodes.length} mã chưa dùng
                        </button>
                        <button
                            type="button"
                            onClick={handleMarkAllUsed}
                            className="px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-300 font-bold cursor-pointer"
                        >
                            ✅ Đã dùng hết
                        </button>
                        <button
                            type="button"
                            onClick={handleResetStatuses}
                            className="px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-rose-950/50 border border-zinc-700 hover:border-rose-500/40 text-zinc-400 hover:text-rose-300 font-bold cursor-pointer"
                        >
                            ↺ Reset
                        </button>
                    </div>
                </div>
            </div>

            {toast && (
                <div className="rounded-2xl bg-emerald-500/15 border border-emerald-500/40 px-4 py-2.5 text-xs font-bold text-emerald-200">
                    ✅ {toast}
                </div>
            )}

            {errorMsg && (
                <div className="rounded-2xl bg-rose-500/15 border border-rose-500/40 px-4 py-3 text-xs font-bold text-rose-200 flex items-center justify-between gap-3">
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

            {/* QUICK REDEEM CAROUSEL */}
            <div className="rounded-3xl bg-gradient-to-br from-amber-950/35 via-[#0b101b] to-rose-950/20 border border-amber-500/35 p-5 sm:p-6 shadow-xl">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="space-y-1.5">
                        <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-amber-300">
                            <span>⚡ Chạy Nhanh Từng Code</span>
                            {unusedActiveCodes.length > 0 && (
                                <span className="px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-500/30 text-[10px] font-mono">
                                    Mã {safeCarouselIdx + 1} / {unusedActiveCodes.length} chưa nhập
                                </span>
                            )}
                            {cooldownSec > 0 && (
                                <span className="px-2 py-0.5 rounded-full bg-cyan-500/20 border border-cyan-400/40 text-cyan-200 text-[10px] font-mono animate-pulse">
                                    ⏳ Cooldown game: {cooldownSec}s
                                </span>
                            )}
                        </div>

                        {loading ? (
                            <div className="text-sm text-zinc-400 py-2">Đang đồng bộ danh sách code mới nhất...</div>
                        ) : currentQuickEntry ? (
                            <div className="flex flex-wrap items-center gap-3 pt-1">
                                <code className="text-2xl sm:text-3xl font-black tracking-widest font-mono text-white bg-zinc-950/90 border border-amber-500/40 px-4 py-2 rounded-2xl select-all">
                                    {currentQuickEntry.code}
                                </code>
                                <div className="text-[11px] text-zinc-400 space-y-0.5">
                                    <div>Thêm ngày: <b className="text-zinc-200">{formatDateVi(currentQuickEntry.addedAt)}</b></div>
                                    {currentQuickEntry.expiresAt && (
                                        <div>Hết hạn: <b className="text-amber-300">{formatDateVi(currentQuickEntry.expiresAt)}</b></div>
                                    )}
                                </div>
                            </div>
                        ) : (
                            <div className="text-sm font-bold text-emerald-300 py-1">
                                🎉 Tuyệt vời! Bạn đã nhập hết toàn bộ {totalActive} mã đang hoạt động!
                            </div>
                        )}
                    </div>

                    {currentQuickEntry && (
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                                type="button"
                                onClick={handleQuickCopyAndNext}
                                className="px-5 py-3 rounded-2xl bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-zinc-950 font-black text-xs sm:text-sm shadow-[0_0_20px_rgba(245,158,11,0.3)] cursor-pointer transition-all"
                            >
                                📋 Copy &amp; Qua Mã Tiếp
                            </button>
                            <button
                                type="button"
                                onClick={() => setCarouselIdx((i) => i + 1)}
                                className="px-3.5 py-3 rounded-2xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 font-bold text-xs cursor-pointer"
                            >
                                ⏭️ Bỏ Qua
                            </button>
                            <button
                                type="button"
                                onClick={() => handleMarkHiddenExpired(currentQuickEntry.code)}
                                title="Nếu game báo Redeem code has expired, bấm để ẩn khỏi vòng lặp"
                                className="px-3 py-3 rounded-2xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-300 font-bold text-xs cursor-pointer"
                            >
                                ⚠️ Hết Hạn
                            </button>
                        </div>
                    )}
                </div>
            </div>

            {/* COMPARE LIST DRAWER */}
            {showCompare && (
                <div className="rounded-3xl bg-zinc-900/80 border border-cyan-500/35 p-5 space-y-4">
                    <div className="flex items-center justify-between gap-3">
                        <div>
                            <h3 className="text-sm font-black text-cyan-300">⚖️ Đối Chiếu Danh Sách Code Bạn Đã Lưu</h3>
                            <p className="text-xs text-zinc-400">
                                Dán các mã bạn từng ghi chú vào đây (mỗi dòng 1 mã hoặc cách nhau dấu cách/phẩy) để kiểm tra mã nào còn thiếu hay đã hết hạn.
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={() => setShowCompare(false)}
                            className="text-xs text-zinc-400 hover:text-white cursor-pointer"
                        >
                            ✕ Đóng
                        </button>
                    </div>
                    <textarea
                        rows={4}
                        value={compareText}
                        onChange={(e) => setCompareText(e.target.value)}
                        placeholder="Ví dụ: YM4HTEP6H8&#10;WEJQM7HX8P&#10;WWM1114PARTY..."
                        className="w-full rounded-2xl bg-zinc-950 border border-zinc-800 p-3 text-xs font-mono text-zinc-100 focus:outline-none focus:border-cyan-500/60"
                    />
                    {compareResult && (
                        <div className="space-y-3">
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                                <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25">
                                    <div className="text-zinc-400 text-[10px] uppercase font-bold">Trùng mã đang sống</div>
                                    <div className="text-lg font-black text-emerald-300">{compareResult.matchedActive.length}</div>
                                </div>
                                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25">
                                    <div className="text-zinc-400 text-[10px] uppercase font-bold">Mã còn thiếu (nên nhập)</div>
                                    <div className="text-lg font-black text-amber-300">{compareResult.missingFromPasted.length}</div>
                                </div>
                                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25">
                                    <div className="text-zinc-400 text-[10px] uppercase font-bold">Đã hết hạn</div>
                                    <div className="text-lg font-black text-rose-300">{compareResult.matchedExpired.length}</div>
                                </div>
                                <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800">
                                    <div className="text-zinc-400 text-[10px] uppercase font-bold">Không nằm trong list</div>
                                    <div className="text-lg font-black text-zinc-300">{compareResult.unknown.length}</div>
                                </div>
                            </div>
                            <div className="flex flex-wrap gap-2">
                                {compareResult.matchedActive.length > 0 && (
                                    <button
                                        type="button"
                                        onClick={handleMarkComparedUsed}
                                        className="px-3.5 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-xs font-bold text-emerald-200 cursor-pointer"
                                    >
                                        ✅ Đánh dấu {compareResult.matchedActive.length} mã trùng là Đã Nhập
                                    </button>
                                )}
                                {compareResult.missingFromPasted.length > 0 && (
                                    <button
                                        type="button"
                                        onClick={async () => {
                                            await copyText(compareResult.missingFromPasted.join('\n'));
                                            showToast(`Đã copy ${compareResult.missingFromPasted.length} mã bạn còn thiếu!`);
                                        }}
                                        className="px-3.5 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-xs font-bold text-amber-200 cursor-pointer"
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
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="rounded-3xl bg-zinc-900/70 border border-zinc-800 p-5 space-y-2.5 text-xs">
                        <h3 className="text-sm font-black text-amber-300">📜 Cách Nhập Giftcode Where Winds Meet</h3>
                        <ol className="list-decimal list-inside space-y-1.5 text-zinc-300">
                            <li>Đạt tối thiểu <b>Cấp 5 (Level 5)</b> mới mở khóa tính năng nhập code.</li>
                            <li>Mở <b>Cài đặt (Settings)</b> — biểu tượng bánh răng góc phải.</li>
                            <li>Chuyển sang tab <b>Other (Khác)</b> → chọn <b>Exchange Code</b>.</li>
                            <li>Dán mã vừa sao chép từ Tàng Bảo Các rồi xác nhận.</li>
                            <li>Mở <b>Hộp Thư (Mail)</b> trong game để nhận quà.</li>
                        </ol>
                        <p className="text-[11px] text-cyan-300/90 pt-1">
                            💡 Mẹo iPhone / iPad: Vào Cài đặt iOS → tìm <b>Where Winds Meet</b> → bật <b>Paste from Other Apps = Allow</b> để đỡ bị hỏi quyền dán mỗi mã.
                        </p>
                    </div>

                    <div className="rounded-3xl bg-zinc-900/70 border border-zinc-800 p-5 space-y-2.5 text-xs">
                        <h3 className="text-sm font-black text-rose-300">❓ Giải Thích 4 Thông Báo Lỗi Hay Gặp</h3>
                        <div className="space-y-2 text-zinc-300">
                            <div>
                                <b className="text-amber-300">Already used Redeem Code of the same type:</b> Tài khoản của bạn đã nhận code này/cùng đợt rồi (với người khác vẫn dùng được).
                            </div>
                            <div>
                                <b className="text-cyan-300">Operated too frequently. Please try again later:</b> Game giới hạn <b>3 giây</b> giữa mỗi lần nhập code — chờ 3s bấm lại, code không bị lỗi.
                            </div>
                            <div>
                                <b className="text-rose-300">Redeem code has expired:</b> Mã đã hết hạn sử dụng chung.
                            </div>
                            <div>
                                <b className="text-rose-300">Attempts used up:</b> Mã giới hạn lượt đã hết lượt toàn server.
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* FILTER TABS & SEARCH */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="flex flex-wrap gap-2">
                    {[
                        { key: 'unused', label: `Chưa Nhập (${unusedActiveCodes.length})` },
                        { key: 'new', label: `Mới (${newActiveCodes.length})` },
                        { key: 'all', label: `Đang Hoạt Động (${activeList.length})` },
                        { key: 'used', label: `Đã Nhập (${usedActiveCodes.length})` },
                        { key: 'expired', label: `Đã Hết Hạn (${expiredList.length})` },
                    ].map((tab) => (
                        <button
                            key={tab.key}
                            type="button"
                            onClick={() => setFilter(tab.key as FilterMode)}
                            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer border ${
                                filter === tab.key
                                    ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                                    : 'bg-zinc-900/70 text-zinc-400 border-zinc-800 hover:text-zinc-200'
                            }`}
                        >
                            {tab.label}
                        </button>
                    ))}
                </div>

                <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="🔍 Tìm mã hoặc tag (vd: december)..."
                    className="w-full md:w-72 rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2 text-xs text-zinc-100 focus:outline-none focus:border-amber-500/50"
                />
            </div>

            {/* CODE GRID */}
            {loading ? (
                <div className="rounded-3xl bg-zinc-900/40 border border-zinc-800 p-10 text-center text-sm text-zinc-400">
                    Đang tải kho Giftcode Where Winds Meet...
                </div>
            ) : visibleEntries.length === 0 ? (
                <div className="rounded-3xl bg-zinc-900/40 border border-zinc-800 p-10 text-center text-sm text-zinc-400">
                    Không có mã nào khớp bộ lọc hiện tại.
                </div>
            ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {visibleEntries.map((entry) => {
                        const upper = entry.code.toUpperCase();
                        const isUsed = usedSet.has(upper);
                        const isExpiredView = filter === 'expired';
                        const isNew = !isExpiredView && newSinceVisitSet.has(upper);
                        const isCopied = copiedCode === upper;

                        return (
                            <div
                                key={`${filter}_${upper}`}
                                className={`rounded-2xl border p-4 transition-all flex flex-col justify-between gap-3 ${
                                    isExpiredView
                                        ? 'bg-zinc-950/60 border-zinc-800/70 opacity-75'
                                        : isUsed
                                            ? 'bg-zinc-900/40 border-emerald-500/25 opacity-80'
                                            : 'bg-zinc-900/75 border-zinc-800 hover:border-amber-500/45'
                                }`}
                            >
                                <div className="flex items-start justify-between gap-2">
                                    <button
                                        type="button"
                                        onClick={() => handleCopySingle(upper, !isExpiredView)}
                                        className="text-left group cursor-pointer"
                                        title="Bấm để sao chép & đánh dấu Đã Nhập"
                                    >
                                        <div className={`font-mono font-black text-base tracking-wider transition-colors ${
                                            isCopied
                                                ? 'text-emerald-300'
                                                : isUsed
                                                    ? 'line-through text-zinc-500'
                                                    : 'text-amber-300 group-hover:text-amber-200'
                                        }`}>
                                            {upper}
                                        </div>
                                        <div className="text-[11px] text-zinc-500 mt-0.5">
                                            {isCopied ? '✓ Đã sao chép!' : 'Bấm mã để copy nhanh'}
                                        </div>
                                    </button>

                                    <div className="flex flex-wrap justify-end gap-1">
                                        {isNew && (
                                            <span className="px-2 py-0.5 rounded-full bg-cyan-500/20 border border-cyan-400/40 text-cyan-200 text-[10px] font-black">
                                                MỚI
                                            </span>
                                        )}
                                        {(entry.tags || []).slice(0, 2).map((tag) => (
                                            <span
                                                key={tag}
                                                className="px-2 py-0.5 rounded-full bg-zinc-800 border border-zinc-700 text-zinc-300 text-[10px] font-semibold"
                                            >
                                                {tag}
                                            </span>
                                        ))}
                                    </div>
                                </div>

                                <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-800/70 text-[11px] text-zinc-400">
                                    <div>
                                        {isExpiredView ? (
                                            <span>Hết hạn: {formatDateVi(entry.expiredAt || entry.expiresAt)}</span>
                                        ) : entry.expiresAt ? (
                                            <span>Hạn: <b className="text-amber-300/90">{formatDateVi(entry.expiresAt)}</b></span>
                                        ) : (
                                            <span>Thêm: {formatDateVi(entry.addedAt)}</span>
                                        )}
                                    </div>

                                    {!isExpiredView && (
                                        <button
                                            type="button"
                                            onClick={() => handleToggleUsed(upper)}
                                            className={`px-2.5 py-1 rounded-lg font-bold cursor-pointer border transition-colors ${
                                                isUsed
                                                    ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300 hover:bg-zinc-800'
                                                    : 'bg-zinc-950 border-zinc-700 text-zinc-300 hover:border-amber-500/40 hover:text-amber-300'
                                            }`}
                                        >
                                            {isUsed ? '✓ Đã Nhập' : 'Đánh dấu đã nhập'}
                                        </button>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {filter === 'expired' && filteredEntries.length > expiredLimit && (
                <div className="flex justify-center">
                    <button
                        type="button"
                        onClick={() => setExpiredLimit((n) => n + 60)}
                        className="px-5 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-bold text-zinc-200 cursor-pointer"
                    >
                        Xem thêm ({filteredEntries.length - expiredLimit} mã cũ nữa)
                    </button>
                </div>
            )}

            {/* SOURCE ATTRIBUTION FOOTER */}
            <div className="text-center text-[11px] text-zinc-500 pt-2">
                Dữ liệu mã đổi thưởng cập nhật tự động từ cộng đồng{' '}
                <a
                    href="https://codes.yar.gg/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-amber-400/90 hover:text-amber-300 underline"
                >
                    codes.yar.gg ↗
                </a>{' '}
                • Bạn có mã mới muốn đóng góp cho toàn cầu có thể gửi trực tiếp tại trang nguồn.
            </div>
        </section>
    );
}
