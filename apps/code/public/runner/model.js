export const LANGUAGES = [
  { value: 'java',       label: 'Java' },
  { value: 'javascript', label: 'JavaScript' },
  { value: 'typescript', label: 'TypeScript' },
  { value: 'python',     label: 'Python' },
  { value: 'cpp',        label: 'C++' },
  { value: 'c',          label: 'C' },
  { value: 'rust',       label: 'Rust' },
  { value: 'swift',      label: 'Swift' },
  { value: 'ruby',       label: 'Ruby' },
  { value: 'perl',       label: 'Perl' },
  { value: 'php',        label: 'PHP' },
  { value: 'lua',        label: 'Lua' },
  { value: 'scheme',     label: 'Scheme' },
  { value: 'toyscript', label: 'ToyScript' },
  { value: 'mips',      label: 'MIPS' },
  { value: 'legv8',     label: 'LEGv8' },
  { value: 'armcortexm', label: 'ARM Cortex-M (QEMU)' },
];

// The languages non-admins may run; the server enforces the same list.
const PUBLIC_LANGUAGES = new Set(['c', 'cpp', 'java', 'python']);

export function languagesFor(user) {
  return user?.isAdmin ? LANGUAGES : LANGUAGES.filter(l => PUBLIC_LANGUAGES.has(l.value));
}

export function applyUrlParams(params, view, languages = LANGUAGES) {
  const lang = params.get('lang');
  let langApplied = false;
  if (lang && languages.some(l => l.value === lang)) {
    view.setLanguage(lang);
    langApplied = true;
  }
  const code = params.get('code');
  if (code) {
    view.setCode(code);
  }
  const sources = parseSources(params.get('sources'));
  if (sources.length) {
    view.setSources(sources);
  }
  return langApplied && !!code;
}

const MAX_SOURCES = 10;

// ?sources= is a JSON array of { name, content } extra source files (Java and
// C++ tabs). Malformed JSON gives no sources; entries without a string name
// and content are skipped, and at most MAX_SOURCES are kept.
export function parseSources(raw) {
  if (!raw) return [];
  let list;
  try {
    list = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  return list
    .filter(s => s && typeof s.name === 'string' && s.name.trim() && typeof s.content === 'string')
    .slice(0, MAX_SOURCES)
    .map(s => ({ name: s.name.trim(), content: s.content }));
}

// Set when the poll page opens the playground (?sync=<token>&syncOrigin=<origin>):
// edits are posted back to that page while the language still matches ?lang=.
export function getSyncTarget(params) {
  const token = params.get('sync');
  const origin = params.get('syncOrigin');
  if (!token || !origin) return null;
  try {
    if (new URL(origin).origin !== origin) return null;
  } catch {
    return null;
  }
  return { token, origin, language: params.get('lang') };
}

export class RunnerModel {
  async getMe() {
    const res = await fetch('/api/me');
    if (!res.ok) return null;
    return res.json();
  }

  async run(language, code, args = [], stdin = '', files = [], sources = []) {
    const res = await fetch('/api/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ language, code, args, stdin, files, sources }),
    });
    const data = await res.json();
    if (!res.ok) throw { status: res.status, ...data };
    return data;
  }
}
