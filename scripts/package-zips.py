"""
Builds the four deliverable ZIPs (decision D24): landing-main-app, admin-dashboard, versefloo-api and
versefloo-obs-plugin.

Each frontend ZIP is a self-contained pnpm workspace: its apps, the shared packages they use
(config, tokens, ui, api-types), a root package.json, pnpm-workspace.yaml, .npmrc, .nvmrc, its own
pnpm-lock.yaml (generated for exactly that set), README.md, .env.example files and docs/.
The API ZIP is the versefloo-api project with its package-lock.json, plus docs/.
The plugin ZIP is versefloo-obs-plugin (source, CMake, tests, scripts, installers) with the CI
workflow, docs/ and any release files already built in versefloo-obs-plugin/release/<version>/.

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

# ZIP name: (title, [(folder, package, what it is, dev port)])
FRONTENDS = {
    'landing-main-app': ('VerseFloo landing site and customer app', [
        ('landing', '@versefloo/landing', 'landing site (versefloo.com)', 3000),
        ('app', '@versefloo/app', 'customer app (app.versefloo.com)', 3001),
    ]),
    'admin-dashboard': ('VerseFloo admin console', [
        ('admin', '@versefloo/admin', 'admin console (admin.versefloo.com)', 3002),
    ]),
}

def stage_frontend(zipname, title, apps):
    d = os.path.join(STAGE, zipname)
    for app, *_ in apps:
        copytree(os.path.join(ROOT, 'apps', app), os.path.join(d, 'apps', app))
    for p in ['config', 'tokens', 'ui', 'api-types']:
        copytree(os.path.join(ROOT, 'packages', p), os.path.join(d, 'packages', p))
    copytree(os.path.join(ROOT, 'docs'), os.path.join(d, 'docs'))
    for f in ['.npmrc', '.nvmrc', 'LICENSE', 'VERSEFLOO_MASTER_PROMPT.md', 'VERSEFLOO_OBS_ADDENDUM.md']:
        if os.path.exists(os.path.join(ROOT, f)):
            shutil.copy2(os.path.join(ROOT, f), os.path.join(d, f))
    root_pkg = json.load(open(os.path.join(ROOT, 'package.json'), encoding='utf-8'))
    scripts = {}
    for app, pkg, _, _ in apps:
        suffix = '' if len(apps) == 1 else f':{app}'
        for cmd in ['dev', 'build', 'start']:
            scripts[f'{cmd}{suffix}'] = f'pnpm --filter {pkg} {cmd}'
    if len(apps) > 1:
        scripts['build'] = ' && '.join(f'pnpm --filter {pkg} build' for _, pkg, _, _ in apps)
    filters = ' '.join(f'--filter {pkg}' for _, pkg, _, _ in apps)
    scripts['typecheck'] = f'pnpm {filters} --filter "./packages/*" typecheck'
    scripts['lint'] = f'pnpm {filters} --filter "./packages/*" lint'
    write(os.path.join(d, 'package.json'), json.dumps({
        'name': f'versefloo-{zipname}',
        'private': True,
        'packageManager': root_pkg.get('packageManager', 'pnpm@10'),
        'engines': root_pkg.get('engines', {'node': '>=20.18'}),
        'scripts': scripts,
    }, indent=2) + '\n')
    write(os.path.join(d, 'pnpm-workspace.yaml'), 'packages:\n' + ''.join(f'  - apps/{app}\n' for app, *_ in apps) + '  - packages/*\n')
    listing = '\n'.join(f'- `apps/{app}`: {what}. `pnpm dev{"" if len(apps) == 1 else ":" + app}` (port {port}).' for app, _, what, port in apps)
    env_lines = '\n'.join(f'cp apps/{app}/.env.example apps/{app}/.env.local' for app, *_ in apps)
    write(os.path.join(d, 'README.md'), f"""# {title}

Part of VerseFloo (versefloo.com). This ZIP installs and builds on its own:

{listing}

The shared packages they use (`packages/config`, `tokens`, `ui`, `api-types`) are included.

## Install and run

Requirements: Node 20.18+ (22 recommended), pnpm 10 (`corepack enable`).

