"""
Builds the four deliverable ZIPs (landing-page, main-app, admin-dashboard, versefloo-api).

Each frontend ZIP is a self-contained pnpm workspace: its app, the shared packages it uses
(config, tokens, ui, api-types), a root package.json, pnpm-workspace.yaml, .npmrc, .nvmrc, its own
pnpm-lock.yaml (generated for exactly that set), README.md, .env.example and docs/.
The API ZIP is the versefloo-api project with its package-lock.json, plus docs/.

Usage: python scripts/package-zips.py [outdir]   (default: dist-zips)
Excludes node_modules, build output, local env files and caches. Never includes .env.
"""
import json, os, shutil, subprocess, sys, zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'dist-zips'))
STAGE = os.path.join(OUT, '_stage')
SKIP_DIRS = {'node_modules', '.next', 'dist', 'coverage', '.data', 'test-results', 'playwright-report', '.turbo', '__pycache__'}
SKIP_FILES = {'.env', '.env.local', 'tsconfig.tsbuildinfo', 'next-env.d.ts'}

def copytree(src, dst):
    for dirpath, dirnames, filenames in os.walk(src):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        rel = os.path.relpath(dirpath, src)
        target = os.path.join(dst, rel) if rel != '.' else dst
        os.makedirs(target, exist_ok=True)
        for f in filenames:
            if f in SKIP_FILES or (f.startswith('.env') and f != '.env.example'):
                continue
            shutil.copy2(os.path.join(dirpath, f), os.path.join(target, f))

def write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8', newline='\n') as fh:
        fh.write(text)

def zipdir(src, zpath, top):
    with zipfile.ZipFile(zpath, 'w', zipfile.ZIP_DEFLATED) as z:
        for dirpath, dirnames, filenames in os.walk(src):
            dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
            for f in filenames:
                full = os.path.join(dirpath, f)
                z.write(full, os.path.join(top, os.path.relpath(full, src)).replace(os.sep, '/'))

FRONTENDS = {
    'landing-page': ('landing', '@versefloo/landing', 'VerseFloo landing site (versefloo.com)', 3000),
    'main-app': ('app', '@versefloo/app', 'VerseFloo customer app (app.versefloo.com)', 3001),
    'admin-dashboard': ('admin', '@versefloo/admin', 'VerseFloo admin console (admin.versefloo.com)', 3002),
}

def stage_frontend(zipname, app, pkg, title, port):
    d = os.path.join(STAGE, zipname)
    copytree(os.path.join(ROOT, 'apps', app), os.path.join(d, 'apps', app))
    for p in ['config', 'tokens', 'ui', 'api-types']:
        copytree(os.path.join(ROOT, 'packages', p), os.path.join(d, 'packages', p))
    copytree(os.path.join(ROOT, 'docs'), os.path.join(d, 'docs'))
    for f in ['.npmrc', '.nvmrc', 'LICENSE', 'VERSEFLOO_MASTER_PROMPT.md']:
        if os.path.exists(os.path.join(ROOT, f)):
            shutil.copy2(os.path.join(ROOT, f), os.path.join(d, f))
    root_pkg = json.load(open(os.path.join(ROOT, 'package.json'), encoding='utf-8'))
    write(os.path.join(d, 'package.json'), json.dumps({
        'name': f'versefloo-{zipname}',
        'private': True,
        'packageManager': root_pkg.get('packageManager', 'pnpm@10'),
        'engines': root_pkg.get('engines', {'node': '>=20.18'}),
        'scripts': {
            'dev': f'pnpm --filter {pkg} dev',
            'build': f'pnpm --filter {pkg} build',
            'start': f'pnpm --filter {pkg} start',
            'typecheck': f'pnpm --filter {pkg} --filter "./packages/*" typecheck',
            'lint': f'pnpm --filter {pkg} --filter "./packages/*" lint',
        },
    }, indent=2) + '\n')
    write(os.path.join(d, 'pnpm-workspace.yaml'), f'packages:\n  - apps/{app}\n  - packages/*\n')
    shutil.copy2(os.path.join(ROOT, 'apps', app, '.env.example'), os.path.join(d, '.env.example'))
    write(os.path.join(d, 'README.md'), f'''# {title}

Part of VerseFloo (versefloo.com). This ZIP installs and builds on its own: the app is in `apps/{app}`, and the shared packages it uses (`packages/config`, `tokens`, `ui`, `api-types`) are included.

## Install and run

Requirements: Node 20.18+ (22 recommended), pnpm 10 (`corepack enable`).

```bash
pnpm install --frozen-lockfile
cp .env.example apps/{app}/.env.local   # set NEXT_PUBLIC_API_URL / NEXT_PUBLIC_WS_URL to your versefloo-api
pnpm build
pnpm start                               # next start (default port {port} in dev: pnpm dev)
```

`NEXT_PUBLIC_API_MODE=live` (default) talks to versefloo-api. `NEXT_PUBLIC_API_MODE=mock` is for development and tests only, and never fakes payments, email, speech or Bible text.

On Windows, run builds from a shell whose working directory starts with an upper-case drive letter (`C:\\…`), see docs/ASSUMPTIONS.md T1.

## Deploy

An independent Next.js server (`next build && next start`) or a Vercel project with root directory `apps/{app}`. Serve over HTTPS (service worker; microphone in the customer app).

Docs: `docs/` (RUNBOOK.md, API.md, FRONTEND_PAGE_INVENTORY.md, DECISIONS.md, VERIFICATION.md). Support: support@versefloo.com
''')
    # lockfile for exactly this workspace
    subprocess.run(['pnpm', 'install', '--lockfile-only', '--ignore-scripts', '--config.confirmModulesPurge=false'], cwd=d, check=True, shell=(os.name == 'nt'))
    return d

def stage_api():
    d = os.path.join(STAGE, 'versefloo-api')
    copytree(os.path.join(ROOT, 'versefloo-api'), d)
    copytree(os.path.join(ROOT, 'docs'), os.path.join(d, 'docs'))
    shutil.copy2(os.path.join(ROOT, 'VERSEFLOO_MASTER_PROMPT.md'), os.path.join(d, 'VERSEFLOO_MASTER_PROMPT.md'))
    return d

def main():
    if os.path.exists(STAGE):
        shutil.rmtree(STAGE)
    os.makedirs(STAGE, exist_ok=True)
    made = []
    for zipname, args in FRONTENDS.items():
        d = stage_frontend(zipname, *args)
        z = os.path.join(OUT, f'{zipname}.zip')
        zipdir(d, z, zipname)
        made.append(z)
    d = stage_api()
    z = os.path.join(OUT, 'versefloo-api.zip')
    zipdir(d, z, 'versefloo-api')
    made.append(z)
    shutil.rmtree(STAGE)
    for z in made:
        with zipfile.ZipFile(z) as zf:
            names = zf.namelist()
        print(f'{z}  {os.path.getsize(z) // 1024} KB  {len(names)} files')

if __name__ == '__main__':
    main()
