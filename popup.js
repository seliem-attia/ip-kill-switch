function getHostFromURL(url) {
  if (!url) return 'N/A';
  try {
    let cleanUrl = url.replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '');
    return cleanUrl || 'N/A';
  } catch (e) {
    console.error('Error parsing URL:', url, e);
    return url || 'N/A';
  }
}

// Zeit seit dem letzten erfolgreichen Abruf formatieren (in Sekunden mit 0.1s Schritten)
function formatTimeSince(timestamp) {
  if (!timestamp) return 'Never';
  const now = Date.now();
  const millisecondsAgo = now - timestamp;
  if (millisecondsAgo >= 60000) { // 60 Sekunden = 1 Minute
    return 'IP might be outdated';
  }
  const secondsAgo = millisecondsAgo / 1000; // Umrechnung in Sekunden
  const roundedSeconds = Math.round(secondsAgo * 10) / 10; // Auf 0.1s runden
  return `${roundedSeconds}`;
}

function updateUI(data) {
  document.getElementById('current-ip').textContent = data.ip || 'Unknown';
  document.getElementById('last-fetch-time').textContent = formatTimeSince(data.lastFetchTimestamp);

  const rulesList = document.getElementById('rules-list');
  rulesList.innerHTML = '';
  if (data.rules?.length > 0) {
    data.rules.forEach((rule, index) => {
      const domain = getHostFromURL(rule.domain);
      const li = document.createElement('li');
      li.innerHTML = `
        <div><strong>IP:</strong> ${rule.ip || 'N/A'}</div>
        <div><strong>Domain:</strong> <span class="domain-value">${domain}</span></div>
        <div><strong>Mode:</strong> ${rule.mode === 'allow' ? 'Allow Only' : 'Block'}</div>
        <button class="delete-btn" data-index="${index}">Delete</button>
      `;
      rulesList.appendChild(li);
    });
  } else {
    rulesList.innerHTML = '<li>No rules yet.</li>';
  }

  const blockLog = document.getElementById('block-log');
  blockLog.innerHTML = '';
  if (data.log?.length > 0) {
    data.log.slice().reverse().forEach(entry => {
      const domain = getHostFromURL(entry.domain);
      const li = document.createElement('li');
      li.innerHTML = `<strong>${entry.time || 'N/A'}:</strong> ${domain} blocked at ${entry.ip || 'N/A'}`;
      blockLog.appendChild(li);
    });
  } else {
    blockLog.innerHTML = '<li>No blocks logged. Automatic deletion after 24h.</li>';
  }
}

function fetchData() {
  chrome.runtime.sendMessage({ type: 'getData' }, (response) => {
    updateUI(response || { ip: 'Unknown', rules: [], log: [], lastFetchTimestamp: null });
  });
}

// Initial fetch immediately on load
document.addEventListener('DOMContentLoaded', () => {
  fetchData();

  // Daten alle 1 Sekunde abrufen
  const dataIntervalId = setInterval(() => {
    fetchData();
  }, 1000);

  // Stoppuhr alle 100 ms aktualisieren für 0.1s Schritte
  let lastTimestamp = null;
  const smoothIntervalId = setInterval(() => {
    chrome.runtime.sendMessage({ type: 'getData' }, (response) => {
      const newTimestamp = response?.lastFetchTimestamp || null;
      if (newTimestamp !== lastTimestamp) {
        lastTimestamp = newTimestamp; // Nur bei Änderung aktualisieren
      }
      document.getElementById('last-fetch-time').textContent = formatTimeSince(lastTimestamp);
    });
  }, 100);

  // Cleanup intervals when popup is closed
  window.addEventListener('unload', () => {
    clearInterval(dataIntervalId);
    clearInterval(smoothIntervalId);
  });
});

document.getElementById('add-rule').addEventListener('click', () => {
  const ip = document.getElementById('ip-input').value.trim();
  const domain = document.getElementById('domain-input').value.trim();
  const mode = document.getElementById('mode-select').value;

  if (ip && domain) {
    chrome.runtime.sendMessage({ 
      type: 'addRule', 
      ip, 
      domain, 
      mode 
    }, (response) => {
      if (response?.success) {
        document.getElementById('ip-input').value = '';
        document.getElementById('domain-input').value = '';
        fetchData();
      } else {
        alert('Could not add rule: ' + (response?.error || 'Unknown error'));
      }
    });
  } else {
    alert('Please enter both IPv4 and Domain');
  }
});

document.getElementById('rules-list').addEventListener('click', (e) => {
  if (e.target.classList.contains('delete-btn')) {
    const index = parseInt(e.target.dataset.index);
    chrome.runtime.sendMessage({ 
      type: 'deleteRule', 
      index 
    }, (response) => {
      if (response?.success) {
        fetchData();
      } else {
        alert('Could not delete rule');
      }
    });
  }
});