-- Omarchy normally adds a second frame to all floating windows. Opensky
-- draws its own controls, including a standalone round corner launcher.
if hl.plugin and hl.plugin.hyprbars then
  hl.window_rule({
    name = "opensky-no-titlebar",
    match = { class = "^opensky-local$" },
    ["hyprbars:no_bar"] = true,
  })
end

hl.window_rule({
    name = "opensky-bar",
    match = { class = "^opensky-local$", title = "^Opensky$" },
    opacity = "1.0 override 1.0 override",
    border_size = 0,
    no_shadow = true,
    no_blur = true,
    rounding = 20,
    rounding_power = 2,
    float = true,
    pin = true,
    move = { "monitor_w * 0.5 - window_w * 0.5", 40 },
})
hl.window_rule({
    name = "opensky-annotations",
    match = { title = "^Opensky Overlay$" },
    border_size = 0,
    no_shadow = true,
    no_blur = true,
    rounding = 0,
    float = true,
    no_focus = true,
    no_initial_focus = true,
    move = { 0, 0 },
    size = { "monitor_w", "monitor_h" },
})
hl.window_rule({
  name = "opensky-live",
  match = { title = "^Opensky Live$" },
  opacity = "1.0 override 1.0 override",
  float = true,
  pin = true,
  move = { "monitor_w - window_w - 28", 100 },
})
