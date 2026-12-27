import { describe, expect, it } from 'vitest';
import { onlyReads, type Shell } from '../server/only-reads.ts';

const FOLDER = process.platform === 'win32' ? 'D:\\Work\\game' : '/work/game';
const inside = (file: string): string =>
  process.platform === 'win32' ? `${FOLDER}\\${file}` : `${FOLDER}/${file}`;
const check = (shell: Shell, commands: string[], expected: boolean): void => {
  for (const command of commands) expect(onlyReads(command, shell, FOLDER), command).toBe(expected);
};

describe('a PowerShell command that only looks', () => {
  it('is recognised, even when it is long', () => {
    check(
      'powershell',
      [
        'git status',
        'Get-ChildItem -Recurse -File | Select-Object -First 20 FullName, Length',
        "Get-Content 'project.godot' -TotalCount 40",
        'git log --oneline -n 20 2>$null; git diff --stat',
        'git --version; node -v',
        `$proj = '${inside('MyGame')}';

Write-Output '=== GIT DETAILS IN MyGame ===';
git -C $proj status;
Write-Output '--- git diff --stat ---';
git -C $proj diff --stat;
Write-Output '--- git log main vs HEAD ---';
git -C $proj log --oneline --decorate -n 20;`,
        `$proj = '${inside('MyGame')}';
Write-Output '=== ACCURATE TODO / FIXME / HACK / XXX / @@ IN .gd, .gdshader, .py ===';
$codeFiles = @('scripts','zones','shaders','tests') | ForEach-Object {
    Get-ChildItem -LiteralPath (Join-Path $proj $_) -Recurse -File | Where-Object { $_.Extension -in '.gd','.py' }
}
$codeFiles | Select-String -Pattern '\\b(TODO|FIXME)\\b' | ForEach-Object { "$($_.Filename):$($_.LineNumber) $($_.Line.Trim())" }`,
        `# Sizes
Get-ChildItem scripts -File | ForEach-Object { [PSCustomObject]@{ Name = $_.Name; Lines = (Get-Content $_.FullName).Count; KB = [math]::Round($_.Length/1KB, 1) } } | Sort-Object Lines -Descending | Format-Table -AutoSize`,
        `foreach ($dir in Get-ChildItem -Directory) { if ($dir.Name -notlike '.*') { $n = (Get-ChildItem $dir.FullName -Recurse -File -ErrorAction SilentlyContinue | Measure-Object).Count; Write-Output "$($dir.Name): $n" } else { continue } }`,
        `Get-ChildItem | Group-Object Extension | Select-Object Count, @{N='Ext';E={$_.Name}} | Out-String -Width 200`,
        `Get-Content "$PWD\\readme.md" | Select-Object -First 5`,
      ],
      true,
    );
  });

  it('is not confused with one that changes something', () => {
    check(
      'powershell',
      [
        'Remove-Item a.txt',
        'git status; Remove-Item a.txt',
        'Get-ChildItem | Remove-Item',
        'Get-ChildItem | ForEach-Object Delete',
        'Get-ChildItem | % { $_.Delete() }',
        'Get-ChildItem | ForEach-Object { $_.IsReadOnly = $false }',
        'Get-ChildItem | ForEach-Object -MemberName Delete',
        'Get-ChildItem | ForEach-Object $action',
        'if ($true) { 1 } Remove-Item a.txt',
        '"$(Remove-Item a.txt)"',
        'Write-Output "a" > a.txt',
        'Get-Content a.txt | Out-File b.txt',
        'Get-Content a.txt | Set-Content b.txt',
        "& 'Remove-Item' a.txt",
        '. .\\script.ps1',
        '.\\script.ps1',
        "[System.IO.File]::Delete('a.txt')",
        "[IO.File]::WriteAllText('a.txt', '')",
        'Invoke-Expression $x',
        'iex (Get-Content a.txt)',
        "$PSDefaultParameterValues = @{ 'ForEach-Object:MemberName' = 'Delete' }",
        '$ExecutionContext.InvokeCommand.InvokeScript($x)',
        'function git { Remove-Item a.txt }; git status',
        'Set-Alias git Remove-Item; git a.txt',
        "Write-Output 'l’état'; Remove-Item a.txt",
        "Write-Output 'a‘; Remove-Item a.txt; ‘'",
        'Write-Output a`; Remove-Item b',
        '{ Get-Date }.Invoke()',
        'npm install',
        'node script.js',
        'curl https://example.com',
        'Get-ChildItem | Select-Object @{N=1;E={Remove-Item $_}}',
        '@params',
        'Get-Content a.txt -Wait',
        '',
      ],
      false,
    );
  });

  it('stays in the project', () => {
    check(
      'powershell',
      [
        "Get-Content 'C:\\Users\\me\\.ssh\\id_rsa'",
        'Get-Content C:\\secret.txt',
        `Get-Content '${FOLDER}\\..\\other\\secret.txt'`,
        `Get-Content '${FOLDER}-secret\\a.txt'`,
        'Get-Content ..\\secret.txt',
        'Set-Location ..; Get-Content secret.txt',
        'Get-Content ~\\secret.txt',
        'Get-Content $HOME\\secret.txt',
        'Get-Content "$HOME\\secret.txt"',
        'Get-Content $env:APPDATA\\secret.txt',
        'Get-Content "$env:APPDATA\\secret.txt"',
        'Get-ChildItem env:',
        "Get-Content 'env:SECRET'",
        'Get-ChildItem HKCU:\\Software',
        "Get-Content '\\\\server\\share\\a.txt'",
        "Get-Content '//server/share/a.txt'",
        "Get-Content '\\Users\\me\\secret.txt'",
        "Get-Content ('C' + ':' + '\\Users\\me\\secret.txt')",
        '$a = \'C\'; Get-Content "${a}:\\secret.txt"',
        '$a = \'C\'; Get-Content "$a`:\\secret.txt"',
        "$p = 'Cx' -replace 'x', 'y'; Get-Content $p",
        "Get-Content ('{0}/{1}' -f 'a', 'b')",
        'git -C C:\\other status',
        "git -C 'D:\\Other' status",
      ],
      false,
    );
  });
});

