# -*- coding: utf-8 -*-
"""幕星 MX 无窗口启动器（EXE）
- 双击后先检测 http://127.0.0.1:8787 是否已在运行且是【本版本】的服务
- 若 8787 被别的版本/别的服务占用（例如旧安装目录残留），先清掉占用者再启动自己的
- 未运行则以无控制台窗口方式后台启动内置 node + server/index.js
- 等端口就绪后用 Edge/Chrome 的 --app 模式打开（任务栏图标跟随网页图标，不再有黑窗口）
"""
import os, sys, time, subprocess, webbrowser, urllib.request, ctypes, shutil, json

PORT = 8787
URL = f"http://localhost:{PORT}"

def app_dir():
    if getattr(sys, 'frozen', False):
        return os.path.dirname(os.path.abspath(sys.executable))
    return os.path.dirname(os.path.abspath(__file__))

def local_version():
    """读本目录 package.json 的版本号，用于校验 8787 上跑的是不是自己"""
    try:
        p = os.path.join(app_dir(), 'package.json')
        with open(p, 'r', encoding='utf-8') as f:
            return json.load(f).get('version', '')
    except Exception:
        return ''

def msg_box(text, title='幕星 MX'):
    try:
        ctypes.windll.user32.MessageBoxW(0, text, title, 0x40)
    except Exception:
        pass

def health_version(timeout=1.0):
    """返回 8787 上服务的版本号；连不上或非本软件返回 None"""
    try:
        with urllib.request.urlopen(f"{URL}/api/health", timeout=timeout) as r:
            if r.status != 200:
                return None
            data = json.loads(r.read().decode('utf-8', 'replace'))
            # 确认是幕星自己的服务（name 字段），避免误认其它软件
            if '幕星' not in str(data.get('name', '')):
                return None
            return data.get('version')
    except Exception:
        return None

def is_up(timeout=1.0):
    """只有 8787 上是【本版本】的幕星服务才算已启动，杜绝旧服务占位导致白屏"""
    hv = health_version(timeout)
    return hv is not None and hv == local_version()

def kill_port_owner():
    """清掉占用 8787 的进程（旧版残留服务等），让本版本能绑定端口"""
    try:
        out = subprocess.run(['netstat', '-ano', '-p', 'TCP'], capture_output=True, text=True, timeout=8).stdout
        pids = set()
        for line in out.splitlines():
            if f':{PORT}' in line and 'LISTENING' in line.upper():
                parts = line.split()
                if parts:
                    pids.add(parts[-1])
        for pid in pids:
            if pid and pid.isdigit():
                subprocess.run(['taskkill', '/PID', pid, '/F', '/T'],
                               capture_output=True, timeout=8)
    except Exception:
        pass

def launch_browser():
    base = app_dir()
    candidates = []
    for env in ('ProgramFiles(x86)', 'ProgramFiles', 'LOCALAPPDATA'):
        p = os.environ.get(env, '')
        if not p:
            continue
        candidates += [
            os.path.join(p, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
            os.path.join(p, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        ]
    # 低配机（≤4线程 / VH_PERF=lite）不强制忽略 GPU 黑名单：HD630 被拦本就是保护，硬解禁会把核显推满
    low = os.environ.get('VH_PERF', '').lower() == 'lite'
    try:
        import multiprocessing
        low = low or multiprocessing.cpu_count() <= 4
    except Exception:
        pass
    args = ['--app=' + URL, '--enable-gpu-rasterization', '--enable-zero-copy']
    if not low:
        args.append('--ignore-gpu-blocklist')
    for exe in candidates:
        if os.path.isfile(exe):
            try:
                subprocess.Popen([exe] + args, close_fds=True)
                return
            except Exception:
                pass
    webbrowser.open(URL)

def main():
    if is_up():
        launch_browser()
        return
    base = app_dir()
    node = os.path.join(base, 'node', 'node.exe')
    server = os.path.join(base, 'server', 'index.js')
    if not os.path.isfile(node) or not os.path.isfile(server):
        msg_box('未找到 node 运行时或服务端文件。\n请确认「幕星MX.exe」与 node、server 文件夹在同一目录。')
        return
    # 端口上有服务但版本不对/不是幕星 → 先清掉占用者，避免启动失败或打开旧服务白屏
    if health_version() is not None:
        kill_port_owner()
        time.sleep(1.0)
    env = os.environ.copy()
    env['PORT'] = str(PORT)
    env['NODE_OPTIONS'] = '--max-old-space-size=4096'
    logdir = os.path.join(base, 'data', 'logs')
    os.makedirs(logdir, exist_ok=True)
    logfile = open(os.path.join(logdir, 'launcher-node.log'), 'a', encoding='utf-8', errors='ignore')
    flags = 0
    if os.name == 'nt':
        flags = 0x08000000 | 0x00000200  # CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP
    try:
        subprocess.Popen([node, server], cwd=base, env=env, stdin=subprocess.DEVNULL, stdout=logfile, stderr=logfile,
                         creationflags=flags, close_fds=True)
    except Exception as e:
        msg_box('启动失败：' + str(e))
        return
    for _ in range(60):
        time.sleep(0.25)
        if is_up():
            launch_browser()
            return
    msg_box('服务启动超时。请查看 data\\logs\\launcher-node.log 或 app.log。\n也可在 cmd 中手动运行 node server\\index.js 排查。')

if __name__ == '__main__':
    main()
