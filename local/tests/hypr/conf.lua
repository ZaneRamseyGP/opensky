hl.monitor({output="",mode="3456x2234",position="auto",scale=2})
hl.config({xwayland={force_zero_scaling=true},ecosystem={no_update_news=true,no_donation_nag=true},debug={enable_stdout_logs=true}})
hl.on("hyprland.start",function()
    hl.exec_cmd("echo $HYPRLAND_INSTANCE_SIGNATURE $DISPLAY $WAYLAND_DISPLAY > $XDG_RUNTIME_DIR/session")
end)
hl.window_rule({
    name = "opensky-bar",
    match = { title = "^Opensky$" },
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
  float = true,
  pin = true,
  move = { "monitor_w - window_w - 28", 100 },
})
hl.window_rule({name="mock-gtk",match={title="^Private target$"},float=true,move={600,330}})
