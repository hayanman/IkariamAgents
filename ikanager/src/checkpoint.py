"""Cortes privados de una cuenta. El archivo temporal nunca es la versión activa."""
import hashlib
import io
import json
import os
import re
import sqlite3
import subprocess
import tempfile
import zipfile
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
LIMIT = 64 * 1024 * 1024
PROFILE = 'perfil.json'
DB = 'estado.sqlite'
CONTROL = 'control.json'
FORMAT = 'ikanager/1'
HEX = re.compile('[0-9a-f]{64}')


class Blocked(Exception):
    """Incompatibilidad de versión, identidad, tiempo o acceso."""


class Damaged(Exception):
    """Faltan bytes o no coinciden con la entrega confirmada."""


def require(ok, reason):
    if not ok:
        raise Blocked(reason)


def encoded(data):
    return json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(',', ':'),
                      allow_nan=False).encode()


def digest(data):
    return hashlib.sha256(data).hexdigest()


def now():
    return datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def instant(value):
    fmt = '%Y-%m-%dT%H:%M:%SZ'
    require(datetime.strptime(value, fmt).strftime(fmt) == value, 'reloj_invalido')
    return value


def private_write(path, data):
    with open(path, 'xb') as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())


def read(path, limit=LIMIT):
    require(not path.is_symlink() and path.is_file(), 'ruta_invalida')
    require(0 < path.stat().st_size <= limit, 'tamano_invalido')
    return path.read_bytes()


def profile_info(raw):
    p = json.loads(raw)
    required = {'account', 'binding', 'cityIds', 'productionByCity', 'ageLimitSeconds'}
    require(required <= p.keys() <= required | {'cityNames', 'premium', 'includeCapacity'},
            'perfil_incompatible')
    require(set(p['binding']) == {'host', 'player'} and set(p['account']) == {'worldId', 'accountId'}
            and all(isinstance(s, str) and s.strip() and s == s.strip()
                    for s in [*p['account'].values(), *p['binding'].values()]), 'identidad_incompleta')
    ids = p['cityIds']
    require(isinstance(ids, list) and 0 < len(ids) == len(set(ids)) and
            all(re.fullmatch('[0-9]+', i) for i in ids) and
            set(p.get('cityNames', {})) <= set(ids), 'ciudades_invalidas')
    require(type(p['ageLimitSeconds']) is int and 0 <= p['ageLimitSeconds'] <= 31536000 and
            isinstance(p['productionByCity'], dict) and
            all(type(p.get(k, False)) is bool for k in ('premium', 'includeCapacity')), 'perfil_invalido')
    return p, digest(encoded(p))


def readonly(path):
    require(path.is_file() and not path.is_symlink(), 'base_ausente')
    db = sqlite3.connect(path.resolve().as_uri() + '?mode=ro', uri=True, timeout=3)
    db.execute('PRAGMA trusted_schema=OFF')
    db.execute('PRAGMA query_only=ON')
    return db


def catalogue(db):
    return db.execute('SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY name').fetchall()


def expected_schema(watch=False, incidents=False, shrine=False):
    with closing(sqlite3.connect(':memory:')) as db:
        db.executescript((HERE / 'schema.sql').read_text())
        if watch:
            db.executescript((HERE / 'watch.sql').read_text())
        if incidents:
            db.executescript((HERE / 'incidents.sql').read_text())
        if shrine:
            db.executescript((HERE / 'shrine.sql').read_text())
        return catalogue(db)


def inspect(path, profile, when):
    """Comprueba el esquema antes de que un módulo de escritura pueda abrir la base."""
    instant(when)
    p, scope = profile_info(read(profile, 256 * 1024))
    with closing(readonly(path)) as db:
        db.execute('BEGIN')
        # Solo se acepta el esquema original o su ampliación exacta. La base
        # original sigue siendo verificable sin tocar su estructura ni su hash.
        names = {name for _, name, _, _ in catalogue(db)}
        expected = expected_schema('silent_scans' in names, 'incident_frames' in names,
                                   'shrine_readings' in names)
        require(db.execute('PRAGMA user_version').fetchone() == (0,) and
                catalogue(db) == expected, 'esquema_incompatible')
        if db.execute('PRAGMA integrity_check').fetchall() != [('ok',)] or \
                db.execute('PRAGMA foreign_key_check').fetchone():
            raise Damaged('integridad')
        account = p['account']
        ids = set(p['cityIds'])
        require({r[0] for r in db.execute('SELECT city_id FROM cities')} == ids, 'ciudades_ajenas')
        total = hashlib.sha256()
        counts = {}
        newest = ''
        for kind, name, _, _ in catalogue(db):
            if kind != 'table':
                continue
            columns = db.execute('PRAGMA table_info('+name+')').fetchall()
            keys = [c[1] for c in sorted(columns, key=lambda x: x[5]) if c[5]]
            if any(c[1] == 'world_id' for c in columns):
                other = db.execute('SELECT 1 FROM '+name+' WHERE world_id<>? OR account_id<>? LIMIT 1',
                                   (account['worldId'], account['accountId'])).fetchone()
                require(not other, 'cuenta_ajena')
            stamps = [i for i, c in enumerate(columns) if c[1] in ('recorded_at', 'known_at','observed_at')]
            total.update(encoded(name))
            counts[name] = 0
            for row in db.execute('SELECT * FROM '+name+' ORDER BY '+','.join(keys)):
                counts[name] += 1
                total.update(encoded(row))
                for i in stamps:
                    newest = max(newest, instant(row[i]))
        require(newest <= when, 'corte_futuro')
    return {'scope': scope, 'history': total.hexdigest(), 'counts': counts, 'last': newest}


