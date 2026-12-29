#!/usr/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p speech-test
cd speech-test
pacman -Sp --print-format '%n %h %l' espeak-ng | while read -r name sha url; do
 if [[ ! -f "$name.pkg" ]];then curl -fsSL "$url" -o "$name.pkg";fi
 echo "$sha  $name.pkg" |sha256sum -c -
 bsdtar -xf "$name.pkg" usr
done
export LD_LIBRARY_PATH="$PWD/usr/lib"
export ESPEAK_DATA_PATH="$PWD/usr/share/espeak-ng-data"
say(){
 ./usr/bin/espeak-ng -v en-us -s 162 --stdout "$2" | ffmpeg -hide_banner -loglevel error -i pipe:0 -ar 16000 -ac 1 -c:a pcm_s16le -y "$1.wav"
}
say color 'What color is the square on screen? Just say the color.'
say locate 'Where is the bright blue square? Give the center x and y coordinates from zero to one thousand.'
say change 'Tell me the color of the square whenever it changes. Only give me the color.'
say status 'Read the status line on my screen.'
for f in *.wav; do echo -n "$f "; ffprobe -loglevel error -show_entries format=duration -of csv=p=0 "$f"; done
