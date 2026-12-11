// Parses a pasted roster for "Add many people". Each line holds one or more
// GitHub usernames (separated by commas, semicolons, tabs or spaces) and at
// most one role name, which applies to the usernames on that line; lines
// without a role use the default role. '@alice' and github.com/alice links
// work too. A header row (e.g. "github_username,role") and blank lines are
// skipped. Usernames are checked against GitHub's rules here and again by
// the server.

const GITHUB_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
const HEADER_WORD = /^(github[_ -]?)?(username|user|login|handle)s?$|^(github|roles?|names?)$/i;

function cleanToken(token) {
  const link = token.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/?#]+)/i);
  return (link ? link[1] : token).replace(/^@/, '');
}

// roles: the known role names. Returns { people: [{ github_user, role }],
// problems: [{ line, text, error }] } with line numbers from 1.
export function parseRoster(text, { roles, defaultRole = null }) {
  const roleByLower = new Map(roles.map(r => [r.toLowerCase(), r]));
  const people = [];
  const problems = [];
  let sawContent = false;
  text.split(/\r\n?|\n/).forEach((raw, index) => {
    const tokens = raw.split(/[\s,;]+/).filter(Boolean).map(cleanToken).filter(Boolean);
    if (tokens.length === 0) return;
    const line = index + 1;
    if (!sawContent && tokens.every(t => HEADER_WORD.test(t))) {
      sawContent = true;
      return;
    }
    sawContent = true;
    const lineRoles = tokens.filter(t => roleByLower.has(t.toLowerCase()));
    if (lineRoles.length > 1) {
      problems.push({ line, text: raw.trim(), error: 'more than one role on this line' });
      return;
    }
    const role = lineRoles.length ? roleByLower.get(lineRoles[0].toLowerCase()) : defaultRole;
    const logins = tokens.filter(t => !roleByLower.has(t.toLowerCase()));
    if (logins.length === 0) {
      problems.push({ line, text: raw.trim(), error: 'no GitHub username on this line' });
      return;
    }
    for (const login of logins) {
      if (GITHUB_LOGIN.test(login)) people.push({ github_user: login, role });
      else problems.push({ line, text: login, error: 'not a valid GitHub username' });
    }
  });
  return { people, problems };
}
