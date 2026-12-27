import path from 'node:path';
import { hidden, ICON, makeLink } from './links.ts';

/**
 * Puts the Deskterity icon on the desktop. Run with `npm run shortcut`.
 * With `--test`, makes the one of the test version, next to the folder of the application.
 */
const root = path.join(import.meta.dirname, '..');
const isTest = process.argv.includes('--test');

if (process.platform !== 'win32') {
  console.log('This icon is only made on Windows. Start Deskterity with: npm run app');
} else {
  const entry = isTest ? path.join(root, 'live', 'run.ts') : path.join(root, 'server', 'index.ts');
  await makeLink({
    file: isTest ? path.join(root, '..', 'Deskterity test.lnk') : null,
    ...hidden(entry, '--window'),
    folder: root,
    icon: ICON,
  });
  console.log(
    isTest
      ? 'Deskterity test.lnk'
      : 'L’icône Deskterity est sur ton bureau. / The icon is on your desktop.',
  );
}
