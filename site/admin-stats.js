(() => {
  const dialog = $('#visit-stats');
  const siteInput = $('#stats-site');
  const keyInput = $('#stats-key');
  const status = $('#stats-status');
  const connect = $('#connect-stats');
  const settings = $('#stats-settings');
  const periods = [...dialog.querySelectorAll('[data-period]')];
  const configPath = githubRepo + '/contents/site/analytics.json';
  const number = new Intl.NumberFormat('ru-RU');
  let loading = false;

  async function config() {
    const file = await github(configPath);
    return { sha: file.sha, siteCode: JSON.parse(atob(file.content)).siteCode || '' };
  }

  async function visits(siteCode, key, days) {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - days + 1);
    const query = new URLSearchParams({ start: start.toISOString() });
    const response = await fetch('https://' + siteCode + '.goatcounter.com/api/v0/stats/total?' + query, {
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      credentials: 'omit',
      redirect: 'error'
    });
    if (response.status === 401 || response.status === 403) throw new Error('Проверь ключ чтения статистики.');
    if (!response.ok) throw new Error('GoatCounter не отдал статистику.');
    const { total, total_events: events = 0 } = await response.json();
    if (!Number.isFinite(total)) throw new Error('GoatCounter вернул неожиданный ответ.');
    return Math.max(0, total - events);
  }

  async function renderStats(siteCode, key) {
    const values = await Promise.all(periods.map(item => visits(siteCode, key, Number(item.dataset.period))));
    periods.forEach((item, index) => { item.textContent = number.format(values[index]); });
  }

  $('#open-stats').onclick = async () => {
    if (loading) return;
    loading = true;
    connect.disabled = true;
    keyInput.value = '';
    siteInput.value = '';
    settings.open = false;
    periods.forEach(item => { item.textContent = '—'; });
    status.textContent = 'Загрузка…';
    dialog.showModal();
    try {
      const { siteCode } = await config();
      siteInput.value = siteCode;
      const stored = JSON.parse(await window.AdminDevice.load('analytics') || 'null');
      if (!siteCode || stored?.siteCode !== siteCode) {
        settings.open = true;
        status.textContent = siteCode ? 'Введи ключ статистики на этом устройстве.' : 'Счётчик ещё не подключён.';
        return;
      }
      await renderStats(siteCode, stored.key);
      status.textContent = '';
    } catch (error) {
      status.textContent = 'Не удалось загрузить посещения. ' + error.message;
      settings.open = true;
    } finally {
      loading = false;
      connect.disabled = false;
    }
  };

  connect.onclick = async () => {
    if (loading) return;
    const siteCode = siteInput.value.trim().toLowerCase();
    const key = keyInput.value.trim();
    if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(siteCode) || !key) {
      status.textContent = 'Введи код сайта и ключ чтения статистики.';
      return;
    }
    loading = true;
    connect.disabled = true;
    status.textContent = 'Подключаю счётчик…';
    try {
      const existing = await config();
      await renderStats(siteCode, key);
      await window.AdminDevice.save(JSON.stringify({ siteCode, key }), 'analytics');
      if (existing.siteCode !== siteCode) {
        const blob = new Blob([JSON.stringify({ siteCode }) + '\n']);
        await writeContents(configPath, {
          branch: 'main', message: 'Подключить счётчик посещений',
          sha: existing.sha, content: await b64(blob)
        }, await gitBlobSha(blob));
      }
      keyInput.value = '';
      settings.open = false;
      status.textContent = existing.siteCode === siteCode ? '' : 'Счётчик начнёт работать после обновления сайта.';
    } catch (error) {
      status.textContent = 'Не удалось подключить счётчик. ' + error.message;
    } finally {
      loading = false;
      connect.disabled = false;
    }
  };

  $('#close-stats').onclick = () => dialog.close();
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => { keyInput.value = ''; });
})();
