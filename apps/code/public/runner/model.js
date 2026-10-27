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

// Java and C++ code must define a class / main function, so the editor starts
// those languages from a skeleton. The blank indented line is where the cursor goes.
export const TEMPLATES = {
  java: [
    'public class Main {',
    '  public static void main(String[] args) {',
    '    ',
    '  }',
    '}',
  ].join('\n'),
  cpp: [
    '#include <iostream>',
    '',
    'int main() {',
    '  ',
    '  return 0;',
    '}',
  ].join('\n'),
};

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

export class RunnerModel {
  async getMe() {
    const res = await fetch('/api/me');
    if (!res.ok) return null;
    return res.json();
  }

  async run(language, code, args = [], stdin = '') {
    const res = await fetch('/api/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ language, code, args, stdin }),
    });
    const data = await res.json();
    if (!res.ok) throw { status: res.status, ...data };
    return data;
  }
}
