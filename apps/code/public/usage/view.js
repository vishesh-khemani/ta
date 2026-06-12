import { renderUserBadge } from '/user.js';

export class UsageView {
  constructor() {
    this._badge         = document.getElementById('user-badge');
    this._form          = document.getElementById('stats-form');
    this._queryBtn      = document.getElementById('query-btn');
    this._resultsPanel  = document.getElementById('results-panel');
    this._filterSummary = document.getElementById('filter-summary');
    this._tableWrap     = document.getElementById('stats-table-wrap');
    this._errorMsg      = document.getElementById('error-msg');
  }

  setUser(user) {
    renderUserBadge(this._badge, user);
    this._badge.classList.remove('hidden');
  }

  onQuery(fn) {
    this._form.addEventListener('submit', e => {
      e.preventDefault();
      const data = new FormData(this._form);
      fn({
        from_date: data.get('from_date') || undefined,
        to_date:   data.get('to_date')   || undefined,
        from_time: data.get('from_time') || undefined,
        to_time:   data.get('to_time')   || undefined,
      });
    });
  }

  setLoading(loading) {
    this._queryBtn.disabled    = loading;
    this._queryBtn.textContent = loading ? 'Loading…' : 'Query';
  }

  showError(msg) {
    this._resultsPanel.classList.add('hidden');
    this._errorMsg.textContent = msg;
    this._errorMsg.classList.remove('hidden');
  }

  clearError() {
    this._errorMsg.classList.add('hidden');
    this._errorMsg.textContent = '';
  }

  showResults(stats, filters) {
    this.clearError();
    this._resultsPanel.classList.remove('hidden');

    const labels = {
      from_date: 'from',
      to_date:   'to',
      from_time: 'from time',
      to_time:   'to time',
    };
    const chips = Object.entries(filters)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => `<span class="filter-chip">${labels[k]}: ${v}</span>`)
      .join('');

    if (chips) {
      this._filterSummary.innerHTML = chips;
      this._filterSummary.classList.remove('hidden');
    } else {
      this._filterSummary.classList.add('hidden');
    }

    this._tableWrap.innerHTML = '';

    if (stats.length === 0) {
      const p = document.createElement('p');
      p.className   = 'muted-note';
      p.textContent = 'No data for the selected range.';
      this._tableWrap.append(p);
      return;
    }

    const table = document.createElement('table');
    table.className = 'stats-table';
    table.innerHTML = `
      <thead>
        <tr>
          <th>Username</th>
          <th class="num-col">Runs</th>
          <th>By language</th>
        </tr>
      </thead>
    `;
    const tbody = document.createElement('tbody');
    for (const row of stats) {
      const langBreakdown = Object.entries(row.byLanguage ?? {})
        .sort((a, b) => b[1] - a[1])
        .map(([lang, n]) => `<span class="lang-chip">${escapeHtml(lang)}: ${n}</span>`)
        .join('');
      const tr = document.createElement('tr');
      tr.innerHTML = `<td>${escapeHtml(row.username ?? '—')}</td><td class="num-col">${row.runs}</td><td class="lang-col">${langBreakdown}</td>`;
      tbody.append(tr);
    }
    table.append(tbody);
    this._tableWrap.append(table);
  }
}

function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
