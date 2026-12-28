"""Install per-user macOS services; no administrator rights required."""
from pathlib import Path
import os
import plistlib
import shutil
import subprocess

root = Path(__file__).resolve().parents[1]
state = root / '.openjarvis'
state.mkdir(mode=0o700, exist_ok=True)
folder = Path.home() / 'Library/LaunchAgents'
folder.mkdir(parents=True, exist_ok=True)
domain = f'gui/{os.getuid()}'

def unload_if_running(label, target):
    running = subprocess.run(['launchctl', 'print', f'{domain}/{label}'], capture_output=True)
    if running.returncode == 0:
        subprocess.run(['launchctl', 'bootout', domain, str(target)], check=True)

node = shutil.which('node')
if not node:
    raise SystemExit('Node.js is required')
legacy_labels = ['local.zorvex.database', 'local.zorvex.web', 'local.zorvex.openjarvis']
for label in legacy_labels:
    old = folder / f'{label}.plist'
    if old.exists():
        unload_if_running(label, old)
        old.unlink()

services = {
    'local.unyx.database': ['/usr/bin/open', '-a', 'Postgres'],
    'local.unyx.web': [node, str(root / 'node_modules/next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', '3000'],
}
openjarvis_python = root / 'integrations/openjarvis/.venv/bin/python'
if openjarvis_python.is_file():
    services['local.unyx.openjarvis'] = [str(openjarvis_python), str(root / 'scripts/openjarvis-service.py')]
else:
    stale_openjarvis = folder / 'local.unyx.openjarvis.plist'
    if stale_openjarvis.exists():
        unload_if_running('local.unyx.openjarvis', stale_openjarvis)
        stale_openjarvis.unlink()
for label, command in services.items():
    target = folder / f'{label}.plist'
    config = {'Label': label, 'ProgramArguments': command, 'WorkingDirectory': str(root),
        'RunAtLoad': True, 'KeepAlive': label != 'local.unyx.database', 'ThrottleInterval': 15,
        'EnvironmentVariables': {'PATH': f'{Path(node).parent}:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin', 'TZ': 'Asia/Kolkata', 'DO_NOT_TRACK': '1', 'OPENJARVIS_TELEMETRY_ENABLED': 'false'},
        'StandardOutPath': str(state / f'{label}.log'), 'StandardErrorPath': str(state / f'{label}.error.log')}
    if target.exists():
        unload_if_running(label, target)
    target.write_bytes(plistlib.dumps(config))
    target.chmod(0o600)
    subprocess.run(['launchctl', 'bootstrap', domain, str(target)], check=True)
    print(f'Installed and started {label}')
