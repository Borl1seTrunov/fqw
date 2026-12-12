import hashlib
import logging
import shutil
import time
from contextlib import asynccontextmanager
from pathlib import Path
from threading import Event, Thread
from typing import Literal
from uuid import UUID, uuid4

import cv2
import psycopg
from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field

from pipeline import reconstruct, read_model, carve

DATA = Path('/datasets')
STORE = Path('/artifacts')


def db():
    return psycopg.connect(row_factory=dict_row)


def profile(request: Request, response: Response):
    try:
        owner = UUID(request.cookies.get('selector', ''))
    except ValueError:
        owner = uuid4()
        response.set_cookie('selector', str(owner), httponly=True, samesite='strict', max_age=31536000)
    with db() as conn:
        conn.execute('INSERT INTO profiles VALUES (%s) ON CONFLICT DO NOTHING', (owner,))
    return owner


def catalog():
    return {p.name: p for p in sorted(DATA.iterdir()) if p.is_dir() and not p.is_symlink()
            and not p.name.startswith('.')}


def scan(name):
    folder = catalog().get(name)
    if not folder:
        raise HTTPException(404, 'Папка не подключена')
    files = [p for p in sorted(folder.iterdir()) if not p.is_symlink() and p.is_file()
             and p.suffix.lower() in {'.png', '.jpeg', '.jpg', '.bmp', '.tiff'}
             and not p.name.startswith('.') and '\n' not in p.name]
    info = [(p.name, p.stat().st_size, p.stat().st_mtime_ns) for p in files]
    return files, hashlib.sha256(repr(info).encode()).hexdigest(), sum(t[1] for t in info)


def process(job):
    start = time.monotonic()
    progress = job['progress']
    offset = 0
    path = STORE / str(job['id'])

    def report(stage, **fields):
        if stage == 'sparse':
            fields['sfm_seconds'] = round(offset+time.monotonic()-start, 2)
        progress.update(fields, stage=stage, elapsed=round(offset+time.monotonic()-start, 2))
        status = stage if stage in ('done', 'failed') else 'running'
        with db() as conn:
            conn.execute('UPDATE reconstructions SET progress=%s,status=%s,updated_at=now() WHERE id=%s',
                         (Jsonb(progress), status, job['id']))
    try:
        files, fingerprint, _ = scan(job['dataset'])
        if fingerprint != job['fingerprint']:
            raise ValueError('Набор изменился. Повторите выборку.')
        path.mkdir()
        config = progress['pipeline']
        parent = config.get('shared_sfm')
        if not parent:
            reconstruct(files[0].parent, [files[i-1].name for i in job['frames']], path, report, config)
        else:
            # The single FIFO worker processes the source branch first.
            with db() as conn:
                row = conn.execute('SELECT progress FROM reconstructions WHERE id=%s', (parent,)).fetchone()
            source = row['progress']
            if 'points' not in source:
                raise ValueError('Не удалось построить общее облако SfM.')
            for filename in ('frames.txt','matches.jpg','images.txt','cameras.txt','points3D.txt','sparse.ply'):
                shutil.copyfile(STORE / parent / filename, path / filename)
            offset = source['sfm_seconds']
            report('sparse', **{k: source[k] for k in ('total','processed','features','matches','pairs',
                    'points','registered','error','orientation','cameras')})
            if 'visual_hull' in config['stages']:
                cameras, points, _ = read_model(path)
                carve(files[0].parent, path, cameras, points, report, config['resolution'])
        report('done')
    except Exception as exc:
        logging.exception('Reconstruction %s failed',job['id'])
        report('failed', message=str(exc) if isinstance(exc, ValueError)
               else 'Ошибка обработки. Проверьте снимки и журнал сервиса api.')


def worker(stop):
    while not stop.is_set():
        try:
            with db() as conn:
                job = conn.execute('''SELECT r.id,r.progress,s.dataset,s.fingerprint,s.frames
                    FROM reconstructions r JOIN selections s ON s.id=r.selection_id
                    WHERE status='queued' ORDER BY r.created_at LIMIT 1 FOR UPDATE OF r SKIP LOCKED''').fetchone()
                if job:
                    conn.execute("UPDATE reconstructions SET status='running' WHERE id=%s", (job['id'],))
            if job:
                process(job)
                continue
        except Exception:
            logging.exception('Worker failed')
        stop.wait(.5)


@asynccontextmanager
async def lifespan(app):
    # This local deployment has one worker and runs one CPU-intensive job at a time.
    with db() as conn:
        conn.execute("""UPDATE reconstructions SET status='failed',
            progress=progress || %s WHERE status='running'""",
            (Jsonb({'stage':'failed','message':'Сервис перезапущен. Запустите повторно.'}),))
    stop = Event()
    Thread(target=worker, args=(stop,), daemon=True).start()
    yield
    stop.set()


app = FastAPI(lifespan=lifespan)


@app.get('/api/health')
def health():
    with db() as conn:
        conn.execute('SELECT 1')
    return {'ok':True}


@app.get('/api/datasets')
def datasets(owner: UUID = Depends(profile)):
    items = []
    for name in catalog():
        files, fingerprint, size = scan(name)
        if not files:
            continue
        im = cv2.imread(str(files[0]))
        if im is None:
            continue
        items.append(dict(name=name,count=len(files),width=im.shape[1],height=im.shape[0],
                          size=size,fingerprint=fingerprint))
    return items


