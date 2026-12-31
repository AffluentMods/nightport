"""Rebuild from the verified Kenney release, never from a directory scan."""
import sys, hashlib, json, zipfile, re
from pathlib import Path
src, shared, dest = map(Path,sys.argv[1:])
digest = lambda b: hashlib.sha256(b).hexdigest()
archive=digest(src.read_bytes())
if archive!='f2193d072726d6758a5f7871b2dcc54dcce0d5c35c6f0a62f92549b327c81232':
    raise ValueError('Different archive. Recheck license and contents before updating.')
url='https://opengameart.org/content/interface-sounds'
download='https://opengameart.org/sites/default/files/kenney_interfaceSounds.zip'
date='2026-12-30'
folder=shared/'free_cc0'/'kenney-interface-1'
folder.mkdir(parents=True,exist_ok=False)
assets=[]
rows=[]
with zipfile.ZipFile(src) as z:
    (folder/'License.txt').write_bytes(z.read('License.txt'))
    for key in sorted(z.namelist()):
        if not re.fullmatch(r'Audio/[A-Za-z0-9_-]+\.ogg',key): continue
        buf=z.read(key)
        if buf[:4]!=b'OggS':raise ValueError(key)
        file=Path(key).name
        id='kenney-interface-'+Path(file).stem
        (folder/file).write_bytes(buf)
        assets.append(dict(id=id,name=Path(file).stem.replace('_',' ').title(),category='Interface',style='UI',
            tier='audio',triangles=0,format='ogg',modelFile=file,source=url,license='CC0-1.0',attribution='Kenney',sha256=digest(buf)))
        rows.append(dict(id=id,sourceId=key,url=url,download=download,author='Kenney',license='CC0-1.0',
            verifiedOn=date,file=file,sha256=digest(buf)))
if len(rows)!=100:raise ValueError('Unexpected track count')
(folder/'LICENSE_MANIFEST.json').write_text(json.dumps(dict(archiveSha256=archive,assets=rows),indent=2))
(folder/'manifest.json').write_text(json.dumps(dict(packId='kenney-interface',packName='Interface Sounds',version='1.0',author='Kenney',
    license='CC0-1.0',createdAt=date+'T00:00:00Z',assets=assets),indent=2))
with zipfile.ZipFile(dest,'w',zipfile.ZIP_DEFLATED) as out:
    for name in ['License.txt','manifest.json','LICENSE_MANIFEST.json']+[r['file'] for r in rows]:
        out.writestr(zipfile.ZipInfo(name),(folder/name).read_bytes(),compress_type=zipfile.ZIP_DEFLATED)
