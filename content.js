chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'ipChanged') {
    const { ip, rules } = message;
    const hostname = window.location.hostname;

    const matchingRules = rules.filter(rule => 
      hostname.includes(rule.domain.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, ''))
    );

    const allowPermitted = matchingRules.some(rule => 
      rule.mode === 'allow' && shouldBlockDomain(rule, ip)
    );
    const allowRulesExist = matchingRules.some(rule => rule.mode === 'allow');
    const blockRequired = matchingRules.some(rule => 
      rule.mode === 'block' && shouldBlockDomain(rule, ip)
    );
    const shouldBlock = blockRequired || (allowRulesExist && !allowPermitted);

    if (shouldBlock) {
      const rule = matchingRules[0] || { ip: 'unknown', domain: hostname, mode: 'block' };
      const redirectUrl = chrome.runtime.getURL(
        `/blocked.html?rule=${encodeURIComponent(JSON.stringify({
          ip: rule.ip,
          domain: rule.domain,
          mode: rule.mode,
          originalUrl: window.location.href
        }))}`
      );

      // Nachricht an background.js senden, um den Block-Log zu aktualisieren
      chrome.runtime.sendMessage({
        type: 'logBlock',
        blockData: {
          time: new Date().toLocaleTimeString(),
          domain: hostname,
          ip: ip || 'unknown',
          timestamp: Date.now()
        }
      }, (response) => {
        if (chrome.runtime.lastError) {
          console.error('Fehler beim Senden der Log-Nachricht:', chrome.runtime.lastError.message);
        }
      });

      // Weiterleitung zur Blockierungsseite
      window.location.href = redirectUrl;
    }

    sendResponse({ status: 'processed' });
  }
  return true;
});

function shouldBlockDomain(rule, ip) {
  if (!ip || !/^(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)$/.test(ip)) {
    return true;
  }
  const ips = rule.ip.split(',').map(ip => ip.trim());
  return ips.some(ruleIP => {
    const isNegated = ruleIP.startsWith('!');
    const cleanIP = isNegated ? ruleIP.slice(1) : ruleIP;
    return ip === cleanIP ? !isNegated : isNegated;
  });
}