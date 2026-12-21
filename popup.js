import { loadLanguage, localize, send, renderStatus, renderRules, setupRuleForm } from './ui.js';

let status = null;

async function refresh() {
  status = await send({ type: 'getStatus' });
  if (!status) return;
  renderStatus(document.getElementById('status'), status);
  renderRules(document.getElementById('rules'), status, {
    onEdit: rule => ruleForm.edit(rule),
    onDelete: async id => {
      await send({ type: 'deleteRule', id });
      ruleForm.stopEdit(id);
      refresh();
    }
  });
}

await loadLanguage();
localize();
const ruleForm = setupRuleForm(document.getElementById('rule-form'), () => status, refresh);
document.getElementById('check-now').addEventListener('click', async e => {
  e.target.disabled = true;
  await send({ type: 'checkNow' });
  e.target.disabled = false;
  refresh();
});
chrome.storage.session.onChanged.addListener(refresh);
refresh();
setInterval(refresh, 1000);
