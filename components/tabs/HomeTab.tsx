// components/tabs/HomeTab.tsx
import React, { useMemo } from 'react';
import { WebNotificationItem, formatRelativeVi } from '@/lib/notifications';

export default function HomeTab({
    session,
    danhLuc,
    tuViData,
    webNotifications,
    setActiveTab,
}: {
    session: any;
    danhLuc: any;
    tuViData: any;
    webNotifications?: any;
    setActiveTab: (tab: any) => void;
}) {
    const featuredNotification: WebNotificationItem | null = useMemo(() => {
        const items: WebNotificationItem[] = Array.isArray(webNotifications?.items) ? webNotifications.items : [];
        if (items.length === 0) return null;
        const sorted = [...items].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        return sorted.find((it) => it.pinned) || sorted[0] || null;
    }, [webNotifications]);
    
    const userName = (() => {
        const discordName = session?.user?.name;
        if (!discordName) return "Đại Hiệp";
        if (!danhLuc) return discordName;

        let realDiscordId = session?.user?.id; 
        if (!realDiscordId && tuViData) {
            const foundTuVi = Object.entries(tuViData).find(([id, d]: any) => d.username === discordName || d.name === discordName || d.displayName === discordName);
            if (foundTuVi) realDiscordId = foundTuVi[0];
        }

        if (realDiscordId && danhLuc[realDiscordId]?.ingame) {
            return danhLuc[realDiscordId].ingame;
        }

        const match = Object.values(danhLuc).find((p: any) => p.discordName === discordName || p.username === discordName);
        if (match && (match as any).ingame) return (match as any).ingame;

        return discordName;
    })();

    const totalMembers = danhLuc ? Object.keys(danhLuc).length : 0;
    
    const top1TuVi = (() => {
        if (!tuViData || Object.keys(tuViData).length === 0) return null;
        
        const sorted = Object.entries(tuViData).map(([id, d]: any) => {
            const calculatedXp = d.xp ?? ((d.msgCount || 0) * 10 + (d.voiceMinutes || 0) * 5 + (d.reactionCount || 0) * 2);
            return { id, ...d, xp: calculatedXp };
        }).sort((a: any, b: any) => b.xp - a.xp);

        if (!sorted[0]) return null;
        
        const top1Id = sorted[0].id;
        const top1Data = sorted[0];
        const top1Name = (danhLuc && danhLuc[top1Id]?.ingame) ? danhLuc[top1Id].ingame : (top1Data.displayName || top1Data.username || top1Data.name);
        
        return { name: top1Name };
    })();

    return (
        <section className="w-full animate-in fade-in zoom-in-95 duration-500 space-y-8">
            {/* BANNER CHÀO MỪNG VỚI HÌNH NỀN THANH LONG (KHÔNG CẮT ĐẦU RỒNG) */}
            <div
                className="relative w-full rounded-3xl overflow-hidden shadow-2xl border border-cyan-500/30 bg-[#090d16] min-h-[250px] md:min-h-[320px] flex items-center"
                style={{
                    boxShadow: "0 0 50px -10px rgba(6, 182, 212, 0.25)"
                }}
            >
                {/* Ảnh nền Mobile (căn từ trên xuống để giữ trọn đầu Rồng) */}
                <div
                    aria-hidden="true"
                    className="md:hidden absolute inset-0 bg-cover bg-top opacity-35 pointer-events-none"
                    style={{ backgroundImage: "url('/banner_chinh_dien.jpg')" }}
                />
                {/* Ảnh nền Desktop: Neo đúng tỉ lệ 16:9 theo chiều cao banner ở bên phải nên 100% không bị cắt xén */}
                <div
                    aria-hidden="true"
                    className="hidden md:flex absolute inset-y-0 right-0 justify-end pointer-events-none select-none overflow-hidden"
                >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                        src="/banner_chinh_dien.jpg"
                        alt=""
                        className="h-full w-auto max-w-none object-contain object-right"
                    />
                </div>
                {/* Lớp phủ chuyển sắc mượt từ #090d16 bên trái sang trong suốt bên phải */}
                <div
                    aria-hidden="true"
                    className="absolute inset-0 pointer-events-none"
                    style={{
                        background: "linear-gradient(90deg, #090d16 0%, #090d16 40%, rgba(9, 13, 22, 0.78) 54%, rgba(9, 13, 22, 0.14) 74%, rgba(9, 13, 22, 0.08) 100%)"
                    }}
                />
                {/* Ánh sáng trang trí góc phải Banner */}
                <div
                    className="absolute -top-24 -right-24 w-96 h-96 rounded-full pointer-events-none blur-3xl"
                    style={{ background: "radial-gradient(circle, rgba(245, 158, 11, 0.14) 0%, transparent 70%)" }}
                />

                <div className="relative z-10 w-full p-7 md:p-10 lg:p-12">
                    <div className="max-w-xl">
                        <div className="inline-block px-3 py-1 bg-amber-500/15 text-amber-300 border border-amber-500/30 rounded-full text-xs font-bold tracking-widest mb-3.5">
                            ⛩️ ĐỆ NHẤT SƠN TRANG
                        </div>
                        <h2 className="text-3xl md:text-5xl font-black leading-snug py-1 text-transparent bg-clip-text bg-gradient-to-r from-amber-200 via-amber-400 to-yellow-500 mb-2 drop-shadow-sm">
                            Hoan nghênh, {userName}!
                        </h2>
                        <p className="text-slate-300 max-w-lg leading-relaxed text-sm">
                            Chào mừng đại hiệp bước vào Chính Điện của Thanh Long. Hãy chọn một trong các lối đi bên dưới để bắt đầu kiểm tra mật thư bang hội.
                        </p>

                        <div className="mt-5 flex flex-wrap gap-3">
                            <div className="bg-slate-950/75 backdrop-blur-md border border-cyan-500/25 px-4 py-2.5 rounded-xl flex items-center gap-3">
                                <span className="text-2xl">👥</span>
                                <div>
                                    <div className="text-[10px] text-cyan-400/80 uppercase font-bold tracking-wider">Quân Số Sơn Trang</div>
                                    <div className="text-lg font-black text-white leading-tight">{totalMembers}</div>
                                </div>
                            </div>
                            {top1TuVi && (
                                <div className="bg-slate-950/75 backdrop-blur-md border border-amber-500/30 px-4 py-2.5 rounded-xl flex items-center gap-3 max-w-[230px]">
                                    <span className="text-2xl">👑</span>
                                    <div className="overflow-hidden">
                                        <div className="text-[10px] text-amber-400 uppercase font-bold tracking-wider">Top 1 Phong Thần</div>
                                        <div className="text-sm font-black text-amber-300 truncate leading-tight">{top1TuVi.name}</div>
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </div>

            {/* 📢 DẢI THÔNG BÁO MỚI NHẤT / CÁO THỊ GHIM */}
            {featuredNotification && (
                <div
                    onClick={() => setActiveTab('thongbao')}
                    className="group cursor-pointer rounded-2xl border border-amber-500/35 bg-gradient-to-r from-amber-950/35 via-zinc-900/75 to-rose-950/25 px-5 py-4 shadow-lg hover:border-amber-400/60 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                    <div className="flex items-start sm:items-center gap-3 min-w-0">
                        <span className="px-2.5 py-1 rounded-xl bg-amber-500/20 border border-amber-500/40 text-amber-300 text-[11px] font-black shrink-0">
                            {featuredNotification.pinned ? '📌 CÁO THỊ GHIM' : '📢 THÔNG BÁO MỚI'}
                        </span>
                        <div className="min-w-0">
                            <div className="text-sm font-black text-zinc-100 group-hover:text-amber-300 transition-colors truncate">
                                {featuredNotification.title}
                            </div>
                            {featuredNotification.message && (
                                <div className="text-xs text-zinc-400 truncate mt-0.5">
                                    {featuredNotification.message.split('\n')[0]}
                                </div>
                            )}
                        </div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0 text-xs font-bold text-amber-300">
                        <span className="text-[11px] text-zinc-500 font-mono">
                            {formatRelativeVi(featuredNotification.createdAt)}
                        </span>
                        <span>Xem thông báo ➔</span>
                    </div>
                </div>
            )}

            {/* CÁC THẺ MẬT THẤT */}
            <div>
                <h3 className="text-zinc-400 text-xs font-bold uppercase tracking-widest mb-4 pl-1">🏰 Các Cửa Vào Mật Thất</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                    
                    <div onClick={() => setActiveTab('danhluc')} className="group bg-zinc-900/40 border border-zinc-800/80 hover:border-amber-500/30 rounded-2xl p-5 cursor-pointer transition-all duration-300 hover:-translate-y-1 shadow-md hover:shadow-[0_10px_20px_rgba(245,158,11,0.05)] flex flex-col justify-between">
                        <div>
                            <div className="text-3xl mb-3 group-hover:scale-110 transition-transform origin-left">📜</div>
                            <h4 className="text-base font-bold text-zinc-200 group-hover:text-amber-400 transition-colors">Sổ Danh Lục &amp; Công Trạng</h4>
                            <p className="text-[11px] text-zinc-500 leading-relaxed mt-1.5">Tra cứu quân số, môn phái, lịch Bang Chiến cùng Bảng Vàng Công Trạng &amp; Xu cống hiến.</p>
                        </div>
                    </div>

                    <div onClick={() => setActiveTab('tuvi')} className="group bg-zinc-900/40 border border-zinc-800/80 hover:border-amber-500/30 rounded-2xl p-5 cursor-pointer transition-all duration-300 hover:-translate-y-1 shadow-md hover:shadow-[0_10px_20px_rgba(245,158,11,0.05)] flex flex-col justify-between">
                        <div>
                            <div className="text-3xl mb-3 group-hover:scale-110 transition-transform origin-left">🏆</div>
                            <h4 className="text-base font-bold text-zinc-200 group-hover:text-amber-400 transition-colors">Phong Thần</h4>
                            <p className="text-[11px] text-zinc-500 leading-relaxed mt-1.5">Xem thứ hạng cào phím tương tác, tu vi cấp độ và kho danh hiệu huyền thoại.</p>
                        </div>
                    </div>

                    <div onClick={() => setActiveTab('talent')} className="group bg-zinc-900/40 border border-zinc-800/80 hover:border-amber-500/30 rounded-2xl p-5 cursor-pointer transition-all duration-300 hover:-translate-y-1 shadow-md hover:shadow-[0_10px_20px_rgba(245,158,11,0.05)] flex flex-col justify-between">
                        <div>
                            <div className="text-3xl mb-3 group-hover:scale-110 transition-transform origin-left">👹</div>
                            <h4 className="text-base font-bold text-zinc-200 group-hover:text-amber-400 transition-colors">Thiên Phú Boss</h4>
                            <p className="text-[11px] text-zinc-500 leading-relaxed mt-1.5">Bảng cáo thị ghi danh lập tổ đội báo danh lộ trình chinh phạt Thiên Phú Boss.</p>
                        </div>
                    </div>

                    <div onClick={() => setActiveTab('soi_acc')} className="group bg-zinc-900/40 border border-zinc-800/80 hover:border-amber-500/30 rounded-2xl p-5 cursor-pointer transition-all duration-300 hover:-translate-y-1 shadow-md hover:shadow-[0_10px_20px_rgba(245,158,11,0.05)] flex flex-col justify-between">
                        <div>
                            <div className="text-3xl mb-3 group-hover:scale-110 transition-transform origin-left">🪞</div>
                            <h4 className="text-base font-bold text-zinc-200 group-hover:text-amber-400 transition-colors">Đài Chiếu Yêu</h4>
                            <p className="text-[11px] text-zinc-500 leading-relaxed mt-1.5">Khoe build & giám định chỉ số thần khí, ngũ hành tẩy luyện của chư vị huynh đệ.</p>
                        </div>
                    </div>

                    <div onClick={() => setActiveTab('giftcode')} className="group bg-zinc-900/40 border border-zinc-800/80 hover:border-rose-500/30 rounded-2xl p-5 cursor-pointer transition-all duration-300 hover:-translate-y-1 shadow-md hover:shadow-[0_10px_20px_rgba(244,63,94,0.05)] flex flex-col justify-between">
                        <div>
                            <div className="flex items-start justify-between mb-3">
                                <div className="text-3xl group-hover:scale-110 transition-transform origin-left">🎁</div>
                                <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-300 border border-amber-500/25">
                                    Kho Code Thanh Long
                                </span>
                            </div>
                            <h4 className="text-base font-bold text-zinc-200 group-hover:text-rose-400 transition-colors">Tàng Bảo Các</h4>
                            <p className="text-[11px] text-zinc-500 leading-relaxed mt-1.5">Tra cứu, chạy nhanh &amp; đánh dấu toàn bộ Giftcode Where Winds Meet mới nhất ngay trong Đại Điện.</p>
                        </div>
                    </div>

                    
                    <div onClick={() => setActiveTab('sattuong')} className="group bg-zinc-900/40 border border-zinc-800/80 hover:border-rose-500/30 rounded-2xl p-5 cursor-pointer transition-all duration-300 hover:-translate-y-1 shadow-md hover:shadow-[0_10px_20px_rgba(239,68,68,0.05)] flex flex-col justify-between">
                        <div>
                            <div className="text-3xl mb-3 group-hover:scale-110 transition-transform origin-left">👹</div>
                            <h4 className="text-base font-bold text-zinc-200 group-hover:text-rose-400 transition-colors">Sát Tướng</h4>
                            <p className="text-[11px] text-zinc-500 leading-relaxed mt-1.5">Bảng Vàng vinh danh Chiến Thần PVE, điểm Phong Thần tháng và danh hiệu Mùa giải.</p>
                        </div>
                    </div>

                    <div onClick={() => setActiveTab('pvp')} className="group bg-zinc-900/40 border border-zinc-800/80 hover:border-rose-500/30 rounded-2xl p-5 cursor-pointer transition-all duration-300 hover:-translate-y-1 shadow-md hover:shadow-[0_10px_20px_rgba(244,63,94,0.05)] flex flex-col justify-between">
                        <div>
                            <div className="text-3xl mb-3 group-hover:scale-110 transition-transform origin-left">🏆</div>
                            <h4 className="text-base font-bold text-zinc-200 group-hover:text-rose-400 transition-colors">Võ Lâm Tranh Bá</h4>
                            <p className="text-[11px] text-zinc-500 leading-relaxed mt-1.5">Sơ đồ thi đấu PvP Nhánh Thắng - Nhánh Thua, tùy chỉnh thể thức BO trực quan.</p>
                        </div>
                    </div>

                    <div onClick={() => setActiveTab('thongbao')} className="group bg-zinc-900/40 border border-zinc-800/80 hover:border-amber-500/35 rounded-2xl p-5 cursor-pointer transition-all duration-300 hover:-translate-y-1 shadow-md hover:shadow-[0_10px_20px_rgba(245,158,11,0.08)] flex flex-col justify-between">
                        <div>
                            <div className="text-3xl mb-3 group-hover:scale-110 transition-transform origin-left">📢</div>
                            <h4 className="text-base font-bold text-zinc-200 group-hover:text-amber-300 transition-colors">Thông Báo & Nhật Ký</h4>
                            <p className="text-[11px] text-zinc-500 leading-relaxed mt-1.5">Cáo thị Bang Hội, biến động Ngân khố Công Đức, lịch sự kiện và tin tức mới nhất.</p>
                        </div>
                    </div>
                    
                </div>
            </div>

            {/* 🟢 ĐẠI SẢNH THẦN KHÍ CÁC (KHÔNG GÁN CHẾT SỐ LƯỢNG VÕ HỌC HAY PHIÊN BẢN 2.3) */}
            <div>
                <h3 className="text-emerald-400/90 text-xs font-bold uppercase tracking-widest mb-4 pl-1">⚔️ Thần Khí Đài & Tối Ưu Trang Bị</h3>
                <div
                    onClick={() => setActiveTab('builds')}
                    className="group relative overflow-hidden bg-gradient-to-r from-emerald-950/40 via-zinc-900/70 to-zinc-950 border border-emerald-500/30 hover:border-amber-400/60 rounded-2xl p-6 cursor-pointer transition-all duration-300 hover:-translate-y-1 shadow-lg hover:shadow-[0_12px_30px_rgba(16,185,129,0.15)] flex flex-col md:flex-row items-start md:items-center justify-between gap-4"
                >
                    <div className="flex items-start sm:items-center gap-4">
                        <div className="text-4xl p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 group-hover:scale-110 transition-transform">
                            ⚔️
                        </div>
                        <div>
                            <div className="flex items-center gap-2 mb-1">
                                <h4 className="text-lg font-black text-emerald-400 group-hover:text-amber-300 transition-colors">
                                    Thần Khí Các · Trung Tâm Giám Định & Build Đồ Đa Hệ Võ Học
                                </h4>
                                <span className="px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                                    AI VISION
                                </span>
                            </div>
                            <p className="text-xs text-zinc-400 leading-relaxed">
                                Quét ảnh trang bị bằng AI (Ctrl+V), chấm điểm dòng ẩn, khóa 100% Thiên phú Võ học, lưu trữ Tâm Pháp và đồng bộ kho trang bị 8 món theo từng hệ phái.
                            </p>
                        </div>
                    </div>

                    <div className="shrink-0 px-4 py-2 rounded-xl bg-emerald-500/15 group-hover:bg-amber-500 text-emerald-300 group-hover:text-zinc-950 font-black text-xs transition-all">
                        Tiến Vào Thần Khí Các ➔
                    </div>
                </div>
            </div>
        </section>
    );
}
