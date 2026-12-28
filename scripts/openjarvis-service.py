"""Local OpenJarvis tools and durable scheduler for the unchanged Unyx UI."""
from contextlib import asynccontextmanager
from pathlib import Path
import os
import secrets
import sys
import threading
import httpx
from fastapi import FastAPI, HTTPException, Request
from openjarvis.tools.file_read import FileReadTool
from openjarvis.tools.file_write import FileWriteTool
from openjarvis.tools.web_search import WebSearchTool

# The shell bridge uses a local, shell-free allowlist instead of the upstream
# ShellExecTool, which allows arbitrary commands with the account's privileges.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from openjarvis_shell_policy import ShellPolicyTool
from openjarvis.scheduler.scheduler import TaskScheduler
from openjarvis.scheduler.store import SchedulerStore

ROOT = Path(__file__).resolve().parents[1]
STATE = ROOT / '.openjarvis'
STATE.mkdir(mode=0o700, exist_ok=True)
TOKEN = (STATE / 'token').read_text().strip()
DESKTOP = Path.home() / 'Desktop'
STORE = SchedulerStore(STATE / 'schedule.sqlite3')
LOCK = threading.RLock()

class UnyxBrain:
    def ask(self, prompt, **kwargs):
        with httpx.Client(timeout=600, trust_env=False) as client:
            response = client.post('http://127.0.0.1:3000/api/openjarvis/run',
                headers={'Authorization': f'Bearer {TOKEN}'}, json={'prompt': prompt})
            response.raise_for_status()
            data = response.json()
            if not data.get('ok'):
                raise RuntimeError(data.get('error', 'Scheduled task failed'))
            return data['reply']

SCHEDULER = TaskScheduler(STORE, UnyxBrain(), poll_interval=15)
TOOLS = {
    'file_read': FileReadTool(allowed_dirs=[str(DESKTOP), str(ROOT)]),
    'file_write': FileWriteTool(allowed_dirs=[str(DESKTOP), str(ROOT)]),
    'shell_exec': ShellPolicyTool(),
    'web_search': WebSearchTool(engine='duckduckgo'),
}

@asynccontextmanager
async def lifespan(app):
    SCHEDULER.start()
    yield
    SCHEDULER.stop()

app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

@app.middleware('http')
async def authenticate(request: Request, call_next):
    from starlette.responses import JSONResponse
    if not secrets.compare_digest(request.headers.get('authorization', ''), f'Bearer {TOKEN}'):
        return JSONResponse({'error': 'Unauthorized'}, status_code=401)
    return await call_next(request)

@app.get('/health')
def health():
    return {'ok': True, 'desktop': str(DESKTOP), 'scheduler': True, 'tools': list(TOOLS)}

@app.post('/tool')
def tool(body: dict):
    name, args = body.get('name'), body.get('args', {})
    if not isinstance(args, dict):
        raise HTTPException(400, 'Arguments must be an object')
    try:
        if name in TOOLS:
            result = TOOLS[name].execute(**args)
            return {'ok': result.success, 'result': result.content, 'summary': f'OpenJarvis {name}'}
        if name == 'list_desktop':
            path = (DESKTOP / args.get('path', '.')).resolve()
            if not path.is_relative_to(DESKTOP.resolve()):
                raise ValueError('Path must be inside Desktop')
            return {'ok': True, 'result': [{'name': p.name, 'directory': p.is_dir()} for p in list(path.iterdir())[:500]], 'summary': 'Listed Desktop files'}
        with LOCK:
            if name == 'schedule_task':
                tz = args.get('timezone') or 'Asia/Kolkata'
                from zoneinfo import ZoneInfo
                ZoneInfo(tz)
                if args.get('schedule_type') not in ('cron', 'interval', 'once'):
                    raise ValueError('Unknown schedule type')
                if args.get('schedule_type') == 'once':
                    from datetime import datetime, timezone
                    when = datetime.fromisoformat(args['schedule_value'])
                    if when.tzinfo is None:
                        raise ValueError('One-time schedule must include a timezone offset')
                    args['schedule_value'] = when.astimezone(timezone.utc).isoformat()
                if args.get('schedule_type') == 'interval' and float(args['schedule_value']) < 60:
                    raise ValueError('Minimum interval is 60 seconds')
                if not str(args.get('prompt', '')).strip():
                    raise ValueError('A task prompt is required')
                result = SCHEDULER.create_task(prompt=args['prompt'], schedule_type=args['schedule_type'],
                    schedule_value=str(args['schedule_value']), metadata={'timezone': tz}).to_dict()
            elif name == 'list_scheduled_tasks':
                result = [t.to_dict() for t in SCHEDULER.list_tasks(status=args.get('status'))]
            elif name in ('pause_scheduled_task', 'resume_scheduled_task', 'cancel_scheduled_task'):
                getattr(SCHEDULER, name.replace('_scheduled', ''))(args['task_id'])
                result = 'Updated scheduled task'
            elif name == 'scheduled_task_runs':
                result = STORE.get_run_logs(args['task_id'], limit=10)
            else:
                raise ValueError('Unknown OpenJarvis tool')
        return {'ok': True, 'result': result, 'summary': f'OpenJarvis {name}'}
    except Exception as exc:
        return {'ok': False, 'result': str(exc), 'summary': f'OpenJarvis {name} failed'}

if __name__ == '__main__':
    import uvicorn
    uvicorn.run(app, host='127.0.0.1', port=8766, access_log=False)
