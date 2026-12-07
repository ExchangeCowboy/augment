"""Minimal builder inputs, not an expected archive. Builder supplies actual manifests/bytes."""
from pathlib import Path

ENTRY_POINTS = ('INSTALLATION.md','augment.cmd','start.ps1','install.cmd','install.ps1','install-command.ps1','install.sh')
NOTICES = ('LICENSE','NOTICE','RELEASE_NOTES.md')

def workspace(root):
    root = Path(root)
    files = {
        'code/package.json':'{}', 'code/package-lock.json':'{}',
        'augment/app/package.json':'{"scripts":{"start":"node cli.ts"}}', 'augment/app/package-lock.json':'{}',
        'code/identity/soul.md':'# Soul\n', 'code/config/augment.toml':'first_run = true\n',
        'code/skills/fixture/SKILL.md':'fixture',
    }
    for relative, text in {'app/cli.ts':'fixture CLI','tools/fixture/tool.json':'{}',
                           'app/prompts/runtime/compacted.md':'compacted.md',
                           'app/prompts/runtime/decision-limit.md':'decision-limit.md'}.items():
        files['code/'+relative] = text; files['augment/'+relative] = text
    for name in ENTRY_POINTS:
        files['code/'+name] = name;files['augment/app/'+name] = name
    for name in NOTICES:
        files[name] = name;files['augment/app/'+name] = name
    for relative,text in files.items():
        path=root/relative;path.parent.mkdir(parents=True,exist_ok=True);path.write_text(text)
    return root

if __name__ == '__main__':
    import argparse
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('root',type=Path)
    workspace(parser.parse_args().root)
