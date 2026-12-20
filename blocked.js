const params = new URLSearchParams(window.location.search);
const ruleData = params.get('rule');
let ip = 'N/A', domain = 'N/A', mode = 'N/A', originalUrl = '';

if (ruleData) {
  const decoded = decodeURIComponent(ruleData);
  try {
    const parsed = JSON.parse(decoded);
    ip = parsed.ip || 'N/A';
    domain = parsed.domain ? parsed.domain.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '') : 'N/A';
    mode = parsed.mode === 'allow' ? 'Allow Only' : 'Block';
    originalUrl = parsed.originalUrl || ''; // Capture the full original URL
  } catch (e) {
    console.error('Failed to parse rule data:', e);
  }
}

const ruleItem = document.getElementById('rule-item');
if (ruleItem) {
  if (ip === 'unknown' && domain === '*' && mode === 'no-ip') {
    ruleItem.innerHTML = `
      <div><strong>Reason:</strong> No valid IP address detected yet</div>
      <div>The IP Kill Switch is waiting for your IP to load. Until then, all access is blocked for your safety. Please wait a moment or check your internet connection.</div>
    `;
  } else {
    ruleItem.innerHTML = `
      <div><strong>IP:</strong> ${ip}</div>
      <div><strong>Domain:</strong> <span class="domain-value">${domain}</span></div>
      <div><strong>Mode:</strong> ${mode}</div>
    `;
  }
}

// Add event listener for reload button
const reloadBtn = document.getElementById('reload-btn');
if (reloadBtn) {
  reloadBtn.addEventListener('click', () => {
    if (originalUrl) {
      window.location.href = originalUrl; // Redirect to the exact original URL
    } else {
      console.error('No original URL available to reload');
      alert('Unable to reload: Original URL not found.');
    }
  });
}

// Funktion zum Prüfen, ob die Domain blockiert werden soll
function shouldBlockDomain(rule, currentIP) {
  if (!currentIP || !/^(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)$/.test(currentIP)) {
    return true;
  }
  const ips = rule.ip.split(',').map(ip => ip.trim());
  return ips.some(ruleIP => {
    const isNegated = ruleIP.startsWith('!');
    const cleanIP = isNegated ? ruleIP.slice(1) : ruleIP;
    return currentIP === cleanIP ? !isNegated : isNegated;
  });
}

// Listener für IP-Änderungen
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'ipChanged' && originalUrl) {
    const { ip: newIP, rules } = message;
    const hostname = new URL(originalUrl).hostname;

    // Finde passende Regeln für die Domain
    const matchingRule = rules.find(rule =>
      hostname.includes(rule.domain.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, ''))
    );

    // Prüfe, ob die Seite noch blockiert werden soll
    const shouldBlock = matchingRule && (matchingRule.mode === 'block' ? shouldBlockDomain(matchingRule, newIP) : !shouldBlockDomain(matchingRule, newIP));

    if (!shouldBlock) {
      // Seite ist nicht mehr blockiert, lade originalUrl neu
      window.location.href = originalUrl;
    }

    sendResponse({ status: 'processed' });
  }
  return true;
});