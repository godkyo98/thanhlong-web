/* eslint-disable @typescript-eslint/no-explicit-any */
'use client';

import React, { useState, useMemo, useRef } from 'react';
import { doc, setDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import {
    SatTuongSheetDoc,
    SatTuongMonthSheet,
    SatTuongBossCol,
    SatTuongRow,
    DerivedMonthResult,
    LEGACY_SAT_TUONG_SHEET_ID,
    buildRowsSyncedWithDanhLuc,
    buildSatTuongDataSnapshot,
    exportMonthToCsv,
    normalizeCellTimeInput,
    parseSheetSeconds,
    formatSheetSeconds,
    resolveBossDisplayShortName,
    sortSatTuongCols,
    getNowMs,
    makeUniqueId
} from '@/lib/satTuongSheetUtils';
import { normalizeVoHocName } from '@/components/tabs/DanhLucTab';

interface Props {
    sheetDoc: SatTuongSheetDoc | null;
    selectedMonth: SatTuongMonthSheet | null;
    selectedMonthKey: string;
    onSelectMonthKey: (key: string) => void;
    derived: DerivedMonthResult;
    danhLuc: Record<string, any>;
    satTuongData: any;
    tuViData?: Record<string, any>;
    bossRotation?: any;
    metadata?: any;
    targetBoss1: string;
    targetBoss2: string;
    canEdit: boolean;
    isMaster: boolean;
    actorName: string;
    searchQuery: string;
    onSearchChange?: (val: string) => void;
    onClearSearch?: () => void;
}

interface UndoEntry {
    monthKey: string;
    rowId: string;
    rowName: string;
    colId: string;
    prevVal: string;
    nextVal: string;
}

export default function SatTuongSheetView({
    sheetDoc,
    selectedMonth,
    selectedMonthKey,
    onSelectMonthKey,
    derived,
    danhLuc,
    satTuongData,
    tuViData = {},
    bossRotation,
    metadata,
    targetBoss1,
    targetBoss2,
    canEdit,
    isMaster,
    actorName,
    searchQuery,
    onSearchChange,
    onClearSearch
}: Props) {
    const [unlockArchive, setUnlockArchive] = useState(false);
    const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
    const [saveMessage, setSaveMessage] = useState('');

    // Smart Sort, Week Filter & Undo Stack
    const [prioritizeActive, setPrioritizeActive] = useState(true);
    const [onlyWithTimes, setOnlyWithTimes] = useState(false);
    const [selectedWeek, setSelectedWeek] = useState<number | 'ALL'>('ALL');
    const [pinnedRowIds, setPinnedRowIds] = useState<string[]>([]);
    const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);

    // Add Boss Column UI state
    const [showAddCol, setShowAddCol] = useState(false);
    const [newColBoss, setNewColBoss] = useState('');
    const [newColWeek, setNewColWeek] = useState<number>(1);

    // Add Manual Row UI state
    const [showAddRow, setShowAddRow] = useState(false);
    const [newRowName, setNewRowName] = useState('');

    // Inline editing cell draft
    const [editingCellKey, setEditingCellKey] = useState<string | null>(null);
    const [cellDraft, setCellDraft] = useState<string>('');
    const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});
    const committedCellRef = useRef<string | null>(null);

    // Edit column header inline
    const [editingColId, setEditingColId] = useState<string | null>(null);
    const [colTitleDraft, setColTitleDraft] = useState<string>('');

    const isArchived = Boolean(selectedMonth?.isArchived);
    const isActiveMonth = Boolean(sheetDoc?.activeMonthKey && selectedMonthKey === sheetDoc.activeMonthKey);
    const isEditable = canEdit && (!isArchived || (isMaster && unlockArchive));

    const bossCatalog: string[] = useMemo(() => {
        if (Array.isArray(metadata?.BOSS_SAT_TUONG) && metadata.BOSS_SAT_TUONG.length > 0) {
            return metadata.BOSS_SAT_TUONG;
        }
        return [
            targetBoss1,
            targetBoss2
        ].filter(Boolean);
    }, [metadata, targetBoss1, targetBoss2]);

    const sortedMonthKeys = useMemo(() => {
        if (!sheetDoc?.months) return [];
        return Object.keys(sheetDoc.months).sort((a, b) => {
            const ma = sheetDoc.months[a];
            const mb = sheetDoc.months[b];
            if ((mb?.year || 0) !== (ma?.year || 0)) return (mb?.year || 0) - (ma?.year || 0);
            return (mb?.monthNum || 0) - (ma?.monthNum || 0);
        });
    }, [sheetDoc]);

    const maxWeekInMonth = useMemo(() => {
        if (!selectedMonth?.cols?.length) return 0;
        return selectedMonth.cols.reduce((mx, c) => Math.max(mx, c.week || 0), 0);
    }, [selectedMonth]);

    const availableWeeks = useMemo(() => {
        const set = new Set<number>();
        (selectedMonth?.cols || []).forEach((c) => {
            if (c.week && c.week > 0) set.add(c.week);
        });
        return Array.from(set).sort((a, b) => b - a);
    }, [selectedMonth]);

    const visibleCols = useMemo(() => {
        const cols = sortSatTuongCols(selectedMonth?.cols || [], selectedMonth?.year);
        if (selectedWeek === 'ALL') return cols;
        const filtered = cols.filter((c) => c.week === selectedWeek);
        return filtered.length > 0 ? filtered : cols;
    }, [selectedMonth, selectedWeek]);

    // Check how many Danh Luc members are missing from current month rows
    const { missingDanhLucCount, missingDanhLucNames } = useMemo(() => {
        if (!selectedMonth || !danhLuc) return { missingDanhLucCount: 0, missingDanhLucNames: [] as string[] };
        const presentUids = new Set<string>();
        selectedMonth.rows.forEach((r) => {
            const uid = derived.rowStats[r.rowId]?.resolvedDiscordId || r.discordId;
            if (uid) presentUids.add(uid);
        });
        const missing = Object.entries(danhLuc).filter(([uid]) => !presentUids.has(uid));
        return {
            missingDanhLucCount: missing.length,
            missingDanhLucNames: missing.map(([, info]) => String(info?.ingame || info?.discordName || 'Tân binh').trim())
        };
    }, [selectedMonth, danhLuc, derived.rowStats]);

    const { activeWithTimesCount, emptyRowsCount, filteredRows } = useMemo(() => {
        if (!selectedMonth?.rows) {
            return { activeWithTimesCount: 0, emptyRowsCount: 0, filteredRows: [] as SatTuongRow[] };
        }
        const cols = selectedMonth.cols || [];
        const q = searchQuery.trim().toLowerCase();

        let withTimes = 0;
        let withoutTimes = 0;

        const enriched = selectedMonth.rows.map((r, originalIdx) => {
            const filledCount = cols.reduce((acc, c) => acc + (r.cells?.[c.id]?.trim() ? 1 : 0), 0);
            if (filledCount > 0) withTimes++;
            else withoutTimes++;

            const stats = derived.rowStats[r.rowId] || { penaltySec: 0, monthlyPts: 0 };
            const uid = stats.resolvedDiscordId || r.discordId;
            const member = uid ? danhLuc?.[uid] : null;
            const displayName = String(member?.ingame || r.name || '').trim();
            const pinOrder = pinnedRowIds.indexOf(r.rowId);

            return {
                row: r,
                originalIdx,
                filledCount,
                monthlyPts: stats.monthlyPts || 0,
                displayName,
                mUid: String(member?.uid || '').toLowerCase(),
                mClass: normalizeVoHocName(member?.class || '').toLowerCase(),
                pinOrder
            };
        });

        const matched = enriched.filter((item) => {
            if (q) {
                return (
                    item.displayName.toLowerCase().includes(q) ||
                    item.mUid.includes(q) ||
                    item.mClass.includes(q)
                );
            }
            if (onlyWithTimes && item.filledCount === 0 && item.pinOrder === -1) {
                return false;
            }
            return true;
        });

        if (prioritizeActive) {
            matched.sort((a, b) => {
                const aHas = a.filledCount > 0;
                const bHas = b.filledCount > 0;

                // 1. Anyone with >= 1 time goes into the active timed section first
                if (aHas !== bHas) return aHas ? -1 : 1;

                // 2. Within active timed group: higher monthly points -> more bosses cleared -> alphabetical
                if (aHas && bHas) {
                    if (b.monthlyPts !== a.monthlyPts) return b.monthlyPts - a.monthlyPts;
                    if (b.filledCount !== a.filledCount) return b.filledCount - a.filledCount;
                    return a.displayName.localeCompare(b.displayName, 'vi');
                }

                // 3. Within empty (0 times) group: newly added rows go to the very bottom
                const aPinned = a.pinOrder !== -1;
                const bPinned = b.pinOrder !== -1;
                if (aPinned !== bPinned) return aPinned ? 1 : -1;
                if (aPinned && bPinned && a.pinOrder !== b.pinOrder) return a.pinOrder - b.pinOrder;

                // 4. Remaining empty rows: keep original order
                return a.originalIdx - b.originalIdx;
            });
        }

        return {
            activeWithTimesCount: withTimes,
            emptyRowsCount: withoutTimes,
            filteredRows: matched.map((m) => m.row)
        };
    }, [selectedMonth, searchQuery, derived.rowStats, danhLuc, prioritizeActive, onlyWithTimes, pinnedRowIds]);

    const persistMonth = async (
        nextMonth: SatTuongMonthSheet,
        opts?: {
            setActiveMonthKey?: string;
            extraMonths?: Record<string, SatTuongMonthSheet>;
            nextBossRotation?: Record<string, any>;
            msg?: string;
        }
    ) => {
        setSaveStatus('saving');
        setSaveMessage(opts?.msg || 'Đang lưu & đồng bộ...');
        try {
            const stamp = getNowMs();
            const cleanMonth: SatTuongMonthSheet = {
                ...nextMonth,
                cols: sortSatTuongCols(nextMonth.cols || [], nextMonth.year),
                updatedAt: stamp,
                updatedBy: actorName
            };

            const monthsPatch: Record<string, SatTuongMonthSheet> = {
                ...(opts?.extraMonths || {}),
                [cleanMonth.monthKey]: cleanMonth
            };

            const sheetPatch: Record<string, any> = {
                months: monthsPatch,
                updatedAt: stamp
            };
            if (opts?.setActiveMonthKey) {
                sheetPatch.activeMonthKey = opts.setActiveMonthKey;
            }

            const writes: Promise<void>[] = [
                setDoc(doc(db, 'thanhlong_config', 'sat_tuong_sheet'), sheetPatch, { merge: true })
            ];

            if (opts?.nextBossRotation) {
                writes.push(setDoc(doc(db, 'thanhlong_config', 'boss_rotation'), opts.nextBossRotation));
            }

            const targetActiveKey = opts?.setActiveMonthKey || sheetDoc?.activeMonthKey;
            if (cleanMonth.monthKey === targetActiveKey) {
                const snapshot = buildSatTuongDataSnapshot(
                    cleanMonth,
                    danhLuc,
                    satTuongData,
                    tuViData,
                    opts?.nextBossRotation || bossRotation
                );
                writes.push(setDoc(doc(db, 'thanhlong_config', 'sat_tuong_data'), snapshot));
            }

            await Promise.all(writes);
            setSaveStatus('saved');
            setSaveMessage(opts?.msg || 'Đã lưu & đồng bộ Firebase + Discord');
            window.setTimeout(() => {
                setSaveStatus((prev) => (prev === 'saved' ? 'idle' : prev));
            }, 2500);
        } catch (err) {
            console.error('Lỗi lưu Sát Tướng Sheet:', err);
            setSaveStatus('error');
            setSaveMessage('❌ Lỗi lưu Firebase! Vui lòng thử lại.');
        }
    };

    const commitCell = async (row: SatTuongRow, colId: string, rawInput: string) => {
        if (!selectedMonth || !isEditable) return;
        const prevVal = (row.cells?.[colId] || '').trim();
        const trimmed = rawInput.trim();
        const normalized = trimmed === '' ? '' : normalizeCellTimeInput(trimmed);

        // If invalid time string and not blank, revert unless user cleared
        if (trimmed !== '' && normalized === '') {
            alert(`Định dạng thời gian "${trimmed}" chưa hợp lệ. Nhập số giây (vd: 45, 65) hoặc mm:ss / 1m05s.`);
            return;
        }

        if (normalized === prevVal) return;

        const nextRows = selectedMonth.rows.map((r) => {
            if (r.rowId !== row.rowId) return r;
            const nextCells = { ...(r.cells || {}) };
            if (normalized === '') {
                delete nextCells[colId];
            } else {
                nextCells[colId] = normalized;
            }
            return { ...r, cells: nextCells };
        });

        if (normalized !== '') {
            setPinnedRowIds((prev) => prev.filter((id) => id !== row.rowId));
        }

        setUndoStack((prev) => [
            {
                monthKey: selectedMonth.monthKey,
                rowId: row.rowId,
                rowName: row.name,
                colId,
                prevVal,
                nextVal: normalized
            },
            ...prev
        ].slice(0, 20));

        await persistMonth({ ...selectedMonth, rows: nextRows }, {
            msg: `Đã lưu ô ${row.name} (${normalized || 'xóa'})`
        });
    };

    const handleUndoLastCell = async () => {
        if (!selectedMonth || !isEditable || undoStack.length === 0) return;
        const idx = undoStack.findIndex((u) => u.monthKey === selectedMonth.monthKey);
        if (idx === -1) return;
        const entry = undoStack[idx];
        setUndoStack((prev) => prev.filter((_, i) => i !== idx));

        const nextRows = selectedMonth.rows.map((r) => {
            if (r.rowId !== entry.rowId) return r;
            const nextCells = { ...(r.cells || {}) };
            if (!entry.prevVal) {
                delete nextCells[entry.colId];
            } else {
                nextCells[entry.colId] = entry.prevVal;
            }
            return { ...r, cells: nextCells };
        });

        await persistMonth({ ...selectedMonth, rows: nextRows }, {
            msg: `↩️ Đã hoàn tác ${entry.rowName} (${entry.nextVal || 'trống'} ➔ ${entry.prevVal || 'trống'})`
        });
    };

    const focusCellById = (rowId: string, colId: string) => {
        const key = `${rowId}__${colId}`;
        const el = inputRefs.current[key];
        if (el) {
            el.focus();
            el.select();
        }
    };

    const focusCell = (rIdx: number, cIdx: number) => {
        if (rIdx < 0 || rIdx >= filteredRows.length) return;
        if (cIdx < 0 || cIdx >= visibleCols.length) return;
        const targetRow = filteredRows[rIdx];
        const targetCol = visibleCols[cIdx];
        focusCellById(targetRow.rowId, targetCol.id);
    };

    const handleSyncDanhLuc = async () => {
        if (!selectedMonth || !isEditable) return;
        const syncedRows = buildRowsSyncedWithDanhLuc(selectedMonth.rows, danhLuc);
        await persistMonth({ ...selectedMonth, rows: syncedRows }, {
            msg: `Đã đồng bộ ${syncedRows.length} thành viên từ Sổ Danh Lục`
        });
    };

    const handleAddWeeklyPairCols = async () => {
        if (!selectedMonth || !isEditable) return;
        const schedSlots = [bossRotation?.schedule?.tuesday, bossRotation?.schedule?.thursday]
            .filter((s: any) => s && s.boss && s.monthKey === selectedMonth.monthKey);

        const weekNum = Math.max(1, maxWeekInMonth + 1);
        const candidates: Array<{ boss: string; week: number; dayTag?: string; slotKey?: string }> =
            schedSlots.length > 0
                ? schedSlots.map((s: any) => ({ boss: s.boss, week: s.week, dayTag: s.dateLabel, slotKey: s.slotKey }))
                : [targetBoss1, targetBoss2].filter(Boolean).map((b) => ({ boss: b, week: weekNum }));

        if (candidates.length === 0) {
            alert('Chưa có cặp Boss mục tiêu thuộc tháng này trong boss_rotation. Vui lòng thêm cột thủ công.');
            return;
        }

        const nextCols = [...selectedMonth.cols];
        let added = 0;

        candidates.forEach((item) => {
            const shortName = resolveBossDisplayShortName(item.boss);
            const title = `${shortName} Tuần ${item.week}`;
            const exists = nextCols.some(
                (c) =>
                    (item.slotKey && c.slotKey === item.slotKey) ||
                    c.title.toLowerCase() === title.toLowerCase()
            );
            if (!exists) {
                nextCols.push({
                    id: makeUniqueId('c', nextCols.length + 1),
                    title,
                    week: item.week,
                    bossName: item.boss,
                    ...(item.dayTag ? { dayTag: item.dayTag } : {}),
                    ...(item.slotKey ? { slotKey: item.slotKey } : {})
                });
                added++;
            }
        });

        if (added === 0) {
            alert(`Các cột Boss của tuần lịch này đã tồn tại trong bảng.`);
            return;
        }

        await persistMonth({ ...selectedMonth, cols: nextCols }, {
            msg: `Đã thêm ${added} cột Boss theo lịch`
        });
    };

    const handleAddCustomCol = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!selectedMonth || !isEditable) return;
        const bossInput = newColBoss.trim();
        if (!bossInput) return;
        const shortName = resolveBossDisplayShortName(bossInput);
        const hasTuan = /tuần\s*\d+/i.test(shortName);
        const title = hasTuan ? shortName : `${shortName} Tuần ${newColWeek}`;
        const weekMatch = title.match(/tuần\s*(\d+)/i);
        const week = weekMatch ? parseInt(weekMatch[1], 10) : newColWeek;

        const nextCol: SatTuongBossCol = {
            id: makeUniqueId('c', selectedMonth.cols.length + 1),
            title,
            week,
            bossName: bossInput
        };

        await persistMonth({
            ...selectedMonth,
            cols: [...selectedMonth.cols, nextCol]
        }, {
            msg: `Đã thêm cột "${title}"`
        });
        setNewColBoss('');
        setShowAddCol(false);
    };

    const handleDeleteCol = async (col: SatTuongBossCol) => {
        if (!selectedMonth || !isEditable) return;
        const filledCount = selectedMonth.rows.filter((r) => Boolean(r.cells?.[col.id]?.trim())).length;
        const confirmMsg = filledCount > 0
            ? `Cột "${col.title}" đang có ${filledCount} kỷ lục đã nhập! Bạn chắc chắn muốn xóa vĩnh viễn cột này?`
            : `Xóa cột trống "${col.title}"?`;
        if (!window.confirm(confirmMsg)) return;

        const nextCols = selectedMonth.cols.filter((c) => c.id !== col.id);
        const nextRows = selectedMonth.rows.map((r) => {
            const nextCells = { ...(r.cells || {}) };
            delete nextCells[col.id];
            return { ...r, cells: nextCells };
        });

        await persistMonth({ ...selectedMonth, cols: nextCols, rows: nextRows }, {
            msg: `Đã xóa cột "${col.title}"`
        });
    };

    const handleRenameCol = async (col: SatTuongBossCol) => {
        if (!selectedMonth || !isEditable) {
            setEditingColId(null);
            return;
        }
        const rawTrimmed = colTitleDraft.trim();
        setEditingColId(null);
        if (!rawTrimmed || rawTrimmed === col.title) return;

        // Strip optional "(English Name)" if picked from datalist and auto-keep "Tuần X"
        const rawNoEn = rawTrimmed.replace(/\([^)]*\)/g, '').trim();
        const weekMatch = rawNoEn.match(/tuần\s*(\d+)/i);
        const week = weekMatch ? parseInt(weekMatch[1], 10) : col.week;
        const cleanTitle = !weekMatch && week > 0 ? `${rawNoEn} Tuần ${week}` : rawNoEn;

        // Match full Boss name from BOSS_SAT_TUONG catalog
        const bossBaseLower = cleanTitle.replace(/tuần\s*\d+/i, '').trim().toLowerCase();
        const matchedCatalogBoss = bossCatalog.find((b) => {
            const bShort = resolveBossDisplayShortName(b).toLowerCase();
            return b.toLowerCase() === rawTrimmed.toLowerCase() || bShort === bossBaseLower || bShort.includes(bossBaseLower) || bossBaseLower.includes(bShort);
        });
        const resolvedBossName = matchedCatalogBoss || col.bossName;

        const nextCols = selectedMonth.cols.map((c) =>
            c.id === col.id
                ? {
                    ...c,
                    title: cleanTitle,
                    week,
                    ...(resolvedBossName ? { bossName: resolvedBossName } : {}),
                    manualOverride: true
                }
                : c
        );

        // Nếu cột này gắn với lịch T3/T5 hiện hành trong boss_rotation -> đồng bộ luôn boss_rotation!
        let nextBossRotation: Record<string, any> | undefined;
        if (bossRotation?.schedule && resolvedBossName) {
            const tueSlot = bossRotation.schedule.tuesday;
            const thuSlot = bossRotation.schedule.thursday;
            const matchTue = Boolean((col.slotKey && tueSlot?.slotKey === col.slotKey) || (col.dayTag && tueSlot?.dateLabel === col.dayTag));
            const matchThu = Boolean((col.slotKey && thuSlot?.slotKey === col.slotKey) || (col.dayTag && thuSlot?.dateLabel === col.dayTag));

            if (matchTue || matchThu) {
                const updatedBr = JSON.parse(JSON.stringify(bossRotation));
                const slotSide = matchTue ? 'tuesday' : 'thursday';
                const oldBoss = updatedBr.schedule[slotSide]?.boss;
                updatedBr.schedule[slotSide].boss = resolvedBossName;

                const picked = Array.isArray(updatedBr.pickedBosses) ? [...updatedBr.pickedBosses] : [tueSlot?.boss, thuSlot?.boss].filter(Boolean);
                picked[matchTue ? 0 : 1] = resolvedBossName;
                updatedBr.pickedBosses = picked;

                if (oldBoss && oldBoss !== resolvedBossName) {
                    if (Array.isArray(updatedBr.used)) {
                        updatedBr.used = updatedBr.used.map((b: string) => (b === oldBoss ? resolvedBossName : b));
                    }
                    if (Array.isArray(updatedBr.seasonUsed)) {
                        const stillInUsed = Array.isArray(updatedBr.used) && updatedBr.used.includes(oldBoss);
                        if (!stillInUsed) {
                            updatedBr.seasonUsed = updatedBr.seasonUsed.filter((b: string) => b !== oldBoss);
                        }
                        if (!updatedBr.seasonUsed.includes(resolvedBossName)) {
                            updatedBr.seasonUsed.push(resolvedBossName);
                        }
                    }
                }

                if (updatedBr.currentBoss === oldBoss || matchTue) {
                    updatedBr.currentBoss = resolvedBossName;
                }
                nextBossRotation = updatedBr;
            }
        }

        await persistMonth({ ...selectedMonth, cols: nextCols }, {
            ...(nextBossRotation ? { nextBossRotation } : {}),
            msg: nextBossRotation
                ? `Đã đổi Boss thành "${cleanTitle}" & đồng bộ lịch tuần`
                : `Đã đổi tên cột thành "${cleanTitle}"`
        });
    };

    const addPersonAndFocus = async (personName: string, clearSearchBox = false) => {
        if (!selectedMonth || !isEditable) return;
        const raw = personName.trim();
        if (!raw) return;

        // If already exists, just pin to top and focus their latest column
        const existing = selectedMonth.rows.find((r) => {
            const uid = derived.rowStats[r.rowId]?.resolvedDiscordId || r.discordId;
            const dName = String((uid && danhLuc?.[uid]?.ingame) || r.name || '').trim().toLowerCase();
            return dName === raw.toLowerCase();
        });

        const cols = selectedMonth.cols || [];
        const focusColId =
            selectedWeek !== 'ALL' && visibleCols.length > 0
                ? visibleCols[0].id
                : (visibleCols.length > 0 ? visibleCols[visibleCols.length - 1].id : (cols[cols.length - 1]?.id || ''));

        if (existing) {
            setPinnedRowIds((prev) => [...prev.filter((id) => id !== existing.rowId), existing.rowId]);
            if (clearSearchBox && onClearSearch) onClearSearch();
            if (focusColId) {
                window.setTimeout(() => focusCellById(existing.rowId, focusColId), 60);
            }
            return;
        }

        const newRow: SatTuongRow = {
            rowId: makeUniqueId('manual'),
            name: raw,
            cells: {}
        };
        setPinnedRowIds((prev) => [...prev, newRow.rowId]);
        await persistMonth({
            ...selectedMonth,
            rows: [...selectedMonth.rows, newRow]
        }, {
            msg: `Đã thêm "${raw}" xuống cuối bảng`
        });
        setNewRowName('');
        setShowAddRow(false);
        if (clearSearchBox && onClearSearch) onClearSearch();
        if (focusColId) {
            window.setTimeout(() => focusCellById(newRow.rowId, focusColId), 80);
        }
    };

    const handleAddManualRow = async (e: React.FormEvent) => {
        e.preventDefault();
        await addPersonAndFocus(newRowName, false);
    };

    const handleDeleteRow = async (row: SatTuongRow, displayName: string) => {
        if (!selectedMonth || !isEditable) return;
        const filled = Object.values(row.cells || {}).filter((v) => Boolean(v?.trim())).length;
        const msg = filled > 0
            ? `Thành viên "${displayName}" đang có ${filled} kỷ lục trong tháng này. Xóa khỏi bảng?`
            : `Xóa dòng "${displayName}" khỏi bảng?`;
        if (!window.confirm(msg)) return;

        setPinnedRowIds((prev) => prev.filter((id) => id !== row.rowId));
        await persistMonth({
            ...selectedMonth,
            rows: selectedMonth.rows.filter((r) => r.rowId !== row.rowId)
        }, {
            msg: `Đã xóa "${displayName}" khỏi bảng`
        });
    };

    const handleOpenNewMonth = async () => {
        if (!sheetDoc || !isMaster) return;
        const currentActive = sheetDoc.months?.[sheetDoc.activeMonthKey];
        const baseYear = currentActive?.year || new Date().getFullYear();
        const baseMonth = currentActive?.monthNum || (new Date().getMonth() + 1);
        const nextMonthNum = baseMonth === 12 ? 1 : baseMonth + 1;
        const nextYear = baseMonth === 12 ? baseYear + 1 : baseYear;
        const nextKey = `${nextYear}-${String(nextMonthNum).padStart(2, '0')}`;
        const nextTitle = `THÁNG ${nextMonthNum}`;

        if (sheetDoc.months?.[nextKey]) {
            if (!window.confirm(`${nextTitle} (${nextKey}) đã tồn tại. Chuyển ${nextTitle} thành tháng đang hoạt động?`)) return;
            const targetMonth = { ...sheetDoc.months[nextKey], isArchived: false, applyHandicap: true };
            const extra: Record<string, SatTuongMonthSheet> = {};
            if (currentActive && currentActive.monthKey !== nextKey) {
                const frozen: Record<string, number> = {};
                currentActive.rows.forEach((r) => {
                    const st = derived.rowStats[r.rowId];
                    if (st?.resolvedDiscordId) frozen[st.resolvedDiscordId] = st.penaltySec;
                });
                extra[currentActive.monthKey] = { ...currentActive, isArchived: true, frozenHandicap: frozen };
            }
            await persistMonth(targetMonth, {
                setActiveMonthKey: nextKey,
                extraMonths: extra,
                msg: `Đã kích hoạt ${nextTitle}`
            });
            onSelectMonthKey(nextKey);
            return;
        }

        if (!window.confirm(`Mở ${nextTitle} (${nextKey}) làm tháng Sát Tướng mới và lưu trữ ${currentActive?.title || 'tháng cũ'}?`)) return;

        const seededRows = buildRowsSyncedWithDanhLuc([], danhLuc);
        const initialCols: SatTuongBossCol[] = [];
        const schedSlots = [bossRotation?.schedule?.tuesday, bossRotation?.schedule?.thursday]
            .filter((s: any) => s && s.boss && s.monthKey === nextKey);

        schedSlots.forEach((s: any, idx: number) => {
            const shortName = resolveBossDisplayShortName(s.boss);
            initialCols.push({
                id: makeUniqueId('c', idx + 1),
                title: `${shortName} Tuần ${s.week || 1}`,
                week: s.week || 1,
                bossName: s.boss,
                dayTag: s.dateLabel,
                slotKey: s.slotKey
            });
        });

        const nowTs = getNowMs();
        const newMonth: SatTuongMonthSheet = {
            monthKey: nextKey,
            title: nextTitle,
            year: nextYear,
            monthNum: nextMonthNum,
            applyHandicap: true,
            isArchived: false,
            cols: initialCols,
            rows: seededRows,
            updatedAt: nowTs,
            updatedBy: actorName
        };

        const extra: Record<string, SatTuongMonthSheet> = {};
        if (currentActive) {
            const frozen: Record<string, number> = {};
            currentActive.rows.forEach((r) => {
                const uid = r.discordId || r.rowId;
                const pts = Number(tuViData?.[uid]?.satTuongSeasonPts ?? satTuongData?.seasonRanking?.[uid]?.satTuongSeasonPts ?? 0) || 0;
                if (pts > 0) frozen[uid] = pts;
            });
            extra[currentActive.monthKey] = {
                ...currentActive,
                isArchived: true,
                closedAt: nowTs,
                frozenHandicap: frozen
            };
        }

        await persistMonth(newMonth, {
            setActiveMonthKey: nextKey,
            extraMonths: extra,
            msg: `Đã mở ${nextTitle} với ${seededRows.length} thành viên`
        });
        onSelectMonthKey(nextKey);
    };

    const handleDownloadCsv = () => {
        if (!selectedMonth) return;
        const csv = exportMonthToCsv(selectedMonth, danhLuc);
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `sat-tuong-${selectedMonth.monthKey}.csv`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    };

    if (!sheetDoc || !selectedMonth) {
        return (
            <div className="bg-[#0b0404]/90 border border-zinc-800 rounded-3xl p-10 text-center text-zinc-400 text-xs">
                ⏳ Đang tải dữ liệu Bảng Sheet Sát Tướng từ Firebase...
            </div>
        );
    }

    const legacySheetId = sheetDoc.legacySheetId || LEGACY_SAT_TUONG_SHEET_ID;

    return (
        <div className="bg-[#0b0404]/95 border border-zinc-800 rounded-3xl overflow-hidden shadow-2xl space-y-0">
            {/* HEADER */}
            <div className="bg-zinc-950/90 px-5 py-4 border-b border-zinc-800/80 space-y-3">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div>
                        <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-lg font-black text-emerald-300 flex items-center gap-2">
                                <span>📊 Bảng Sheet Nhập Liệu: {selectedMonth.title}</span>
                            </h3>
                            {isActiveMonth ? (
                                <span className="px-2 py-0.5 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-[10px] font-black uppercase">
                                    Live • Đang mở
                                </span>
                            ) : (
                                <span className="px-2 py-0.5 rounded-lg bg-zinc-800 border border-zinc-700 text-zinc-300 text-[10px] font-bold uppercase">
                                    📜 Lưu Trữ Lịch Sử
                                </span>
                            )}
                            {selectedMonth.applyHandicap ? (
                                <span className="px-2 py-0.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-300 text-[10px] font-bold">
                                    ⚖️ Có tính tạ +1s/Mùa khi xếp hạng
                                </span>
                            ) : (
                                <span className="px-2 py-0.5 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-400 text-[10px] font-bold">
                                    📜 Giữ nguyên giờ gốc lịch sử
                                </span>
                            )}
                        </div>
                        <p className="text-xs text-zinc-400 mt-1">
                            {isEditable
                                ? 'Nhập giờ gốc vào ô (vd: 45, 1.05 ➔ 1m05s, 65 ➔ 1m05s). Enter xuống dòng, Tab qua cột. Hệ thống tự cộng tạ & đồng bộ Discord.'
                                : canEdit && isArchived
                                    ? 'Tháng lịch sử đang khóa để tránh sửa nhầm. Bang Chủ có thể mở khóa nếu cần hiệu chỉnh.'
                                    : 'Chế độ xem bảng gốc. Chỉ Bang Chủ & Cán Bộ mới có quyền chỉnh sửa trực tiếp các ô.'}
                        </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                        {saveStatus !== 'idle' && (
                            <span
                                className={`px-3 py-1 rounded-xl text-[11px] font-bold border ${
                                    saveStatus === 'saving'
                                        ? 'bg-amber-500/15 border-amber-500/40 text-amber-300 animate-pulse'
                                        : saveStatus === 'saved'
                                            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                                            : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                                }`}
                            >
                                {saveMessage}
                            </span>
                        )}

                        {selectedMonth.legacySheetGid && (
                            <a
                                href={`https://docs.google.com/spreadsheets/d/${legacySheetId}/edit#gid=${selectedMonth.legacySheetGid}`}
                                target="_blank"
                                rel="noreferrer"
                                className="px-3 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-300 text-[11px] font-bold transition-all"
                            >
                                🔗 Sheet Gốc Cũ
                            </a>
                        )}

                        <button
                            type="button"
                            onClick={handleDownloadCsv}
                            className="px-3 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-[11px] font-bold cursor-pointer transition-all"
                        >
                            📥 Xuất CSV
                        </button>

                        {isMaster && isArchived && (
                            <button
                                type="button"
                                onClick={() => setUnlockArchive((v) => !v)}
                                className={`px-3 py-1.5 rounded-xl border text-[11px] font-bold cursor-pointer transition-all ${
                                    unlockArchive
                                        ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                                        : 'bg-zinc-900 border-zinc-700 text-zinc-300 hover:border-amber-500/40'
                                }`}
                            >
                                {unlockArchive ? '🔒 Khóa Lại' : '🔓 Mở Khóa Sửa'}
                            </button>
                        )}
                    </div>
                </div>

                {/* THANH CHUYỂN TAB THÁNG + TÌM KIẾM GỌN */}
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                        {sortedMonthKeys.map((mKey) => {
                            const mObj = sheetDoc.months[mKey];
                            const active = mKey === selectedMonthKey;
                            const isLive = mKey === sheetDoc.activeMonthKey;
                            return (
                                <button
                                    key={mKey}
                                    type="button"
                                    onClick={() => {
                                        onSelectMonthKey(mKey);
                                        setSelectedWeek('ALL');
                                        setUnlockArchive(false);
                                    }}
                                    className={`px-3 py-1.5 rounded-xl text-[11px] font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                                        active
                                            ? 'bg-emerald-500 text-zinc-950 shadow-[0_0_12px_rgba(16,185,129,0.35)]'
                                            : 'bg-zinc-900/90 text-zinc-400 hover:text-white border border-zinc-800'
                                    }`}
                                >
                                    <span>{mObj?.title || mKey}</span>
                                    {isLive && (
                                        <span className={`w-1.5 h-1.5 rounded-full ${active ? 'bg-zinc-950' : 'bg-emerald-400'}`} />
                                    )}
                                </button>
                            );
                        })}
                    </div>

                    {onSearchChange && (
                        <div className="relative w-full lg:w-72 shrink-0">
                            <input
                                type="text"
                                value={searchQuery}
                                onChange={(e) => onSearchChange(e.target.value)}
                                placeholder="🔍 Tìm tên In-game, UID, Phái..."
                                className="w-full bg-zinc-900/90 border border-zinc-800 focus:border-emerald-400 rounded-xl px-3.5 py-1.5 pr-8 text-xs text-zinc-100 focus:outline-none"
                            />
                            {searchQuery && (
                                <button
                                    type="button"
                                    onClick={() => onSearchChange('')}
                                    title="Xóa tìm kiếm"
                                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200 text-xs cursor-pointer"
                                >
                                    ✕
                                </button>
                            )}
                        </div>
                    )}
                </div>

                {/* THANH LỌC TUẦN & SẮP XẾP NHANH */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-800/80">
                    <div className="flex flex-wrap items-center gap-1.5">
                        {availableWeeks.length > 1 && (
                            <div className="flex flex-wrap items-center gap-1 mr-2 pr-2 border-r border-zinc-800">
                                <button
                                    type="button"
                                    onClick={() => setSelectedWeek('ALL')}
                                    className={`px-2.5 py-1 rounded-xl text-[11px] font-bold border cursor-pointer transition-all ${
                                        selectedWeek === 'ALL'
                                            ? 'bg-indigo-500 text-white border-indigo-400'
                                            : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-white'
                                    }`}
                                >
                                    Tất cả ({selectedMonth.cols.length} cột)
                                </button>
                                {availableWeeks.map((w, idx) => (
                                    <button
                                        key={w}
                                        type="button"
                                        onClick={() => setSelectedWeek(w)}
                                        className={`px-2.5 py-1 rounded-xl text-[11px] font-bold border cursor-pointer transition-all ${
                                            selectedWeek === w
                                                ? 'bg-indigo-500 text-white border-indigo-400'
                                                : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-white'
                                        }`}
                                    >
                                        Tuần {w}{idx === 0 ? ' ★' : ''}
                                    </button>
                                ))}
                            </div>
                        )}

                        <button
                            type="button"
                            onClick={() => setPrioritizeActive((v) => !v)}
                            className={`px-3 py-1 rounded-xl text-[11px] font-bold border cursor-pointer transition-all ${
                                prioritizeActive
                                    ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                                    : 'bg-zinc-900 border-zinc-700 text-zinc-400 hover:text-white'
                            }`}
                        >
                            {prioritizeActive ? '🔥 Có giờ lên trên' : '📋 Thứ tự gốc'}
                        </button>

                        <button
                            type="button"
                            onClick={() => setOnlyWithTimes((v) => !v)}
                            className={`px-3 py-1 rounded-xl text-[11px] font-bold border cursor-pointer transition-all ${
                                onlyWithTimes
                                    ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200'
                                    : 'bg-zinc-900 border-zinc-700 text-zinc-300 hover:text-white'
                            }`}
                        >
                            {onlyWithTimes
                                ? `👁️ Chỉ hiện người có giờ (${activeWithTimesCount})`
                                : `👥 Hiện tất cả (${activeWithTimesCount} có giờ · ${emptyRowsCount} trống)`}
                        </button>
                    </div>

                    {isEditable && searchQuery.trim() !== '' && (
                        <button
                            type="button"
                            onClick={() => addPersonAndFocus(searchQuery.trim(), true)}
                            className="px-3 py-1 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-[11px] font-black cursor-pointer transition-all"
                        >
                            ➕ Thêm &ldquo;{searchQuery.trim()}&rdquo; &amp; điền giờ ngay
                        </button>
                    )}
                </div>

                {/* THANH CÔNG CỤ CÁN BỘ / BANG CHỦ */}
                {isEditable && (
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-zinc-800/80">
                        <button
                            type="button"
                            onClick={handleAddWeeklyPairCols}
                            className="px-3 py-1.5 rounded-xl bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/40 text-rose-200 text-xs font-bold cursor-pointer transition-all"
                        >
                            ⚡ Thêm 2 Boss Tuần {Math.max(1, maxWeekInMonth + 1)}
                        </button>

                        <button
                            type="button"
                            onClick={() => {
                                setNewColWeek(Math.max(1, maxWeekInMonth || 1));
                                setShowAddCol((v) => !v);
                            }}
                            className="px-3 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-200 text-xs font-bold cursor-pointer transition-all"
                        >
                            ➕ Thêm Cột Boss
                        </button>

                        <button
                            type="button"
                            onClick={handleSyncDanhLuc}
                            title={missingDanhLucNames.length > 0 ? `Chưa có trong bảng: ${missingDanhLucNames.join(', ')}` : 'Tất cả thành viên Danh Lục đã có trong bảng'}
                            className="px-3 py-1.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-200 text-xs font-bold cursor-pointer transition-all flex items-center gap-1.5"
                        >
                            <span>👤 Đồng Bộ Danh Lục</span>
                            {missingDanhLucCount > 0 && (
                                <span className="px-1.5 py-0.2 rounded-full bg-sky-400 text-zinc-950 text-[10px] font-black">
                                    +{missingDanhLucCount}
                                </span>
                            )}
                        </button>

                        <button
                            type="button"
                            onClick={() => setShowAddRow((v) => !v)}
                            className="px-3 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-xs font-bold cursor-pointer transition-all"
                        >
                            ✏️ Thêm Tên Ngoài
                        </button>

                        {undoStack.some((u) => u.monthKey === selectedMonth.monthKey) && (
                            <button
                                type="button"
                                onClick={handleUndoLastCell}
                                className="px-3 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-200 text-xs font-bold cursor-pointer transition-all"
                            >
                                ↩️ Hoàn tác ({undoStack.filter((u) => u.monthKey === selectedMonth.monthKey).length})
                            </button>
                        )}

                        {isMaster && isActiveMonth && (
                            <button
                                type="button"
                                onClick={handleOpenNewMonth}
                                className="px-3 py-1.5 rounded-xl bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/40 text-indigo-200 text-xs font-bold cursor-pointer transition-all ml-auto"
                            >
                                📅 Mở Tháng Mới
                            </button>
                        )}
                    </div>
                )}

                {/* FORM THÊM CỘT BOSS THỦ CÔNG */}
                {isEditable && showAddCol && (
                    <form onSubmit={handleAddCustomCol} className="flex flex-wrap items-center gap-2 p-3 rounded-2xl bg-zinc-900/90 border border-amber-500/30">
                        <input
                            type="text"
                            list="sattuong-boss-datalist"
                            value={newColBoss}
                            onChange={(e) => setNewColBoss(e.target.value)}
                            placeholder="Chọn hoặc gõ tên Boss (vd: Tiểu Thập Thất)"
                            className="flex-1 min-w-[220px] bg-zinc-950 border border-zinc-700 rounded-xl px-3 py-1.5 text-xs text-white focus:border-amber-400 focus:outline-none"
                        />
                        <datalist id="sattuong-boss-datalist">
                            {bossCatalog.map((b) => (
                                <option key={b} value={resolveBossDisplayShortName(b)} />
                            ))}
                        </datalist>
                        <select
                            value={newColWeek}
                            onChange={(e) => setNewColWeek(Number(e.target.value))}
                            className="bg-zinc-950 border border-zinc-700 rounded-xl px-3 py-1.5 text-xs text-amber-300 font-bold"
                        >
                            {[1, 2, 3, 4, 5].map((w) => (
                                <option key={w} value={w}>Tuần {w}</option>
                            ))}
                        </select>
                        <button type="submit" className="px-3 py-1.5 rounded-xl bg-emerald-500 text-zinc-950 text-xs font-black cursor-pointer">
                            💾 Tạo Cột
                        </button>
                        <button type="button" onClick={() => setShowAddCol(false)} className="px-2.5 py-1.5 rounded-xl bg-zinc-800 text-zinc-300 text-xs font-bold cursor-pointer">
                            Hủy
                        </button>
                    </form>
                )}

                {/* FORM THÊM DÒNG THỦ CÔNG */}
                {isEditable && showAddRow && (
                    <form onSubmit={handleAddManualRow} className="flex flex-wrap items-center gap-2 p-3 rounded-2xl bg-zinc-900/90 border border-zinc-700">
                        <input
                            type="text"
                            value={newRowName}
                            onChange={(e) => setNewRowName(e.target.value)}
                            placeholder="Nhập tên in-game thành viên cần thêm..."
                            className="flex-1 min-w-[200px] bg-zinc-950 border border-zinc-700 rounded-xl px-3 py-1.5 text-xs text-white focus:border-amber-400 focus:outline-none"
                        />
                        <button type="submit" className="px-3 py-1.5 rounded-xl bg-emerald-500 text-zinc-950 text-xs font-black cursor-pointer">
                            ➕ Thêm Dòng
                        </button>
                        <button type="button" onClick={() => setShowAddRow(false)} className="px-2.5 py-1.5 rounded-xl bg-zinc-800 text-zinc-300 text-xs font-bold cursor-pointer">
                            Hủy
                        </button>
                    </form>
                )}
            </div>

            {/* BẢNG MA TRẬN SHEET */}
            <div className="overflow-x-auto max-h-[72vh]">
                <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 z-20 bg-zinc-950 shadow-md">
                        <tr className="border-b border-zinc-800 text-[11px] font-black text-zinc-300 select-none">
                            <th className="py-3 px-2.5 w-10 text-center border-r border-zinc-800/80 bg-zinc-950 sticky left-0 z-30">
                                #
                            </th>
                            <th className="py-3 px-3 min-w-[180px] border-r border-zinc-800 bg-zinc-950 sticky left-10 z-30">
                                👤 BANG CHÚNG ({filteredRows.length})
                            </th>
                            <th className="py-3 px-2.5 text-center border-r border-zinc-800/80 w-14 text-amber-400">
                                ⚖️ Tạ
                            </th>
                            <th className="py-3 px-2.5 text-center border-r border-zinc-800 w-16 text-rose-400">
                                🏆 Điểm
                            </th>
                            {visibleCols.map((col) => {
                                const isEditingHeader = editingColId === col.id;
                                const colCount = derived.colCounts?.[col.id] || 0;
                                return (
                                    <th
                                        key={col.id}
                                        className="py-2.5 px-2.5 min-w-[130px] border-r border-zinc-800/70 text-center group align-middle"
                                    >
                                        {isEditingHeader ? (
                                            <input
                                                type="text"
                                                list="sattuong-boss-datalist"
                                                autoFocus
                                                value={colTitleDraft}
                                                onChange={(e) => setColTitleDraft(e.target.value)}
                                                onBlur={() => handleRenameCol(col)}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter') handleRenameCol(col);
                                                    if (e.key === 'Escape') setEditingColId(null);
                                                }}
                                                className="w-full bg-zinc-900 border border-amber-400 rounded px-1.5 py-0.5 text-[11px] text-white text-center font-bold focus:outline-none"
                                            />
                                        ) : (
                                            <div className="space-y-0.5">
                                                <div className="flex items-center justify-center gap-1">
                                                    <span
                                                        onClick={() => {
                                                            if (!isEditable) return;
                                                            setEditingColId(col.id);
                                                            setColTitleDraft(col.title);
                                                        }}
                                                        title={isEditable ? 'Bấm để sửa tên cột' : col.title}
                                                        className={`text-amber-200 leading-tight ${isEditable ? 'cursor-pointer hover:underline' : ''}`}
                                                    >
                                                        {col.title}
                                                    </span>
                                                    {isEditable && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleDeleteCol(col)}
                                                            title={`Xóa cột ${col.title}`}
                                                            className="opacity-0 group-hover:opacity-100 text-rose-400 hover:text-rose-300 text-[10px] px-1 cursor-pointer transition-opacity"
                                                        >
                                                            ✕
                                                        </button>
                                                    )}
                                                </div>
                                                <div className="text-[9px] font-mono font-normal text-zinc-500 flex items-center justify-center gap-1">
                                                    {col.dayTag && (
                                                        <span className="px-1 py-0.2 rounded bg-indigo-500/15 text-indigo-300 font-bold">
                                                            {col.dayTag}
                                                        </span>
                                                    )}
                                                    <span>{colCount} người</span>
                                                </div>
                                            </div>
                                        )}
                                    </th>
                                );
                            })}
                        </tr>
                    </thead>

                    <tbody className="divide-y divide-zinc-800/60">
                        {filteredRows.length === 0 ? (
                            <tr>
                                <td colSpan={4 + visibleCols.length} className="py-12 text-center text-zinc-500 space-y-3">
                                    <div className="italic text-xs">
                                        {searchQuery.trim()
                                            ? `Không tìm thấy "${searchQuery.trim()}" trong danh sách hiện tại.`
                                            : 'Chưa có thành viên nào có giờ trong mục đã lọc.'}
                                    </div>
                                    {isEditable && searchQuery.trim() !== '' && (
                                        <div>
                                            <button
                                                type="button"
                                                onClick={() => addPersonAndFocus(searchQuery.trim(), true)}
                                                className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-black cursor-pointer transition-all shadow-lg"
                                            >
                                                ➕ Thêm &ldquo;{searchQuery.trim()}&rdquo; &amp; điền giờ ngay
                                            </button>
                                        </div>
                                    )}
                                </td>
                            </tr>
                        ) : (
                            filteredRows.map((row, rIdx) => {
                                const stats = derived.rowStats[row.rowId] || { penaltySec: 0, monthlyPts: 0 };
                                const uid = stats.resolvedDiscordId || row.discordId;
                                const member = uid ? danhLuc?.[uid] : null;
                                const displayName = member?.ingame ? String(member.ingame).trim() : row.name;
                                const isOutsideDanhLuc = !uid || !danhLuc?.[uid];
                                const filledInRow = selectedMonth.cols.some((c) => Boolean(row.cells?.[c.id]?.trim()));
                                const isPinnedNew = pinnedRowIds.includes(row.rowId) && !filledInRow;

                                return (
                                    <tr
                                        key={row.rowId}
                                        className={`group/row transition-colors ${
                                            isPinnedNew ? 'bg-emerald-950/20 hover:bg-emerald-950/30' : 'hover:bg-emerald-950/15'
                                        }`}
                                    >
                                        <td className="py-1.5 px-2 text-center font-mono text-[11px] text-zinc-500 border-r border-zinc-800/80 bg-[#0b0404] sticky left-0 z-10">
                                            {rIdx + 1}
                                        </td>
                                        <td className="py-1.5 px-3 border-r border-zinc-800 bg-[#0b0404] sticky left-10 z-10">
                                            <div className="flex items-center justify-between gap-1.5 max-w-[195px]">
                                                <div className="min-w-0 flex items-center gap-1.5">
                                                    <span className="font-bold text-zinc-100 truncate" title={displayName}>
                                                        {displayName}
                                                    </span>
                                                    {isPinnedNew && (
                                                        <span className="px-1 py-0.2 rounded bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-[9px] font-black shrink-0">
                                                            Mới
                                                        </span>
                                                    )}
                                                    {!isPinnedNew && isOutsideDanhLuc && (
                                                        <span
                                                            title="Chưa có trong Sổ Danh Lục Discord"
                                                            className="px-1 py-0.2 rounded bg-zinc-800 border border-zinc-700 text-zinc-400 text-[9px] font-bold shrink-0"
                                                        >
                                                            Ngoài
                                                        </span>
                                                    )}
                                                </div>
                                                {isEditable && isOutsideDanhLuc && (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDeleteRow(row, displayName)}
                                                        title={`Xóa "${displayName}"`}
                                                        className="opacity-0 group-hover/row:opacity-100 text-rose-400 hover:text-rose-300 text-[10px] px-1 shrink-0 cursor-pointer transition-opacity"
                                                    >
                                                        ✕
                                                    </button>
                                                )}
                                            </div>
                                        </td>
                                        <td className="py-1.5 px-2 text-center font-mono text-[11px] border-r border-zinc-800/70">
                                            {stats.penaltySec > 0 ? (
                                                <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 font-bold">
                                                    +{stats.penaltySec}s
                                                </span>
                                            ) : (
                                                <span className="text-zinc-600">—</span>
                                            )}
                                        </td>
                                        <td className="py-1.5 px-2 text-center font-mono font-black border-r border-zinc-800">
                                            {stats.monthlyPts > 0 ? (
                                                <span className="text-rose-400">{stats.monthlyPts}đ</span>
                                            ) : (
                                                <span className="text-zinc-700">0</span>
                                            )}
                                        </td>

                                        {visibleCols.map((col, cIdx) => {
                                            const rawVal = row.cells?.[col.id] || '';
                                            const cellKey = `${row.rowId}__${col.id}`;
                                            const isCellEditing = editingCellKey === cellKey;
                                            const rawSec = parseSheetSeconds(rawVal);
                                            const displayTime = rawSec < 999999 ? formatSheetSeconds(rawSec) : rawVal;
                                            const finalTime = rawSec < 999999 && stats.penaltySec > 0
                                                ? formatSheetSeconds(rawSec + stats.penaltySec)
                                                : '';
                                            const cellRank = derived.cellRanks?.[cellKey] || 0;
                                            const medalIcon = cellRank === 1 ? '🥇' : cellRank === 2 ? '🥈' : cellRank === 3 ? '🥉' : '';

                                            const cellStyleClass = isCellEditing
                                                ? 'bg-zinc-900 border-emerald-400 text-white ring-1 ring-emerald-400/40'
                                                : !rawVal
                                                    ? 'bg-transparent border-transparent hover:border-zinc-800 text-zinc-600'
                                                    : cellRank === 1
                                                        ? 'bg-amber-500/15 border-amber-400/50 hover:border-amber-300 text-amber-200 font-black'
                                                        : cellRank === 2
                                                            ? 'bg-zinc-400/10 border-zinc-400/40 hover:border-zinc-300 text-zinc-100 font-bold'
                                                            : cellRank === 3
                                                                ? 'bg-orange-500/10 border-orange-400/40 hover:border-orange-300 text-orange-200 font-bold'
                                                                : 'bg-amber-500/5 border-transparent hover:border-zinc-700 text-amber-200 font-bold';

                                            return (
                                                <td
                                                    key={col.id}
                                                    className="p-0.5 border-r border-zinc-800/50 text-center align-middle"
                                                >
                                                    {isEditable ? (
                                                        <div className="relative flex items-center justify-center">
                                                            {medalIcon && !isCellEditing && (
                                                                <span className="pointer-events-none text-[10px] pl-1 shrink-0">{medalIcon}</span>
                                                            )}
                                                            <input
                                                                ref={(el) => {
                                                                    inputRefs.current[cellKey] = el;
                                                                }}
                                                                type="text"
                                                                value={isCellEditing ? cellDraft : displayTime}
                                                                placeholder="—"
                                                                title={
                                                                    finalTime
                                                                        ? `${medalIcon ? `Hạng ${cellRank} • ` : ''}Giờ gốc: ${displayTime} • Sau tạ (+${stats.penaltySec}s): ${finalTime}`
                                                                        : medalIcon
                                                                            ? `Hạng ${cellRank} · ${displayTime}`
                                                                            : 'Nhập giây (vd: 45, 1.05 -> 1m05s)'
                                                                }
                                                                onFocus={() => {
                                                                    if (committedCellRef.current === cellKey) {
                                                                        committedCellRef.current = null;
                                                                    }
                                                                    setEditingCellKey(cellKey);
                                                                    setCellDraft(displayTime);
                                                                }}
                                                                onChange={(e) => setCellDraft(e.target.value)}
                                                                onBlur={() => {
                                                                    if (committedCellRef.current === cellKey) {
                                                                        committedCellRef.current = null;
                                                                        return;
                                                                    }
                                                                    const draftVal = cellDraft;
                                                                    setEditingCellKey(null);
                                                                    commitCell(row, col.id, draftVal);
                                                                }}
                                                                onKeyDown={(e) => {
                                                                    if (e.key === 'Enter') {
                                                                        e.preventDefault();
                                                                        committedCellRef.current = cellKey;
                                                                        const draftVal = cellDraft;
                                                                        setEditingCellKey(null);
                                                                        commitCell(row, col.id, draftVal);
                                                                        focusCell(rIdx + 1, cIdx);
                                                                    } else if (e.key === 'Tab') {
                                                                        const nextColIdx = cIdx + (e.shiftKey ? -1 : 1);
                                                                        if (nextColIdx >= 0 && nextColIdx < visibleCols.length) {
                                                                            e.preventDefault();
                                                                            committedCellRef.current = cellKey;
                                                                            const draftVal = cellDraft;
                                                                            const targetColId = visibleCols[nextColIdx].id;
                                                                            setEditingCellKey(null);
                                                                            commitCell(row, col.id, draftVal);
                                                                            window.requestAnimationFrame(() => focusCellById(row.rowId, targetColId));
                                                                        }
                                                                    } else if (e.key === 'ArrowDown') {
                                                                        e.preventDefault();
                                                                        e.currentTarget.blur();
                                                                        focusCell(rIdx + 1, cIdx);
                                                                    } else if (e.key === 'ArrowUp') {
                                                                        e.preventDefault();
                                                                        e.currentTarget.blur();
                                                                        focusCell(rIdx - 1, cIdx);
                                                                    } else if (e.key === 'Escape') {
                                                                        committedCellRef.current = cellKey;
                                                                        setEditingCellKey(null);
                                                                        setCellDraft(displayTime);
                                                                        e.currentTarget.blur();
                                                                    }
                                                                }}
                                                                className={`w-full h-8 px-1.5 text-center font-mono text-xs rounded-lg border transition-all focus:outline-none ${cellStyleClass}`}
                                                            />
                                                            {finalTime && !isCellEditing && (
                                                                <span className="pointer-events-none text-[9px] font-mono text-zinc-400 pr-1 hidden xl:inline shrink-0">
                                                                    ({finalTime})
                                                                </span>
                                                            )}
                                                        </div>
                                                    ) : (
                                                        <div
                                                            className="py-1.5 px-2 font-mono text-xs"
                                                            title={finalTime ? `Sau tạ (+${stats.penaltySec}s): ${finalTime}` : undefined}
                                                        >
                                                            {displayTime ? (
                                                                <span className="text-amber-200 font-bold">
                                                                    {medalIcon && <span className="mr-0.5">{medalIcon}</span>}
                                                                    {displayTime}
                                                                    {finalTime && (
                                                                        <span className="text-[10px] text-zinc-500 font-normal ml-1">
                                                                            ({finalTime})
                                                                        </span>
                                                                    )}
                                                                </span>
                                                            ) : (
                                                                <span className="text-zinc-700">—</span>
                                                            )}
                                                        </div>
                                                    )}
                                                </td>
                                            );
                                        })}
                                    </tr>
                                );
                            })
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
