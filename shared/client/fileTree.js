import { escapeHtml } from './testResults.js';

// Nested <details> file tree for the { name, path, type, children } nodes
// built by shared/server/repoFiles.mjs. Callers add per-node markup (points
// controls, edit markers) through fileExtra/dirExtra, which return HTML.
export function renderFileTree(nodes, { fileExtra = () => '', dirExtra = () => '' } = {}) {
  return nodes.map(node => {
    if (node.type === 'dir') {
      return `<li><details class="tree-dir">
        <summary>${escapeHtml(node.name)}${dirExtra(node)}</summary>
        <ul>${renderFileTree(node.children ?? [], { fileExtra, dirExtra })}</ul>
      </details></li>`;
    }
    return `<li class="tree-file-item"><span class="tree-file-name" data-path="${escapeHtml(node.path)}">${escapeHtml(node.name)}</span>${fileExtra(node)}</li>`;
  }).join('');
}

// Opening a directory that holds only one subdirectory chain opens the first
// subdirectory too, so deep Java package paths take one click.
export function autoExpandDir(details) {
  const ul = details.querySelector(':scope > ul');
  if (!ul) return;
  if (ul.querySelector(':scope > li > .tree-file-name')) return;
  const firstSubDir = ul.querySelector(':scope > li > details.tree-dir');
  if (firstSubDir) firstSubDir.open = true;
}
