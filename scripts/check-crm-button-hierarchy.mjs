/** Source guard for ordinary CRM actions. Status/provider/toggle controls must
 * declare their colour role explicitly; public sites, the demo's request page and
 * the pages a customer opens by the link to a quote or an invoice (no login, not the CRM's theme)
 * are not authenticated CRM workflows. The guided demo's scenes are CRM screens,
 * so they are held to the same rule. This scan is source coverage, not browser proof. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const publicSurfaces = [
  'src/components/marketing/', 'src/components/demo-center/demo-access-shell.tsx',
  'src/components/portal-chat-widget.tsx',
  'src/components/form-builder/public-form-widget.tsx',
  'src/components/cpq/quote-client-view.tsx',
  'src/components/procurement/supplier/supplier-offer.tsx',
  'src/components/procurement/supplier/supplier-order.tsx',
  'src/components/procurement/supplier/supplier-papers.tsx',
  'src/components/procurement/supplier/supplier-info.tsx',
  'src/components/procurement/supplier/asked-form.tsx',
  'src/components/procurement/supplier/auction-room.tsx',
  'src/components/procurement/supplier/kit.tsx',
  'src/components/procurement/supplier/tender-parts.tsx',
  'src/components/invoices/public/',
  // The page a customer opens by a link, with no account: «agent is on the way».
  'src/components/mtm/location-share-link-view.tsx',
  'src/components/ui/shimmer-button.tsx',
];
const basePrimary = /(?:["`\s])bg-primary(?=[\s"`])/;
const privateNeutral = /(?:["`\s])bg-foreground(?=[\s"`])/;
const customFill = /(?:["`\s])(?:bg-(?:orange|amber|blue|indigo|purple|violet|cyan|teal|emerald|green)-[4-9]\d\d(?=[\s"`])|bg-\[#[\da-fA-F]+\])/;
const selection = /filter|selected|activeTab|discountMode|clientMode|addMode|myTasksOnly|flowView|overdue|currentPage|startsAt|daysBeforeDeadline|\bview\b/i;
const roles = new Set(['status', 'provider', 'call', 'toggle']);

export function findButtonViolations(source, file = 'fixture.tsx') {
  if (publicSurfaces.some(prefix => file.startsWith(prefix))) return [];
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const problems = [];
  function visit(node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(sf);
      if (['Button', 'button', 'a', 'Link', 'Badge'].includes(tag)) {
        const attrs = Object.fromEntries(node.attributes.properties.filter(ts.isJsxAttribute).map(a => [a.name.getText(sf), a.initializer?.getText(sf) ?? 'true']));
        if (tag === 'Badge' && !attrs.onClick) return;
        const classes = attrs.className ?? '';
        const variant = attrs.variant ?? '"default"';
        const semantic = roles.has((attrs['data-crm-color-role'] ?? '').replaceAll('"', ''));
        const add = rule => problems.push({ file, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, rule });
        if (tag === 'Badge' && attrs.onClick && !semantic && variant.includes('"default"')) add('interactive-badge-uses-primary');
        if (tag === 'Button' && variant.startsWith('{') && variant.includes('"default"') && selection.test(variant) && !semantic) add('selection-uses-primary');
        if (tag !== 'Button' && basePrimary.test(classes) && !attrs['data-crm-button'] && !attrs['data-crm-tab'] && !attrs['data-crm-filter'] && !semantic) add('native-primary-without-shared-style');
        if (privateNeutral.test(classes) && !semantic) add('local-neutral-control-style');
        if (customFill.test(classes) && !semantic) add('local-action-colour');
        if (tag === 'Button' && /default|brand/.test(variant) && /(?:["`\s])text-white(?=[\s"`])/.test(classes) && !semantic && !/bg-(?:red|rose)-/.test(classes)) add('fixed-white-text-breaks-dark-primary');
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  return problems;
}

export function scanCrmButtons(root = process.cwd()) {
  const files = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const file = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(file);
      else if (file.endsWith('.tsx')) files.push(file);
    }
  }
  walk('src/app/(dashboard)'); walk('src/components');
  return { files: files.length, problems: files.flatMap(file => findButtonViolations(fs.readFileSync(path.join(root, file), 'utf8'), file)) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = scanCrmButtons();
  console.log(JSON.stringify(result, null, 2));
  if (result.problems.length) process.exitCode = 1;
}