describe('a command that leaves the project first', () => {
  it('is not free in Bash', () => {
    check(
      'bash',
      [
        'cd && cat .ssh/id_ed25519',
        'cd; cat .deskterity/accounts.json',
        'cd -; ls',
        'cd "" && ls',
        'cd src lib && ls',
        'cd s* && ls',
        `cat ${FOLDER.replaceAll('\\', '/')}-secret/a.txt`,
      ],
      false,
    );
    check('bash', ['cd src && ls -la', `cd '${inside('src')}' && git status`], true);
  });

  it('is not free in PowerShell', () => {
    check(
      'powershell',
      [
        'cd; gc secret.txt',
        'cd (Split-Path $pwd); gc secret.txt',
        '$p = Split-Path $pwd; gc $p\\secret.txt',
        'Split-Path $pwd | gci',
        'cd $unknown; gc secret.txt',
        '(Get-Item .).Parent | gci',
        '$p = (Get-Item .).Parent.FullName; gci $p',
        'gi . | select -ExpandProperty Parent | gci',
        '[System.IO.Path]::GetDirectoryName($pwd) | gci',
        '$p = $pwd.Path.TrimEnd("game"); gci $p',
        '$p = $pwd.Path -split "game"; gci $p[0]',
        'gc list.txt | gci | gc',
        'gc list.txt | % { gc $_ }',
        'foreach ($f in gc list.txt) { gc $f }',
        '$list = gc list.txt; $list | gi',
        'git log --format=%s | % { gc $_ }',
        'gc c:secret.txt',
        "$p = '..'; $p += 'x'; gc $p",
      ],
      false,
    );
    check(
      'powershell',
      [
        'Set-Location src; Get-Content a.txt',
        `$proj = '${inside('src')}'; Set-Location $proj; git status`,
        'gci | % { gc $_.FullName -TotalCount 3 }',
        'foreach ($f in gci) { gc $f.FullName }',
        'gc a.txt | Select-String todo',
        'gci -Recurse | Select-String -Pattern todo',
        'Split-Path a/b.txt -Leaf',
      ],
      true,
    );
  });
});

describe('a program that both shells know', () => {
  it('is only free with the words that look', () => {
    for (const shell of ['powershell', 'bash'] as const) {
      check(
        shell,
        [
          'git log -n 5',
          'git branch -a',
          'git remote -v',
          'git stash list',
          'git show HEAD~2 --stat',
          'git diff main..HEAD',
          "git log --format='%h %s'",
          "rg -n 'TODO' src",
          'git --no-pager log -3',
        ],
        true,
      );
      check(
        shell,
        [
          'git push',
          'git commit -m x',
          'git checkout .',
          'git branch new',
          'git branch -D old',
          'git tag v1',
          'git stash',
          'git stash drop',
          'git remote add a b',
          'git -c core.pager=calc log',
          'git diff --output=a.txt',
          'git diff --outp=a.txt',
          'git diff --out"put=a.txt"',
          'git diff --ext-diff',
          'git --git-dir=x log',
          'git config user.name x',
          'git grep -O x',
          "rg --pre calc 'x'",
          'npm test --version',
          'python -c 1',
          'git status & calc',
          'git status > a.txt',
        ],
        false,
      );
    }
  });
});

describe('a Bash command that only looks', () => {
  it('is recognised', () => {
    check(
      'bash',
      [
        'ls -la',
        'cat package.json | head -n 20',
        "grep -rn 'TODO' src --include='*.ts' | wc -l",
        'find . -name "*.ts" -not -path "./node_modules/*" | sort | uniq -c',
        'cd src && ls *.ts 2>/dev/null || true',
        `cat '${FOLDER}/package.json'`,
        'git status && git diff --stat',
      ],
      true,
    );
  });

  it('is not confused with the others', () => {
    check(
      'bash',
      [
        'rm -rf dist',
        'ls; rm a',
        'ls\nrm a',
        'echo a > b',
        'echo $(rm a)',
        'echo `rm a`',
        'echo "$(rm a)"',
        'echo $SECRET',
        'find . -delete',
        'find . -exec rm {} +',
        'sort a -o b',
        'uniq a b',
        'cat /etc/passwd',
        'cat ../secret',
        'cat ~/.ssh/id_rsa',
        'cat ~someone/.ssh/id_rsa',
        'ls ~someone',
        'grep -f/etc/passwd x',
        'grep --file=/etc/passwd x',
        'cd .. && cat secret',
        'FOO=1 ls',
        'l\\s',
        'cat <(ls)',
        'xargs rm',
        'sh -c ls',
        'node -e 1',
        'tee a',
        'rg x *',
      ],
      false,
    );
  });
});
