import type { GitRemote, GitVersion } from '../shared/protocol.ts';

/** One file that is not as in the last version. Its path starts at the root of the repository. */
export interface Entry {
  path: string;
  kind: 'added' | 'changed' | 'removed';
  /** Git does not follow it yet. */
  isUnknown: boolean;
  /** What is on the disk is not what Git was told to keep. */
  isLoose: boolean;
  /** The two letters of a file that two branches changed. */
  clash: string | null;
}

export interface Status {
  /** Null before the first version. */
  head: string | null;
  /** Null when no branch is followed. */
  branch: string | null;
  ahead: number;
  behind: number;
  entries: Entry[];
}

/** Reads `git status --porcelain=v2 --branch -z`. */
export function readStatus(text: string): Status {
  const status: Status = { head: null, branch: null, ahead: 0, behind: 0, entries: [] };
  const entries = new Map<string, Entry>();
  const parts = text.split('\0');
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index] ?? '';
    const words = part.split(' ');
    switch (words[0]) {
      case '#': {
        const [, name, value = '', other = ''] = words;
        if (name === 'branch.oid' && value !== '(initial)') status.head = value;
        if (name === 'branch.head' && value !== '(detached)') status.branch = value;
        if (name === 'branch.ab') {
          status.ahead = Math.abs(Number(value));
          status.behind = Math.abs(Number(other));
        }
        break;
      }
      case '1':
      case '2': {
        const isRename = words[0] === '2';
        const [, letters = '..'] = words;
        const path = words.slice(isRename ? 9 : 8).join(' ');
        // Its former name follows. It is only asked for without this, but a setting may insist.
        if (isRename) index += 1;
        const [kept, disk] = letters;
        // Added, then deleted before it was ever saved.
        if (kept === 'A' && disk === 'D') break;
        const kind = kept === 'D' || disk === 'D' ? 'removed' : kept === 'A' ? 'added' : 'changed';
        entries.set(path, { path, kind, isUnknown: false, isLoose: disk !== '.', clash: null });
        break;
      }
      case 'u': {
        const path = words.slice(10).join(' ');
        const clash = words[1] ?? 'UU';
        entries.set(path, { path, kind: 'changed', isUnknown: false, isLoose: true, clash });
        break;
      }
      case '?': {
        const path = part.slice(2);
        // Another repository inside this one: it keeps its own versions.
        if (path.endsWith('/')) break;
        const isBack = entries.get(path)?.kind === 'removed';
        const kind = isBack ? 'changed' : 'added';
        entries.set(path, { path, kind, isUnknown: !isBack, isLoose: true, clash: null });
        break;
      }
    }
  }
  status.entries = [...entries.values()];
  return status;
}

/** How many lines came and went in each file, from `git diff --numstat -z`. */
export function readCounts(text: string): Map<string, { added: number; removed: number }> {
  const counts = new Map<string, { added: number; removed: number }>();
  for (const line of text.split('\0')) {
    const [added, removed, ...name] = line.split('\t');
    if (name.length === 0) continue;
    counts.set(name.join('\t'), { added: Number(added) || 0, removed: Number(removed) || 0 });
  }
  return counts;
}

export const LOG_FORMAT = '%H%x1f%P%x1f%an%x1f%at%x1f%B%x1e';

export function readLog(text: string, unsent: Set<string>): GitVersion[] {
  return text
    .split('\x1e')
    .map((one) => one.trimStart().split('\x1f'))
    .filter((parts) => parts.length === 5)
    .map(([id = '', parents = '', author = '', at = '', said = '']) => {
      const [title = '', ...more] = said.trim().split(/\r?\n/);
      return {
        id,
        title,
        text: more.join('\n').trim(),
        author,
        at: Number(at) * 1000,
        isSent: !unsent.has(id),
        isJoin: parents.includes(' '),
      };
    });
}

export interface Branch {
  name: string;
  /** Where it goes and comes from, when it has such a place. */
  remote: string | null;
  /** Its name there. */
  remoteName: string | null;
  /** The project, or one of its copies, is on it. */
  isOpen: boolean;
}

export const REF_FORMAT =
  '%(refname)%1f%(symref)%1f%(upstream:remotename)%1f%(upstream:remoteref)%1f%(upstream:track)%1f%(worktreepath)';

export interface Branches {
  /** Those of this computer, the latest first. */
  here: Branch[];
  /** The names that only exist elsewhere. */
  elsewhere: string[];
  /** The one where everything comes together. */
  main: string | null;
}

