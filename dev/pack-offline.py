"""Build moex-presentation-offline.zip: the skill folder with a Playwright package inside.

The regular archive (`npm run pack`) leaves Playwright to be installed on the spot, which needs
network access. This one is for computers without it: playwright-core sits in the skill's own
.runtime folder, where the tools already look for it, so `verify` works right after unpacking.
The target computer still needs Node.js 20+ and an installed Chrome or Edge.

Run with `npm run pack:offline`. It reads the committed skill folder (HEAD), downloads the pinned
playwright-core from npm into a temporary folder and writes the archive to the repository root.
"""
import io
import os
import shutil
import subprocess
import sys
import tempfile
import time
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SKILL = 'skills/moex-presentation'
PREFIX = 'moex-presentation/'
# The version the tests run against in CI (.github/workflows/release-check.yml).
PLAYWRIGHT = 'playwright-core@1.61.1'
OUT = os.path.join(ROOT, 'moex-presentation-offline.zip')


def git(*args):
    return subprocess.run(['git', *args], cwd=ROOT, check=True, capture_output=True).stdout


def main():
    npm = shutil.which('npm')
    if not npm:
        sys.exit('npm was not found; it is needed to download ' + PLAYWRIGHT + '.')
    skill = zipfile.ZipFile(io.BytesIO(git('archive', '--format=zip', '--prefix=' + PREFIX, 'HEAD:' + SKILL)))
    # One timestamp for every entry, so the same commit always gives the same archive.
    stamp = time.gmtime(int(git('log', '-1', '--format=%ct').strip()))[:6]

    with tempfile.TemporaryDirectory() as temp:
        subprocess.run([npm, 'install', '--prefix', temp, '--no-save', '--no-package-lock', '--ignore-scripts',
                        '--no-audit', '--no-fund', PLAYWRIGHT], check=True)
        modules = os.path.join(temp, 'node_modules')
        runtime = []
        for folder, folders, files in os.walk(modules):
            folders[:] = sorted(name for name in folders if not name.startswith('.'))
            for name in sorted(files):
                if folder == modules and name.startswith('.'):
                    continue
                path = os.path.join(folder, name)
                relative = os.path.relpath(path, modules).replace(os.sep, '/')
                runtime.append((PREFIX + '.runtime/node_modules/' + relative, path))
        if not any(name.endswith('/playwright-core/package.json') for name, _ in runtime):
            sys.exit('npm did not install playwright-core.')

        with zipfile.ZipFile(OUT, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
            def add(name, data):
                entry = zipfile.ZipInfo(name, stamp)
                entry.compress_type = zipfile.ZIP_DEFLATED
                entry.external_attr = 0o644 << 16
                archive.writestr(entry, data)
            for item in skill.infolist():
                if not item.is_dir():
                    add(item.filename, skill.read(item))
            for name, path in runtime:
                with open(path, 'rb') as source:
                    add(name, source.read())

    with zipfile.ZipFile(OUT) as archive:
        count = len(archive.namelist())
    print('%s: %d files, %.1f MB (%s inside).' % (os.path.basename(OUT), count, os.path.getsize(OUT) / 1048576, PLAYWRIGHT))


if __name__ == '__main__':
    main()
