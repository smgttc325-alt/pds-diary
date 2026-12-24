const status = document.getElementById('status');

try {
  const response = await fetch('/api/health');
  const body = await response.json();
  if (response.ok) {
    status.textContent = `데이터베이스에 연결되었습니다. 서울 기준 오늘은 ${body.today}입니다.`;
  } else if (body.database === 'not_configured') {
    status.textContent = '데이터베이스가 아직 연결되지 않았습니다.';
  } else {
    status.textContent = '데이터베이스에 연결하지 못했습니다. 잠시 뒤 새로고침해 주세요.';
  }
} catch {
  status.textContent = '서버에 연결하지 못했습니다. 인터넷 연결을 확인한 뒤 새로고침해 주세요.';
}
