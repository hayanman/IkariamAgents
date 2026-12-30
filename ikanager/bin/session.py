#!/usr/bin/env python3
"""Inicio, cierre y publicación de sesiones de Ikanager. Python 3.11+ y Node 24."""
import argparse
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'src'))
from checkpoint import (Blocked, Damaged, DB, PROFILE, FORMAT, HEX, LIMIT, digest, encoded,
                        inspect, instant, now, pack, private_write, profile_info, read, require,
                        summary, unpack)

TICKET = 'sesion.json'
DRAFT = 'candidato.json'


def simple(name):
    require(isinstance(name, str) and re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]{0,155}', name),
            'nombre_invalido')
    return name


def index_name(slot):
    return simple(slot)+'-Inicio.json'


class Store:
    """Lectura por nombre exacto. Los archivos grandes se resuelven por ID y versión."""
    def __init__(self, args):
        self.folder = args.folder
        if self.folder:
            require(self.folder.is_dir(), 'almacen_ausente')
        else:
            require(args.download and args.download.is_file(), 'falta_proveedor')
            self.download = args.download.resolve()
            self.listing = json.load(sys.stdin)
            require(not self.listing.get('next_cursor') and not self.listing.get('warnings'),
                    'listado_incompleto')

    def get(self, name):
        simple(name)
        if self.folder:
            path = self.folder/name
            if not path.exists() or path.stat().st_size == 0:
                raise Damaged('ausente')
            data = read(path)
            return data, {'id': name, 'version': digest(data)}
        hits = [(i,f) for i,f in enumerate(self.listing['items'])
                if f['path'] == '/Ikanager/'+name and f.get('kind') == 'file']
        if not hits:
            raise Damaged('ausente')
        require(len(hits) == 1, 'nombre_ambiguo')
        i, item = hits[0]
        require(item['name'] == name and 0 < item['size_bytes'] <= LIMIT, 'objeto_invalido')
        tag = {'id': item['library_file_id'], 'version': str(item['version_id'])}
        # El proveedor autorizado resuelve la copia exacta y conserva sus metadatos.
        with tempfile.TemporaryDirectory(dir='.', prefix='.lectura-') as tmp:
            request = {'result': self.listing, 'selection': f'{i:03d}', 'destination': Path(tmp).name}
            p = subprocess.run([sys.executable, str(self.download)], input=encoded(request),
                               capture_output=True, timeout=120)
            require(p.returncode == 0, 'transferencia_fallida')
            status = json.loads(p.stdout)
            require(not status.get('warnings') and not status.get('uninstalled') and
                    len(status.get('files', [])) == 1, 'transferencia_incompleta')
            path = Path(tmp)/'Ikanager'/name
            require(os.getxattr(path, 'user.library-file-id').decode() == tag['id'] and
                    os.getxattr(path, 'user.library-file-version').decode() == tag['version'],
                    'version_cambiada')
            data = read(path)
            require(len(data) == item['size_bytes'], 'tamano_distinto')
            return data, tag

    def head(self, slot):
        try:
            raw, tag = self.get(index_name(slot))
        except Damaged as e:
            if str(e) != 'ausente':
                raise
            return None, None
        require(len(raw) < 32768, 'indice_excesivo')
        doc = json.loads(raw)
        require(doc['format'] == FORMAT and doc['slot'] == slot and HEX.fullmatch(doc['scope']),
                'indice_incompatible')
        a, b = doc['current'], doc['previous']
        for ref in (a, b):
            require(type(ref['n']) is int and ref['n'] >= 0 and HEX.fullmatch(ref['sha256']) and
                    simple(ref['name']).endswith('.zip') and ref['name'].startswith(slot+'-') and
                    ref['tag']['id'] and ref['tag']['version'], 'referencia_invalida')
        require(a['n'] == b['n']+1 and a['parent'] == b['sha256'] and
                a['name'] != b['name'], 'cadena_incompatible')
        return doc, tag


