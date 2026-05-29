#!/usr/bin/env bash
# Generate sound effects via ElevenLabs API.
# Reads API key from .env.local (ELEVENLABS_API_KEY=...)
# Usage: ./scripts/generate_sounds.sh
set -e

cd "$(dirname "$0")/.."
if [ -f .env.local ]; then
  set -a; source .env.local; set +a
fi
if [ -z "$ELEVENLABS_API_KEY" ]; then
  echo "ERROR: ELEVENLABS_API_KEY not set (put in .env.local)"
  exit 1
fi

OUT=client/public/sounds
mkdir -p "$OUT"

generate() {
  local file="$1"
  local prompt="$2"
  local dur="$3"
  local influence="${4:-0.7}"
  echo "[gen] $file ($dur s)..."
  curl -sL -o "$OUT/$file" -X POST "https://api.elevenlabs.io/v1/sound-generation" \
    -H "xi-api-key: $ELEVENLABS_API_KEY" \
    -H "Content-Type: application/json" \
    -d "{\"text\":\"$prompt\",\"duration_seconds\":$dur,\"prompt_influence\":$influence}"
  if [ ! -s "$OUT/$file" ] || head -c 1 "$OUT/$file" | grep -q '{'; then
    echo "  FAILED: $(cat "$OUT/$file")"
    rm -f "$OUT/$file"
    return 1
  fi
  echo "  OK ($(stat -c%s "$OUT/$file") bytes)"
}

# AK-47 gunshots - 3 variants
generate ak47_1.mp3 "AK-47 single gunshot, sharp loud crack, dry close-mic recording, no reverb" 0.5
generate ak47_2.mp3 "AK-47 rifle gunshot, sharp crack with brief tail" 0.6
generate ak47_3.mp3 "Kalashnikov assault rifle single shot, punchy bass with metallic tail" 0.7

# Reload
generate reload.mp3 "AK-47 magazine reload sound, mag eject mag insert and bolt rack mechanical" 1.5

# Footsteps - 4 variants
generate fs1.mp3 "single footstep on concrete, boot impact, short and dry" 0.5
generate fs2.mp3 "single footstep on concrete heel strike soft" 0.5
generate fs3.mp3 "single footstep on hard floor, military boot" 0.5
generate fs4.mp3 "single footstep on dirt ground, boot crunch" 0.5

# Hit marker
generate hit.mp3 "metallic hit marker bullet impact ping high pitch short" 0.5

# Take damage grunt
generate take_dmg.mp3 "male soldier hit grunt pain short" 0.5

echo ""
echo "All sounds generated. Normalizing volume..."
for f in "$OUT"/*.mp3; do
  ffmpeg -y -i "$f" -af "loudnorm=I=-14:LRA=11:TP=-1" -ar 44100 -b:a 128k "${f}.tmp" 2>/dev/null && mv "${f}.tmp" "$f"
done
ls -la "$OUT"/*.mp3
