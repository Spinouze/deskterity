import { realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { changesOutside, isItsOwn, isOutside } from '../server/outside.ts';

const isWindows = process.platform === 'win32';
const folder = isWindows ? 'D:\\work\\shop' : '/work/shop';
const other = isWindows ? 'D:\\work\\other' : '/work/other';
const temp = path.join(os.tmpdir(), 'a.txt');

describe('what would change the computer outside of the project', () => {
  it('is shown to the person', () => {
    const outside = [
      `Set-Content -Path '${other}\\a.txt' -Value 'ok'`,
      `Remove-Item -LiteralPath "${other}" -Recurse -Force`,
      `npm test; rm -rf ${other}`,
      `echo ok > ${other}/a.txt`,
      `cp a.txt ${other}/`,
      `cp a.txt ${folder}-old/a.txt`,
      'rm -rf ../other',
      'rm -rf ..',
      'mv src/../../a .',
      'rm -rf ~/Documents',
      'rm ~',
      'rm "$HOME/a"',
      'Remove-Item $env:USERPROFILE\\Desktop\\a.txt',
      'Remove-Item "$env:APPDATA\\a"',
      `[System.IO.File]::WriteAllText('${other}/a.txt', 'x')`,
      ...(isWindows
        ? [
            'rm -rf /d/work/other',
            'rm -rf /c/Users/someone/Documents',
            'del C:\\Users\\a.txt',
            'del C:\\',
            'rm //server/share/a',
            `robocopy . E:\\copy /MIR`,
          ]
        : ['rm -rf /etc/hosts']),
    ];
    expect(outside.filter((one) => !changesOutside(one, folder))).toEqual([]);
  });

  it('is not what stays in the project, or what only looks', () => {
    const fine = [
      'npm test',
      'rm -rf dist',
      `Remove-Item -Recurse "${folder}\\dist"`,
      `Set-Content -Path '${folder}\\a.txt' -Value 'see https://example.com/a'`,
      'cp src/../a.txt b.txt',
      'node a.js > log.txt 2>&1',
      `Get-Content ${other}\\a.txt`,
      `cat ${other}/a.txt 2>/dev/null`,
      `Get-ChildItem ${other} 2>$null`,
      `ls ${other}`,
      `cp ${temp} a.txt`,
      `echo ok > "${temp}"`,
      'git commit -m "Move the page: a/b"',
      ...(isWindows ? ['rm -rf /d/work/shop/dist', 'del /s /q dist', 'mkdir dist > NUL'] : []),
    ];
    expect(fine.filter((one) => changesOutside(one, folder))).toEqual([]);
  });

  it('does not take a sign between quotes for a file that is written', () => {
    const fine = [
      `grep -nE "\\.chat( >|,)" a.css; ls ${other}`,
      `grep -n "a=\\"b\\" >x" a.css; ls "${other}"`,
      `node -e "[1].map(a=>a)" "${other}/a.json"`,
    ];
    expect(fine.filter((one) => changesOutside(one, folder, 'bash'))).toEqual([]);
    expect(changesOutside(`Select-String '=>x' ${other}\\a.ts`, folder, 'powershell')).toBe(false);
    const outside = [
      `echo "a" > ${other}/a.txt`,
      `echo "a" > "${other}/a.txt"`,
      `echo a >"${other}/a.txt"`,
      `echo \\" > ${other}/a \\"`,
      `# don't\necho a > ${other}/a # it's`,
      `bash -c "echo a > ${other}/a"`,
      `echo "$(echo a > ${other}/a)"`,
      `cat <<E > ${other}/a\nit's\nE`,
      `echo 'a > ${other}/a`,
      `echo \${line%% #*} > ${other}/a`,
      `rm "${other}/a"`,
    ];
    expect(outside.filter((one) => !changesOutside(one, folder, 'bash'))).toEqual([]);
    // Git Bash writes the places of Windows without their letter of drive.
    const short = (place: string): string => place.replace('D:', '/d').replaceAll('\\', '/');
    const [here, there] = [short(folder), short(other)];
    const bash = [
      `bash -c "echo a > ${there}/a"`,
      `bash -c "cp ${here}/a ${there}/b"`,
      `bash -c "rm '${there}/a'"`,
      `echo \\" >${there}/a \\"`,
      `bash -c "cd ${here} && rm -r ${here}-old/a"`,
    ];
    expect(bash.filter((one) => !changesOutside(one, folder, 'bash'))).toEqual([]);
    const inside = [
      `bash -c "cp ${here}/a ${here}/b"`,
      `bash -c "cd ${here} && rm a"`,
      `bash -c "rm -r dist > /dev/null 2>&1"`,
      `cp -r ${here} dist`,
    ];
    expect(inside.filter((one) => changesOutside(one, folder, 'bash'))).toEqual([]);
    const windows = [
      `echo 'C:\\' > ${other}\\a.txt`,
      `"a\`" > b"; 'x' > ${other}\\a.txt`,
      `<# user's #>\n'x' > ${other}\\a.txt\n# user's`,
    ];
    expect(windows.filter((one) => !changesOutside(one, folder, 'powershell'))).toEqual([]);
  });

  it('knows a file by its place', () => {
    expect(isOutside(path.join(folder, 'a.txt'), folder)).toBe(false);
    expect(isOutside('a.txt', folder)).toBe(false);
    expect(isOutside(temp, folder)).toBe(false);
    expect(isOutside(path.join(realpathSync.native(os.tmpdir()), 'a.txt'), folder)).toBe(false);
    expect(isOutside(path.join(other, 'a.txt'), folder)).toBe(true);
    expect(isOutside(`${folder}-old`, folder)).toBe(true);
    expect(isOutside(path.join(os.homedir(), '.claude', 'settings.json'), folder)).toBe(true);
    const brain = path.join(os.homedir(), '.gemini', 'antigravity-cli', 'brain', 'plan.md');
    expect([isItsOwn(brain, 'gemini'), isItsOwn(brain, 'claude')]).toEqual([true, false]);
    expect(isItsOwn(path.join(brain, '..', '..', 'settings.json'), 'gemini')).toBe(false);
  });

  it('is judged at once, even when it is made to be slow', () => {
    const begin = performance.now();
    for (const piece of ['a ', '"', "'", '../', 'C:/', '> ', 'sed -', '-a=', ' /a', '/a/ '])
      changesOutside(`rm ${piece.repeat(10_000)}`, folder);
    expect(performance.now() - begin).toBeLessThan(1000);
  });
});
