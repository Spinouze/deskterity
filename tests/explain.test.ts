import { describe, expect, it } from 'vitest';
import { explain, leavesProject, type Purpose } from '../web/explain.ts';

const first = (command: string): Purpose | undefined => explain(command).purposes[0];

describe('what a command is for', () => {
  it.each<[string, Purpose]>([
    ['ls -la src', 'look'],
    ['Get-ChildItem -Recurse -File | Select-Object -First 20 FullName', 'look'],
    [
      'foreach ($f in Get-ChildItem -File) { (Get-Content $f | Measure-Object -Line).Lines }',
      'look',
    ],
    ['if ((Get-ChildItem).Count -gt 5) { echo "many" }', 'look'],
    ['git log --oneline -5', 'history'],
    ['git -C "D:\\a b" status --short', 'history'],
    ['rg "remove-item" src', 'search'],
    ['npm run build', 'build'],
    ['npx tsc --noEmit', 'test'],
    ['npm test -- --run', 'test'],
    ['npm install three', 'install'],
    ['cd web && npm run dev', 'start'],
    ['python -m http.server 8000', 'start'],
    ['node --version', 'version'],
    ['git push origin main', 'send'],
    ['git add . && git commit -m "remove everything"', 'save'],
    ['mkdir -p src/pages', 'write'],
    ['echo "hello" > notes.txt', 'write'],
    ['mv a.txt b.txt', 'move'],
    ['curl -sL https://example.com/a.zip -o a.zip', 'download'],
    ['curl -X POST https://example.com -d a=1', 'send'],
    ['taskkill /PID 12', 'stop'],
    ['Remove-Item dist', 'delete'],
    ['git reset --hard HEAD~1', 'discard'],
    ['git reset HEAD~1', 'branch'],
    ['git stash', 'save'],
    ['git stash drop', 'discard'],
    ['git stash clear', 'discard'],
    ['git restore .', 'discard'],
    ['git restore --staged a.txt', 'save'],
    ['git restore --staged --worktree a.txt', 'discard'],
    ['git checkout -- .', 'discard'],
    ['git checkout .', 'discard'],
    ['git checkout src/a.ts', 'discard'],
    ['git checkout -f main', 'discard'],
    ['git checkout main', 'branch'],
    ['git switch -c new-page', 'branch'],
    ['git clean -fd', 'delete'],
    ['git push --force', 'discard'],
    ['git push origin --delete old', 'discard'],
    ['git branch -D old', 'discard'],
    ['find . -name "*.log" -delete', 'delete'],
  ])('%s', (command, purpose) => {
    expect(first(command)).toBe(purpose);
  });

  it('says that a program may do anything', () => {
    for (const command of ['node make.js', '& "C:\\Program Files\\nodejs\\node.exe" make.js'])
      expect(explain(command)).toEqual({ purposes: ['program'], isClear: false });
  });

  it('tells the riskiest part first', () => {
    expect(explain('npm run build && rm old.txt && git push').purposes).toEqual([
      'delete',
      'send',
      'build',
    ]);
  });

  it('never lets a known part hide an unknown one', () => {
    expect(explain('ls; strange-program --all')).toEqual({ purposes: [], isClear: false });
    expect(explain('rm a.txt; strange-program')).toEqual({ purposes: ['delete'], isClear: false });
  });

  it('sees what a harmless command starts', () => {
    const isHidden = (command: string): boolean => {
      const { purposes, isClear } = explain(command);
      return isClear && !['delete', 'send', 'install'].includes(purposes[0] ?? '');
    };
    const tricky = [
      'find . -type f | xargs rm -f',
      'find . -name "*.js" | xargs -n 1 -I {} rm {}',
      'ls | xargs strange',
      'ls "$(rm -rf src .git)"',
      'ls "$(strange)"',
      'ls "`rm -rf src`"',
      'ls `rm -rf src`',
      'awk "BEGIN{system(1)}"',
      `awk '{ print | "sh" }' a.txt`,
      'git config --global core.sshCommand strange',
      'git config --unset core.hooksPath',
      'git -c core.pager=strange log',
      'git --exec-path=. status',
      'find . -fprint a.txt',
    ];
    expect(tricky.filter(isHidden)).toEqual([]);
  });

  it('still explains what is really harmless', () => {
    const plain = [
      'ls | xargs wc -l',
      `awk '{ print $1 }' a.txt`,
      'git config --get user.name',
      'git config user.name',
      'git -c user.name="Codex" commit -m "a"',
      'git -C "D:/a b" log',
      'echo "one`ntwo`nthree" | sort; ls',
      'git switch -c new',
    ];
    expect(plain.filter((one) => !explain(one).isClear)).toEqual([]);
  });

  it('does not trust a program between quotes', () => {
    expect(explain('ls; & "tools\\strange"').isClear).toBe(false);
    expect(explain('ls; "./strange" now').isClear).toBe(false);
  });

  it('does not take the words between quotes for commands', () => {
    expect(explain('grep -n "a; rm b" notes.md').purposes).toEqual(['search']);
    expect(explain("git commit -m @'\nrm it\n'@").purposes).toEqual(['save']);
  });

  it('does not take a message that is thrown away for a file', () => {
    expect(explain('ls missing 2>/dev/null').purposes).toEqual(['look']);
    expect(explain('git status 2>&1').purposes).toEqual(['history']);
    expect(explain('Get-Content a.txt 2>$null').purposes).toEqual(['look']);
  });
});

describe('a command that leaves the project', () => {
  const folder = 'D:\\Work\\My site';
  it.each([
    ['Remove-Item C:\\Users\\me\\old.txt', true],
    ['cat ~/notes.txt', true],
    ['ls $env:USERPROFILE', true],
    ['cat "D:\\Work\\My site\\index.html"', false],
    ['cat D:/Work/My site/index.html', false],
    ['npm test', false],
    ['& "C:\\Program Files\\nodejs\\node.exe" a.js', false],
  ])('%s: %s', (command, expected) => {
    expect(leavesProject(command, folder)).toBe(expected);
  });
});
