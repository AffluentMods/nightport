"""Import two specific reviewed OpenGameArt SFX collections to local Shared only.
Arguments: directory containing UI_SFX_Set.zip and rpg_sound_pack.zip, shared assets root.
"""
import hashlib, json, sys, zipfile, io, wave
from pathlib import Path

def sha(buf):
    return hashlib.sha256(buf).hexdigest()

def ingest(slug, author, name, expected, count):
    archive=Path(sys.argv[1])/name
    if sha(archive.read_bytes()) != expected:
        raise ValueError('Unreviewed archive')
    url='https://opengameart.org/content/'+slug
    folder=Path(sys.argv[2])/'free_cc0'/slug
    rows=[]
    files={}
    with zipfile.ZipFile(archive) as z:
        for key in sorted(z.namelist()):
            if key.startswith('__MACOSX/') or not key.endswith('.wav'):
                continue
            buf=z.read(key)
            with wave.open(io.BytesIO(buf),'rb') as audio:
                if not audio.getnframes():
                    raise ValueError('Empty clip')
            file=str(len(rows)+1).zfill(3)+'-'+Path(key).name
            files[file]=buf
            rows.append(dict(id=slug+'-'+file[:3],sourceId=key,author=author,url=url,
                download='https://opengameart.org/sites/default/files/'+name,file=file,
                verifiedOn='2026-12-30',license='CC0-1.0',sha256=sha(buf)))
    if len(rows)!=count:
        raise ValueError('Unexpected file count')
    folder.mkdir(parents=True,exist_ok=False)
    for file,buf in files.items():
        (folder/file).write_bytes(buf)
    (folder/'LICENSE_MANIFEST.json').write_text(json.dumps(dict(archiveSha256=expected,
        licenseUrl='https://creativecommons.org/publicdomain/zero/1.0/',assets=rows),indent=2))
    (folder/'License.txt').write_text(author+' / '+url+' / CC0 1.0 per author listing, checked 2026-12-30. https://creativecommons.org/publicdomain/zero/1.0/')

ingest('51-ui-sound-effects-buttons-switches-and-clicks','Kenney Vleugels','UI_SFX_Set.zip',
       '66026b9e39859b85964dbb3ee7a2d1fc46a6a406bb3e97c8b0defee0e25fb369',51)
ingest('rpg-sound-pack','artisticdude','rpg_sound_pack.zip',
       'f80754a9c04854e30c9da89d0186540ad097309d98b41387b6e83029e2601421',96)
