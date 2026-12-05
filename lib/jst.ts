// JST（Asia/Tokyo）日历小工具：季节窗口判定专用。
// 站内其余日期逻辑（lib/room.ts todayStr 等）走访客本地时区，是既有口径不动；
// 季节限定（圣诞树种子窗口、圣诞装解锁）站长定版按 JST 划线，故单独放这里。

/** 当前 JST 月份（1–12） */
export function jstMonth(now: number): number {
  const s = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Tokyo", month: "numeric" }).format(new Date(now));
  return Number(s);
}

/** 月份是否落在 [start, end] 窗口内（均含界，可跨年：如 11–1 表示 11、12、1 月） */
export function monthInWindow(month: number, start: number, end: number): boolean {
  if (start <= end) return month >= start && month <= end;
  return month >= start || month <= end;
}
