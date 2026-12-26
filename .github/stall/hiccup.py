# Temporary (stall hunt): does the machine itself stop a busy CPU? One spinning process per CPU, 15 s, gaps over 20 ms.
import multiprocessing as mp, os, time


def spin(c):
    os.sched_setaffinity(0, {c})
    end = time.monotonic() + 15
    last = time.monotonic()
    gaps = []
    while last < end:
        now = time.monotonic()
        if now - last > 0.02:
            gaps.append(round((now - last) * 1000))
        last = now
    return c, len(gaps), sorted(gaps)[-6:]


if __name__ == '__main__':
    n = os.cpu_count()
    with mp.Pool(n) as p:
        print('HICCUP', p.map(spin, range(n), chunksize=1))
