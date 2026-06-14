async function init() {
  const [meRes, appsRes] = await Promise.all([fetch('/api/me'), fetch('/api/apps')]);
  if (!meRes.ok) return;
  const me = await meRes.json();
  const apps = appsRes.ok ? await appsRes.json() : [];

  document.getElementById('user-info').innerHTML =
    `<span class="user-badge">${me.github_username}</span>` +
    (me.isAdmin ? ' <span class="admin-badge">admin</span>' : '');

  const visible = apps.filter(app => !app.adminOnly || me.isAdmin);
  const grid = document.getElementById('app-grid');

  if (visible.length === 0) {
    grid.innerHTML = '<p class="empty-msg">No apps available.</p>';
    return;
  }

  for (const app of visible) {
    const card = document.createElement('a');
    card.href = app.url;
    card.className = 'app-card' + (app.adminOnly ? ' admin-only' : '');
    card.innerHTML =
      `<div class="app-card-name">${app.name}</div>` +
      `<div class="app-card-desc">${app.description}</div>` +
      (app.adminOnly ? '<span class="admin-badge">admin</span>' : '');
    grid.appendChild(card);
  }
}

init();
