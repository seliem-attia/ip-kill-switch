// Globale Variablen
let currentIP = ''; // Aktuelle IP-Adresse
let rules = []; // Liste der Blocking-Regeln
let blockLog = []; // Log der blockierten Zugriffe
let lastFetchTimestamp = null; // Zeitstempel des letzten erfolgreichen IP-Abrufs

// Funktion zur Validierung einer IPv4-Adresse
function isIPv4(ip) {
  return /^(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)$/.test(ip);
}

// Funktion zum Abrufen der aktuellen IP-Adresse von mehreren APIs
async function fetchIP() {
  const apis = [
    'https://ipv4.icanhazip.com/',
    'https://checkip.amazonaws.com/',
    'https://ifconfig.me/ip',
    'https://myip.wtf/json',
    'https://api64.ipify.org?format=json',
    'https://api.ipify.org?format=json',
    'https://ident.me/'
  ];

  // Einzelner API-Abruf mit Fehlerbehandlung
  async function fetchSingle(api) {
    try {
      const isPlainText = ['https://ipv4.icanhazip.com/', 'https://ident.me/', 'https://ifconfig.me/ip', 'https://checkip.amazonaws.com/'].includes(api);
      const response = await fetch(api, {
        mode: 'cors',
        cache: 'no-cache',
        headers: { 'Accept': isPlainText ? 'text/plain' : 'application/json' }
      });
      if (!response.ok) return null;
      const ip = isPlainText ? (await response.text()).trim() : (await response.json()).ip || (await response.json()).query;
      return ip && isIPv4(ip) ? ip : null;
    } catch (error) {
      console.error(`Error fetching IP from ${api}: ${error.message}`);
      return null;
    }
  }

  // Mehrheitsentscheidung über mehrere API-Aufrufe
  const results = {};
  for (const api of apis) {
    const ip = await fetchSingle(api);
    if (ip) {
      results[ip] = (results[ip] || 0) + 1;
      if (results[ip] >= 2) { // Mindestens zwei APIs müssen übereinstimmen
        lastFetchTimestamp = Date.now(); // Zeitstempel bei erfolgreichem Abruf setzen
        console.log(`[DEBUG] IP confirmed by multiple APIs, timestamp set: ${lastFetchTimestamp}`);
        return ip;
      }
    }
  }

  const mostCommonIP = Object.keys(results)
    .filter(ip => ip)
    .sort((a, b) => results[b] - results[a])[0];

  if (mostCommonIP) {
    lastFetchTimestamp = Date.now(); // Zeitstempel setzen
    console.log(`[DEBUG] Final IP ${mostCommonIP} selected, timestamp set: ${lastFetchTimestamp}`);
    return mostCommonIP;
  }

  console.log('[DEBUG] No valid IPv4 fetched from any API');
  return 'Unable to fetch IPv4';
}

// Funktion zum Bereinigen des Block-Logs (älter als 24h oder über 100 Einträge)
function pruneBlockLog() {
  const now = Date.now();
  const oneDay = 24 * 60 * 60 * 1000;
  blockLog = blockLog
    .filter(entry => now - entry.timestamp < oneDay)
    .slice(-100);
  chrome.storage.local.set({ blockLog });
}

// Funktion zum Aktualisieren der dynamischen Blocking-Regeln
async function updateBlockingRules() {
  const dynamicRules = [];
  const usedIds = new Set();

  // Zufällige Regel-ID generieren
  function generateRandomId() {
    let id;
    do {
      id = Math.floor(Math.random() * (9999999 - 1000000 + 1)) + 1000000;
    } while (usedIds.has(id));
    usedIds.add(id);
    return id;
  }

  // Wenn keine gültige IP vorliegt, alles blockieren
  if (!isIPv4(currentIP)) {
    dynamicRules.push({
      id: 999999,
      action: {
        type: 'redirect',
        redirect: { extensionPath: `/blocked.html?rule=${encodeURIComponent(JSON.stringify({ ip: 'unknown', domain: '*', mode: 'no-ip' }))}` }
      },
      condition: { urlFilter: '*', resourceTypes: ['main_frame'] }
    });
  }

  // Bestehende Regeln aktualisieren
  const currentRules = await chrome.declarativeNetRequest.getDynamicRules();
  const currentRuleIds = currentRules.map(rule => rule.id);
  const newRuleIds = dynamicRules.map(rule => rule.id);

  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: currentRuleIds.filter(id => !newRuleIds.includes(id)),
    addRules: dynamicRules.filter(rule => !currentRules.some(cr => cr.id === rule.id && JSON.stringify(cr) === JSON.stringify(rule)))
  });

  if (chrome.runtime.lastError) {
    console.error('Rule update failed:', chrome.runtime.lastError);
  } else {
    console.log('Rules updated:', dynamicRules);
  }

  await chrome.storage.local.set({ rules });
}