def launch(store, args):
    slot = simple(args.slot)
    work = args.work
    require(not work.exists() and not work.is_symlink(), 'sesion_existente')
    when = instant(args.at) if args.at else now()
    index, base = store.head(slot)
    if args.seed:
        require(index is None and not args.at and args.seed.startswith(slot+'-')
                and args.seed.endswith('.zip'), 'inicio_ya_definido')
        blob, origin = store.get(args.seed)
        with zipfile.ZipFile(io.BytesIO(blob)) as archive:
            require(archive.getinfo(PROFILE).file_size <= 256*1024, 'perfil_excesivo')
            _, scope = profile_info(archive.read(PROFILE))
        ref = {'name': args.seed, 'n': 0, 'tag': origin, 'parent': None, 'sha256': digest(blob)}
        index = {'format': FORMAT, 'slot': slot, 'current': ref, 'scope': scope, 'previous': None}
    require(index is not None, 'falta_indice')
    for key in ('current', 'previous'):
        ref = index[key]
        require(ref is not None, 'sin_copia_valida')
        try:
            if not args.seed:
                blob, origin = store.get(ref['name'])
                require(origin == ref['tag'] or store.folder is not None, 'objeto_sustituido')
            with tempfile.TemporaryDirectory(dir=work.parent) as tmp:
                target = Path(tmp)/'sesion'
                target.mkdir()
                details = unpack(blob, ref, target, index['scope'], when)
                brief = summary(target, when)
                mode = ('fallback' if key == 'previous' else 'replay' if args.at else
                        'seed' if args.seed else 'current')
                if mode in ('fallback', 'replay'):
                    (target/DB).chmod(0o400)
                else:
                    private_write(target/'base.sqlite', read(target/DB))
                    (target/'base.sqlite').chmod(0o400)
                ticket = {'index': index, 'tag': base, 'meta': details, 'mode': mode, 'when': when}
                private_write(target/TICKET, encoded(ticket))
                # Una segunda apertura sobre la misma ruta debe fallar, incluso con dos procesos.
                if os.name == 'nt':
                    # rename en Windows ya rechaza el destino si otro proceso ganó.
                    os.rename(target, work)
                else:
                    work.mkdir()
                    os.replace(target, work)
                receipt = {'copia': ref['n'], **brief}
                if mode == 'fallback':
                    # El respaldo puede preceder a una intervención que solo conoce el índice.
                    receipt = {'copia': ref['n'], 'estado':'respaldo', 'soloLectura': True,
                               'revisarHistorial': True, 'vigentes': 0, 'objetivo': brief['objetivo']}
                    if index.get('checkShipments') or brief.get('revisarEnvios'):
                        receipt['revisarEnvios'] = True
                if mode == 'replay':
                    receipt['simulacion'] = True
                return receipt
        except Damaged:
            if key == 'previous' or args.seed:
                raise Blocked('sin_copia_valida')
    raise Blocked('sin_copia_valida')


def load_ticket(work):
    ticket = json.loads(read(work/TICKET, 256*1024))
    require(ticket['mode'] in ('current', 'seed'), 'solo_lectura')
    return ticket


def prepare(work):
    ticket = load_ticket(work)
    if (work/DRAFT).exists():
        return json.loads(read(work/DRAFT, 32768))
    output = work/'salida'
    output.mkdir(exist_ok=True)
    require(not output.is_symlink(), 'ruta_invalida')
    ref = pack(work, ticket, output)
    if ref:
        private_write(work/DRAFT, encoded(ref))
    return ref


def check_head(store, ticket):
    slot = ticket['index']['slot']
    doc, actual = store.head(slot)
    require(actual == ticket['tag'] and
            ((doc is None and ticket['mode'] == 'seed') or doc == ticket['index']),
            'conflicto_de_version')
    return slot


