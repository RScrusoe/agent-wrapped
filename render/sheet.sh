#!/bin/zsh
# Render stills at the given times and tile them 4-up per row into out/stills/sheet.jpg for quick review.
set -e
cd "${0:A:h}/.."
bun player/build.ts >/dev/null && python3 collect.py --stats out/stats.json --bake player/dist/wrapped.template.html --html out/wrapped.html >/dev/null
bun render/render.ts stills "$@" >/dev/null
n=$#; args=(); filt=""; layout=()
for i in {1..$n}; do
  args+=(-i "out/stills/t_${@[$i]}.jpg"); j=$((i-1))
  filt+="[$j]scale=405:720[v$j];"
  col=$((j % 4)); row=$((j / 4))
  layout+=("$((col*405))_$((row*720))")
done
inputs=""; for j in {0..$((n-1))}; do inputs+="[v$j]"; done
ffmpeg -loglevel error -y "${args[@]}" -filter_complex "${filt}${inputs}xstack=inputs=${n}:layout=${(j:|:)layout}:fill=black" out/stills/sheet.jpg
echo out/stills/sheet.jpg
