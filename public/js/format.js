export const PRIORITIES = { 3: '높음', 2: '보통', 1: '낮음' };

export function minutes(total) {
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  const words = [hours && `${hours}시간`, (rest || !hours) && `${rest}분`].filter(Boolean).join(' ');
  return hours ? `${words} (${total}분)` : words;
}

const seoulTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'short',
});

export function dateTime(value) {
  return seoulTime.format(new Date(value));
}

export function period(plan) {
  return plan.start_date === plan.end_date ? plan.start_date : `${plan.start_date} ~ ${plan.end_date}`;
}
