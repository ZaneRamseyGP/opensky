'use strict'
const fs = require('node:fs')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { app } = require('electron')
const env = process.env
const scale = Number(env.BENCH_SCALE)
assert.ok([1, 2].includes(scale))
assert.equal(env.OPENSKY_PRIVATE_LAB, 'yes')
assert.equal(env.HOME, '/sandbox')
assert.equal(env.XDG_RUNTIME_DIR, '/run/w')
assert.equal(process.cwd(), '/opt/opensky/local')
assert.ok(env.HYPRLAND_INSTANCE_SIGNATURE && env.WAYLAND_DISPLAY &&
  env.WAYLAND_DISPLAY !== 'wayland-8' && !env.SWAYSOCK && /^:\d+$/.test(env.DISPLAY))
assert.ok(fs.existsSync('/check/inner.sh') && app.getPath('userData').startsWith('/tmp/'))
for (const p of ['/dev/input','/dev/dri/card0','/run/user','/home','/tools/opensky','/opt/llama-b13520','/opt/omlx-fast'])
  assert.ok(!fs.existsSync(p))
assert.deepEqual(JSON.parse(execFileSync('/usr/bin/ip', ['-j','addr'])).map(r=>r.ifname), ['lo'])
const ctl = (...args) => execFileSync('/usr/bin/hyprctl', args, { encoding:'utf8',timeout:1500 }).trim()
const info = key => JSON.parse(ctl('-j',key))
const now = () => Number(process.hrtime.bigint())/1e6
const monitor = () => assert.deepEqual(info('monitors').map(m=>[m.name,m.width,m.height,m.scale]),
  [['WAYLAND-1',1280*scale,800*scale,scale]])
monitor()
module.exports = { ctl, info, now, monitor, scale }
