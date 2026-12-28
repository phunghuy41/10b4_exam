import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatDigitalClock,
  formatVietnameseDate,
  getDayPeriod,
  getTimeGreeting,
} from './clockGreeting';

test('getTimeGreeting returns accurate Vietnamese greetings across all periods', () => {
  assert.equal(getTimeGreeting(new Date(2026, 11, 12, 7, 30, 0)), 'Chào buổi sáng');
  assert.equal(getTimeGreeting(new Date(2026, 11, 12, 12, 15, 0)), 'Chào buổi trưa');
  assert.equal(getTimeGreeting(new Date(2026, 11, 12, 15, 45, 0)), 'Chào buổi chiều');
  assert.equal(getTimeGreeting(new Date(2026, 11, 12, 20, 5, 0)), 'Chào buổi tối');
  assert.equal(getTimeGreeting(new Date(2026, 11, 12, 2, 0, 0)), 'Chào buổi tối');
  assert.equal(getDayPeriod(new Date(2026, 11, 12, 10, 59, 59)), 'morning');
  assert.equal(getDayPeriod(new Date(2026, 11, 12, 11, 0, 0)), 'noon');
});

test('formatDigitalClock pads hours, minutes, and seconds to 2 digits', () => {
  const clock = formatDigitalClock(new Date(2026, 0, 5, 6, 4, 9));
  assert.deepEqual(clock, {
    hours: '06',
    minutes: '04',
    seconds: '09',
    full: '06:04:09',
  });
});

test('formatVietnameseDate formats weekday, day, month, and year in Vietnamese', () => {
  // Dec 12, 2026 is Saturday (Thứ Bảy)
  assert.equal(
    formatVietnameseDate(new Date(2026, 11, 12, 9, 0, 0)),
    'Thứ Bảy, ngày 12 tháng 12, 2026'
  );
  // Dec 13, 2026 is Sunday (Chủ Nhật)
  assert.equal(
    formatVietnameseDate(new Date(2026, 11, 13, 9, 0, 0)),
    'Chủ Nhật, ngày 13 tháng 12, 2026'
  );
});
