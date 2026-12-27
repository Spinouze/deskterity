import os from 'node:os';
import path from 'node:path';

/** The test version has its own data and its own port, next to the installed one. */
export const HOME = process.env.DESKTERITY_TEST_HOME ?? path.join(os.homedir(), '.deskterity-test');
export const VERSIONS = path.join(HOME, 'versions');
/** The name of the newest version, written once all its files are there. */
export const LATEST = path.join(VERSIONS, 'latest.txt');
export const PORT = Number(process.env.DESKTERITY_TEST_PORT ?? 4327);