export function readBranches(text: string): Branches {
  const here: Branch[] = [];
  const there = new Set<string>();
  let main: string | null = null;
  for (const line of text.split('\n')) {
    const [ref = '', symref = '', remote = '', remoteRef = '', track = '', open = ''] =
      line.split('\x1f');
    if (ref.startsWith('refs/heads/')) {
      const isGone = remote === '' || track === '[gone]';
      here.push({
        name: ref.slice('refs/heads/'.length),
        remote: isGone ? null : remote,
        remoteName: isGone ? null : remoteRef.replace(/^refs\/heads\//, ''),
        isOpen: open !== '',
      });
      continue;
    }
    const [, name = ''] = /^refs\/remotes\/[^/]+\/(.+)$/.exec(ref) ?? [];
    if (name === 'HEAD') main = symref.replace(/^refs\/remotes\/[^/]+\//, '') || null;
    else if (name !== '') there.add(name);
  }
  const names = here.map(({ name }) => name);
  return {
    here,
    elsewhere: [...there].filter((name) => !names.includes(name)),
    main: main ?? ['main', 'master'].find((name) => names.includes(name)) ?? null,
  };
}

const HOSTS: Record<string, string> = {
  'github.com': 'GitHub',
  'gitlab.com': 'GitLab',
  'bitbucket.org': 'Bitbucket',
  'codeberg.org': 'Codeberg',
};

/** The forms of an address: `https://…`, `ssh://…` and `git@host:owner/name`. */
const WEB = /^https?:\/\/(?:[^/@]*@)?([a-z0-9.-]+(?::\d+)?)\/([\w.~/-]+?)(?:\.git)?\/?$/i;
const SSH = /^ssh:\/\/(?:[^/@]*@)?([a-z0-9.-]+)(?::\d+)?\/([\w.~/-]+?)(?:\.git)?\/?$/i;
const SHORT = /^[\w.-]+@([a-z0-9.-]+):([\w.~/-]+?)(?:\.git)?\/?$/i;

/** What a page may show of an address: a password inside never leaves. */
export function readRemote(name: string, address: string): GitRemote {
  const [, host = '', path = ''] =
    WEB.exec(address) ?? SSH.exec(address) ?? SHORT.exec(address) ?? [];
  if (host === '') return { name, address: withoutPassword(address), host: null, page: null };
  return {
    name,
    address: withoutPassword(address),
    host: HOSTS[host.toLowerCase()] ?? host,
    page: `https://${host.toLowerCase()}/${path}`,
  };
}

const withoutPassword = (address: string): string =>
  address.replace(/^([a-z+]+:\/\/)[^/@]*@/i, '$1');

/** An address that the person gives. A path or a command is refused. */
export const isAddress = (text: string): boolean =>
  !/^https?:\/\/[^/]*:[^/]*@/i.test(text) &&
  (WEB.test(text) || SSH.test(text) || SHORT.test(text)) &&
  !text.includes('..');

/** The page of the site where the person proposes the work of a branch to the others. */
export function proposalPage(remote: GitRemote, branch: string, main: string): string | null {
  const { page, host } = remote;
  if (page === null || branch === main) return null;
  const [from, to] = [branch, main].map((name) => encodeURIComponent(name));
  if (host === 'GitHub') return `${page}/compare/${to}...${from}?expand=1`;
  if (host === 'Codeberg') return `${page}/compare/${to}...${from}`;
  if (host === 'Bitbucket') return `${page}/pull-requests/new?source=${from}`;
  if (host?.toLowerCase().includes('gitlab'))
    return `${page}/-/merge_requests/new?merge_request%5Bsource_branch%5D=${from}`;
  return null;
}

/** Names of files that usually hold keys and passwords. */
const SECRET_NAME =
  /(?:^|\/)(?:\.env(?:\.(?!example|sample|template|dist)[\w.-]+)?|[^/]+\.(?:pem|key|pfx|p12|jks|keystore|kdbx)|id_(?:rsa|dsa|ecdsa|ed25519)|\.netrc|\.npmrc|\.pypirc|credentials(?:\.json)?|client_secret[^/]*\.json|service-?account[^/]*\.json)$/i;
export const isSecretName = (path: string): boolean => SECRET_NAME.test(path);

/** The keys of known services. It is also given to Git: only what both understand is used. */
export const KEYS = [
  '-----BEGIN [A-Z ]*PRIVATE KEY-----',
  'gh[pousr]_[A-Za-z0-9]{30,}',
  'github_pat_[A-Za-z0-9_]{30,}',
  'glpat-[A-Za-z0-9_-]{20,}',
  'sk-(ant|proj|svcacct)-[A-Za-z0-9_-]{20,}',
  '(^|[^A-Za-z0-9])sk-[A-Za-z0-9]{32,}',
  'AIza[A-Za-z0-9_-]{35}',
  'AKIA[A-Z0-9]{16}',
  'xox[abprs]-[A-Za-z0-9-]{10,}',
  '[rs]k_live_[A-Za-z0-9]{20,}',
  'hf_[A-Za-z0-9]{30,}',
].join('|');
const KEY = new RegExp(KEYS, 'm');
export const holdsKey = (text: string): boolean => KEY.test(text);
