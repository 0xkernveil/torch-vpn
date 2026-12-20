'use strict';
const $ = (query) => document.querySelector(query);
const root = $('#root'),
  modal = $('#modal'),
  api = window.torch;
const esc = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const shapes = {
  clipboard:
    'M9 5H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3 M9 3h6v4H9z M9 12h6 M9 16h4',
  file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z M14 2v6h6 M8 13h8 M8 17h5',
  power: 'M12 2v10 M6.5 5a9 9 0 1 0 11 0',
  right: 'M9 6l6 6-6 6',
  back: 'M15 6l-6 6 6 6',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  server: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M2 12h20M12 2q-9 10 0 20 9-10 0-20',
  apps: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  pc: 'M4 4h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V6q0-2 2-2 M8 21h8M12 18v3',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0 M16 16l5 5',
  refresh: 'M20 5v6h-6 M20 11a8 8 0 1 0-1 6',
  check: 'M5 12l5 5L20 7',
  plus: 'M4 12h16M12 4v16',
  folder: 'M2 7q0-2 2-2h6l2 2h8q2 0 2 2v9q0 2-2 2H4q-2 0-2-2z M2 10h20',
  path: 'M5 6l6 6-6 6 M12 18h7',
};
function icon(name, size = 20) {
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" class="${name}"><path d="${shapes[name]}"/></svg>`;
}
const flame =
  '<svg aria-hidden="true" width="21" height="23" viewBox="22 18 82 92" class="glyph" fill="currentColor"><path d="M66 21C75 46 37 51 57 74C52 56 92 52 81 30C114 61 95 104 61 106C78 95 76 81 75 78C70 90 58 92 52 104C23 92 25 61 46 43C44 51 44 55 46 58C49 40 63 36 66 21Z"/></svg>';
$('#brand').innerHTML = flame;
function flower() {
  const points = [];
  for (let i = 0; i < 360; i++) {
    const a = (i * Math.PI) / 180,
      r = 89 - 10 * Math.cos(8 * a);
    points.push((100 + r * Math.sin(a)).toFixed(2) + ',' + (100 - r * Math.cos(a)).toFixed(2));
  }
  return `<svg aria-hidden="true" class="flower" fill="currentColor" viewBox="0 0 200 200"><polygon points="${points.join(' ')}"/></svg>`;
}
const stamp = flower();
const art = (content, extra = '') =>
  `<div class="art ${extra}"><div class="symbol">${stamp}${content}</div></div>`;
const button = (action, text, svg = '', style = 'button') =>
  `<button class="${style}" data-action="${action}">${svg ? icon(svg, 19) : ''}${text}</button>`;
const step = (n) =>
  `<div class="eyebrow"><i class="lit"></i><i class="${n === 2 ? 'lit' : ''}"></i>Шаг ${n} из 2</div>`;
const cancel = button('cancel', 'Отмена', '', 'link');
let state,
  page,
  chosen,
  mode,
  catalog = [],
  filter,
  toastTimer,
  scanID = 0,
  scanning = false;
