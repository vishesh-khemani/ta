export const LANGUAGES = [
  { value: 'java',       label: 'Java' },
  { value: 'javascript', label: 'JavaScript' },
  { value: 'typescript', label: 'TypeScript' },
  { value: 'python',     label: 'Python' },
  { value: 'cpp',        label: 'C++' },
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

export function applyUrlParams(params, view) {
  const lang = params.get('lang');
  let langApplied = false;
  if (lang && LANGUAGES.some(l => l.value === lang)) {
    view.setLanguage(lang);
    langApplied = true;
  }
  const code = params.get('code');
  if (code) {
    view.setCode(code);
  }
  return langApplied && !!code;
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