```bash
pnpm install --frozen-lockfile
{env_lines}
# set NEXT_PUBLIC_API_URL / NEXT_PUBLIC_WS_URL in each .env.local to your versefloo-api
pnpm build
```

`NEXT_PUBLIC_API_MODE=live` (default) talks to versefloo-api. `NEXT_PUBLIC_API_MODE=mock` is for development and tests only, and never fakes payments, email, speech or Bible text.

On Windows, run builds from a shell whose working directory starts with an upper-case drive letter (`C:\\...`), see docs/ASSUMPTIONS.md T1.

## Deploy

Each app is an independent Next.js server (`next build && next start`) or a Vercel project whose root directory is the app's folder. Serve over HTTPS (service worker; microphone in the customer app).

Docs: `docs/` (RUNBOOK.md, API.md, FRONTEND_PAGE_INVENTORY.md, DECISIONS.md, VERIFICATION.md, and the OBS_*.md pages). Support: support@versefloo.com
""")
    # lockfile for exactly this workspace
    subprocess.run(['pnpm', 'install', '--lockfile-only', '--ignore-scripts', '--config.confirmModulesPurge=false'], cwd=d, check=True, shell=(os.name == 'nt'))
    return d

def stage_api():
    d = os.path.join(STAGE, 'versefloo-api')
    copytree(os.path.join(ROOT, 'versefloo-api'), d)
    copytree(os.path.join(ROOT, 'docs'), os.path.join(d, 'docs'))
    for f in ['VERSEFLOO_MASTER_PROMPT.md', 'VERSEFLOO_OBS_ADDENDUM.md']:
        shutil.copy2(os.path.join(ROOT, f), os.path.join(d, f))
    return d

PLUGIN_SKIP = {'.deps', 'build', 'build-asan', 'build_x64', 'build_macos', 'build_x86_64', 'release'}

def stage_plugin():
    src = os.path.join(ROOT, 'versefloo-obs-plugin')
    d = os.path.join(STAGE, 'versefloo-obs-plugin')
    os.makedirs(d, exist_ok=True)
    for entry in os.listdir(src):
        if entry in PLUGIN_SKIP:
            continue
        full = os.path.join(src, entry)
        if os.path.isdir(full):
            copytree(full, os.path.join(d, entry))
        else:
            shutil.copy2(full, os.path.join(d, entry))
    # release files already built here (never the staging folder or debug symbols)
    release = os.path.join(src, 'release')
    if os.path.isdir(release):
        for version in os.listdir(release):
            folder = os.path.join(release, version)
            if version != 'stage' and os.path.isdir(folder):
                copytree(folder, os.path.join(d, 'release', version))
    copytree(os.path.join(ROOT, '.github', 'workflows'), os.path.join(d, '.github', 'workflows'))
    copytree(os.path.join(ROOT, 'docs'), os.path.join(d, 'docs'))
    shutil.copy2(os.path.join(ROOT, 'VERSEFLOO_OBS_ADDENDUM.md'), os.path.join(d, 'VERSEFLOO_OBS_ADDENDUM.md'))
    return d

def main():
    if os.path.exists(STAGE):
        shutil.rmtree(STAGE)
    os.makedirs(STAGE, exist_ok=True)
    made = []
    for zipname, (title, apps) in FRONTENDS.items():
        d = stage_frontend(zipname, title, apps)
        z = os.path.join(OUT, f'{zipname}.zip')
        zipdir(d, z, zipname)
        made.append(z)
    d = stage_api()
    z = os.path.join(OUT, 'versefloo-api.zip')
    zipdir(d, z, 'versefloo-api')
    made.append(z)
    d = stage_plugin()
    z = os.path.join(OUT, 'versefloo-obs-plugin.zip')
    zipdir(d, z, 'versefloo-obs-plugin')
    made.append(z)
    shutil.rmtree(STAGE)
    for z in made:
        with zipfile.ZipFile(z) as zf:
            names = zf.namelist()
        print(f'{z}  {os.path.getsize(z) // 1024} KB  {len(names)} files')

if __name__ == '__main__':
    main()
