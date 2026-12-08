(async function () {
  'use strict';
  if (!['kassahassan.com', 'www.kassahassan.com'].includes(location.hostname)) return;

  const sessionKey = 'kassahassan-visit-counted';
  let counted = false;
  try {
    counted = sessionStorage.getItem(sessionKey) === '1';
  } catch {
    // When storage is blocked, the count is best effort.
  }

  try {
    const operation = counted ? 'get' : 'hit';
    const response = await fetch(`https://tallywire.cronpulse.workers.dev/${operation}/kassahassan.com/visits-20261208`, {
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(6000)
    });
    if (!response.ok) return;
    const { value } = await response.json();
    if (!Number.isSafeInteger(value) || value < 0) return;

    if (!counted) {
      try {
        sessionStorage.setItem(sessionKey, '1');
      } catch {
        // The visitor can still see the current total.
      }
    }
    document.getElementById('visitor-count').textContent = new Intl.NumberFormat('fi-FI').format(value);
    document.getElementById('visitor-counter').hidden = false;
  } catch {
    // Keep the footer unchanged when the count cannot be verified.
  }
})();
