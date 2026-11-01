# opencli-plugin-minimax-code

Drive the **MiniMax Code** desktop app (Electron) from the command line through
[opencli](https://github.com/jackwener/opencli) over CDP — mainly to generate videos
with MiniMax H3 / Hailuo using your MiniMax account.

## Setup

opencli 2.x only routes **adapter commands** (not `opencli browser …`) through CDP.

```bash
# quit MiniMax Code, then relaunch it with a debugging port (localhost only)
"/Applications/MiniMax Code.app/Contents/MacOS/MiniMax Code" --remote-debugging-port=9222 &
export OPENCLI_CDP_ENDPOINT=http://127.0.0.1:9222 OPENCLI_CDP_TARGET=archon
opencli plugin install file://$(pwd)
opencli minimax-code state
```

While the port is open any local process can control the app; restart it normally when done.

## Commands

| Command | What it does |
|---|---|
| `minimax-code video <prompt>` | New task → video-creator mode → model / ratio / resolution / duration / references → send → wait → copy the mp4 to `--out` |
| `minimax-code state` | Window URL, title, visible text, controls |
| `minimax-code screenshot [path]` | PNG of the window |
| `minimax-code eval <js>` / `key <name>` | Development helpers |

```bash
opencli minimax-code video "a white egret takes off from a misty lake at dawn" --model hailuo-2.3 --duration 6
opencli minimax-code video "make the cat jump" --model hailuo-2.3 --ref ./cat.png --out ./assets
opencli minimax-code video "neon street in the rain" --model h3 --ratio 21:9 --resolution 2K --duration 10
opencli minimax-code video "…" --dry-run      # apply settings + prompt, don't send
opencli minimax-code video "…" --async        # send and return
```

| Model (`--model`) | Resolution | Duration | References |
|---|---|---|---|
| `h3` (MiniMax-H3.0, default) | 768P / 2K | 5–15 s | multiple |
| `h3-max` | (per UI) | (per UI) | |
| `hailuo-2.3` | 768P / 1080P | 6 or 10 s | 1 (used as first frame) |

Ratios: 21:9, 16:9, 4:3, 1:1, 3:4, 9:16. Invalid combinations fail with the list of options the UI offers.

## How it works / caveats

- The app's own agent runs the `video-creater` skill (prompt writing, submit, polling,
  download, validation). Outputs land in the MiniMax working directory
  (`~/.minimax-agent/projects/videos/` by default); the CLI waits for a new final mp4 there and
  copies it. Failures (e.g. HTTP 402 billing) are read from `.tmp/h3/task-records.json`.
- Billing: H3 / H3-Max use the M Plan weekly limit or account credits (H3 5 s 768P = 400 credits);
  a 402 means nothing was charged. Hailuo-2.3 worked on a free-tier account.
- The CLI drives the UI: it starts a new task and changes composer settings, so avoid using
  the app while a command runs. If the agent asks for a permission, the command stops and tells you.
- UI quirks handled: the video-creator chip lives inside the editor (prompt typed first),
  parameters must be clicked one at a time, model menu needs the inner label clicked, switching
  models resets parameters, references only upload under H3 (kept when switching).

## Disclaimer

Unofficial and not affiliated with Google or MiniMax. Automating consumer products may conflict with their terms of service; use at your own risk. MIT licensed — see [../LICENSE](../LICENSE).
