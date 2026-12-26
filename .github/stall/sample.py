# Temporary (stall hunt): every 20 ms, what each worker thread of Chromium's renderers does, on the clock Chromium's trace uses.
import os, sys, time

out = open(sys.argv[1], 'w', buffering=1 << 16)
end = time.monotonic() + float(sys.argv[2])


def read(p):
    try:
        with open(p) as f:
            return f.read().strip()
    except OSError:
        return ''


pids, scan = [], 0
last = {}
while (now := time.monotonic()) < end:
    if now > scan:
        scan = now + 1
        pids = [p for p in os.listdir('/proc') if p.isdigit() and '--type=renderer' in read(f'/proc/{p}/cmdline')]
        cpu = [l.split()[1:9] for l in read('/proc/stat').splitlines()[1:] if l.startswith('cpu')]
        out.write(f"C {now:.4f} steal {[c[7] for c in cpu]} idle {[c[3] for c in cpu]} psi {read('/proc/pressure/cpu')[:60]} io {read('/proc/pressure/io')[:60]} mem {read('/proc/pressure/memory')[:60]}\n")
    for p in pids:
        try:
            tasks = os.listdir(f'/proc/{p}/task')
        except OSError:
            continue
        for t in tasks:
            b = f'/proc/{p}/task/{t}/'
            if 'DedicatedWorker' not in read(b + 'comm'):
                continue
            st = read(b + 'stat').rsplit(')', 1)[-1].split()
            if not st:
                continue
            ss = (read(b + 'schedstat') + ' 0 0 0').split()
            # state, CPU, ran and waited for a CPU since the last look (ms), major faults, where it sleeps in the kernel
            r, w = int(ss[0]), int(ss[1])
            lr, lw = last.get(t, (r, w))
            last[t] = (r, w)
            out.write(f"T {now:.4f} {p} {t} {st[0]} cpu{st[36]} ran {(r - lr) / 1e6:.1f} waited {(w - lw) / 1e6:.1f} maj {st[9]} {read(b + 'wchan')} {read(b + 'syscall')[:24]}\n")
    time.sleep(max(0, 0.02 - (time.monotonic() - now)))
