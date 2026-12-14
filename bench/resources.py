"""Linux child resource accounting for one complete fixture driver batch."""
import json
import os
import resource
import subprocess
import sys

tool, iterations = sys.argv[1:]
daemon = None
try:
    if tool == 'appium':
        with open('.tmp/appium.log', 'w') as log:
            daemon = subprocess.Popen(['appium', '--address', '127.0.0.1'],
                                      stdout=log, stderr=subprocess.STDOUT)
        subprocess.run(['curl', '--retry', '20', '--retry-connrefused', '--retry-delay', '1',
                        '-fsS', 'http://127.0.0.1:4723/status'], check=True, stdout=subprocess.DEVNULL)
    result = subprocess.run(['node', 'bench/fixture.mjs', tool, iterations])
    sys.exit(result.returncode)
finally:
    if daemon is not None:
        daemon.terminate()
        try:
            daemon.wait(timeout=10)
        except subprocess.TimeoutExpired:
            daemon.kill()
            daemon.wait()
    usage = resource.getrusage(resource.RUSAGE_CHILDREN)
    print('DRIVER_RESOURCES ' + json.dumps(dict(
        tool=tool, iterations=int(iterations), sha=os.environ.get('GITHUB_SHA'),
        userSeconds=usage.ru_utime, systemSeconds=usage.ru_stime,
        largestChildPeakKiB=usage.ru_maxrss)))