const icons = new Map();
const key = (p) => (state.platform === 'win32' ? p.toLowerCase() : p);
const active = () => state.phase !== 'off';
function toast(text) {
  clearTimeout(toastTimer);
  const el = modal.open ? $('.error') : $('#toast');
  el.textContent = text;
  el.hidden = !text;
  if (!modal.open) toastTimer = setTimeout(() => (el.hidden = true), 5500);
}
function showModal(title, body, controls) {
  $('#toast').hidden = true;
  modal.innerHTML = `<h2>${title}</h2>${body}<div class="error" role="alert"></div><div class="buttons">${controls}${cancel}</div>`;
  if (!modal.open) modal.showModal();
}
function closeModal() {
  modal.close();
  modal.replaceChildren();
}
function go() {
  if (!state.profile) welcome();
  else if (!state.configured) picker();
  else home();
}
function welcome() {
  page = 'welcome';
  root.innerHTML =
    art(flame) +
    `
    <div class="section">${step(1)}<h1>Добавьте VPN</h1>
    <p>Скопируйте ключ из AmneziaVPN или откройте файл WireGuard или AmneziaWG.</p></div>
    <div class="buttons">${button('clipboard', 'Вставить из буфера', 'clipboard', 'button primary')}
    ${button('file', 'Открыть файл .conf', 'file')}
    ${button('manual', 'Ввести вручную', '', 'link')}</div>`;
}
function profileMenu() {
  showModal(
    'Профиль VPN',
    `<p>${esc(state.profile.protocol)} · ${esc(state.profile.host)}:${state.profile.port}</p>`,
    button('clipboard', 'Вставить новый ключ', 'clipboard') +
      button('file', 'Открыть файл', 'file') +
      button('manual', 'Ввести вручную', 'path') +
      button('forget', 'Удалить профиль', '', 'button danger'),
  );
}
async function load(source, text) {
  const next = await api.importProfile(source, text);
  if (!next) return;
  state = next;
  closeModal();
  go();
}
const statuses = {
  off: ['VPN выключен', 'Обычное подключение к интернету', 'Подключить'],
  authorizing: ['Запрос доступа', 'Подтвердите запрос администратора', 'Отменить'],
  starting: ['Подключение', 'Создаём сетевой интерфейс…', 'Отменить'],
  checking: ['Проверка VPN', 'Проверяем доступ в интернет…', 'Отменить'],
  online: ['VPN подключён', '', 'Отключить'],
  stopping: ['Отключение', 'Восстанавливаем маршруты…', 'Подождите'],
};
function elapsed() {
  if (state?.phase !== 'online' || !$('#clock')) return;
  const seconds = Math.max(0, Math.floor((Date.now() - state.since) / 1000));
  $('#clock').textContent = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
}
setInterval(elapsed, 1000);
function speed(bytes) {
  const units = ['B/s', 'KiB/s', 'MiB/s', 'GiB/s', 'TiB/s'];
  let unit = 0;
  while (bytes >= 1024 && unit < units.length - 1) {
    bytes /= 1024;
    unit++;
  }
  return bytes.toFixed(unit === 0 || bytes >= 100 ? 0 : bytes >= 10 ? 1 : 2) + ' ' + units[unit];
}
function drawTraffic() {
  if (!$('#traffic')) return;
  const samples = state.traffic;
  const last = samples.at(-1);
  $('#download').textContent = last ? speed(last.down) : '—';
  $('#upload').textContent = last ? speed(last.up) : '—';
  const values = samples.map((s) => s.down + s.up);
  const max = Math.max(1, ...values);
  const start = (60 - values.length) * 4;
  const line = values
    .map((v, i) => (i ? 'L' : 'M') + (start + i * 4) + ' ' + (29 - (25 * v) / max).toFixed(1))
    .join(' ');
  $('#curve').setAttribute('d', line);
  $('#fill').setAttribute('d', line ? line + ' L236 30 H' + start + ' Z' : '');
  $('#tip').setAttribute('visibility', last ? 'visible' : 'hidden');
  $('#tip').setAttribute('cy', last ? 29 - (25 * values.at(-1)) / max : 29);
}
const trafficBar = `<div id="traffic" title="Трафик приложений через VPN · приём и отправка за последнюю минуту">
  <span aria-label="Приём"><b aria-hidden="true">↓</b><span id="download"></span></span>
  <svg aria-hidden="true" viewBox="-3 0 242 34" preserveAspectRatio="none">
    <defs><linearGradient id="fade" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".42"/><stop offset="1" stop-color="currentColor" stop-opacity=".04"/></linearGradient></defs>
    <path d="M0 29H236" stroke="#303035"/>
    <path id="fill" fill="url(#fade)"/>
    <path id="curve" stroke="currentColor" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
    <circle id="tip" cx="236" r="2.7" fill="currentColor"/>
  </svg>
  <span aria-label="Отправка"><b aria-hidden="true">↑</b><span id="upload"></span></span></div>`;
