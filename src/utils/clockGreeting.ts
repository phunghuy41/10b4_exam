export type DayPeriod = 'morning' | 'noon' | 'afternoon' | 'evening';

const VIETNAMESE_WEEKDAYS = [
  'Chủ Nhật',
  'Thứ Hai',
  'Thứ Ba',
  'Thứ Tư',
  'Thứ Năm',
  'Thứ Sáu',
  'Thứ Bảy',
];

export function getDayPeriod(date: Date): DayPeriod {
  const hour = date.getHours();
  if (hour >= 5 && hour < 11) return 'morning';
  if (hour >= 11 && hour < 14) return 'noon';
  if (hour >= 14 && hour < 18) return 'afternoon';
  return 'evening';
}

export function getTimeGreeting(date: Date): string {
  const period = getDayPeriod(date);
  switch (period) {
    case 'morning':
      return 'Chào buổi sáng';
    case 'noon':
      return 'Chào buổi trưa';
    case 'afternoon':
      return 'Chào buổi chiều';
    case 'evening':
      return 'Chào buổi tối';
  }
}

export function formatDigitalClock(date: Date): {
  hours: string;
  minutes: string;
  seconds: string;
  full: string;
} {
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const seconds = String(date.getSeconds()).padStart(2, '0');
  return {
    hours,
    minutes,
    seconds,
    full: `${hours}:${minutes}:${seconds}`,
  };
}

export function formatVietnameseDate(date: Date): string {
  const weekday = VIETNAMESE_WEEKDAYS[date.getDay()] ?? 'Hôm nay';
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = date.getFullYear();
  return `${weekday}, ngày ${day} tháng ${month}, ${year}`;
}
