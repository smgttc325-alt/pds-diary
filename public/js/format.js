export const PRIORITIES = { 3: '높음', 2: '보통', 1: '낮음' };

export function minutes(total) {
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  const words = [hours && `${hours}시간`, (rest || !hours) && `${rest}분`].filter(Boolean).join(' ');
  return hours ? `${words} (${total}분)` : words;
}

// Actual minus estimated, with its sign and what it means.
export function difference(total) {
  if (total === 0) return '0분 · 예상과 같음';
  return total > 0 ? `+${minutes(total)} · 예상보다 더 걸림` : `−${minutes(-total)} · 예상보다 덜 걸림`;
}

const seoulTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'short',
});

export function dateTime(value) {
  return seoulTime.format(new Date(value));
}

// 2026-12-28 09:00 ~ 11:10, or both dates when the work passed midnight.
export function timeRange(start, end) {
  const [from, to] = [dateTime(start), dateTime(end)];
  return `${from} ~ ${from.slice(0, 10) === to.slice(0, 10) ? to.slice(11) : to}`;
}

export function period(plan) {
  return plan.start_date === plan.end_date ? plan.start_date : `${plan.start_date} ~ ${plan.end_date}`;
}