@app.get('/api/images/{dataset}/{number}')
def image(dataset: str, number: int):
    files, _, _ = scan(dataset)
    if not 1 <= number <= len(files):
        raise HTTPException(404)
    return FileResponse(files[number-1], headers={'Cache-Control':'private, max-age=60'})


class SamplingStep(BaseModel):
    module: Literal['uniform']
    stride: int = Field(ge=1, le=1000000)
    start: int = Field(ge=0, le=1000000)


class Selection(BaseModel):
    steps: list[SamplingStep] | None = None
    dataset: str
    stride: int = Field(default=1, ge=1)
    start: int = Field(default=0, ge=0)


@app.post('/api/selections')
def select(params: Selection, owner: UUID = Depends(profile)):
    start = time.monotonic()
    files, fingerprint, _ = scan(params.dataset)
    first, stride = params.start, params.stride
    if params.steps is not None:
        first, stride = 0, 1
        for step in params.steps:
            first += stride * step.start
            stride *= step.stride
            if stride > 2147483647:
                raise HTTPException(422,'Слишком большой суммарный шаг.')
    frames = list(range(first+1,len(files)+1,stride))
    if not frames:
        raise HTTPException(422,'Выборка пуста. Проверьте начальный индекс.')
    ms = round((time.monotonic()-start)*1000)
    with db() as conn:
        return conn.execute('''INSERT INTO selections
            (id,owner,dataset,fingerprint,start_index,stride,frames,elapsed_ms)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s)
            ON CONFLICT (owner,dataset,fingerprint,start_index,stride)
            DO UPDATE SET frames=excluded.frames RETURNING id,frames,elapsed_ms,start_index,stride,fingerprint''',
            (uuid4(),owner,params.dataset,fingerprint,first,stride,Jsonb(frames),ms)).fetchone()


class Reconstruction(BaseModel):
    stages: list[str] = ['sift', 'exhaustive', 'colmap', 'visual_hull']
    shared_sfm: UUID | None = None
    peak: float = Field(default=.002, gt=0, le=.1)
    resolution: int = Field(default=144, ge=64, le=192)


@app.post('/api/selections/{selection}/runs' , status_code=202)
def launch(selection: UUID, params: Reconstruction, owner: UUID = Depends(profile)):
    base = ['sift','exhaustive','colmap']
    if params.stages not in (base, base + ['visual_hull']):
        raise HTTPException(422,'Проверьте порядок модулей реконструкции.')
    config = Jsonb(params.model_dump(mode='json'))
    with db() as conn:
        row = conn.execute('SELECT frames FROM selections WHERE id=%s AND owner=%s FOR UPDATE',
                           (selection,owner)).fetchone()
        if not row:
            raise HTTPException(404)
        if len(row['frames'])<4:
            raise HTTPException(422,'Выберите минимум четыре кадра с перекрытием.')
        if params.shared_sfm:
            shared = conn.execute('''SELECT progress FROM reconstructions
                WHERE id=%s AND selection_id=%s''', (params.shared_sfm,selection)).fetchone()
            if not shared or shared['progress'].get('pipeline',{}).get('peak') != params.peak:
                raise HTTPException(422,'Несовместимая ветка SfM.')
        active=conn.execute("""SELECT id FROM reconstructions WHERE selection_id=%s
                               AND status IN ('queued','running') AND progress->'pipeline'=%s""",(selection,config)).fetchone()
        if active:
            return active
        return conn.execute("INSERT INTO reconstructions (id,selection_id,progress) VALUES (%s,%s,jsonb_build_object('pipeline',%s)) RETURNING id",
                            (uuid4(),selection,config)).fetchone()


@app.get('/api/runs')
def history(owner: UUID = Depends(profile)):
    with db() as conn:
        return conn.execute('''SELECT r.id,r.status,r.progress,r.created_at,s.dataset,s.fingerprint,
            s.stride,s.start_index,s.elapsed_ms,s.frames FROM reconstructions r
            JOIN selections s ON s.id=r.selection_id WHERE s.owner=%s ORDER BY r.created_at DESC''',
            (owner,)).fetchall()


@app.get('/api/runs/{run}')
def status(run: UUID, owner: UUID = Depends(profile)):
    with db() as conn:
        row = conn.execute('''SELECT r.id,r.status,r.progress,s.elapsed_ms FROM reconstructions r
            JOIN selections s ON s.id=r.selection_id WHERE s.owner=%s AND r.id=%s''',(owner,run)).fetchone()
    if not row:
        raise HTTPException(404)
    return row


@app.get('/api/runs/{run}/{filename}')
def artifact(run: UUID, filename: str, owner: UUID = Depends(profile)):
    row = status(run,owner)
    required={'matches.jpg':'pairs','sparse.ply':'points','mesh.ply':'faces','images.txt':'points',
              'cameras.txt':'points','points3D.txt':'points','frames.txt':'features'}
    path=STORE/str(run)/filename
    if filename not in required or required[filename] not in row['progress'] or not path.is_file():
        raise HTTPException(404)
    return FileResponse(path)
