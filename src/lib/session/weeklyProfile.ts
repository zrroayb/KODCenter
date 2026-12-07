import { localDateKey } from "./timezone";

// Romeo's weekly profile (CRT Secrets #1): Monday often prints the week's FAKE high/low, Tuesday or
// Wednesday the REAL high/low (where Model #1 forms), Thursday/Friday the opposite end of the week's
// range is delivered. The source gives no mechanical rule (no hours, no time zone), so this is
// INFORMATION ONLY — never a gate or a score. The day is read in New York time (the week closes
// Friday 17:00); in crypto the source also says to read the week Monday to Friday.
export type WeeklyProfileDay = "monday" | "midweek" | "late" | "weekend";

export function weeklyProfileDay(now: number): WeeklyProfileDay {
  const weekday = new Date(`${localDateKey(now, "America/New_York")}T12:00:00Z`).getUTCDay();
  if (weekday === 1) return "monday";
  if (weekday === 2 || weekday === 3) return "midweek";
  if (weekday === 4 || weekday === 5) return "late";
  return "weekend";
}

const NOTE: Record<WeeklyProfileDay, string> = {
  monday: "Pazartesi: Romeo'ya göre haftanın sahte high/low'u çoğu zaman bugün oluşur; ona kanma.",
  midweek: "Salı/Çarşamba: Romeo'ya göre haftanın gerçek high/low'u ve Model #1 çoğu zaman bu günlerde oluşur.",
  late: "Perşembe/Cuma: Romeo'ya göre haftalık range'in karşı ucu hedeflenir.",
  weekend: "Hafta sonu: haftalık profil Pazartesi yeniden başlar (kriptoda da Pzt–Cuma okunur)."
};

export function weeklyProfileNote(now: number): string {
  return `${NOTE[weeklyProfileDay(now)]} (Haftalık profil, CRT Secrets #1 · bilgi, kural değil)`;
}