def summary(directory, when):
    command = ['node', str(HERE.parent/'bin'/'recovery.mjs'), str(directory/DB),
               str(directory/PROFILE), instant(when)]
    r = subprocess.run(command, capture_output=True, timeout=30)
    require(r.returncode == 0, 'consulta_local_fallida')
    return json.loads(r.stdout)


def freeze(source, target):
    # La API de copia incluye las transacciones confirmadas presentes en el WAL.
    with closing(readonly(source)) as src, closing(sqlite3.connect(target)) as dst:
        src.backup(dst)
        dst.execute('PRAGMA journal_mode=DELETE').fetchone()


def unpack(blob, ref, directory, scope, when):
    if digest(blob) != ref['sha256']:
        raise Damaged('huella')
    try:
        with zipfile.ZipFile(io.BytesIO(blob)) as z:
            names = z.namelist()
            legacy = ref['n'] == 0
            if legacy:
                choices = [f for f in names if re.fullmatch(r'[A-Za-z0-9._-]+\.sqlite', f)]
                require(len(choices) == 1, 'formato_inicial')
                dbname = choices[0]
                expected = {dbname, PROFILE}
                if 'LEEME.md' in names:
                    expected.add('LEEME.md')
            else:
                dbname = DB
                expected = {DB, PROFILE, CONTROL}
            require(len(names) == len(expected) and set(names) == expected, 'formato_incompatible')
            require(all(0 < item.file_size <= (LIMIT if item.filename == dbname else 256*1024)
                        for item in z.infolist()), 'contenido_excesivo')
            raw = z.read(PROFILE)
            _, actual = profile_info(raw)
            require(actual == scope, 'perfil_ajeno')
            private_write(directory/PROFILE, raw)
            private_write(directory/DB, z.read(dbname))
            meta = inspect(directory/DB, directory/PROFILE, when)
            if not legacy:
                control = json.loads(z.read(CONTROL))
                require(control == {**meta, 'format': FORMAT, 'n': ref['n'],
                                    'parent': ref['parent']}, 'control_incompatible')
    except (zipfile.BadZipFile, sqlite3.DatabaseError) as error:
        raise Damaged('contenido') from error
    return meta


def pack(work, ticket, output):
    """Prepara un objeto inmutable. El índice sigue apuntando a la última copia confirmada."""
    base = ticket['index']['current']
    when = now()
    require(ticket['mode'] in ('current', 'seed'), 'solo_lectura')
    with tempfile.TemporaryDirectory(dir=work) as folder:
        folder = Path(folder)
        freeze(work/DB, folder/DB)
        raw = read(work/PROFILE, 256*1024)
        private_write(folder/PROFILE, raw)
        meta = inspect(folder/DB, folder/PROFILE, when)
        require(meta['scope'] == ticket['index']['scope'], 'perfil_cambiado')
        require(meta['last'] >= ticket['meta']['last'] and
                all(meta['counts'].get(k,-1) >= n for k,n in ticket['meta']['counts'].items()), 'perdida_de_historial')
        if ticket['mode'] == 'current' and meta['history'] == ticket['meta']['history']:
            return None
        # Una cuenta no puede perder ni reescribir evidencia anterior en este formato.
        require(inspect(work/'base.sqlite', work/PROFILE, when) == ticket['meta'], 'base_modificada')
        with closing(readonly(folder/DB)) as db:
            db.execute('ATTACH DATABASE ? AS prior', ((work/'base.sqlite').resolve().as_uri()+'?mode=ro',))
            for table in ticket['meta']['counts']:
                lost = db.execute('SELECT * FROM prior.'+table+' EXCEPT SELECT * FROM main.'+table+' LIMIT 1')
                require(lost.fetchone() is None, 'historial_modificado')
        summary(folder, when)
        control = {**meta, 'format': FORMAT, 'n': base['n']+1, 'parent': base['sha256']}
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, 'w', compression=zipfile.ZIP_DEFLATED) as z:
            z.write(folder/DB, DB)
            z.writestr(PROFILE, raw)
            z.writestr(CONTROL, encoded(control))
        data = buf.getvalue()
        require(len(data) <= LIMIT, 'paquete_excesivo')
        checksum = digest(data)
        name = f"{ticket['index']['slot']}-g{control['n']:06d}-{checksum[:12]}.zip"
        ref = {'name': name, 'sha256': checksum, 'n': control['n'], 'parent': control['parent']}
        with tempfile.TemporaryDirectory(dir=work) as probe:
            require(unpack(data, ref, Path(probe), meta['scope'], when) == meta, 'relectura_fallida')
        private_write(output/name, data)
        return ref
