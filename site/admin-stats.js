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
  const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

  function parseSiteCode(value) {
    const input = value.trim().toLowerCase();
    if (/^[a-z0-9][a-z0-9-]{0,62}$/.test(input)) return input;
    return /^(?:https:\/\/)?([a-z0-9][a-z0-9-]{0,62})\.goatcounter\.com(?:\/\S*)?$/.exec(input)?.[1] || '';
  }

  async function config() {
    const file = await github(configPath);
    return { sha: file.sha, siteCode: JSON.parse(atob(file.content)).siteCode || '' };
  }

  async function visits(siteCode, key, days) {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - days + 1);
    const query = new URLSearchParams({ start: start.toISOString() });
    const url = 'https://' + siteCode + '.goatcounter.com/api/v0/stats/total?' + query;
    const request = () => fetch(url, {
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      credentials: 'omit',
      redirect: 'error'
    }).catch(() => {
      throw new Error('Нет связи с GoatCounter. Проверь адрес панели и попробуй снова.');
    });
    let response = await request();
    for (const delay of [1200, 2400]) {
      if (response.status !== 429) break;
      status.textContent = 'GoatCounter ограничил запросы. Повторяю автоматически…';
      await wait(delay);
      response = await request();
    }
    if (response.status === 401) throw new Error('GoatCounter отклонил ключ. Скопируй ключ из меню API этого сайта.');
    if (response.status === 403) throw new Error('Дай ключу право Read statistics в GoatCounter.');
    if (response.status === 404) throw new Error('Сайт в GoatCounter не найден. Проверь адрес панели.');
    if (response.status === 429) throw new Error('Слишком много запросов. Повтори через несколько секунд.');
    if (!response.ok) throw new Error('GoatCounter не отдал статистику.');
    const { total, total_events: events = 0 } = await response.json();
    if (!Number.isFinite(total)) throw new Error('GoatCounter вернул неожиданный ответ.');
    return Math.max(0, total - events);
  }

  async function readStats(siteCode, key) {
    const values = [];
    for (const item of periods) {
      if (values.length) await wait(1100);
      values.push(await visits(siteCode, key, Number(item.dataset.period)));
    }
    return values;
  }

  function renderStats(values) {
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
      renderStats(await readStats(siteCode, stored.key));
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
    const siteCode = parseSiteCode(siteInput.value);
    const key = keyInput.value.trim();
    if (!siteCode) {
      status.textContent = 'Введи адрес панели GoatCounter или её код, например demo из demo.goatcounter.com.';
      return;
    }
    if (!key || /^(github_pat_|gh[pousr]_)/i.test(key)) {
      status.textContent = 'Вставь ключ GoatCounter из меню профиля → API.';
      return;
    }
    loading = true;
    connect.disabled = true;
    status.textContent = 'Подключаю счётчик…';
    try {
      const values = await readStats(siteCode, key);
      let siteChanged;
      try {
        const existing = await config();
        siteChanged = existing.siteCode !== siteCode;
        if (siteChanged) {
          const blob = new Blob([JSON.stringify({ siteCode }) + '\n']);
          await writeContents(configPath, {
            branch: 'main', message: 'Подключить счётчик посещений',
            sha: existing.sha, content: await b64(blob)
          }, await gitBlobSha(blob));
        }
      } catch {
        throw new Error('GoatCounter принял ключ, но GitHub не сохранил подключение. Проверь ключ GitHub в админке.');
      }
      await window.AdminDevice.save(JSON.stringify({ siteCode, key }), 'analytics');
      renderStats(values);
      siteInput.value = siteCode;
      keyInput.value = '';
      settings.open = false;
      status.textContent = siteChanged ? 'Счётчик начнёт работать после обновления сайта.' : '';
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
