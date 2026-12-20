function setUpOptions(data) {
  document.getElementById('current-ip').textContent = data.ip || 'Unknown';
  const content = document.getElementById('content');
  content.innerHTML = data.rules.map((rule, i) => `
    <div>
      <p><strong>IPv4 (comma-separated)</strong><br>
        <input class="ip-input" value="${rule.ip}" data-index="${i}"></p>
      <p><strong>Domain</strong><br>
        <input class="domain-input" value="${rule.domain}" data-index="${i}"></p>
      <p><strong>Mode</strong><br>
        <select class="mode-select" data-index="${i}">
          <option value="block" ${rule.mode === 'block' ? 'selected' : ''}>Block</option>
          <option value="allow" ${rule.mode === 'allow' ? 'selected' : ''}>Allow Only</option>
        </select></p>
      <button class="delete-btn" data-index="${i}">Delete</button>
    </div>
  `).join('');

  const blockLog = document.createElement('div');
  blockLog.innerHTML = '<h3>Block Log</h3><ul id="block-log"></ul>';
  document.querySelector('.container').appendChild(blockLog);
  const logList = document.getElementById('block-log');
  logList.innerHTML = '';
  (data.log || []).slice().reverse().forEach(entry => {
    const domain = getHostFromURL(entry.domain);
    const li = document.createElement('li');
    li.innerHTML = `<strong>${entry.time}</strong>${domain} blocked at ${entry.ip}`;
    logList.appendChild(li);
  });
}

function fetchData() {
  chrome.runtime.sendMessage({ type: 'getData' }, (response) => {
    if (response) {
      setUpOptions(response);
    } else {
      console.error('No response from background script');
    }
  });
}

fetchData();
setInterval(fetchData, 10000);

document.getElementById('add').addEventListener('click', () => {
  const content = document.getElementById('content');
  const index = content.children.length;
  content.insertAdjacentHTML('beforeend', `
    <div>
      <p><strong>IPv4 (comma-separated)</strong><br>
        <input class="ip-input" data-index="${index}"></p>
      <p><strong>Domain</strong><br>
        <input class="domain-input" data-index="${index}"></p>
      <p><strong>Mode</strong><br>
        <select class="mode-select" data-index="${index}">
          <option value="block">Block</option>
          <option value="allow">Allow Only</option>
        </select></p>
      <button class="delete-btn" data-index="${index}">Delete</button>
    </div>
  `);
});

document.getElementById('save').addEventListener('click', () => {
  const ips = document.getElementsByClassName('ip-input');
  const domains = document.getElementsByClassName('domain-input');
  const modes = document.getElementsByClassName('mode-select');
  const newRules = [];

  for (let i = 0; i < ips.length; i++) {
    const ip = ips[i].value.trim();
    const domain = domains[i].value.trim();
    const mode = modes[i].value;
    if (ip && domain && ip.split(',').every(ip => isIPv4(ip.replace('!', '')))) {
      newRules.push({ ip, domain, mode });
    }
  }

  chrome.runtime.sendMessage({ type: 'updateRules', rules: newRules }, (response) => {
    if (response.success) {
      fetchData();
      alert('Rules saved!');
    } else {
      alert('Error: ' + response.error);
    }
  });
});

function isIPv4(ip) {
  return /^(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)$/.test(ip);
}

function getHostFromURL(url) {
  if (!url) return 'N/A';
  try {
    let cleanUrl = url.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    cleanUrl = cleanUrl.replace(/^www\./, '');
    return cleanUrl || 'N/A';
  } catch (e) {
    console.error('Fehler beim Parsen der URL:', url, e);
    return url || 'N/A';
  }
}

document.getElementById('content').addEventListener('click', (e) => {
  if (e.target.classList.contains('delete-btn')) {
    const index = parseInt(e.target.dataset.index);
    chrome.runtime.sendMessage({ type: 'getData' }, (response) => {
      if (response && response.rules) {
        const updatedRules = response.rules.filter((_, i) => i !== index);
        chrome.runtime.sendMessage({ type: 'updateRules', rules: updatedRules }, (deleteResponse) => {
          if (deleteResponse.success) {
            fetchData();
          } else {
            alert('Failed to delete rule');
          }
        });
      }
    });
  }
});