def propose(store, work, uploaded=None):
    """Solo propone un índice después de comprobar el ZIP en el destino."""
    ticket = load_ticket(work)
    slot = check_head(store, ticket)
    ref = json.loads(read(work/DRAFT, 32768))
    blob, tag = store.get(ref['name'])
    require(store.folder or uploaded == tag['id'], 'destino_ajeno')
    require(digest(blob) == ref['sha256'], 'lectura_distinta')
    parent = ticket['index']['current']
    require(ref['n'] == parent['n']+1 and ref['parent'] == parent['sha256'], 'origen_distinto')
    with tempfile.TemporaryDirectory(dir=work) as probe:
        meta = unpack(blob, ref, Path(probe), ticket['index']['scope'], now())
    # Una sesión que ha seguido escribiendo después de preparar el corte debe rehacerlo.
    require(meta == inspect(work/DB, work/PROFILE, now()), 'sesion_modificada')
    doc = {**ticket['index'], 'current': {**ref, 'tag': tag}, 'previous': parent,
           'checkShipments': bool(summary(work, now()).get('revisarEnvios'))}
    return index_name(slot), encoded(doc)+b'\n', ticket['tag']


def lock_writer(lock):
    """Un único escritor local hasta cerrar el descriptor al salir del bloque."""
    if os.name == 'nt':
        import msvcrt
        lock.seek(0)
        msvcrt.locking(lock.fileno(), msvcrt.LK_LOCK, 1)
    else:
        import fcntl
        fcntl.flock(lock, fcntl.LOCK_EX)


def install_index(source, target):
    if os.name == 'nt':
        import ctypes
        from ctypes import wintypes
        move = ctypes.WinDLL('kernel32', use_last_error=True).MoveFileExW
        move.argtypes = [wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD]
        move.restype = wintypes.BOOL
        replace_existing, write_through = 1, 8
        if not move(str(source), str(target), replace_existing | write_through):
            raise ctypes.WinError(ctypes.get_last_error())
        return
    os.replace(source, target)
    fd = os.open(target.parent, os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def publish_local(store, work):
    """Ejemplo de proveedor con bloqueo de escritores y sustitución atómica del índice."""
    with open(store.folder/'.escritura', 'a+b') as lock:
        lock_writer(lock)
        check_head(store, load_ticket(work))
        ref = prepare(work)
        if not ref:
            return {'estado': 'sin_cambios'}
        path = store.folder/ref['name']
        if not path.exists():
            private_write(path, read(work/'salida'/ref['name']))
        name, raw, _ = propose(store, work)
        with tempfile.TemporaryDirectory(dir=store.folder) as tmp:
            p = Path(tmp)/name
            private_write(p, raw)
            install_index(p, store.folder/name)
        return {'estado': 'guardado', 'copia': ref['n']}


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='operation', required=True)
    for op in ('start', 'prepare', 'propose', 'save'):
        cmd = sub.add_parser(op)
        if op == 'start':
            cmd.add_argument('slot')
            cmd.add_argument('--seed')
            cmd.add_argument('--at')
        if op == 'propose':
            cmd.add_argument('--uploaded')
        cmd.add_argument('work', type=Path)
        if op != 'prepare':
            providers = cmd.add_mutually_exclusive_group(required=True)
            providers.add_argument('--folder', type=Path)
            if op != 'save':
                providers.add_argument('--download', type=Path)
    args = parser.parse_args()
    work = args.work
    if args.operation == 'prepare':
        ref = prepare(work)
        return {'archivo': ref['name']} if ref else {'estado': 'sin_cambios'}
    store = Store(args)
    if args.operation == 'start':
        return launch(store, args)
    if args.operation == 'save':
        return publish_local(store, work)
    name, raw, expected = propose(store, work, args.uploaded)
    target = work/'salida'/name
    if target.exists():
        require(read(target, 32768) == raw, 'propuesta_distinta')
    else:
        private_write(target, raw)
    return {'archivo': name, 'base': expected, 'estado': 'pendiente_de_confirmacion'}


if __name__ == '__main__':
    try:
        print(json.dumps(main(), ensure_ascii=False, separators=(',', ':')))
    except Exception as e:
        reason = str(e) if isinstance(e, Blocked) else 'datos_o_acceso_invalidos'
        print(json.dumps({'estado':'bloqueado', 'causa':reason}, separators=(',', ':')), file=sys.stderr)
        sys.exit(1)