api.onTraffic((samples) => {
  if (state?.phase !== 'online') return;
  state = { ...state, traffic: samples };
  drawTraffic();
});
function home() {
  page = 'home';
  const [title, subtitle, action] = statuses[state.phase],
    all = state.mode === 'all';
  const row = (id, svg, label, detail) =>
    `<button class="row" data-action="${id}"><span class="tile">${icon(svg)}</span><span class="grow"><span class="label">${esc(label)}</span><span class="meta">${esc(detail)}</span></span>${icon('right', 17)}</button>`;
  const names =
    state.apps
      .slice(0, 2)
      .map((item) => item.name)
      .join(', ') + (state.apps.length > 2 ? ' и ещё ' + (state.apps.length - 2) : '');
  root.innerHTML = `
    <div class="art ${state.phase} ${active() && state.phase !== 'online' ? 'busy' : ''}">
    <button class="symbol connect" data-action="toggle" aria-label="${action}" ${state.phase === 'stopping' ? 'disabled' : ''}>${stamp}${icon('power')}</button>
    <button class="action" data-action="toggle" ${state.phase === 'stopping' ? 'disabled' : ''}>${action}</button></div>
    <div class="home" role="status"><h1>${title}</h1><p id="clock">${subtitle}</p></div>
    <div class="group">
      ${row('routes', all ? 'pc' : 'apps', all ? 'Всё через VPN' : 'Через VPN только выбранные', all ? 'Все приложения на компьютере' : names)}
      ${row('profile', 'server', state.profile.host, state.profile.protocol + ' · ' + state.profile.port)}
    </div>
    ${state.phase === 'online' ? trafficBar : ''}`;
  elapsed();
  drawTraffic();
}
async function scan() {
  const id = ++scanID;
  scanning = true;
  redrawList();
  try {
    const items = await api.apps();
    if (scanID === id) catalog = items;
  } catch (e) {
    toast(e.message);
  } finally {
    if (scanID === id) {
      scanning = false;
      redrawList();
    }
  }
}
function picker() {
  page = 'picker';
  mode = state.mode;
  chosen = new Map(state.apps.map((a) => [key(a.path), a]));
  filter = 'any';
  drawPicker();
  if (mode === 'selected') scan();
}
function drawPicker() {
  const all = mode === 'all';
  root.innerHTML = `
    <div class="top">${button(state.configured ? 'back' : 'profile', state.configured ? 'Назад' : 'Профиль', 'back', 'link')}${state.configured ? '' : step(2)}</div>
    <h1>Что пойдёт через VPN?</h1>
    <div class="switch">
      <button data-action="selected" aria-pressed="${!all}">Только выбранные</button>
      <button data-action="all" aria-pressed="${all}">Всё через VPN</button>
    </div>
    <p class="muted">${all ? 'VPN будет работать для всех приложений.' : 'Остальные приложения выйдут в интернет напрямую.'}</p>
    ${
      all
        ? art(icon('pc'), 'full')
        : `
      <div class="search">${icon('search', 18)}<input type="search" aria-label="Поиск" placeholder="Найти приложение или процесс" id="search" autocomplete="off" spellcheck="false">
      <button class="sq" data-action="refresh" title="Обновить список" aria-label="Обновить список">${icon('refresh', 17)}</button></div>
      <div class="toolbar">
        <button data-action="any">Все</button><button data-action="running">Запущены</button><button data-action="chosen">Выбраны</button>
        ${button('add', 'Добавить', 'plus', '')}</div>
      <div class="list"></div>`
    }
    <div class="foot"><button class="button primary" data-action="save"></button></div>`;
  $('#search')?.addEventListener('input', () => redrawList());
  redrawList();
}
const observer = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries)
    if (isIntersecting) {
      observer.unobserve(target);
      const path = target.dataset.path;
      if (!icons.has(path))
        icons.set(
          path,
          api.icon(path).catch(() => null),
        );
      icons.get(path).then((url) => {
        if (!url || !target.isConnected) return;
        const image = new Image();
        image.alt = '';
        image.src = url;
        target.replaceChildren(image);
      });
    }
});
function updateSave() {
  const save = $('[data-action=save]');
  save.disabled = mode === 'selected' && !chosen.size;
  save.innerHTML =
    (state.configured ? 'Сохранить' : 'Сохранить и подключить') +
    (mode === 'selected' ? `<span>${chosen.size}</span>` : '');
}
function redrawList(keep = false) {
  if (page !== 'picker') return;
  observer.disconnect();
  updateSave();
  if (mode === 'all') return;
  const list = $('.list'),
    query = $('#search').value.toLowerCase().trim();
  const scroll = keep ? list.scrollTop : 0;
  const items = new Map(catalog.map((a) => [key(a.path), a]));
  for (const [k, item] of chosen) if (!items.has(k)) items.set(k, item);
  const rows = [...items.values()].filter((item) => {
    if ((filter === 'running' && !item.running) || (filter === 'chosen' && !chosen.has(key(item.path))))
      return false;
    return !query || (item.name + ' ' + item.path).toLowerCase().includes(query);
  });
  document
    .querySelectorAll('.toolbar button')
    .forEach((el) => el.classList.toggle('active', el.dataset.action === filter));
  list.innerHTML =
    rows
      .map((item) => {
        const folder = item.kind === 'folder' && !/\.app$/i.test(item.path);
        return `<button class="row" title="${esc(item.path)}" aria-pressed="${chosen.has(key(item.path))}">
      <span class="appicon" data-path="${esc(item.path)}">${folder ? icon('folder') : esc(item.name.charAt(0))}</span>
      <span class="grow"><span class="label">${esc(item.name)}${item.running ? '<i class="running" title="Запущено"></i>' : ''}</span>
      <span class="meta">${folder ? 'Папка и подпапки · ' : ''}${esc(item.path)}</span></span>
      <span class="mark">${icon('check', 16)}</span></button>`;
      })
      .join('') ||
    `<p class="empty">${scanning ? 'Ищем приложения…' : filter === 'chosen' ? 'Выберите приложения в списке «Все».' : 'Ничего не найдено. Добавьте приложение по пути.'}</p>`;
  list.scrollTop = scroll;
  list.querySelectorAll('.row').forEach((el, i) => {
    const item = rows[i],
      k = key(item.path);
    observer.observe(el.querySelector('.appicon'));
    el.onclick = () => {
      if (chosen.has(k)) chosen.delete(k);
      else chosen.set(k, item);
      if (filter === 'chosen') redrawList(true);
      else {
        el.setAttribute('aria-pressed', String(chosen.has(k)));
        updateSave();
      }
    };
  });
}
async function add(type) {
  const item = await api.add(type, $('#path')?.value);
  if (!item) return;
  closeModal();
  catalog = [item, ...catalog.filter((a) => key(a.path) !== key(item.path))];
  chosen.set(key(item.path), item);
  filter = 'chosen';
  $('#search').value = '';
  redrawList();
}
async function handle(action) {
  if (['profile', 'routes'].includes(action) && active()) {
    return showModal(
      'Изменить настройки?',
      '<p>Для этого нужно отключить VPN. До следующего подключения трафик пойдёт напрямую.</p>',
      button('stop-' + action, 'Отключить и продолжить', '', 'button primary'),
    );
  }
  switch (action) {
    case 'stop-routes':
    case 'stop-profile':
      state = await api.toggle();
      closeModal();
      return handle(action.slice(5));
    case 'cancel':
      return closeModal();
    case 'clipboard':
    case 'file':
      return load(action);
    case 'manual':
      return showModal(
        'Вставьте конфигурацию',
        '<p>Ключ vpn:// или текст файла .conf</p><textarea id="config" spellcheck="false" rows="6" placeholder="vpn://…" autofocus></textarea>',
        button('parse', 'Продолжить', '', 'button primary'),
      );
    case 'parse':
      return load('text', $('#config').value);
    case 'profile':
      return profileMenu();
    case 'forget':
      return showModal(
        'Удалить профиль?',
        '<p>Ключ и список приложений будут удалены с этого компьютера.</p>',
        button('remove', 'Удалить', '', 'button danger'),
      );
    case 'remove':
      state = await api.remove();
      closeModal();
      return go();
    case 'back':
      return home();
    case 'routes':
      return picker();
    case 'all':
    case 'selected':
      mode = action;
      drawPicker();
      if (mode === 'selected' && !catalog.length) scan();
      return;
    case 'refresh':
      return scan();
    case 'any':
    case 'chosen':
    case 'running':
      filter = action;
      return redrawList();
    case 'add':
      return showModal(
        'Добавить в VPN',
        '<p>Правило для папки охватит все программы внутри неё, включая подпапки.</p>',
        button('app', 'Выбрать приложение', 'apps') +
          button('folder', 'Выбрать папку', 'folder') +
          button('path', 'Ввести путь', 'path'),
      );
    case 'path':
      return showModal(
        'Путь на компьютере',
        '<p>Укажите полный путь к папке или программе.</p><input id="path" spellcheck="false" autofocus>',
        button('manualPath', 'Добавить', '', 'button primary'),
      );
    case 'app':
    case 'folder':
    case 'manualPath':
      return add(action === 'manualPath' ? 'path' : action);
    case 'save': {
      const first = !state.configured;
      state = await api.configure(
        mode,
        [...chosen.values()].map((item) => item.path),
      );
      home();
      if (first) state = await api.toggle();
      return;
    }
    case 'toggle':
      state = await api.toggle();
      return;
  }
}
document.addEventListener('click', async (event) => {
  const el = event.target.closest('button[data-action]');
  if (!el || el.disabled) return;
  toast('');
  el.disabled = true;
  try {
    await handle(el.dataset.action);
  } catch (e) {
    toast(e.message);
  } finally {
    if (el.isConnected) el.disabled = false;
  }
});
modal.addEventListener('close', () => {
  if (!modal.open) modal.replaceChildren();
});
$('#toast').onclick = () => toast('');
api.onStatus((next) => {
  const changed = next.phase !== state.phase;
  state = next;
  if (page === 'home' && changed) home();
  if (state.message) toast(state.message);
});
api
  .state()
  .then((data) => {
    state = data;
    document.body.classList.add(data.platform);
    go();
    if (data.message) toast(data.message);
  })
  .catch(() => toast('Ошибка загрузки. Перезапустите Torch VPN.'));
