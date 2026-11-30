#!/usr/bin/env bash
# Turns the walk e2e/demo/demo.spec.ts recorded (npm run demo runs both) into the videos under docs/demo/: one for each
# list of frames the walk wrote, which are the whole walk, netatlas-demo, and a clip of each view. Each is an MP4 in
# H.264, which every browser plays. A video the walk chose a poster frame for, the whole walk, which the landing page and
# the README show, also gets that frame as a WebP poster. The frames are JPEGs, each held for as long as the screen
# showed it, and are made into 25 frames a second. It writes site/data/demo.toml, which the landing page reads for the
# day the walk was recorded and the whole walk's length; nothing on the site reads the clips' lengths today, and no page
# links the clips, which the site still publishes. ffmpeg runs in the image pinned in ffmpeg-image beside this script
# by version and digest, so nothing is installed on the machine; the image's own entrypoint, which runs ffmpeg as the
# owner of its input, is bypassed, and the files are written as the user who runs this.
set -euo pipefail
# An empty or unpinned file would otherwise reach docker run and pull whatever the tag points to now.
pin="$(dirname "$0")/ffmpeg-image"
image=$(cat "$pin" 2>/dev/null) || true
if [[ ! $image =~ ^[^[:space:]@]+:[0-9]+\.[0-9]+\.[0-9]+@sha256:[0-9a-f]{64}$ ]]; then
  echo "encode-demo.sh: $pin must hold the ffmpeg image tagged with its version and pinned by digest (<image>:<major>.<minor>.<patch>@sha256:<digest>)" >&2
  exit 1
fi
root=$(cd "$(dirname "$0")/.." && pwd)
recorded="$root/e2e/.generated/demo"
out="$root/docs/demo"
data="$root/site/data/demo.toml"
# The videos are the lists the walk wrote, so a view the walk adds is encoded without a change here.
videos=()
for list in "$recorded"/*.ffconcat; do
  [[ -f $list ]] && videos+=("$(basename "$list" .ffconcat)")
done
if ((${#videos[@]} == 0)); then
  echo "encode-demo.sh: $recorded holds no recording; record the walk with npm run demo" >&2
  exit 1
fi
# demo.toml is written aside and moved into place at the end, so a run that stops leaves the one before untouched.
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# The files of an earlier run go first, so docs/demo/ holds this recording's alone.
mkdir -p "$out"
rm -f "$out"/*.mp4 "$out"/*.webp
# 25 frames a second, at the recording's size and in the video range.
frames='fps=25,scale=in_range=pc:out_range=tv,format=yuv420p'
run() { # <program>, then its arguments, read in the recording and written to docs/demo/
  local program=$1
  shift
  docker run --rm --user "$(id -u):$(id -g)" --entrypoint "/usr/local/bin/$program" \
    -v "$recorded:/recorded:ro" -v "$out:/out" -w /recorded "$image" -hide_banner -loglevel error "$@"
}
{
  echo "# Written by scripts/encode-demo.sh, which made the videos under docs/demo/: the day the walk was recorded (UTC), and"
  echo "# for each video its length in whole seconds as ffprobe reads it."
  # The walk writes its lists when it ends, so their time is when it was recorded.
  echo "recorded = '$(date -u -r "$recorded/${videos[0]}.ffconcat" +%F)'"
} >"$work/demo.toml"
for video in "${videos[@]}"; do
  # Text on a still screen: the slow preset and a constant quality keep it sharp in few bytes; faststart puts the
  # index first, so a browser starts playing before the whole file has come. A JPEG's colours use the full range, which
  # the video's are moved to the range players expect of video.
  # The list names its last frame twice, since the concat demuxer does not hold the last entry for its duration, and
  # ffmpeg then shows that frame for its duration twice; the video is cut at the sum of the list's durations.
  length=$(awk '/^duration / { sum += $2 } END { printf "%.3f", sum }' "$recorded/$video.ffconcat")
  run ffmpeg -f concat -i "$video.ffconcat" -vf "$frames" -t "$length" -c:v libx264 -preset slow -crf 22 \
    -profile:v high -movflags +faststart -an "/out/$video.mp4"
  # A poster loads with the page, so it is kept small: at quality 75 the text still reads (a poster was 38 kB, and 47
  # at 82).
  if [[ -f $recorded/$video.poster.jpg ]]; then
    run ffmpeg -i "$video.poster.jpg" -c:v libwebp -quality 75 -compression_level 6 "/out/$video.webp"
  fi
  seconds=$(run ffprobe -v error -show_entries format=duration -of csv=p=0 "/out/$video.mp4")
  printf '\n[%s]\nseconds = %d\n' "$video" "$(awk -v d="$seconds" 'BEGIN { print int(d + 0.5) }')" >>"$work/demo.toml"
  for file in "$out/$video".*; do
    printf '%s: %d bytes\n' "${file#"$root/"}" "$(wc -c <"$file")"
  done
  echo "  $seconds seconds"
done
mv "$work/demo.toml" "$data"
echo "wrote ${data#"$root/"}"
