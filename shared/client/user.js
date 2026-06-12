export async function loadUser() {
  const res = await fetch('/api/me');
  if (!res.ok) return null;
  return res.json();
}

export function renderUserBadge(el, user) {
  while (el.firstChild) el.removeChild(el.firstChild);
  el.append(user.github_username);
  if (user.isAdmin) {
    const badge = document.createElement('span');
    badge.className = 'admin-badge';
    badge.textContent = 'admin';
    el.appendChild(badge);
  }
}
