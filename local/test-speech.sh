#!/bin/bash
set -eu
cd "$(dirname "$0")"
export OPENSKY_WHISPER_PORT=18178
./speech/server.py &
pid=$!
trap 'kill "$pid"; wait "$pid" || true' EXIT
sleep .4
node <<'JS'
const cp=require('child_process'),spawn=cp.spawn
cp.spawn=()=>spawn('ffmpeg',['-re','-v','error','-i','/usr/share/sounds/alsa/Front_Center.wav','-ar','16000','-ac','1','-f','s16le','-'])
const mic=require('./dictation').record(text=>{console.log(text);require('assert').match(text,/front.*center/i)})
cp.spawn=spawn
setTimeout(mic.finish,900)
JS