// Funktion zum Prüfen, ob eine Domain blockiert werden soll
function shouldBlockDomain(rule, ip) {
  if (!isIPv4(ip)) return true;
  const ips = rule.ip.split(',').map(ip => ip.trim());
  return ips.some(ruleIP => {
    const isNegated = ruleIP.startsWith('!');
    const cleanIP = isNegated ? ruleIP.slice(1) : ruleIP;
    return isIPv4(cleanIP) && (ip === cleanIP ? !isNegated : isNegated);
  });
}

// Listener für Navigation, um Domains zu blockieren
chrome.webNavigation.onBeforeNavigate.addListener(async (details) => {
  if (details.frameId !== 0) return;

  const url = new URL(details.url);
  const hostname = url.hostname;
  const matchingRule = rules.find(rule => hostname.includes(rule.domain.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '')));
  if (matchingRule && (matchingRule.mode === 'block' ? shouldBlockDomain(matchingRule, currentIP) : !shouldBlockDomain(matchingRule, currentIP))) {
    blockLog.push({ time: new Date().toLocaleTimeString(), domain: hostname, ip: currentIP, timestamp: Date.now() });
    pruneBlockLog();
    chrome.tabs.update(details.tabId, {
      url: chrome.runtime.getURL(`/blocked.html?rule=${encodeURIComponent(JSON.stringify({ ip: matchingRule.ip, domain: matchingRule.domain, mode: matchingRule.mode, originalUrl: details.url }))}`)
    });
  }
}, { url: [{ schemes: ['http', 'https'] }] });

// Initialisierung und regelmäßiger IP-Check
(async () => {
  // Gespeicherte Daten laden
  const { rules: storedRules, blockLog: storedLog } = await chrome.storage.local.get(['rules', 'blockLog']);
  rules = storedRules || [];
  blockLog = storedLog || [];

  // Erste IP abrufen und Regeln setzen
  currentIP = await fetchIP();
  await updateBlockingRules();
  pruneBlockLog();

  // Jede Sekunde IP überprüfen
  setInterval(async () => {
    const oldIP = currentIP;
    const newIP = await fetchIP();
    currentIP = isIPv4(newIP) ? newIP : currentIP;
    if (oldIP !== currentIP) {
      await updateBlockingRules();
      const message = { type: 'ipChanged', ip: currentIP, rules };
      chrome.tabs.query({}, (tabs) => {
        tabs.forEach(tab => {
          chrome.tabs.sendMessage(tab.id, message, (response) => {
            if (chrome.runtime.lastError) {
              const errorMsg = chrome.runtime.lastError.message;
              if (errorMsg !== "The message port closed before a response was received.") {
                console.log(`Failed to send to tab ${tab.id} (${tab.url || 'unknown URL'}): ${errorMsg}`);
              }
            }
          });
        });
      });
    }
  }, 1000);
})();

// Nachrichtenverarbeitung für Kommunikation mit Popup/Options
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === 'getData') {
    chrome.storage.local.get(['blockLog'], (result) => {
      sendResponse({
        ip: currentIP,
        rules,
        log: result.blockLog || [],
        lastFetchTimestamp
      });
    });
    return true;
  } else if (request.type === 'addRule') {
    if (!request.ip || !request.domain || !request.ip.split(',').every(ip => isIPv4(ip.replace('!', '')))) {
      sendResponse({ success: false, error: 'Invalid IPv4' });
      return true;
    }
    rules.push({ ip: request.ip, domain: request.domain, mode: request.mode || 'block' });
    updateBlockingRules().then(() => sendResponse({ success: true }));
    return true;
  } else if (request.type === 'deleteRule') {
    const index = request.index;
    if (index >= 0 && index < rules.length) {
      rules.splice(index, 1);
      updateBlockingRules().then(() => sendResponse({ success: true }));
    } else {
      sendResponse({ success: false, error: 'Invalid index' });
    }
    return true;
  } else if (request.type === 'updateRules') {
    rules = request.rules;
    updateBlockingRules().then(() => sendResponse({ success: true }));
    return true;
  } else if (request.type === 'logBlock') {
    const { domain, ip, timestamp } = request.blockData;
    // Prüfen, ob ein sehr ähnlicher Eintrag in den letzten 5 Sekunden existiert
    const recentDuplicate = blockLog.some(entry => 
      entry.domain === domain && 
      entry.ip === ip && 
      Math.abs(entry.timestamp - timestamp) < 5000
    );
    if (!recentDuplicate) {
      blockLog.push(request.blockData);
      pruneBlockLog();
      chrome.storage.local.set({ blockLog }, () => {
        sendResponse({ success: true });
      });
    } else {
      sendResponse({ success: true, skipped: 'Duplicate entry' });
    }
    return true;
  }
});