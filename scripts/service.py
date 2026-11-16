#!/usr/bin/env python3
"""Generate or install a per-user launchd/systemd service without root."""
import argparse
import os
from pathlib import Path
import plistlib
import shlex
import subprocess
import sys

ROOT=Path(__file__).resolve().parents[1]
LABEL='com.simpleflow.collector'

def render(platform,config,python):
    command=[str(python),str(ROOT/'collector.py'),'--config',str(config)]
    if platform=='macos':
        return plistlib.dumps(dict(Label=LABEL,ProgramArguments=command,WorkingDirectory=str(ROOT),
            RunAtLoad=True,KeepAlive=True,ThrottleInterval=10,ProcessType='Background',
            StandardOutPath=str(ROOT/'.data/service.stdout.log'),StandardErrorPath=str(ROOT/'.data/service.stderr.log')))
    quote=lambda s:'"'+str(s).replace('\\','\\\\').replace('"','\\"').replace('%','%%')+'"'
    return ('[Unit]\nDescription=SimpleFlow single-exporter collector\nAfter=network-online.target\n\n[Service]\nType=simple\n'
            f'WorkingDirectory={quote(ROOT)}\nExecStart={" ".join(quote(s) for s in command)}\n'
            'Restart=on-failure\nRestartSec=5\nTimeoutStopSec=30\nNoNewPrivileges=true\n\n[Install]\nWantedBy=default.target\n').encode()

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--config',required=True,type=Path)
    p.add_argument('--python',type=Path,default=Path(sys.executable))
    p.add_argument('--platform',choices=['macos','linux'],default='macos' if sys.platform=='darwin' else 'linux')
    p.add_argument('--output',type=Path)
    p.add_argument('--install',action='store_true',help='Install and start the current user service')
    args=p.parse_args();config=args.config.resolve()
    if not config.is_file():p.error('config does not exist')
    sys.path.insert(0,str(ROOT))
    from operations import parse_args
    parse_args(ROOT,['--config',str(config)])
    (ROOT/'.data').mkdir(exist_ok=True)
    if args.install:
        path=Path.home()/('Library/LaunchAgents/'+LABEL+'.plist' if args.platform=='macos' else '.config/systemd/user/simpleflow.service')
    else:
        path=args.output or ROOT/'.data'/('simpleflow.plist' if args.platform=='macos' else 'simpleflow.service')
    path.parent.mkdir(parents=True,exist_ok=True)
    path.write_bytes(render(args.platform,config,args.python.absolute()))
    print(f'Wrote {path}')
    if not args.install:
        print('Run with --install after stopping any foreground collector to enable automatic startup.')
        return
    if args.platform=='macos':
        domain=f'gui/{os.getuid()}'
        subprocess.run(['launchctl','bootout',domain+'/'+LABEL],capture_output=True)
        subprocess.run(['launchctl','bootstrap',domain,str(path)],check=True)
        print('Installed: starts at login and restarts after exit. Stop with: launchctl bootout '+shlex.quote(domain+'/'+LABEL))
    else:
        subprocess.run(['systemctl','--user','daemon-reload'],check=True)
        subprocess.run(['systemctl','--user','enable','--now','simpleflow.service'],check=True)
        print('Installed user service. To run before login, an administrator can enable lingering for this account.')

if __name__=='__main__':main()
