#!/bin/sh
# The system packages from archive.ubuntu.com, not from the regional mirror the runner's image names, which has served
# them at 25 to 45 kB/s: over an hour of a job's 90 minutes. The runners' images list their mirrors in apt-mirrors.txt
# (`mirror+file:` in ubuntu.sources); a container's image names one in ubuntu.sources itself. Run as root.
set -eu
for f in "${APT_DIR:-/etc/apt}/apt-mirrors.txt" "${APT_DIR:-/etc/apt}/sources.list.d/ubuntu.sources"; do
  [ -f "$f" ] || continue
  sed -i -E 's#https?://[a-z0-9.-]+\.archive\.ubuntu\.com/ubuntu#http://archive.ubuntu.com/ubuntu#g' "$f"
done
